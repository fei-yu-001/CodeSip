import Foundation
import WebKit

final class PageState {
    let origin: String
    private weak var webView: WKWebView?
    private(set) var url: String = ""

    init(origin: String, webView: WKWebView? = nil) {
        self.origin = origin
        self.webView = webView
    }

    func attach(_ webView: WKWebView) {
        self.webView = webView
    }

    func set(_ value: String?) {
        url = value ?? ""
    }

    var trustedApp: Bool {
        AssetPolicy.trustedApp(url, origin: origin)
    }

    var trustedLocal: Bool {
        AssetPolicy.trustedLocal(url, origin: origin)
    }

    var trusted: Bool {
        trustedApp || trustedLocal
    }

    func dispatch(_ script: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.trusted, let webView = self.webView else { return }
            webView.evaluateJavaScript(script, completionHandler: nil)
        }
    }

    func notifyFilesChanged() {
        dispatch("window.dispatchEvent(new Event('codesip:files-changed'))")
    }

    func notifyActivity(_ active: Bool) {
        dispatch("window.__codesipActive=\(active ? "true" : "false");"
            + "window.dispatchEvent(new Event('codesip:activity'))")
    }
}
