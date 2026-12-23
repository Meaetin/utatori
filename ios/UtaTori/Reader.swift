import Foundation
import Observation

@MainActor @Observable
final class Reader {
    let library: Library
    var visit: Visit
    var options: [Song] = []
    var units: [[UnitGroup]] = []
    var translations: [Translation?] = []
    var loading: String?
    var issue: String?
    var translating = false
    var translationIssue: String?
    var matchInfo: String?
    var request = UUID()
    private var analysisRevision = 0

    var lines: [Lyric] { visit.song?.lines ?? [] }

    init(library: Library, start: Visit) {
        self.library = library
        self.visit = start
    }

    func replace(_ item: Visit) {
        request = UUID()
        analysisRevision += 1
        if item.video?.id != visit.video?.id { options = []; matchInfo = nil }
        visit = item
        units = []
        translations = []
        issue = nil
        translationIssue = nil
        translating = false
        loading = "Finding lyrics…"
    }

    func load() async {
        let generation = request
        do {
            loading = "Finding lyrics…"
            var song = visit.song
            if let id = visit.video?.id, song == nil {
                let detail: VideoDetail = try await library.service.post("video", ["videoId":id])
                guard request == generation else { return }
                visit.video = detail.video
                library.remember(visit)
                loading = "Matching the recording…"
                let matches = try await library.engine.match(detail.video)
                guard request == generation else { return }
                song = matches.song
                options = matches.options
                matchInfo = matches.releaseTitle
            }
            guard let id = song?.id else { loading = nil; return }
            let record: Song = try await library.service.get("song",["id":String(id)])
            guard request == generation else { return }
            guard record.id == id, let lines = record.lines, !lines.isEmpty else { throw URLError(.cannotParseResponse) }
            let texts = lines.map(\.text)
            translations = library.cached(id, texts)
            units = Array(repeating: [], count: lines.count)
            visit.song = record
            library.remember(visit)
            library.lessons.open(songID: id)
            loading = nil
            do { try await analyze(Array(lines.indices)) }
            catch { if request == generation && !Task.isCancelled { issue = "Couldn’t load the Japanese dictionary." } }
            guard generation == request, !Task.isCancelled else { return }
            await translate()
        } catch {
            if request == generation && !Task.isCancelled {
                issue = error.localizedDescription
                loading = nil
            }
        }
    }

    private func analyze(_ indices: [Int]) async throws {
        guard let id = visit.song?.id else { return }
        let revision = analysisRevision
        let edits = library.edits(id,lines)
        let groups = try await library.engine.analyze(indices.map { lines[$0].text },
            translations: indices.map { translations[$0] }, corrections: indices.map { edits[$0] })
        guard revision == analysisRevision, indices.count == groups.count else { return }
        for (i,row) in zip(indices,groups) { units[i] = row }
    }

    func correct(_ index: Int, _ start: Int, _ reading: String) {
        guard let id = visit.song?.id, lines.indices.contains(index) else { return }
        library.correct(id, lines[index], index, start, reading)
        analysisRevision += 1
        Task { try? await analyze([index]) }
    }

    private struct TranslationRequest: Encodable {
        let lines: [String]
        let before: String?
        let after: String?
    }
    private struct TranslationPage: Decodable { let lines: [Translation] }

    func translate() async {
        guard let id = visit.song?.id, !translating else { return }
        let generation = request
        let texts = lines.map(\.text)
        let eligible = texts.indices.filter { index in
            translations[index] == nil && texts[index].utf16.count <= 200 &&
            texts[index].rangeOfCharacter(from: .alphanumerics) != nil
        }
        guard !eligible.isEmpty, texts.contains(where: { $0.range(of: "[ぁ-ヿ一-龯]", options: .regularExpression) != nil }) else { return }
        translating = true
        translationIssue = nil
        defer { if generation == request { translating = false } }
        func neighbor(_ i: Int) -> String? {
            texts.indices.contains(i) && texts[i].utf16.count <= 200 ? texts[i] : nil
        }
        for start in stride(from: 0, to: eligible.count, by: 8) {
            guard generation == request && !Task.isCancelled else { return }
            let batch = Array(eligible.dropFirst(start).prefix(8))
            let payload = TranslationRequest(lines: batch.map { texts[$0] },
                before: neighbor(batch[0]-1), after: neighbor(batch[batch.count-1]+1))
            do {
                let result: TranslationPage = try await library.service.post("translate",payload)
                guard generation == request else { return }
                guard batch.count == result.lines.count,
                      zip(batch,result.lines).allSatisfy({ texts[$0.0] == $0.1.parts.map(\.text).joined() })
                else { throw URLError(.cannotParseResponse) }
                for (index,item) in zip(batch,result.lines) { translations[index] = item }
                library.saveTranslations(id, texts, translations)
                try await analyze(batch)
            } catch {
                if generation == request && !Task.isCancelled { translationIssue = error.localizedDescription }
                return
            }
        }
    }

    func adjust(_ seconds: Double) {
        visit.offset = seconds
        library.remember(visit)
    }

    func active(at seconds: Double) -> Int? {
        guard seconds >= 0, visit.song?.synced == true else { return nil }
        return lines.lastIndex { ($0.time ?? .infinity) <= seconds }
    }
}
