import SwiftUI

struct SheetPicker: View {
    let reader: Reader
    let choose: (Song) -> Void
    @State private var query = ""
    @State private var choices: [Song]?
    @State private var notice: String?
    @State private var searching = false
    @State private var request: Task<Void,Never>?
    @FocusState private var typing: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField("Song title or artist", text: $query).focused($typing)
                    .submitLabel(.search).onSubmit { lookup() }
                Button("Search") { lookup() }.disabled(query.isEmpty || searching)
            }
            .padding(13).background(.white.opacity(0.08),in: .rect(cornerRadius: 14))
            let songs = choices ?? reader.options
            ScrollView {
                LazyVStack(alignment: .leading,spacing: 10) {
                    if searching { ProgressView("Checking titles…").frame(maxWidth: .infinity) }
                    if let notice { Text(notice).foregroundStyle(.orange) }
                    if !searching && songs.isEmpty {
                        Text("No matching lyric sheet").font(.headline)
                        if let match = reader.matchInfo {
                            Text("Also checked \(match) via TuneCore.").foregroundStyle(.secondary)
                        }
                        ExternalLyrics(query: query)
                    }
                    if let video = reader.visit.video, let description = video.description, !description.isEmpty, songs.isEmpty {
                        Text("YouTube description").font(.headline)
                        Text("\(video.channel) · Read-only, without timing or study").font(.footnote).foregroundStyle(.secondary)
                        Text(verbatim: description).textSelection(.enabled).lineSpacing(5)
                    }
                    ForEach(songs) { song in
                        Button { choose(song) } label: {
                            TrackCell(visit: Visit(song:song),detail: clockText(song.duration)+(song.synced ? " · Timed" : " · Plain"))
                        }.buttonStyle(.plain)
                        Divider()
                    }
                }
            }.scrollDismissesKeyboard(.interactively)
        }
        .padding(.horizontal,18)
        .onAppear {
            query = reader.visit.song?.title ?? reader.visit.video?.title ?? ""
            if reader.visit.song?.synced == false { lookup(expand: true) }
        }
        .onDisappear { request?.cancel() }
    }

    private func lookup(expand: Bool = false) {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !searching, !text.isEmpty else { return }
        typing = false
        searching = true
        notice = nil
        request = Task {
            defer { searching = false }
            do {
                let songs: [Song]
                if expand, let video = reader.visit.video {
                    let detail: VideoDetail = try await reader.library.service.post("video",["videoId":video.id])
                    songs = try await reader.library.engine.match(detail.video, expandPlain:true).options
                } else {
                    songs = try await reader.library.engine.search(text, artists: [reader.visit.song?.artist].compactMap { $0 })
                }
                try Task.checkCancellation()
                choices = songs.sorted { $0.synced && !$1.synced }
                if expand && !songs.contains(where: \.synced) { notice = "No timed version found. Try a different title." }
            } catch { if !Task.isCancelled { notice = error.localizedDescription } }
        }
    }
}
