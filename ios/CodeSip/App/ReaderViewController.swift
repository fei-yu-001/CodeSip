import UIKit

// Isolated read-only preview for files opened from other apps. The page has no
// network and no app storage bridge; only the inbox bridge is bound.
final class ReaderViewController: UIViewController {
    private let inbox: FileInbox
    private let page: PageState
    private let surface: WebSurface
    private let pendingFile: URL?
    private var opened = false
    private let paper = UIColor(red: 0xF3 / 255.0, green: 0xF2 / 255.0, blue: 0xED / 255.0,
                               alpha: 1)
    var onOpenLibrary: (() -> Void)?
    var onClose: (() -> Void)?

    init(inbox: FileInbox, origin: String, bridgeSource: String, file: URL?) {
        self.inbox = inbox
        self.pendingFile = file
        let page = PageState(origin: origin)
        let files = FileBridge(inbox: inbox, page: page, reader: true)
        let router = BridgeRouter(page: page, files: files)
        self.page = page
        self.surface = WebSurface(origin: origin, allowNetwork: false, page: page, router: router,
                                  bridgeSource: bridgeSource)
        super.init(nibName: nil, bundle: nil)
        files.onOpenLibrary = { [weak self] in self?.openLibrary() }
        files.onClose = { [weak self] in self?.onClose?() }
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = paper
        let webView = surface.webView
        webView.frame = view.bounds
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.isOpaque = false
        webView.backgroundColor = paper
        webView.scrollView.backgroundColor = paper
        view.addSubview(webView)
        surface.presenter = self
        inbox.attachReader(page)
        if let pendingFile { inbox.receive(url: pendingFile) }
        surface.load(AssetPolicy.localReader)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        inbox.attachHost(self)
        surface.setActive(true)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        surface.setActive(false)
        inbox.detachHost(self)
    }

    deinit {
        inbox.detachReader(page)
    }

    func setActive(_ active: Bool) {
        surface.setActive(active)
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        .darkContent
    }

    private func openLibrary() {
        if opened { return }
        opened = true
        onOpenLibrary?()
    }
}
