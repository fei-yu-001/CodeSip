import UIKit

final class LibraryViewController: UIViewController {
    private let inbox: FileInbox
    private let page: PageState
    private let surface: WebSurface
    private let qiqi: QiqiBridge
    private let lan: LanBridge
    private let ui: UiBridge
    private var statusStyle: UIStatusBarStyle = .darkContent
    private let paper = UIColor(red: 0xF8 / 255.0, green: 0xF6 / 255.0, blue: 0xF0 / 255.0,
                               alpha: 1)

    init(inbox: FileInbox, origin: String, bridgeSource: String) {
        self.inbox = inbox
        let page = PageState(origin: origin)
        let files = FileBridge(inbox: inbox, page: page, reader: false)
        let storage = StorageBridge(root: AppPaths.storageRoot, page: page)
        let qiqi = QiqiBridge(page: page)
        let lan = LanBridge(page: page)
        let ui = UiBridge(page: page)
        let router = BridgeRouter(page: page, files: files, storage: storage, qiqi: qiqi,
                                  lan: lan, ui: ui)
        self.page = page
        self.qiqi = qiqi
        self.lan = lan
        self.ui = ui
        self.surface = WebSurface(origin: origin, allowNetwork: true, page: page, router: router,
                                  bridgeSource: bridgeSource)
        super.init(nibName: nil, bundle: nil)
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
        ui.apply = { [weak self] light, color in self?.applyTheme(light: light, color: color) }
        inbox.attachApp(page)
        surface.load("index.html")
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
        inbox.detachApp(page)
        qiqi.shutdown()
        lan.shutdown()
    }

    func setActive(_ active: Bool) {
        surface.setActive(active)
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        statusStyle
    }

    private func applyTheme(light: Bool, color: UIColor) {
        view.backgroundColor = color
        surface.webView.backgroundColor = color
        surface.webView.scrollView.backgroundColor = color
        statusStyle = light ? .darkContent : .lightContent
        setNeedsStatusBarAppearanceUpdate()
    }
}
