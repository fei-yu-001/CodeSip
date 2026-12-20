import UIKit
import UniformTypeIdentifiers
import WebKit

// One packaged page surface: the main library app or the isolated file reader.
// Navigation stays on the loopback origin, prompts carry the bridge protocol,
// and file inputs open the system document picker.
final class WebSurface: NSObject, WKNavigationDelegate, WKUIDelegate, UIDocumentPickerDelegate {
    let webView: WKWebView
    let page: PageState
    private let allowNetwork: Bool
    private let router: BridgeRouter
    weak var presenter: UIViewController?
    private var pendingOpenPanel: (([URL]?) -> Void)?

    init(origin: String, allowNetwork: Bool, page: PageState, router: BridgeRouter,
         bridgeSource: String) {
        self.allowNetwork = allowNetwork
        self.page = page
        self.router = router
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = allowNetwork ? .default() : .nonPersistent()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        configuration.allowsInlineMediaPlayback = true
        let script = "window.__codesipShellOrigin = \(QiqiBridge.jsString(origin));\n" + bridgeSource
        configuration.userContentController.addUserScript(
            WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.allowsBackForwardNavigationGestures = false
        webView.allowsLinkPreview = false
        self.webView = webView
        super.init()
        webView.navigationDelegate = self
        webView.uiDelegate = self
        page.attach(webView)
    }

    func load(_ path: String) {
        guard let url = URL(string: page.origin + "/" + path) else { return }
        var request = URLRequest(url: url)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        webView.load(request)
    }

    func setActive(_ active: Bool) {
        page.notifyActivity(active)
    }

    private func trusted(_ url: String) -> Bool {
        allowNetwork
            ? AssetPolicy.trustedApp(url, origin: page.origin)
            : AssetPolicy.trustedLocal(url, origin: page.origin)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url?.absoluteString ?? ""
        guard let target = navigationAction.targetFrame else {
            decisionHandler(.cancel)
            return
        }
        if target.isMainFrame {
            guard trusted(url) else {
                decisionHandler(.cancel)
                return
            }
            page.set(url)
            decisionHandler(.allow)
            return
        }
        decisionHandler(url.hasPrefix(page.origin + "/") ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        page.set(webView.url?.absoluteString)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        if trusted(webView.url?.absoluteString ?? "") { return }
        page.set(nil)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    func webView(_ webView: WKWebView,
                 runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        guard frame.isMainFrame, let response = router.handle(prompt) else {
            completionHandler(nil)
            return
        }
        completionHandler(response)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        completionHandler()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        completionHandler(false)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures)
        -> WKWebView? {
        nil
    }

    @available(iOS 18.4, *)
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, page.trusted, pendingOpenPanel == nil, let presenter,
              presenter.presentedViewController == nil else {
            completionHandler(nil)
            return
        }
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.data], asCopy: true)
        picker.allowsMultipleSelection = parameters.allowsMultipleSelection
        picker.delegate = self
        pendingOpenPanel = completionHandler
        presenter.present(picker, animated: true)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController,
                        didPickDocumentsAt urls: [URL]) {
        guard let completion = pendingOpenPanel else { return }
        pendingOpenPanel = nil
        completion(urls.isEmpty ? nil : urls)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        guard let completion = pendingOpenPanel else { return }
        pendingOpenPanel = nil
        completion(nil)
    }
}
