import Foundation

enum AppPaths {
    static var assetRoot: URL? {
        Bundle.main.url(forResource: "app", withExtension: nil)
    }

    static var bridgeSource: String? {
        guard let url = Bundle.main.url(forResource: "native-bridge", withExtension: "js",
                                        subdirectory: "bridge") else { return nil }
        return try? String(contentsOf: url, encoding: .utf8)
    }

    static var storageRoot: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("userdata", isDirectory: true)
    }
}
