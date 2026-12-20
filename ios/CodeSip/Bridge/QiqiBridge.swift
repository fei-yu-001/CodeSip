import Foundation

// Sends the reading assistant's model requests from the app process, so the
// packaged reader does not depend on WebView CORS. Keys stay in the page and
// only travel in the Authorization header of the configured endpoint.
final class QiqiBridge {
    private static let responseLimit = 4 * 1024 * 1024
    private static let totalTimeout: TimeInterval = 120
    private static let requestTimeout: TimeInterval = 60
    private static let rawCharsLimit = 1_100_000
    private static let rawBytesLimit = 4 * 1024 * 1024
    private static let transferChunk = StorageBridge.transferChunk

    private final class Pending {
        let id: String
        var closed = false
        var exchange: HttpStreamExchange?

        init(id: String) {
            self.id = id
        }
    }

    private let page: PageState
    private var pending: Pending?
    private var transferTotal = 0
    private var transferData: Data?

    init(page: PageState) {
        self.page = page
    }

    func version() -> Int {
        page.trustedApp ? 1 : 0
    }

    func beginStart(totalBytes: Int) -> Bool {
        guard page.trustedApp, totalBytes > 0, totalBytes <= Self.rawBytesLimit else {
            return false
        }
        transferTotal = totalBytes
        transferData = Data(capacity: totalBytes)
        return true
    }

    func startChunk(offset: Int, encoded: String) -> Bool {
        guard page.trustedApp, let current = transferData, offset == current.count else {
            return false
        }
        guard encoded.utf16.count <= Self.transferChunk * 4 / 3 + 4,
              encoded.utf16.count % 4 == 0,
              encoded.fullMatch("[A-Za-z0-9+/]*={0,2}"),
              let chunk = Data(base64Encoded: encoded),
              chunk.count <= Self.transferChunk,
              offset + chunk.count <= transferTotal else { return false }
        transferData?.append(chunk)
        return true
    }

    func finishStart() -> String {
        guard page.trustedApp, let data = transferData else { return "unavailable" }
        let expected = transferTotal
        transferData = nil
        transferTotal = 0
        guard data.count == expected, let raw = String(data: data, encoding: .utf8) else {
            return "invalid"
        }
        return start(rawText: raw)
    }

    func start(rawText: String) -> String {
        guard page.trustedApp else { return "unavailable" }
        guard rawText.utf16.count <= Self.rawCharsLimit else { return "invalid" }
        guard let data = rawText.data(using: .utf8),
              let input = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return "invalid"
        }
        guard let id = input["id"] as? String, id.fullMatch("[a-zA-Z0-9-]{1,80}") else {
            return "invalid"
        }
        let method: String
        if input.keys.contains("method") {
            guard let value = input["method"] as? String else { return "invalid" }
            method = value
        } else {
            method = "POST"
        }
        guard method == "GET" || method == "POST" else { return "invalid" }
        let isGet = method == "GET"
        guard let endpoint = input["endpoint"] as? String,
              let authorization = input["authorization"] as? String,
              let body = input["body"] as? String else { return "invalid" }
        guard endpoint.utf16.count <= 4096, authorization.utf16.count <= 4103,
              body.utf16.count <= 1_048_576 else { return "invalid" }
        if authorization.contains("\r") || authorization.contains("\n") { return "invalid" }
        if !authorization.isEmpty && !authorization.hasPrefix("Bearer ") { return "invalid" }
        guard let components = URLComponents(string: endpoint),
              let scheme = components.scheme?.lowercased(),
              let host = components.host?.lowercased(), !host.isEmpty,
              components.user == nil, components.password == nil,
              components.fragment == nil else { return "invalid" }
        if let query = components.percentEncodedQuery, !query.isEmpty { return "invalid" }
        let local = host == "localhost" || host == "127.0.0.1" || host == "::1" || host == "[::1]"
        if scheme != "https" && !(local && scheme == "http") { return "invalid" }
        let path = components.path
        if isGet {
            if !path.hasSuffix("/models") || !body.isEmpty { return "invalid" }
        } else {
            if !path.hasSuffix("/chat/completions") { return "invalid" }
            guard let bodyData = body.data(using: .utf8),
                  let parsedBody = try? JSONSerialization.jsonObject(with: bodyData),
                  parsedBody is [String: Any] else {
                return "invalid"
            }
        }
        if pending != nil { return "busy" }
        guard let url = components.url else { return "invalid" }
        let current = Pending(id: id)
        pending = current
        var request = URLRequest(url: url)
        request.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        request.timeoutInterval = Self.totalTimeout
        request.setValue(isGet ? "application/json" : "text/event-stream, application/json",
                         forHTTPHeaderField: "accept")
        request.setValue("no-store", forHTTPHeaderField: "cache-control")
        if !authorization.isEmpty {
            request.setValue(authorization, forHTTPHeaderField: "authorization")
        }
        if isGet {
            request.httpMethod = "GET"
        } else {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "content-type")
            request.httpBody = body.data(using: .utf8)
        }
        let exchange = HttpStreamExchange(
            request: request,
            responseLimit: Self.responseLimit,
            totalTimeout: Self.totalTimeout,
            requestTimeout: Self.requestTimeout,
            resourceTimeout: Self.totalTimeout,
            redirectIsError: true,
            statusRangeIsError: true,
            mapError: Self.errorCode,
            onResponse: { [weak self] status, contentType in
                guard let self, let active = self.pending, active === current, !active.closed else {
                    return
                }
                self.emit(["id": id, "type": "headers", "status": status,
                           "contentType": contentType])
            },
            onData: { [weak self] data in
                guard let self, let active = self.pending, active === current, !active.closed else {
                    return
                }
                self.emit(["id": id, "type": "data", "data": data.base64EncodedString()])
            },
            onEnd: { [weak self] in
                guard let self, let active = self.pending, active === current,
                      !active.closed else { return }
                self.dispose(active)
                self.emit(["id": id, "type": "end"])
            },
            onError: { [weak self] code in
                self?.fail(id: id, code: code)
            }
        )
        current.exchange = exchange
        exchange.start()
        return "ok"
    }

    func cancel(_ id: String) {
        guard page.trustedApp, let active = pending, active.id == id else { return }
        dispose(active)
    }

    func shutdown() {
        if let active = pending {
            dispose(active)
        }
    }

    private func dispose(_ active: Pending) {
        guard !active.closed else { return }
        active.closed = true
        active.exchange?.cancel()
        active.exchange = nil
        if pending === active {
            pending = nil
        }
    }

    private func fail(id: String, code: String) {
        guard let active = pending, active.id == id, !active.closed else { return }
        dispose(active)
        emit(["id": id, "type": "error", "code": code])
    }

    private func emit(_ event: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: event),
              let json = String(data: data, encoding: .utf8) else { return }
        page.dispatch("window.__codesipQiqiEvent&&window.__codesipQiqiEvent(\(Self.jsString(json)))")
    }

    static func jsString(_ value: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [value]),
              let text = String(data: data, encoding: .utf8),
              text.count >= 2 else { return "\"\"" }
        return String(text.dropFirst().dropLast())
    }

    static func errorCode(_ error: Error) -> String {
        guard let urlError = error as? URLError else { return "network" }
        switch urlError.code {
        case .timedOut:
            return "timeout"
        case .cannotFindHost, .dnsLookupFailed:
            return "dns"
        case .secureConnectionFailed, .serverCertificateUntrusted,
             .serverCertificateHasBadDate, .serverCertificateNotYetValid,
             .serverCertificateHasUnknownRoot:
            return "tls"
        default:
            return "network"
        }
    }
}
