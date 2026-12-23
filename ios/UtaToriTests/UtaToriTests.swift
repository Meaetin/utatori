import XCTest
@testable import UtaTori

final class UtaToriTests: XCTestCase {
    @MainActor func testPlayerLinksRespectDestinationAndOnlySelectYouTubeVideos() throws {
        let playback = Playback()
        var opened = [URL]()
        let artist = try XCTUnwrap(URL(string: "https://www.youtube.com/@artist"))
        let other = try XCTUnwrap(URL(string: "https://example.com/watch?v=IPb5y4bos7Q"))
        let card = try XCTUnwrap(URL(string: "https://www.youtube.com/watch?v=goCvO7uJhu8&feature=endscreen"))
        for url in [artist, other] {
            playback.openPlayerLink(url) { opened.append($0) }
            XCTAssertNil(playback.linkedVideoID)
        }
        playback.openPlayerLink(card) { opened.append($0) }
        XCTAssertEqual(playback.linkedVideoID, "goCvO7uJhu8")
        XCTAssertEqual(opened, [artist, other, card])
    }

    @MainActor func testRecommendationReplacesLyricsEvenWhenPreviousRequestFinishesLast() async throws {
        let previous = Song(id: 1, title: "Moon", artist: "Singer", album: "", duration: 100, synced: true,
                            lines: [Lyric(text: "月", time: 2)])
        let next = Song(id: 2, title: "Stars", artist: "Singer", album: "", duration: 110, synced: true,
                        lines: [Lyric(text: "星", time: 6)])
        let recommendation = Video(videoId: "IPb5y4bos7Q", title: next.title, channel: next.artist, duration: next.duration)
        let previousStarted = expectation(description: "Previous lyric request started")
        var delayed: RecommendationProtocol?
        RecommendationProtocol.respond = { stub in
            let url = try XCTUnwrap(stub.request.url)
            switch (url.path, url.query) {
            case ("/api/song", "id=1"):
                delayed = stub
                previousStarted.fulfill()
            case ("/api/video", _): try stub.reply(["video": recommendation])
            case ("/api/search", _): try stub.reply(["results": [next.summary]])
            case ("/api/song", "id=2"): try stub.reply(next)
            default: throw URLError(.unsupportedURL)
            }
        }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [RecommendationProtocol.self]
        let session = URLSession(configuration: config)
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(suite)
        defer {
            RecommendationProtocol.respond = nil
            session.invalidateAndCancel()
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: file)
        }
        let library = Library(service: Service(session: session), defaults: defaults, lessons: LessonCache(file: file))
        library.saveTranslations(next.id, ["星"], [Translation(english: "star", parts: [Part(text: "星")])])
        let oldVideo = Video(videoId: "_at-zfqPOqM", title: previous.title, channel: previous.artist)
        let reader = Reader(library: library, start: Visit(video: oldVideo, song: previous, offset: 3))
        reader.options = [previous.summary]
        reader.translations = [Translation(english: "moon", parts: [Part(text: "月")])]
        let oldLoad = Task { await reader.load() }
        await fulfillment(of: [previousStarted], timeout: 5)
        let oldResponse = try XCTUnwrap(delayed)

        reader.replace(Visit(video: Video(videoId: recommendation.id, title: "YouTube", channel: "")))
        XCTAssertTrue(reader.lines.isEmpty)
        XCTAssertTrue(reader.options.isEmpty)
        XCTAssertTrue(reader.translations.isEmpty)
        XCTAssertEqual(reader.visit.offset, 0)
        await reader.load()
        XCTAssertEqual(reader.visit.song, next)
        try oldResponse.reply(previous)
        await oldLoad.value

        XCTAssertNil(reader.issue)
        XCTAssertNil(reader.loading)
        XCTAssertEqual(reader.visit.video, recommendation)
        XCTAssertEqual(reader.lines, next.lines)
        XCTAssertEqual(reader.translations.compactMap { $0?.english }, ["star"])
        XCTAssertEqual(reader.units.first?.map(\.text), ["星"])
        XCTAssertEqual(library.recent, [Visit(video: recommendation, song: next.summary)])
    }

    func testSharedVideoLink() {
        XCTAssertEqual(Playback.videoID(from: "https://youtu.be/IPb5y4bos7Q?si=abc"), "IPb5y4bos7Q")
        XCTAssertNil(Playback.videoID(from: "https://example.com/watch?v=IPb5y4bos7Q"))
        XCTAssertNil(Playback.videoID(from: "https://youtube.com/watch?v=IPb5y4bos7Q&v=_at-zfqPOqM"))
    }

    @MainActor func testLanguageResources() async throws {
        let engine = LanguageEngine(service: Service())
        let rows = try await engine.analyze(["私は酔った", "今でも", "今でも"],
                                            translations: [nil, nil, nil], corrections: [[:], ["0":"こん"], [:]])
        XCTAssertEqual(rows.first?.map(\.text), ["私", "は", "酔った"])
        XCTAssertEqual(rows[1].first?.reading, "こん")
        XCTAssertEqual(rows[2].first?.reading, "いま")
        let verb = try XCTUnwrap(rows.first?.last)
        let entries = try await engine.dictionary(verb)
        XCTAssertTrue(entries.contains { $0.spelling == "酔う" })
    }

    @MainActor func testLibraryAndReader() async throws {
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let library = Library(service: Service(), defaults: defaults)
        let song = Song(id: 7, title: "Test", artist: "Artist", album: "", duration: 100, synced: true,
                        lines: [Lyric(text: "月", time: 4), Lyric(text: "星", time: 10)])
        let video = Video(videoId: "IPb5y4bos7Q", title: "Video", channel: "Channel", description: "Description")
        let visit = Visit(video: video, song: song)
        let reader = Reader(library: library, start: visit)
        XCTAssertNil(reader.active(at: 3))
        XCTAssertEqual(reader.active(at: 10), 1)
        XCTAssertEqual(reader.active(at: 6), 0)
        library.toggle(visit)
        reader.adjust(-2)
        library.saveTranslations(7, ["月"], [Translation(english: "moon", parts: [Part(text:"月")])])
        let restored = Library(service: Service(), defaults: defaults)
        XCTAssertEqual(restored.recent.first?.video?.id, video.id)
        XCTAssertNil(restored.recent.first?.video?.description)
        XCTAssertEqual(restored.saved(video.id)?.offset, -2)
        XCTAssertEqual(restored.cached(7, ["月"]).first??.english, "moon")
        XCTAssertNil(restored.cached(7, ["星"])[0])
        reader.replace(Visit(video: Video(videoId: "_at-zfqPOqM", title: "Next", channel: "")))
        XCTAssertTrue(reader.lines.isEmpty)
        XCTAssertNil(reader.active(at: 10))
    }
}

private final class RecommendationProtocol: URLProtocol {
    @MainActor static var respond: ((RecommendationProtocol) throws -> Void)?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        Task { @MainActor in
            do {
                guard let respond = Self.respond else { throw URLError(.cancelled) }
                try respond(self)
            } catch { client?.urlProtocol(self, didFailWithError: error) }
        }
    }

    func reply(_ payload: some Encodable) throws {
        let body = try JSONEncoder().encode(payload)
        let url = try XCTUnwrap(request.url)
        let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }
}
