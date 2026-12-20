import Foundation
import UIKit

// Process-wide inbox shared by the reader and the local-reader preview.
// An externally opened file is staged in `current` for preview; handing it to
// the library moves it to `importing`, where the main reader reads it in chunks.
final class FileInbox {
    private static let shareCountLimit = 12
    private static let shareBytesLimit = 64 * 1024 * 1024
    private static let transferChunk = StorageBridge.transferChunk

    struct ReceivedFile {
        let id: String
        let name: String
        let bytes: Data

        var size: Int { bytes.count }

        var info: String {
            guard let data = try? JSONSerialization.data(withJSONObject: [
                "id": id, "name": name, "size": bytes.count,
            ] as [String: Any]), let text = String(data: data, encoding: .utf8) else { return "" }
            return text
        }
    }

    private enum InboxError: Error {
        case invalid
    }

    private let cacheRoot: URL
    private weak var appPage: PageState?
    private weak var readerPage: PageState?
    private weak var host: UIViewController?
    private var generation = 0
    private var error = ""
    private var loading = false
    private var current: ReceivedFile?
    private var importing: ReceivedFile?
    private var shareStatusValue = ""
    private var shareBusy = false
    private var outgoing = 0
    private var sharedBytes = 0
    private var shareTransfer: (name: String, total: Int, data: Data)?
    private var saveTransfer: (name: String, total: Int, data: Data)?

