import Foundation
import WebKit

/// Executes only bundled language tools, isolated from the YouTube player and its cookies.
@MainActor
final class LanguageEngine {
    private let webView: WKWebView
    // The local empty page has its own data store. DecompressionStream requires the page world.
    private let world = WKContentWorld.page
    private let resources: Bundle
    private var runtime: String?

    init(service: Service, resources: Bundle = .main) {
        self.resources = resources
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addScriptMessageHandler(
            LanguageResources(service: service, resources: resources), contentWorld: world, name: "language"
        )
        webView = WKWebView(frame: .zero, configuration: config)
    }

    func match(_ video: Video, expandPlain: Bool = false) async throws -> Matches {
        struct Input: Encodable { let video: Video; let expandPlain: Bool }
        return try await call("match", Input(video: video, expandPlain: expandPlain))
    }

    func search(_ q: String, artists: [String] = []) async throws -> [Song] {
        struct Input: Encodable { let query: String; let artists: [String] }
        return try await call("search", Input(query: q, artists: artists))
    }

    func analyze(_ lines: [String], translations: [Translation?], corrections: [[String: String]]) async throws -> [[UnitGroup]] {
        struct Input: Encodable {
            let lines: [String]
            let translations: [Translation?]
            let corrections: [[String: String]]
        }
        return try await call("analyze", Input(lines: lines, translations: translations, corrections: corrections))
    }

    func dictionary(_ unit: UnitGroup) async throws -> [Definition] {
        try await call("dictionary", unit)
    }

    private func call<Input: Encodable, Output: Decodable>(_ method: String, _ value: Input) async throws -> Output {
        try Task.checkCancellation()
        if runtime == nil {
            guard let url = resources.url(forResource: "LanguageRuntime", withExtension: "txt") else {
                throw CocoaError(.fileNoSuchFile)
            }
            runtime = try String(contentsOf: url, encoding: .utf8)
        }
        // Reinitialize automatically if iOS reclaims the isolated content process.
        let script = """
        if (!globalThis.engine) {
            \(runtime ?? "")
            globalThis.engine = UtaToriLanguage;
        }
        return JSON.stringify(await globalThis.engine[method](JSON.parse(input)))
        """
        let input = String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
        let output = try await webView.callAsyncJavaScript(script, arguments: ["method": method, "input": input],
                                                          in: nil, contentWorld: world)
        try Task.checkCancellation()
        guard let json = output as? String else { throw CocoaError(.coderReadCorrupt) }
        return try JSONDecoder().decode(Output.self, from: Data(json.utf8))
    }
}

@MainActor
private final class LanguageResources: NSObject, WKScriptMessageHandlerWithReply {
    let service: Service
    let resources: Bundle

    init(service: Service, resources: Bundle) {
        self.service = service
        self.resources = resources
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let body = message.body as? [String: Any] else {
            return replyHandler(nil, "Invalid language request.")
        }
        Task {
            do {
                if body["morphology"] as? Bool == true {
                    let url = try localFile("ipadic", "bin", "morph")
                    replyHandler(try Data(contentsOf: url, options: .mappedIfSafe).base64EncodedString(), nil)
                } else if let path = body["dictionary"] as? String,
                          path.range(of: #"^/dict/(?:variants|related|[0-9]{1,2})\.json$"#, options: .regularExpression) != nil {
                    let name = String(path.dropFirst(6).dropLast(5))
                    let url = try localFile(name, "json", "dict")
                    replyHandler(try String(contentsOf: url, encoding: .utf8), nil)
                } else if let path = body["path"] as? String, let query = body["query"] as? [String: String] {
                    replyHandler(["json": try await catalog(path, query)], nil)
                } else {
                    replyHandler(nil, "Unknown language request.")
                }
            } catch let error as ServiceError {
                replyHandler(["status": error.status, "error": error.message], nil)
            } catch {
                replyHandler(nil, error.localizedDescription)
            }
        }
    }

    private func localFile(_ name: String, _ ext: String, _ directory: String) throws -> URL {
        guard let url = resources.url(forResource: name, withExtension: ext, subdirectory: directory) else {
            throw CocoaError(.fileNoSuchFile)
        }
        return url
    }

    private func catalog(_ path: String, _ query: [String: String]) async throws -> String {
        struct Songs: Codable { let results: [Song] }
        struct Aliases: Codable { let aliases: [String] }
        struct Titles: Codable { let titles: [String] }
        struct Release: Codable { let titles: [[String: String]] }
        func page<T: Codable>(_ type: T.Type) async throws -> String {
            let value: T = try await service.get(path, query)
            return String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
        }
        switch path {
        case "search", "match": return try await page(Songs.self)
        case "aliases": return try await page(Aliases.self)
        case "titles": return try await page(Titles.self)
        case "tunecore": return try await page(Release.self)
        default: throw URLError(.unsupportedURL)
        }
    }
}
