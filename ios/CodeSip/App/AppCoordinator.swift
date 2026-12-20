import UIKit

final class AppCoordinator {
    private let window: UIWindow
    private let inbox = FileInbox()
    private let server: LocalAssetServer
    private let bridgeSource: String
    private weak var current: UIViewController?

    init(window: UIWindow) {
        self.window = window
        let root = AppPaths.assetRoot ?? URL(fileURLWithPath: "/nonexistent")
        self.server = LocalAssetServer(root: root)
        self.bridgeSource = AppPaths.bridgeSource ?? ""
    }

    func start(url: URL?) {
        guard !bridgeSource.isEmpty, server.start() else {
            showFailure()
            return
        }
        inbox.cleanup()
        if let url {
            showReader(file: url)
        } else {
            showLibrary()
        }
    }

    func open(_ url: URL) {
        if current is ReaderViewController {
            inbox.receive(url: url)
        } else {
            showReader(file: url)
        }
    }

    func setActive(_ value: Bool) {
        if let library = current as? LibraryViewController {
            library.setActive(value)
        } else if let reader = current as? ReaderViewController {
            reader.setActive(value)
        }
    }

    private func showLibrary() {
        let controller = LibraryViewController(inbox: inbox, origin: server.origin,
                                              bridgeSource: bridgeSource)
        swap(controller)
    }

    private func showReader(file: URL?) {
        let controller = ReaderViewController(inbox: inbox, origin: server.origin,
                                              bridgeSource: bridgeSource, file: file)
        controller.onOpenLibrary = { [weak self] in self?.showLibrary() }
        controller.onClose = { [weak self] in self?.showLibrary() }
        swap(controller)
    }

    private func swap(_ controller: UIViewController) {
        current = controller
        window.rootViewController = controller
    }

    private func showFailure() {
        let controller = UIViewController()
        controller.view.backgroundColor = UIColor(red: 0xF8 / 255.0, green: 0xF6 / 255.0,
                                                 blue: 0xF0 / 255.0, alpha: 1)
        let label = UILabel()
        label.translatesAutoresizingMaskIntoConstraints = false
        label.numberOfLines = 0
        label.textAlignment = .center
        label.textColor = UIColor(red: 0x33 / 255.0, green: 0x33 / 255.0, blue: 0x33 / 255.0,
                                  alpha: 1)
        label.font = UIFont.systemFont(ofSize: 15)
        label.text = "无法启动本机阅读器，请重新打开应用。"
        controller.view.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerYAnchor.constraint(equalTo: controller.view.centerYAnchor),
            label.leadingAnchor.constraint(equalTo: controller.view.leadingAnchor, constant: 24),
            label.trailingAnchor.constraint(equalTo: controller.view.trailingAnchor, constant: -24),
        ])
        swap(controller)
    }
}
