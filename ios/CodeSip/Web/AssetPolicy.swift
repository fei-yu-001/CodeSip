import Foundation

enum AssetPolicy {
    static let localReader = "local-reader.html"
    static let chunk = 48 * 1024
    static let textLimit = 2 * 1024 * 1024
    static let zipLimit = 24 * 1024 * 1024

    private static func safeName(_ name: String) -> Bool {
        name.fullMatch("[a-zA-Z0-9_][a-zA-Z0-9_.-]*")
    }

    static func appPath(_ path: String) -> Bool {
        if path == "index.html" || path == "licenses/pi.txt" || path == "widget-sandbox.html" {
            return true
        }
        if path == "icon.svg" || path == "icon.png" || path == "favicon.ico"
            || path == "manifest.webmanifest" || path == "startup.css"
            || path == "codesip-obsidian.zip" {
            return true
        }
        if path.hasPrefix("assets/") {
            return safeName(String(path.dropFirst("assets/".count)))
        }
        if path.hasPrefix("art/") {
            return safeName(String(path.dropFirst("art/".count)))
        }
        return false
    }

    static func isText(_ path: String) -> Bool {
        let lower = path.lowercased()
        return lower.hasSuffix(".html") || lower.hasSuffix(".js") || lower.hasSuffix(".css")
            || lower.hasSuffix(".svg") || lower.hasSuffix(".txt") || lower.hasSuffix(".json")
            || lower.hasSuffix(".webmanifest")
    }

    static func mime(_ path: String) -> String {
        let lower = path.lowercased()
        if lower.hasSuffix(".html") { return "text/html" }
        if lower.hasSuffix(".js") { return "text/javascript" }
        if lower.hasSuffix(".css") { return "text/css" }
        if lower.hasSuffix(".svg") { return "image/svg+xml" }
        if lower.hasSuffix(".webp") { return "image/webp" }
        if lower.hasSuffix(".png") { return "image/png" }
        if lower.hasSuffix(".txt") { return "text/plain" }
        if lower.hasSuffix(".jpg") || lower.hasSuffix(".jpeg") { return "image/jpeg" }
        if lower.hasSuffix(".ico") { return "image/x-icon" }
        if lower.hasSuffix(".json") || lower.hasSuffix(".webmanifest") {
            return "application/manifest+json"
        }
        if lower.hasSuffix(".zip") { return "application/zip" }
        if lower.hasSuffix(".woff2") { return "font/woff2" }
        if lower.hasSuffix(".woff") { return "font/woff" }
        if lower.hasSuffix(".ttf") { return "font/ttf" }
        return "application/octet-stream"
    }

    static func contentType(_ path: String) -> String {
        let base = mime(path)
        guard isText(path) else { return base }
        return base + "; charset=utf-8"
    }

    static var appCsp: String {
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            + "img-src 'self' data: blob: https:; font-src 'self' data:; media-src 'self' blob: https:; "
            + "connect-src 'self' https: http://localhost:* http://127.0.0.1:*; worker-src 'self' blob:; "
            + "object-src 'none'; base-uri 'self'; frame-src 'self'; frame-ancestors 'none'"
    }

    static var localReaderCsp: String {
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; "
            + "img-src 'none'; connect-src 'none'; worker-src 'self'; object-src 'none'; base-uri 'none'; "
            + "form-action 'none'; frame-ancestors 'none'"
    }

    static var sandboxCsp: String {
        "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; "
            + "base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
    }

    static func trustedApp(_ url: String?, origin: String) -> Bool {
        guard let url else { return false }
        return url == origin || url == origin + "/" || url.hasPrefix(origin + "/#")
            || url == origin + "/index.html" || url.hasPrefix(origin + "/index.html#")
    }

    static func trustedLocal(_ url: String?, origin: String) -> Bool {
        url == origin + "/" + localReader
    }

    static func validName(_ name: String?) -> Bool {
        guard let name, !name.isEmpty, name.count <= 180, !name.hasPrefix(".") else { return false }
        if name.hasSuffix(".") || name.hasSuffix(" ") { return false }
        for scalar in name.unicodeScalars {
            let value = scalar.value
            if value < 0x20 || value == 0x7f || value == 0x5c || value == 0x2f || value == 0x3a
                || value == 0x3c || value == 0x3e || value == 0x22 || value == 0x7c
                || value == 0x3f || value == 0x2a
                || (value >= 0x202a && value <= 0x202e)
                || (value >= 0x2066 && value <= 0x2069) {
                return false
            }
        }
        return name.fullMatch("(?i).*\\.(md|mdown|markdown|markdn|txt|log|csv|json|jsonc|yaml|yml|toml|xml|html|"
            + "css|scss|js|jsx|ts|tsx|mjs|cjs|py|rs|go|java|kt|c|h|cpp|hpp|cs|swift|sql|sh|ets|zip)")
    }

    static func fileLimit(_ name: String) -> Int {
        name.lowercased().hasSuffix(".zip") ? zipLimit : textLimit
    }

    static func shareMime(_ name: String) -> String {
        let lower = name.lowercased()
        if lower.hasSuffix(".zip") { return "application/zip" }
        if lower.hasSuffix(".md") || lower.hasSuffix(".mdown") || lower.hasSuffix(".markdown")
            || lower.hasSuffix(".markdn") {
            return "text/markdown"
        }
        return "text/plain"
    }

    static func decodePath(_ value: String) -> String? {
        value.replacingOccurrences(of: "+", with: "%2B").removingPercentEncoding
    }
}

extension String {
    func fullMatch(_ pattern: String) -> Bool {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return false }
        let range = NSRange(location: 0, length: (self as NSString).length)
        guard let match = regex.firstMatch(in: self, options: [], range: range) else { return false }
        return match.range == range
    }
}
