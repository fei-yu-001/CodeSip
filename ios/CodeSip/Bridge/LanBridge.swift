import Foundation

// WebView cannot reach the paired computer over plain HTTP from the packaged
// HTTPS page. This bridge is the only path to it and validates every target.
final class LanBridge {
    private static let responseLimit = 8 * 1024 * 1024
    private static let bodyLimit = 8 * 1024 * 1024
    private static let maxPending = 2
    private static let totalTimeout: TimeInterval = 30
    private static let requestTimeout: TimeInterval = 15
    private static let rawCharsLimit = bodyLimit * 2 + 8192
    private static let rawBytesLimit = 48 * 1024 * 1024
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
    private var pending: [String: Pending] = [:]
    private var protocolValue = "http"
    private var host = ""
    private var port = 0
    private var token = ""
    private var transferTotal = 0
    private var transferData: Data?

    init(page: PageState) {
        self.page = page
    }

    private static func privateHost(_ value: String) -> Bool {
        let parts = value.components(separatedBy: ".")
        guard parts.count == 4 else { return false }
        var values: [Int] = []
        for part in parts {
            guard part.fullMatch("0|[1-9][0-9]{0,2}"), let number = Int(part),
                  number <= 255 else { return false }
            values.append(number)
        }
        let a = values[0]
        let b = values[1]
        return a == 10 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31)
    }

    private static func integerValue(_ value: Any?) -> Int? {
        guard let value, !(value is Bool), let number = value as? NSNumber else { return nil }
        let double = number.doubleValue
        guard double.isFinite, double == double.rounded(),
              double >= Double(Int.min), double <= Double(Int.max) else { return nil }
        return number.intValue
    }

    func version() -> Int {
        page.trustedApp ? 1 : 0
    }

    func pair(_ raw: String) -> Bool {
        guard page.trustedApp, raw.utf16.count <= 4096 else { return false }
        guard let data = raw.data(using: .utf8),
              let input = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return false
        }
        let nextHost = input["host"] as? String ?? ""
        let nextProtocol: String
        if input.keys.contains("protocol") {
            guard let value = input["protocol"] as? String else { return false }
            nextProtocol = value
        } else {
            nextProtocol = "http"
        }
        guard let nextPort = Self.integerValue(input["port"]) else { return false }
        let nextToken = input["token"] as? String ?? ""
        let pairingId = input["pairingId"] as? String ?? ""
        guard Self.privateHost(nextHost) else { return false }
        guard nextProtocol == "http" || nextProtocol == "https" else { return false }
        guard nextPort >= 1024, nextPort <= 65535 else { return false }
        guard nextToken.fullMatch("csl_[a-zA-Z0-9_-]{16,196}") else { return false }
        guard pairingId.fullMatch("[a-zA-Z0-9_-]{1,200}") else { return false }
        protocolValue = nextProtocol
        host = nextHost
        port = nextPort
        token = nextToken
        return true
    }

    func unpair() {
        guard page.trustedApp else { return }
        cancelAll()
        host = ""
        port = 0
        token = ""
    }

    func beginRequest(totalBytes: Int) -> Bool {
        guard page.trustedApp else { return false }
        guard totalBytes > 0, totalBytes <= Self.rawBytesLimit else { return false }
        transferTotal = totalBytes
        transferData = Data(capacity: totalBytes)
        return true
    }

    func requestChunk(offset: Int, encoded: String) -> Bool {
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

    func finishRequest() -> String {
        guard page.trustedApp, let data = transferData else { return "unavailable" }
        let expected = transferTotal
        transferData = nil
        transferTotal = 0
        guard data.count == expected, let raw = String(data: data, encoding: .utf8) else {
            return "invalid"
        }
        return request(rawText: raw)
    }

    func request(rawText: String) -> String {
        guard page.trustedApp else { return "unavailable" }
        if host.isEmpty || port == 0 || token.isEmpty { return "unpaired" }
        guard rawText.utf16.count <= Self.rawCharsLimit else { return "invalid" }
        guard let data = rawText.data(using: .utf8),
              let input = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return "invalid"
        }
        guard let id = input["id"] as? String, id.fullMatch("[a-zA-Z0-9-]{1,80}") else {
            return "invalid"
        }
        guard let method = input["method"] as? String,
              method == "GET" || method == "POST" else { return "invalid" }
        let isGet = method == "GET"
        guard let path = input["path"] as? String, let body = input["body"] as? String else {
            return "invalid"
        }
        guard path.utf16.count <= 6400, body.utf16.count <= Self.bodyLimit else {
            return "invalid"
        }
        if isGet {
            guard body.isEmpty else { return "invalid" }
            let allowed = path == "/status" || path == "/manifest"
                || path.fullMatch("/file\\?path=[a-zA-Z0-9_.!~*'()%\\-]+")
            guard allowed else { return "invalid" }
        } else {
            guard path == "/annotations" || path == "/edits" else { return "invalid" }
            guard let bodyData = body.data(using: .utf8),
                  let parsedBody = try? JSONSerialization.jsonObject(with: bodyData),
                  parsedBody is [String: Any] else {
                return "invalid"
            }
        }
        if pending.count >= Self.maxPending || pending[id] != nil { return "busy" }
        guard let url = URL(string: "\(protocolValue)://\(host):\(port)\(path)") else {
            return "invalid"
        }
        let current = Pending(id: id)
        pending[id] = current
        var request = URLRequest(url: url)
        request.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        request.timeoutInterval = Self.totalTimeout
        request.setValue("application/json, application/octet-stream",
                         forHTTPHeaderField: "accept")
        request.setValue("Bearer " + token, forHTTPHeaderField: "authorization")
        request.setValue("no-store", forHTTPHeaderField: "cache-control")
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
            redirectIsError: false,
            statusRangeIsError: false,
            mapError: Self.errorCode,
            onResponse: { [weak self] status, _ in
                guard let self, let active = self.pending[id], active === current,
                      !active.closed else { return }
                self.emit(["id": id, "type": "headers", "status": status])
            },
            onData: { [weak self] data in
                guard let self, let active = self.pending[id], active === current,
                      !active.closed else { return }
                self.emit(["id": id, "type": "data", "data": data.base64EncodedString()])
            },
            onEnd: { [weak self] in
                guard let self, let active = self.pending[id], active === current,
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

    func cancelAll() {
        guard page.trustedApp else { return }
        for active in Array(pending.values) {
            fail(id: active.id, code: "cancelled")
        }
    }

    func shutdown() {
        for active in Array(pending.values) {
            fail(id: active.id, code: "cancelled")
        }
    }

    private func dispose(_ active: Pending) {
        guard !active.closed else { return }
        active.closed = true
        active.exchange?.cancel()
        active.exchange = nil
        if pending[active.id] === active {
            pending.removeValue(forKey: active.id)
        }
    }

    private func fail(id: String, code: String) {
        guard let active = pending[id], !active.closed else { return }
        dispose(active)
        emit(["id": id, "type": "error", "code": code])
    }

    private func emit(_ event: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: event),
              let json = String(data: data, encoding: .utf8) else { return }
        page.dispatch("window.__codesipLanEvent&&window.__codesipLanEvent(\(QiqiBridge.jsString(json)))")
    }

    static func errorCode(_ error: Error) -> String {
        guard let urlError = error as? URLError else { return "network" }
        if urlError.code == .timedOut { return "timeout" }
        return "network"
    }
}
