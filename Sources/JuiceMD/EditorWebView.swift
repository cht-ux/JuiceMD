import AppKit
import JuiceMDCore
import Foundation
import UniformTypeIdentifiers
import WebKit

// Serves local images & relative document assets cleanly inside WKWebView
final class LocalAssetSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "juicemd-local"

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let reqURL = urlSchemeTask.request.url,
              let comps = URLComponents(url: reqURL, resolvingAgainstBaseURL: false) else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }

        let src = comps.queryItems?.first(where: { $0.name == "src" })?.value ?? ""
        let base = comps.queryItems?.first(where: { $0.name == "base" })?.value ?? ""

        guard let fileURL = DocumentModel.resolveLocalAssetURL(src: src, baseDir: base),
              let data = try? Data(contentsOf: fileURL) else {
            urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
            return
        }

        let mimeType = UTType(filenameExtension: fileURL.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        let response = URLResponse(
            url: reqURL,
            mimeType: mimeType,
            expectedContentLength: data.count,
            textEncodingName: nil
        )
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}

// Weak proxy avoids WKUserContentController retain cycle
final class WeakScriptMessageProxy: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?

    init(_ target: WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

// Custom WKWebView supporting native macOS Finder drag-and-drop
final class JuiceWebView: WKWebView {
    var onDropURLs: (([URL]) -> Void)?

    override init(frame: CGRect, configuration: WKWebViewConfiguration) {
        super.init(frame: frame, configuration: configuration)
        registerForDraggedTypes([.fileURL])
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) not implemented")
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        if hasFileURLs(sender) {
            return .copy
        }
        return super.draggingEntered(sender)
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        if hasFileURLs(sender) {
            return .copy
        }
        return super.draggingUpdated(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let urls = extractFileURLs(sender)
        if !urls.isEmpty {
            onDropURLs?(urls)
            return true
        }
        return super.performDragOperation(sender)
    }

    private func hasFileURLs(_ sender: NSDraggingInfo) -> Bool {
        return !extractFileURLs(sender).isEmpty
    }

    private func extractFileURLs(_ sender: NSDraggingInfo) -> [URL] {
        guard let objects = sender.draggingPasteboard.readObjects(
            forClasses: [NSURL.self],
            options: [.urlReadingFileURLsOnly: true]
        ) as? [URL] else {
            return []
        }
        return objects
    }
}

enum ResourceLocator {
    static func webResourcesDirectory() -> URL? {
        // 1. Inside JuiceMD.app/Contents/Resources/WebResources
        if let appRes = Bundle.main.resourceURL?.appendingPathComponent("WebResources"),
           FileManager.default.fileExists(atPath: appRes.appendingPathComponent("editor.html").path) {
            return appRes
        }
        // 2. Inside SwiftPM Bundle.module
        if let modURL = Bundle.module.url(forResource: "editor", withExtension: "html", subdirectory: "Resources") {
            return modURL.deletingLastPathComponent()
        }
        if let modURL = Bundle.module.url(forResource: "editor", withExtension: "html") {
            return modURL.deletingLastPathComponent()
        }
        // 3. Development fallback relative to current working directory
        let cwd = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
            .appendingPathComponent("Sources/JuiceMD/Resources")
        if FileManager.default.fileExists(atPath: cwd.appendingPathComponent("editor.html").path) {
            return cwd
        }
        return nil
    }

    static func sampleWelcomeFile() -> URL? {
        if let appRes = Bundle.main.resourceURL?.appendingPathComponent("Samples/Welcome-to-JuiceMD.md"),
           FileManager.default.fileExists(atPath: appRes.path) {
            return appRes
        }
        let cwd = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
            .appendingPathComponent("Samples/Welcome-to-JuiceMD.md")
        if FileManager.default.fileExists(atPath: cwd.path) {
            return cwd
        }
        return nil
    }
}
