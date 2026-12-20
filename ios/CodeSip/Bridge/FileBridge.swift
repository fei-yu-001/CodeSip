import Foundation

final class FileBridge {
    private let inbox: FileInbox
    private let page: PageState
    private let reader: Bool
    var onOpenLibrary: (() -> Void)?
    var onClose: (() -> Void)?

    init(inbox: FileInbox, page: PageState, reader: Bool) {
        self.inbox = inbox
        self.page = page
        self.reader = reader
    }

    private var allowed: Bool {
        // One surface class at a time: the external-file reader and the full app
        // never exchange a capability through a cross-class frame.
        reader ? page.trustedLocal : page.trustedApp
    }

    func version() -> Int {
        allowed ? 1 : 0
    }

    func events() -> Bool {
        allowed
    }

    func snapshot() -> String {
        reader && allowed ? inbox.snapshot() : "{}"
    }

    func read(_ id: String, offset: Int) -> String {
        allowed ? inbox.read(id, offset: offset, cloud: !reader) : ""
    }

    func pendingImport() -> String {
        !reader && allowed ? inbox.pendingImport() : ""
    }

    func acknowledgeImport(_ id: String) -> Bool {
        !reader && allowed && inbox.acknowledge(id)
    }

    func openLibrary(_ id: String) -> Bool {
        if !reader || !allowed || !inbox.openLibrary(id) { return false }
        onOpenLibrary?()
        return true
    }

    func share(_ id: String) -> Bool {
        reader && allowed && inbox.share(id)
    }

    func shareStatus() -> String {
        allowed ? inbox.shareStatus() : ""
    }

    func shareTextBegin(_ name: String, total: Int) -> Bool {
        !reader && allowed && inbox.shareTextBegin(name, total: total)
    }

    func shareTextChunk(offset: Int, encoded: String) -> Bool {
        !reader && allowed && inbox.shareTextChunk(offset: offset, encoded: encoded)
    }

    func shareTextEnd() -> Bool {
        !reader && allowed && inbox.shareTextEnd()
    }

    func saveTextBegin(_ name: String, total: Int) -> Bool {
        allowed && inbox.saveTextBegin(name, total: total)
    }

    func saveTextChunk(offset: Int, encoded: String) -> Bool {
        allowed && inbox.saveTextChunk(offset: offset, encoded: encoded)
    }

    func saveTextEnd() -> Bool {
        allowed && inbox.saveTextEnd()
    }

    func close() -> Bool {
        if !reader || !allowed { return false }
        onClose?()
        return true
    }
}
