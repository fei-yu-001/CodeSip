import UIKit

final class UiBridge {
    private let page: PageState
    var apply: ((Bool, UIColor) -> Void)?

    init(page: PageState) {
        self.page = page
    }

    func setTheme(_ theme: String) -> Bool {
        guard page.trustedApp else { return false }
        let light: Bool
        let color: UIColor
        if theme == "warm-slate" {
            light = false
            color = UIColor(red: 0x14 / 255.0, green: 0x15 / 255.0, blue: 0x18 / 255.0, alpha: 1)
        } else if theme == "sepia-parchment" {
            light = true
            color = UIColor(red: 0xEF / 255.0, green: 0xE6 / 255.0, blue: 0xD5 / 255.0, alpha: 1)
        } else {
            light = true
            color = UIColor(red: 0xF8 / 255.0, green: 0xF6 / 255.0, blue: 0xF0 / 255.0, alpha: 1)
        }
        DispatchQueue.main.async { [weak self] in self?.apply?(light, color) }
        return true
    }
}