    init(cacheRoot: URL = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]) {
        self.cacheRoot = cacheRoot
    }

    func attachApp(_ page: PageState) {
        appPage = page
    }

    func detachApp(_ page: PageState) {
        if appPage === page { appPage = nil }
    }

    func attachReader(_ page: PageState) {
        readerPage = page
    }

    func detachReader(_ page: PageState) {
        if readerPage === page { readerPage = nil }
    }

    func attachHost(_ controller: UIViewController?) {
        host = controller
    }

    func detachHost(_ controller: UIViewController) {
        if host === controller { host = nil }
    }

    private func notifyChanged() {
        appPage?.notifyFilesChanged()
        readerPage?.notifyFilesChanged()
    }

    func receive(url: URL) {
        if !Thread.isMainThread {
            DispatchQueue.main.async { [weak self] in self?.receive(url: url) }
            return
        }
        generation += 1
        let started = generation
        loading = true
        error = ""
        current = nil
        importing = nil
        notifyChanged()
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let result: Result<ReceivedFile, Error>
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            do {
                let name = url.lastPathComponent.precomposedStringWithCanonicalMapping
                guard AssetPolicy.validName(name) else { throw InboxError.invalid }
                let limit = AssetPolicy.fileLimit(name)
                let handle = try FileHandle(forReadingFrom: url)
                defer { try? handle.close() }
                var data = Data()
                while true {
                    let chunk = try handle.read(upToCount: 65536) ?? Data()
                    if chunk.isEmpty { break }
                    data.append(chunk)
                    if data.count > limit { throw InboxError.invalid }
                }
                result = .success(ReceivedFile(id: UUID().uuidString, name: name, bytes: data))
            } catch {
                result = .failure(error)
            }
            DispatchQueue.main.async {
                guard let self, started == self.generation else { return }
                self.loading = false
                switch result {
                case .success(let file):
                    self.current = file
                case .failure:
                    self.error = "无法读取文件，请检查格式、大小和访问权限"
                }
                self.notifyChanged()
            }
        }
    }

    func snapshot() -> String {
        var payload: [String: Any] = ["error": error, "loading": loading]
        if let current {
            payload["file"] = ["id": current.id, "name": current.name,
                               "size": current.size] as [String: Any]
        }
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let text = String(data: data, encoding: .utf8) else { return "{}" }
        return text
    }

    func pendingImport() -> String {
        importing?.info ?? ""
    }

    func acknowledge(_ id: String) -> Bool {
        guard let importing, importing.id == id else { return false }
        self.importing = nil
        return true
    }

    func openLibrary(_ id: String) -> Bool {
        guard let current, current.id == id else { return false }
        importing = current
        self.current = nil
        notifyChanged()
        return true
    }

    func read(_ id: String, offset: Int, cloud: Bool) -> String {
        let file = cloud ? importing : current
        guard let file, file.id == id else { return "" }
        guard offset >= 0, offset < file.bytes.count, offset % AssetPolicy.chunk == 0 else {
            return ""
        }
        let length = min(AssetPolicy.chunk, file.bytes.count - offset)
        return file.bytes.subdata(in: offset..<(offset + length)).base64EncodedString()
    }

    func shareStatus() -> String {
        shareStatusValue
    }

    private func decodeBase64(_ encoded: String, limit: Int) -> Data? {
        guard encoded.utf16.count <= limit,
              encoded.utf16.count % 4 == 0,
              encoded.fullMatch("[A-Za-z0-9+/]*={0,2}") else { return nil }
        if encoded.isEmpty { return Data() }
        return Data(base64Encoded: encoded)
    }

    func share(_ id: String) -> Bool {
        guard let current, current.id == id else { return false }
        return startShare(current)
    }

    func shareTextBegin(_ name: String, total: Int) -> Bool {
        guard AssetPolicy.validName(name), !name.lowercased().hasSuffix(".zip") else {
            return false
        }
        guard total >= 0, total <= AssetPolicy.textLimit else { return false }
        shareTransfer = (name, total, Data(capacity: total))
        return true
    }

    func shareTextChunk(offset: Int, encoded: String) -> Bool {
        guard var transfer = shareTransfer, offset == transfer.data.count,
              let bytes = decodeBase64(encoded, limit: Self.transferChunk * 4 / 3),
              bytes.count <= Self.transferChunk,
              offset + bytes.count <= transfer.total else { return false }
        transfer.data.append(bytes)
        shareTransfer = transfer
        return true
    }

    func shareTextEnd() -> Bool {
        guard let transfer = shareTransfer else { return false }
        shareTransfer = nil
        guard transfer.data.count == transfer.total else { return false }
        return startShare(ReceivedFile(id: UUID().uuidString, name: transfer.name,
                                       bytes: transfer.data))
    }

    private func startShare(_ file: ReceivedFile) -> Bool {
        if shareBusy {
            return false
        }
        if outgoing >= Self.shareCountLimit
            || sharedBytes + file.bytes.count > Self.shareBytesLimit {
            return false
        }
        guard let host, host.viewIfLoaded?.window != nil, host.presentedViewController == nil else {
            shareStatusValue = "error"
            return false
        }
        shareBusy = true
        shareStatusValue = "opening"
        let directory = cacheRoot.appendingPathComponent("codesip-share", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        let target = directory.appendingPathComponent(file.name)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try file.bytes.write(to: target, options: .atomic)
        } catch {
            shareBusy = false
            shareStatusValue = "error"
            return false
        }
        let controller = UIActivityViewController(activityItems: [target], applicationActivities: nil)
        if let popover = controller.popoverPresentationController {
            popover.sourceView = host.view
            popover.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY,
                                        width: 1, height: 1)
            popover.permittedArrowDirections = []
        }
        controller.completionWithItemsHandler = { [weak self] _, _, _, _ in
            DispatchQueue.main.async {
                guard let self else { return }
                self.shareBusy = false
                self.shareStatusValue = "closed"
            }
        }
        outgoing += 1
        sharedBytes += file.bytes.count
        host.present(controller, animated: true) { [weak self] in
            self?.shareStatusValue = "shown"
        }
        return true
    }

    func saveTextBegin(_ name: String, total: Int) -> Bool {
        guard AssetPolicy.validName(name), !name.lowercased().hasSuffix(".zip") else {
            return false
        }
        guard total >= 0, total <= AssetPolicy.textLimit else { return false }
        saveTransfer = (name, total, Data(capacity: total))
        return true
    }

    func saveTextChunk(offset: Int, encoded: String) -> Bool {
        guard var transfer = saveTransfer, offset == transfer.data.count,
              let bytes = decodeBase64(encoded, limit: Self.transferChunk * 4 / 3),
              bytes.count <= Self.transferChunk,
              offset + bytes.count <= transfer.total else { return false }
        transfer.data.append(bytes)
        saveTransfer = transfer
        return true
    }

    func saveTextEnd() -> Bool {
        guard let transfer = saveTransfer else { return false }
        saveTransfer = nil
        guard transfer.data.count == transfer.total else { return false }
        return presentSave(name: transfer.name, bytes: transfer.data)
    }

    private func presentSave(name: String, bytes: Data) -> Bool {
        guard let host, host.viewIfLoaded?.window != nil, host.presentedViewController == nil else {
            return false
        }
        let directory = cacheRoot.appendingPathComponent("codesip-save", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        let target = directory.appendingPathComponent(name)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try bytes.write(to: target, options: .atomic)
        } catch {
            return false
        }
        let picker = UIDocumentPickerViewController(forExporting: [target], asCopy: true)
        host.present(picker, animated: true)
        return true
    }

    func cleanup() {
        let root = cacheRoot
        DispatchQueue.global(qos: .utility).async {
            let manager = FileManager.default
            let cutoff = Date().addingTimeInterval(-24 * 60 * 60)
            for folder in ["codesip-share", "codesip-save"] {
                let base = root.appendingPathComponent(folder, isDirectory: true)
                let directories = (try? manager.contentsOfDirectory(
                    at: base, includingPropertiesForKeys: [.contentModificationDateKey]
                )) ?? []
                for directory in directories {
                    guard directory.lastPathComponent.fullMatch("[a-fA-F0-9-]{36}") else {
                        continue
                    }
                    let modified = (try? directory.resourceValues(
                        forKeys: [.contentModificationDateKey]
                    ).contentModificationDate) ?? Date.distantPast
                    if modified < cutoff { try? manager.removeItem(at: directory) }
                }
            }
        }
    }
}
