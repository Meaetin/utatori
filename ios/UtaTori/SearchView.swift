import SwiftUI

struct ExternalLyrics: View {
    let query: String

    var body: some View {
        if !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            DisclosureGroup("Search outside UtaTori") {
                HStack(spacing: 22) {
                    result("PetitLyrics", site: "petitlyrics.com/lyrics/")
                    result("AWA", site: "s.awa.fm/track/")
                    Spacer()
                }.padding(.vertical, 12)
            }
            .font(.subheadline).padding(.vertical, 8)
        }
    }

    private func result(_ name: String, site: String) -> some View {
        let url = URL(string: "https://www.google.com/search")!
            .appending(queryItems: [URLQueryItem(name: "q", value: "site:" + site + " " + query)])
        return Link(destination: url) { Label(name, systemImage: "arrow.up.right.square") }
            .accessibilityLabel("Search " + name + " with Google")
    }
}

struct TrackCell: View {
    let visit: Visit
    var detail: String? = nil

    var body: some View {
        HStack(spacing: 13) {
            if let video = visit.video {
                AsyncImage(url: URL(string: video.thumbnail ?? "https://i.ytimg.com/vi/\(video.videoId)/mqdefault.jpg")) { image in
                    image.resizable().scaledToFill()
                } placeholder: {
                    ZStack { Color.white.opacity(0.06); Image(systemName: "play.rectangle") }
                }
                .frame(width: 96, height: 55).clipped().clipShape(.rect(cornerRadius: 9))
            } else {
                Image(systemName: "music.note").foregroundStyle(Color.lilac)
                    .frame(width: 44, height: 44).background(.white.opacity(0.07), in: .rect(cornerRadius: 10))
            }
            VStack(alignment: .leading, spacing: 5) {
                Text(visit.title).font(.headline).multilineTextAlignment(.leading).lineLimit(2)
                Text([visit.artist, detail].compactMap { $0 }.joined(separator: " · "))
                    .font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
        }
        .padding(.vertical, 10)
        .contentShape(Rectangle())
    }
}

struct SearchView<Idle: View>: View {
    let library: Library
    var videoOnly = false
    var initial = ""
    let select: (Visit) -> Void
    @ViewBuilder var idle: () -> Idle

    @State private var query = ""
    @State private var lyrics = false
    @State private var results = [Visit]()
    @State private var nextPage: String?
    @State private var status: String?
    @State private var missingLyrics = false
    @State private var searching = false
    @State private var searchTask: Task<Void, Never>?
    @FocusState private var typing: Bool

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField(lyrics ? "Song title or artist" : "Song, artist or YouTube link", text: $query)
                    .accessibilityIdentifier("query")
                    .autocorrectionDisabled().textInputAutocapitalization(.never)
                    .focused($typing).submitLabel(.search).onSubmit { search() }
                if !query.isEmpty {
                    Button { query = "" } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                    }.accessibilityLabel("Clear search")
                }
                Button { search() } label: {
                    Image(systemName: "arrow.right").font(.headline)
                        .frame(width: 40,height: 40).background(Color.lilac, in: .rect(cornerRadius: 12))
                        .foregroundStyle(Color.midnight)
                }.accessibilityLabel("Search")
            }
            .padding(.leading, 16).padding(6)
            .background(.white.opacity(0.07), in: .rect(cornerRadius: 17))
            .overlay(RoundedRectangle(cornerRadius: 17).stroke(.white.opacity(0.13)))
            HStack {
                Label(lyrics ? "LRCLIB" : "YouTube", systemImage: lyrics ? "music.note.list" : "play.rectangle.fill")
                    .foregroundStyle(.secondary)
                Spacer()
                if !videoOnly {
                    Button(lyrics ? "Search YouTube" : "Lyrics only") {
                        lyrics.toggle()
                        query = ""
                        reset()
                        typing = true
                    }
                }
            }.font(.subheadline.weight(.medium)).padding(.vertical, 13)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if query.isEmpty { idle() }
                    ForEach(results) { item in
                        Button { select(item) } label: {
                            TrackCell(visit: item, detail: item.song.map { clockText($0.duration) + ($0.synced ? " · Timed" : " · Plain") })
                        }.buttonStyle(.plain)
                        Divider()
                    }
                    if let status { Text(status).foregroundStyle(.secondary).padding(.vertical) }
                    if missingLyrics { ExternalLyrics(query: query) }
                    if searching { ProgressView().frame(maxWidth: .infinity).padding() }
                    else if let nextPage {
                        Button("Load more") { search(nextPage) }.buttonStyle(.bordered)
                            .frame(maxWidth: .infinity).padding()
                    }
                }
            }.scrollDismissesKeyboard(.interactively)
        }
        .onChange(of: query) { reset() }
        .onDisappear { searchTask?.cancel(); searching = false }
        .task {
            if !initial.isEmpty && query.isEmpty {
                query = initial
                typing = true
            }
        }
    }

    private func reset() {
        searchTask?.cancel()
        results = []
        nextPage = nil
        status = nil
        missingLyrics = false
        searching = false
    }

    private func search(_ page: String? = nil) {
        typing = false
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { query = ""; return }
        if page == nil { reset() }
        if !lyrics, text.contains("://") || text.contains("youtu.be/") || text.contains("youtube.com/") {
            guard let id = Playback.videoID(from: text) else { status = "Use a link to a single YouTube video."; return }
            select(Visit(video: Video(videoId: id, title: "YouTube", channel: "")))
            return
        }
        searching = true
        status = nil
        searchTask = Task {
            defer { if !Task.isCancelled { searching = false } }
            do {
                if lyrics {
                    let songs = try await library.engine.search(text)
                    try Task.checkCancellation()
                    results = songs.map { Visit(song: $0) }
                    missingLyrics = songs.isEmpty
                } else {
                    var body = ["q": text]
                    body["pageToken"] = page
                    let response: VideoPage = try await library.service.post("youtube", body)
                    try Task.checkCancellation()
                    var seen = Set(results.map(\.id))
                    results += response.videos.filter { seen.insert($0.id).inserted }.map { Visit(video: $0) }
                    nextPage = response.nextPageToken
                }
                if results.isEmpty { status = "No results. Try another title or artist." }
            } catch { if !Task.isCancelled { status = error.localizedDescription } }
        }
    }
}
