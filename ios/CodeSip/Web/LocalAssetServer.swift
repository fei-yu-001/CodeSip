import Foundation

// WKWebView cannot intercept the https scheme, so the packaged pages are served
// from a loopback HTTP listener on an ephemeral port. Loopback is a secure
// context in WebKit, which keeps WebCrypto and WASM available to the reader.
final class LocalAssetServer {
    private static let headerLimit = 16 * 1024

    private final class Client {
        let fd: Int32
        var buffer = Data()
        var source: DispatchSourceRead?
        var responded = false
        var closed = false

        init(_ fd: Int32) {
            self.fd = fd
        }
    }

    private let root: URL
    private let queue = DispatchQueue(label: "codesip.assets")
    private var listenFd: Int32 = -1
    private var acceptSource: DispatchSourceRead?
    private var clients: [Int32: Client] = [:]
    private(set) var port: UInt16 = 0
    private(set) var origin: String = ""

    init(root: URL) {
        self.root = root
    }

    func start() -> Bool {
        guard listenFd < 0 else { return port != 0 }
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return false }
        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &yes, socklen_t(MemoryLayout<Int32>.size))
        var address = sockaddr_in()
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = 0
        address.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
        let bound = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { raw in
                bind(fd, raw, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bound == 0, listen(fd, 16) == 0 else {
            close(fd)
            return false
        }
        var assigned = sockaddr_in()
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        let named = withUnsafeMutablePointer(to: &assigned) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { raw in
                getsockname(fd, raw, &length)
            }
        }
        let assignedPort = UInt16(bigEndian: assigned.sin_port)
        guard named == 0, assignedPort > 0 else {
            close(fd)
            return false
        }
        let flags = fcntl(fd, F_GETFL, 0)
        _ = fcntl(fd, F_SETFL, flags | O_NONBLOCK)
        port = assignedPort
        origin = "http://127.0.0.1:\(assignedPort)"
        listenFd = fd
        let source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
        source.setEventHandler { [weak self] in self?.acceptClients() }
        source.setCancelHandler { _ = close(fd) }
        acceptSource = source
        source.resume()
        return true
    }

    func stop() {
        queue.sync {
            acceptSource?.cancel()
            acceptSource = nil
            listenFd = -1
            for fd in Array(clients.keys) {
                closeClient(fd)
            }
            port = 0
            origin = ""
        }
    }

    private func acceptClients() {
        while listenFd >= 0 {
            var address = sockaddr_in()
            var length = socklen_t(MemoryLayout<sockaddr_in>.size)
            let clientFd = withUnsafeMutablePointer(to: &address) { pointer in
                pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { raw in
                    accept(listenFd, raw, &length)
                }
            }
            if clientFd < 0 { break }
            var yes: Int32 = 1
            setsockopt(clientFd, SOL_SOCKET, SO_NOSIGPIPE, &yes,
                       socklen_t(MemoryLayout<Int32>.size))
            let flags = fcntl(clientFd, F_GETFL, 0)
            _ = fcntl(clientFd, F_SETFL, flags | O_NONBLOCK)
            let client = Client(clientFd)
            clients[clientFd] = client
            let source = DispatchSource.makeReadSource(fileDescriptor: clientFd, queue: queue)
            source.setEventHandler { [weak self] in self?.readClient(clientFd) }
            source.setCancelHandler { _ = close(clientFd) }
            client.source = source
            source.resume()
        }
    }

    private func readClient(_ fd: Int32) {
        guard let client = clients[fd], !client.closed, !client.responded else { return }
        var chunk = [UInt8](repeating: 0, count: 16384)
        let count = recv(fd, &chunk, chunk.count, 0)
        if count > 0 {
            client.buffer.append(contentsOf: chunk[0..<count])
        } else if count == 0 {
            closeClient(fd)
            return
        } else if errno == EAGAIN || errno == EWOULDBLOCK {
            return
        } else {
            closeClient(fd)
            return
        }
        if respondIfReady(client) { return }
        if client.buffer.count > Self.headerLimit {
            closeClient(fd)
        }
    }

    private func closeClient(_ fd: Int32) {
        guard let client = clients.removeValue(forKey: fd), !client.closed else { return }
        client.closed = true
        client.source?.cancel()
    }

    private func respondIfReady(_ client: Client) -> Bool {
        guard let marker = "\r\n\r\n".data(using: .utf8),
              let end = client.buffer.range(of: marker) else { return false }
        client.responded = true
        let head = String(decoding: client.buffer[client.buffer.startIndex..<end.lowerBound],
                          as: UTF8.self)
        let lines = head.components(separatedBy: "\r\n")
        guard let requestLine = lines.first else {
            sendResponse(client, status: "400 Bad Request", body: Data(), headers: [:], method: "GET")
            return true
        }
        let parts = requestLine.split(separator: " ", omittingEmptySubsequences: true)
        guard parts.count >= 2 else {
            sendResponse(client, status: "400 Bad Request", body: Data(), headers: [:], method: "GET")
            return true
        }
        let method = String(parts[0]).uppercased()
        let target = String(parts[1])
        guard method == "GET" || method == "HEAD" else {
            sendResponse(client, status: "405 Method Not Allowed", body: Data(), headers: [:],
                         method: "GET")
            return true
        }
        serve(client, target: target, method: method)
        return true
    }

    private func serve(_ client: Client, target: String, method: String) {
        guard target.hasPrefix("/"), !target.contains("\\"), !target.contains("\0") else {
            notFound(client, method: method)
            return
        }
        var raw = String(target.dropFirst())
        if let cut = raw.firstIndex(of: "?") { raw = String(raw[..<cut]) }
        if let cut = raw.firstIndex(of: "#") { raw = String(raw[..<cut]) }
        guard let decoded = AssetPolicy.decodePath(raw), !decoded.contains("\\"),
              !decoded.contains("\0"), !decoded.contains("//") else {
            notFound(client, method: method)
            return
        }
        let path = decoded.isEmpty ? "index.html" : decoded
        let reader = path == AssetPolicy.localReader
        let sandbox = path == "widget-sandbox.html"
        guard AssetPolicy.appPath(path) || reader else {
            notFound(client, method: method)
            return
        }
        let file = root.appendingPathComponent(path)
        guard let body = try? Data(contentsOf: file) else {
            notFound(client, method: method)
            return
        }
        let policy = sandbox ? AssetPolicy.sandboxCsp
            : reader ? AssetPolicy.localReaderCsp : AssetPolicy.appCsp
        let headers = [
            "Content-Type": AssetPolicy.contentType(path),
            "Content-Security-Policy": policy,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": !reader && !sandbox ? "no-cache" : "no-store",
            "Referrer-Policy": "no-referrer",
        ]
        sendResponse(client, status: "200 OK", body: body, headers: headers, method: method)
    }

    private func notFound(_ client: Client, method: String) {
        let headers = [
            "Content-Type": "text/plain; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        ]
        sendResponse(client, status: "404 Not Found", body: Data(), headers: headers, method: method)
    }

    private func sendResponse(_ client: Client, status: String, body: Data,
                              headers: [String: String], method: String) {
        var head = "HTTP/1.1 \(status)\r\n"
        for (name, value) in headers.sorted(by: { $0.key < $1.key }) {
            head += "\(name): \(value)\r\n"
        }
        head += "Content-Length: \(body.count)\r\n"
        head += "Connection: close\r\n\r\n"
        var payload = Data(head.utf8)
        if method != "HEAD" { payload.append(body) }
        let fd = client.fd
        // One response per connection; blocking writes keep the serial queue simple.
        let flags = fcntl(fd, F_GETFL, 0)
        _ = fcntl(fd, F_SETFL, flags & ~O_NONBLOCK)
        _ = writeAll(fd, payload)
        closeClient(fd)
    }

    private func writeAll(_ fd: Int32, _ data: Data) -> Bool {
        data.withUnsafeBytes { raw -> Bool in
            guard let base = raw.bindMemory(to: UInt8.self).baseAddress else { return true }
            var sent = 0
            while sent < raw.count {
                let result = send(fd, UnsafeRawPointer(base + sent), raw.count - sent, 0)
                if result > 0 {
                    sent += result
                    continue
                }
                if result < 0 && errno == EINTR { continue }
                return false
            }
            return true
        }
    }
}
