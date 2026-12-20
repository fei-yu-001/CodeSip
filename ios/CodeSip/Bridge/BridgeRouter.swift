import Foundation

// The bridge shim calls window.prompt with a fixed prefix and a JSON request.
// The UI delegate hands that string here and returns the JSON response, which
// gives the page the same synchronous contract as Android's JS interface.
final class BridgeRouter {
    static let prefix = "__codesip_bridge_v1__"
    private static let messageLimit = 256 * 1024

    private let page: PageState
    private let files: FileBridge
    private let storage: StorageBridge?
    private let qiqi: QiqiBridge?
    private let lan: LanBridge?
    private let ui: UiBridge?

    init(page: PageState, files: FileBridge, storage: StorageBridge? = nil,
         qiqi: QiqiBridge? = nil, lan: LanBridge? = nil, ui: UiBridge? = nil) {
        self.page = page
        self.files = files
        self.storage = storage
        self.qiqi = qiqi
        self.lan = lan
        self.ui = ui
    }

    func handle(_ message: String) -> String? {
        guard message.hasPrefix(Self.prefix) else { return nil }
        guard page.trusted, message.utf16.count <= Self.messageLimit else { return Self.failure }
        let raw = String(message.dropFirst(Self.prefix.count))
        guard let data = raw.data(using: .utf8),
              let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let op = payload["op"] as? String else { return Self.failure }
        let args = payload["args"] as? [Any] ?? []
        guard let value = dispatch(op, args) else { return Self.failure }
        return Self.encode(value)
    }

    private func dispatch(_ op: String, _ args: [Any]) -> Any? {
        switch op {
        case "storage.version":
            return storage?.version() ?? 0
        case "storage.openRead":
            guard let name = Self.string(args, 0) else { return nil }
            return storage?.openRead(name) ?? -1
        case "storage.readChunk":
            guard let name = Self.string(args, 0), let offset = Self.integer(args, 1),
                  let length = Self.integer(args, 2) else { return nil }
            return storage?.readChunk(name, offset: offset, length: length) ?? ""
        case "storage.beginWrite":
            guard let name = Self.string(args, 0), let total = Self.integer(args, 1) else {
                return nil
            }
            return storage?.beginWrite(name, total: total) ?? false
        case "storage.writeChunk":
            guard let offset = Self.integer(args, 0), let encoded = Self.string(args, 1) else {
                return nil
            }
            return storage?.writeChunk(offset: offset, encoded: encoded) ?? false
        case "storage.abortWrite":
            return storage?.abortWrite() ?? false
        case "storage.finishWrite":
            return storage?.finishWrite() ?? false
        case "storage.remove":
            guard let name = Self.string(args, 0) else { return nil }
            return storage?.remove(name) ?? false
        case "storage.list":
            return storage?.list() ?? "[]"
        case "storage.listBlobs":
            guard let scope = Self.string(args, 0) else { return nil }
            return storage?.listBlobs(scope) ?? "[]"
        case "storage.writeBlob":
            guard let name = Self.string(args, 0), let offset = Self.integer(args, 1),
                  let total = Self.integer(args, 2), let encoded = Self.string(args, 3) else {
                return nil
            }
            return storage?.writeBlob(name, offset: offset, total: total, encoded: encoded) ?? false
        case "storage.readBlob":
            guard let name = Self.string(args, 0), let offset = Self.integer(args, 1),
                  let total = Self.integer(args, 2) else { return nil }
            return storage?.readBlob(name, offset: offset, total: total) ?? ""
        case "files.version":
            return files.version()
        case "files.events":
            return files.events()
        case "files.snapshot":
            return files.snapshot()
        case "files.read":
            guard let id = Self.string(args, 0), let offset = Self.integer(args, 1) else {
                return nil
            }
            return files.read(id, offset: offset)
        case "files.pendingImport":
            return files.pendingImport()
        case "files.acknowledgeImport":
            guard let id = Self.string(args, 0) else { return nil }
            return files.acknowledgeImport(id)
        case "files.openLibrary":
            guard let id = Self.string(args, 0) else { return nil }
            return files.openLibrary(id)
        case "files.share":
            guard let id = Self.string(args, 0) else { return nil }
            return files.share(id)
        case "files.shareTextBegin":
            guard let name = Self.string(args, 0), let total = Self.integer(args, 1) else {
                return nil
            }
            return files.shareTextBegin(name, total: total)
        case "files.shareTextChunk":
            guard let offset = Self.integer(args, 0), let encoded = Self.string(args, 1) else {
                return nil
            }
            return files.shareTextChunk(offset: offset, encoded: encoded)
        case "files.shareTextEnd":
            return files.shareTextEnd()
        case "files.shareStatus":
            return files.shareStatus()
        case "files.saveTextBegin":
            guard let name = Self.string(args, 0), let total = Self.integer(args, 1) else {
                return nil
            }
            return files.saveTextBegin(name, total: total)
        case "files.saveTextChunk":
            guard let offset = Self.integer(args, 0), let encoded = Self.string(args, 1) else {
                return nil
            }
            return files.saveTextChunk(offset: offset, encoded: encoded)
        case "files.saveTextEnd":
            return files.saveTextEnd()
        case "files.close":
            return files.close()
        case "qiqi.version":
            return qiqi?.version() ?? 0
        case "qiqi.beginStart":
            guard let total = Self.integer(args, 0) else { return nil }
            return qiqi?.beginStart(totalBytes: total) ?? false
        case "qiqi.startChunk":
            guard let offset = Self.integer(args, 0), let encoded = Self.string(args, 1) else {
                return nil
            }
            return qiqi?.startChunk(offset: offset, encoded: encoded) ?? false
        case "qiqi.finishStart":
            return qiqi?.finishStart() ?? "unavailable"
        case "qiqi.cancel":
            guard let id = Self.string(args, 0) else { return nil }
            qiqi?.cancel(id)
            return NSNull()
        case "lan.version":
            return lan?.version() ?? 0
        case "lan.pair":
            guard let raw = Self.string(args, 0) else { return nil }
            return lan?.pair(raw) ?? false
        case "lan.unpair":
            lan?.unpair()
            return NSNull()
        case "lan.cancelAll":
            lan?.cancelAll()
            return NSNull()
        case "lan.beginRequest":
            guard let total = Self.integer(args, 0) else { return nil }
            return lan?.beginRequest(totalBytes: total) ?? false
        case "lan.requestChunk":
            guard let offset = Self.integer(args, 0), let encoded = Self.string(args, 1) else {
                return nil
            }
            return lan?.requestChunk(offset: offset, encoded: encoded) ?? false
        case "lan.finishRequest":
            return lan?.finishRequest() ?? "unavailable"
        case "ui.setTheme":
            guard let theme = Self.string(args, 0) else { return nil }
            return ui?.setTheme(theme) ?? false
        default:
            return nil
        }
    }

    private static let failure = "{\"ok\":false}"

    private static func encode(_ value: Any) -> String {
        let payload: [String: Any] = ["ok": true, "value": value]
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let text = String(data: data, encoding: .utf8) else { return failure }
        return text
    }

    private static func string(_ args: [Any], _ index: Int) -> String? {
        guard index < args.count, let value = args[index] as? String else { return nil }
        return value
    }

    private static func integer(_ args: [Any], _ index: Int) -> Int? {
        guard index < args.count else { return nil }
        let value = args[index]
        if value is Bool { return nil }
        guard let number = value as? NSNumber else { return nil }
        let double = number.doubleValue
        guard double.isFinite, double == double.rounded(),
              double >= Double(Int.min), double <= Double(Int.max) else { return nil }
        return number.intValue
    }
}
