import Foundation

// A flat, app-private backup of the local reader's durable keys. Names are
// hashed by the web layer, so this bridge never receives a user path.
final class StorageBridge {
    static let maxChars = 6 * 1024 * 1024
    static let chunk = 48 * 1024
    static let transferChunk = 96 * 1024
    static let maxBlob = 8 * 1024 * 1024
    private static let namePattern = "[a-zA-Z0-9][a-zA-Z0-9._-]{0,180}"
    private static let blobNamePattern = "[a-f0-9]{64}\\.[a-f0-9]{64}\\.blob"
    private static let scopePattern = "[a-f0-9]{64}"

    private let root: URL
    private let page: PageState
    private var writeSession: (name: String, total: Int, data: Data)?
    private var readSession: (name: String, data: Data)?

    init(root: URL, page: PageState) {
        self.root = root
        self.page = page
    }

    private var allowed: Bool {
        page.trustedApp
    }

    static func validStorageName(_ name: String?) -> Bool {
        guard let name, name.fullMatch(namePattern), !name.contains(".."),
              !name.hasSuffix(".tmp") else { return false }
        return true
    }

    func version() -> Int {
        allowed ? 1 : 0
    }

    func openRead(_ name: String) -> Int {
        guard allowed, Self.validStorageName(name), name.hasSuffix(".json") else { return -1 }
        let file = root.appendingPathComponent(name)
        guard let values = try? file.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
              values.isRegularFile == true, let size = values.fileSize,
              size <= Self.maxChars * 4 else { return -1 }
        guard let data = try? Data(contentsOf: file), data.count == size else { return -1 }
        readSession = (name, data)
        return size
    }

    func readChunk(_ name: String, offset: Int, length: Int) -> String {
        guard allowed, let session = readSession, session.name == name,
              offset >= 0, length > 0, length <= Self.transferChunk,
              offset + length <= session.data.count else { return "" }
        let start = session.data.startIndex + offset
        let end = start + length
        return session.data[start..<end].base64EncodedString()
    }

    func beginWrite(_ name: String, total: Int) -> Bool {
        guard allowed, Self.validStorageName(name), name.hasSuffix(".json") else { return false }
        guard total > 0, total <= Self.maxChars * 4 else { return false }
        guard ensureRoot() else { return false }
        writeSession = (name, total, Data(capacity: total))
        return true
    }

    func writeChunk(offset: Int, encoded: String) -> Bool {
        guard allowed, var session = writeSession, offset == session.data.count else { return false }
        guard encoded.utf16.count <= Self.transferChunk * 4 / 3 + 4,
              encoded.utf16.count % 4 == 0,
              encoded.fullMatch("[A-Za-z0-9+/]*={0,2}"),
              let chunk = Data(base64Encoded: encoded) else { return false }
        let expected = min(Self.transferChunk, session.total - offset)
        guard chunk.count == expected, offset + chunk.count <= session.total else { return false }
        session.data.append(chunk)
        writeSession = session
        return true
    }

    func abortWrite() -> Bool {
        writeSession = nil
        return true
    }

    func finishWrite() -> Bool {
        guard allowed, let session = writeSession, session.data.count == session.total else {
            writeSession = nil
            return false
        }
        writeSession = nil
        return writeAtomic(session.data, to: root.appendingPathComponent(session.name))
    }

