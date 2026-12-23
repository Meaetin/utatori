import Foundation

struct Video: Codable, Identifiable, Hashable {
    let videoId: String
    let title: String
    let channel: String
    var duration: Double? = nil
    var description: String? = nil
    var thumbnail: String? = nil
    var id: String { videoId }
}

struct Song: Codable, Identifiable, Hashable {
    let id: Int
    let title: String
    let artist: String
    let album: String
    let duration: Double
    let synced: Bool
    var lines: [Lyric]? = nil

    var summary: Song {
        var copy = self
        copy.lines = nil
        return copy
    }
}

struct Lyric: Codable, Hashable {
    let text: String
    let time: Double?
}

struct Matches: Codable {
    var song: Song?
    var options: [Song]
    var releaseTitle: String?
}

struct Part: Codable, Hashable {
    let text: String
    var reading: String? = nil
}

struct UnitGroup: Codable, Hashable, Identifiable {
    let text: String
    let start: Int
    let parts: [Part]
    var lemma: String? = nil
    var pos: String? = nil
    var reading: String? = nil
    var corrected: Bool? = nil
    var id: Int { start }
    var isWord: Bool { text.rangeOfCharacter(from: .alphanumerics) != nil }
}

struct Definition: Codable, Hashable {
    let reading: String
    let meaning: String
    var spelling: String? = nil
}

struct Translation: Codable, Hashable {
    let english: String
    let parts: [Part]
}

struct VideoPage: Decodable { let videos: [Video]; let nextPageToken: String? }
struct VideoDetail: Decodable { let video: Video }
struct Results: Decodable { let results: [Song] }

func clockText(_ seconds: Double) -> String {
    let value = Int(max(0, seconds))
    return String(format: "%d:%02d", value / 60, value % 60)
}
