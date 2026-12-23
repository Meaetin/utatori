import Foundation
import Observation

struct Visit: Codable, Hashable, Identifiable {
    var video: Video?
    var song: Song?
    var offset: Double = 0

    var id: String { video?.id ?? "song-\(song?.id ?? 0)" }
    var title: String { song?.title ?? video?.title ?? "" }
    var artist: String { song?.artist ?? video?.channel ?? "" }
    var metadata: Visit {
        var visit = self
        visit.song = song?.summary
        visit.video?.description = nil
        return visit
    }
}

@MainActor @Observable
final class Library {
    let service: Service
    let engine: LanguageEngine
    let lessons: LessonCache
    private let defaults: UserDefaults
    private(set) var favourites: [Visit]
    private(set) var recent: [Visit]
    var readings: Bool { didSet { defaults.set(readings, forKey: "furigana") } }
    private var corrections: [String: String]
    private struct SavedLines: Codable {
        let original: [String]
        var translations: [Translation?]
    }

    init(service: Service, defaults: UserDefaults = .standard, lessons: LessonCache? = nil) {
        self.lessons = lessons ?? LessonCache()
        self.service = service
        engine = LanguageEngine(service: service)
        self.defaults = defaults
        readings = defaults.object(forKey: "furigana") as? Bool ?? true
        favourites = Self.read("favourites", from: defaults) ?? []
        recent = Self.read("recent", from: defaults) ?? []
        corrections = Self.read("corrections", from: defaults) ?? [:]
    }

    private static func read<T: Decodable>(_ key: String, from defaults: UserDefaults) -> T? {
        defaults.data(forKey: key).flatMap { try? JSONDecoder().decode(T.self, from: $0) }
    }

    private func store(_ value: some Encodable, _ key: String) {
        if let data = try? JSONEncoder().encode(value) { defaults.set(data, forKey: key) }
    }

    func saved(_ id: String) -> Visit? { favourites.first { $0.id == id } }

    func toggle(_ visit: Visit) {
        if saved(visit.id) == nil { favourites.insert(visit.metadata, at: 0) }
        else { favourites.removeAll { $0.id == visit.id } }
        store(favourites, "favourites")
    }

    func remember(_ visit: Visit) {
        let previous = recent
        recent.removeAll { $0.id == visit.id }
        recent.insert(visit.metadata, at: 0)
        recent = Array(recent.prefix(5))
        store(recent, "recent")
        for id in previous.compactMap({ $0.song?.id }) where !recent.contains(where: { $0.song?.id == id }) {
            defaults.removeObject(forKey: "translation-\(id)")
        }
        if let index = favourites.firstIndex(where: { $0.id == visit.id }), visit.song != nil {
            favourites[index] = visit.metadata
            store(favourites, "favourites")
        }
    }

    func clearHistory() {
        for id in recent.compactMap({ $0.song?.id }) { defaults.removeObject(forKey: "translation-\(id)") }
        recent = []
        defaults.removeObject(forKey: "recent")
        lessons.clear()
    }

    func cached(_ id: Int, _ texts: [String]) -> [Translation?] {
        if let saved: SavedLines = Self.read("translation-\(id)", from: defaults),
           saved.original == texts, saved.translations.count == texts.count { return saved.translations }
        return Array(repeating: nil, count: texts.count)
    }

    func saveTranslations(_ id: Int, _ texts: [String], _ translations: [Translation?]) {
        store(SavedLines(original: texts, translations: translations), "translation-\(id)")
    }

    private func correctionID(_ song: Int, _ line: Lyric, _ index: Int) -> String {
        "\(song):\(index):\(line.time ?? -1):\(line.text):"
    }

    func edits(_ song: Int, _ lines: [Lyric]) -> [[String:String]] {
        lines.enumerated().map { i,line in
            let prefix = correctionID(song,line,i)
            return corrections.reduce(into: [:]) { fields,item in
                if item.key.hasPrefix(prefix) { fields[String(item.key.dropFirst(prefix.count))] = item.value }
            }
        }
    }

    func correct(_ song: Int, _ line: Lyric, _ index: Int, _ start: Int, _ reading: String) {
        corrections[correctionID(song,line,index) + String(start)] = reading.isEmpty ? nil : reading
        store(corrections, "corrections")
    }

    func clearCorrections() { corrections = [:]; defaults.removeObject(forKey: "corrections") }
}