    func remove(_ name: String) -> Bool {
        guard allowed, Self.validStorageName(name) else { return false }
        let target = root.appendingPathComponent(name)
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: target.path, isDirectory: &isDirectory),
              !isDirectory.boolValue else { return false }
        return (try? FileManager.default.removeItem(at: target)) != nil
    }

    func list() -> String {
        guard allowed else { return "[]" }
        let names = (try? FileManager.default.contentsOfDirectory(atPath: root.path))?
            .filter { Self.validStorageName($0) && $0.hasSuffix(".json") }
            .sorted() ?? []
        return Self.jsonString(names)
    }

    private func validChunk(_ name: String?, offset: Int, total: Int) -> Bool {
        guard allowed, let name, name.fullMatch(Self.blobNamePattern) else { return false }
        if total < 0 || total > Self.maxBlob { return false }
        if offset < 0 || offset % Self.chunk != 0 { return false }
        return offset < total || (offset == 0 && total == 0)
    }

    func writeBlob(_ name: String, offset: Int, total: Int, encoded: String) -> Bool {
        guard validChunk(name, offset: offset, total: total) else { return false }
        guard encoded.utf16.count <= Self.chunk * 4 / 3,
              encoded.utf16.count % 4 == 0,
              encoded.fullMatch("[A-Za-z0-9+/]*={0,2}") else { return false }
        let bytes: Data
        if encoded.isEmpty {
            bytes = Data()
        } else if let decoded = Data(base64Encoded: encoded) {
            bytes = decoded
        } else {
            return false
        }
        guard bytes.count == min(Self.chunk, total - offset) else { return false }
        let target = root.appendingPathComponent(name)
        let temporary = root.appendingPathComponent(name + ".tmp")
        if offset == 0 {
            guard ensureRoot() else { return false }
        } else {
            guard let attributes = try? temporary.resourceValues(forKeys: [.fileSizeKey]),
                  attributes.fileSize == offset else { return false }
        }
        let finalChunk = offset + bytes.count == total
        do {
            if offset == 0 {
                try bytes.write(to: temporary, options: .withoutOverwriting)
            } else {
                let handle = try FileHandle(forWritingTo: temporary)
                defer { try? handle.close() }
                try handle.seek(toOffset: UInt64(offset))
                try handle.write(contentsOf: bytes)
                if finalChunk { try handle.synchronize() }
            }
            if !finalChunk { return true }
            if offset == 0 {
                let handle = try FileHandle(forWritingTo: temporary)
                try handle.synchronize()
                try handle.close()
            }
            return replaceFile(temporary, target)
        } catch {
            try? FileManager.default.removeItem(at: temporary)
            return false
        }
    }

    func readBlob(_ name: String, offset: Int, total: Int) -> String {
        guard validChunk(name, offset: offset, total: total) else { return "" }
        let target = root.appendingPathComponent(name)
        guard let attributes = try? target.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
              attributes.isRegularFile == true, attributes.fileSize == total else { return "" }
        if total == 0 { return "empty" }
        let length = min(Self.chunk, total - offset)
        do {
            let handle = try FileHandle(forReadingFrom: target)
            defer { try? handle.close() }
            try handle.seek(toOffset: UInt64(offset))
            guard let data = try handle.read(upToCount: length), data.count == length else {
                return ""
            }
            return data.base64EncodedString()
        } catch {
            return ""
        }
    }

    func listBlobs(_ scope: String) -> String {
        guard allowed, scope.fullMatch(Self.scopePattern) else { return "[]" }
        let prefix = scope + "."
        var names: [String] = []
        let files = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
        for name in files {
            guard name.fullMatch(Self.blobNamePattern), name.hasPrefix(prefix),
                  !name.hasSuffix(".tmp") else { continue }
            let value = String(name.dropFirst(65).prefix(64)).lowercased()
            names.append(value)
        }
        return Self.jsonString(names.sorted())
    }

    private func ensureRoot() -> Bool {
        let manager = FileManager.default
        var isDirectory: ObjCBool = false
        if manager.fileExists(atPath: root.path, isDirectory: &isDirectory) {
            return isDirectory.boolValue
        }
        do {
            try manager.createDirectory(at: root, withIntermediateDirectories: true)
            return true
        } catch {
            return false
        }
    }

    private func writeAtomic(_ data: Data, to target: URL) -> Bool {
        guard ensureRoot() else { return false }
        let temporary = root.appendingPathComponent(target.lastPathComponent + ".tmp")
        do {
            try data.write(to: temporary, options: .withoutOverwriting)
            let handle = try FileHandle(forWritingTo: temporary)
            try handle.synchronize()
            try handle.close()
            if replaceFile(temporary, target) { return true }
            try? FileManager.default.removeItem(at: temporary)
            return false
        } catch {
            try? FileManager.default.removeItem(at: temporary)
            return false
        }
    }

    private func replaceFile(_ temporary: URL, _ target: URL) -> Bool {
        let result = temporary.withUnsafeFileSystemRepresentation { source in
            target.withUnsafeFileSystemRepresentation { destination in
                guard let source, let destination else { return false }
                return rename(source, destination) == 0
            }
        }
        if result { return true }
        // A failed replacement must leave the last committed file intact.
        if FileManager.default.fileExists(atPath: target.path) {
            try? FileManager.default.removeItem(at: target)
            let retry = temporary.withUnsafeFileSystemRepresentation { source in
                target.withUnsafeFileSystemRepresentation { destination in
                    guard let source, let destination else { return false }
                    return rename(source, destination) == 0
                }
            }
            if retry { return true }
        }
        try? FileManager.default.removeItem(at: temporary)
        return false
    }

    static func jsonString(_ value: Any) -> String {
        guard JSONSerialization.isValidJSONObject(value),
              let data = try? JSONSerialization.data(withJSONObject: value),
              let text = String(data: data, encoding: .utf8) else { return "[]" }
        return text
    }
}
