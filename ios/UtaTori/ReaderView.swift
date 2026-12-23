import SwiftUI

struct ReaderView: View {
    private enum Panel: Equatable {
        case lyrics, study(Int,Int?), sync, sheets, videos
    }

    @State private var reader: Reader
    @State private var playback = Playback()
    @State private var playerID: String?
    @State private var panel = Panel.lyrics
    @State private var following = true
    @State private var elapsed: Double = 0
    @State private var running = false
    @State private var retryTranslation: Task<Void,Never>?
    @Environment(\.scenePhase) private var scenePhase

    init(library: Library, start: Visit) {
        _reader = State(initialValue: Reader(library:library,start:start))
        _playerID = State(initialValue:start.video?.videoId)
    }

    private var library: Library { reader.library }
    private var visit: Visit { reader.visit }
    private var active: Int? { reader.active(at: playerID == nil ? elapsed : playback.position + visit.offset) }
    private var canJump: Bool { playerID == nil || playback.ready }

    var body: some View {
        VStack(spacing: 0) {
            if let playerID {
                YouTubePlayer(videoID: playerID,playback: playback)
                    .frame(height: 212)
                if let error = playback.error {
                    HStack {
                        Text(error).font(.footnote)
                        Spacer()
                        Button("Retry") { self.playerID = visit.video?.id; playback = Playback() }
                    }.padding(10)
                }
            }
            content
        }
        .frame(maxWidth: .infinity,maxHeight: .infinity,alignment: .top)
        .background {
            if let video = visit.video {
                AsyncImage(url: URL(string: video.thumbnail ?? "https://i.ytimg.com/vi/\(video.id)/mqdefault.jpg")) { image in
                    image.resizable().blur(radius: 85).opacity(0.13)
                } placeholder: { Color.clear }
                .clipped().allowsHitTesting(false).accessibilityHidden(true)
            }
        }
        .background(Color.midnight)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                VStack(spacing: 2) {
                    Text(visit.title).font(.headline).lineLimit(1)
                    Text(visit.artist).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            ToolbarItemGroup(placement: .topBarTrailing) {
                let saved = library.saved(visit.id) != nil
                Button { library.toggle(visit) } label: { Image(systemName: saved ? "heart.fill" : "heart") }
                    .accessibilityLabel(saved ? "Remove favourite" : "Save favourite")
                Menu {
                    Toggle("Furigana", isOn: Binding(get: {library.readings}, set: {library.readings = $0}))
                    Button("Change lyrics", systemImage: "text.magnifyingglass") { panel = .sheets }
                    Button(playerID == nil ? "Link YouTube video" : "Choose video",systemImage: "play.rectangle") { panel = .videos }
                    if playerID != nil && visit.song != nil {
                        Button("Disconnect video", systemImage: "link.badge.plus") {
                            elapsed = max(0,playback.position + visit.offset)
                            playerID = nil
                            playback = Playback()
                            reader.visit.video = nil
                            reader.visit.offset = 0
                            closePanel()
                        }
                    }
                } label: { Image(systemName: "ellipsis") }.accessibilityLabel("Reader settings")
            }
        }
        .task(id: reader.request) { await reader.load() }
        .onChange(of: playback.linkedVideoID) { _, id in
            guard let id, id != visit.video?.id else { return }
            switchTo(video: Video(videoId: id, title: "YouTube", channel: ""), keepPlayer: false)
        }
        .onChange(of: playback.currentVideoID) { _,newID in
            guard let newID, newID != visit.video?.id else { return }
            switchTo(video:Video(videoId:newID,title:"YouTube",channel:""), keepPlayer:true)
        }
        .task(id: running) {
            guard running else { return }
            let start = Date()
            let base = elapsed
            while !Task.isCancelled && running {
                do { try await Task.sleep(for: .milliseconds(150)) } catch { return }
                elapsed = base + Date().timeIntervalSince(start)
                if elapsed >= (visit.song?.duration ?? 0) { running = false }
            }
        }
        .onChange(of: scenePhase) { _,phase in if phase == .background { running = false } }
        .onDisappear { retryTranslation?.cancel(); running = false }
    }

    @ViewBuilder private var content: some View {
        switch panel {
        case .study(let i,let start) where reader.lines.indices.contains(i):
            StudyView(line:reader.lines[i].text,units:reader.units[i],selectedStart:start,
                      english:reader.translations[i]?.english,
                      before:i > 0 ? reader.lines[i-1].text : nil,
                      after:i+1 < reader.lines.count ? reader.lines[i+1].text : nil,
                      furigana:library.readings,engine:library.engine,service:library.service,cache:library.lessons,
                      onCorrect:{ reader.correct(i,$0,$1) },close:closePanel)
        case .videos:
            panelHeader("Choose YouTube video")
            SearchView(library:library,videoOnly:true,initial:visit.artist+" "+visit.title,select:{ selection in
                guard let video = selection.video else { return }
                switchTo(video:video,keepPlayer:false)
            }) { EmptyView() }.padding(.horizontal,16)
        case .sync:
            panelHeader("Sync lyrics")
            syncPanel
        case .sheets:
            panelHeader("Choose lyrics")
            SheetPicker(reader:reader,choose:choose)
        default:
            if let loading = reader.loading {
                ProgressView(loading).padding(.top,48)
            } else {
                if let error = reader.issue {
                    HStack {
                        Text(error).font(.callout)
                        Button("Retry") { reload(visit.metadata) }
                    }.padding()
                }
                if reader.lines.isEmpty {
                    SheetPicker(reader:reader,choose:choose)
                        .id(reader.request).padding(.top,16)
                } else {
                    controls
                    lyrics
                }
            }
        }
    }

    private func panelHeader(_ title: String) -> some View {
        HStack {
            Text(title).font(.headline)
            Spacer()
            Button("Done", action:closePanel).frame(minHeight:44)
        }.padding(.horizontal,18)
    }

    private var controls: some View {
        VStack(spacing: 8) {
            HStack {
                Button { library.readings.toggle() } label: {
                    Label("Furigana",systemImage: library.readings ? "checkmark.circle.fill" : "circle")
                }
                Spacer()
                if visit.song?.synced == true {
                    Button("Sync",systemImage:"slider.horizontal.3") { panel = .sync }
                    Button("Live",systemImage:"waveform") { following = true }
                        .disabled(following)
                } else {
                    Button("Find timed lyrics") { panel = .sheets }
                }
            }.font(.subheadline.weight(.semibold)).buttonStyle(.bordered).buttonBorderShape(.capsule)
            if playerID == nil, let song = visit.song, song.synced {
                HStack {
                    Button {
                        if elapsed >= song.duration { elapsed = 0 }
                        running.toggle()
                    } label: { Image(systemName: running ? "pause.fill" : "play.fill").frame(width:36,height:38) }
                    .accessibilityLabel(running ? "Pause timer" : "Start timer")
                    Slider(value: $elapsed,in: 0...max(1,song.duration)) { editing in
                        if editing { running = false }
                        following = true
                    }
                    Text(clockText(elapsed)).monospacedDigit().font(.caption)
                }
            }
            if let error = reader.translationIssue {
                HStack {
                    Text(error).lineLimit(2)
                    Spacer()
                    Button("Retry") { retryTranslation = Task { await reader.translate() } }
                }.font(.footnote)
            } else if reader.translating {
                HStack { ProgressView().controlSize(.mini); Text("Translating with AI…").font(.caption) }
            }
        }.padding(.horizontal,16).padding(.vertical,8)
    }

    private var lyrics: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 1) {
                    ForEach(reader.lines.indices,id: \.self) { i in
                        let line = reader.lines[i]
                        LyricRow(text:line.text,units:reader.units[i],english:reader.translations[i]?.english,
                            furigana:library.readings,active:active == i,
                            timestamp:line.time.map { clockText($0 - visit.offset) },canJump:canJump,
                            jump:{ if let time = line.time { jump(time) } },
                            select:{ start in panel = .study(i,start) })
                            .id(i)
                    }
                    Text("Lyrics · LRCLIB    /    English · AI")
                        .font(.caption).foregroundStyle(.secondary).padding(.vertical,20)
                }.padding(.horizontal,6).padding(.bottom,140)
            }
            .simultaneousGesture(DragGesture(minimumDistance: 8).onChanged { _ in following = false })
            .onChange(of: active,initial:true) { old,index in
                guard following, let index else { return }
                withAnimation(old == nil ? nil : .easeOut(duration:0.25)) {
                    proxy.scrollTo(index,anchor:UnitPoint(x:0.5,y:0.30))
                }
            }
            .onChange(of:following) { _,enabled in
                if enabled { withAnimation { proxy.scrollTo(active ?? 0,anchor:.center) } }
            }
        }
    }

    private var syncPanel: some View {
        VStack(spacing: 10) {
            Text("Tap the line you hear right now.").foregroundStyle(.secondary)
            HStack {
                Button("−1 sec") { adjust(-1) }
                Spacer()
                Text(playerID == nil ? clockText(elapsed) : String(format:"%+.1f s",visit.offset)).monospacedDigit()
                Spacer()
                Button("+1 sec") { adjust(1) }
            }.padding(.horizontal).buttonStyle(.bordered)
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack {
                        ForEach(reader.lines.indices,id: \.self) { i in
                            if let time = reader.lines[i].time {
                                Button {
                                    if playerID != nil { reader.adjust(time-playback.position) }
                                    else { running = false; elapsed = time }
                                    closePanel()
                                } label: {
                                    HStack {
                                        Text(clockText(time)).font(.caption.monospacedDigit())
                                        Text(reader.lines[i].text).multilineTextAlignment(.leading)
                                        Spacer()
                                    }.padding(12).background(i == active ? Color.lilac.opacity(0.13) : .clear,in:.rect(cornerRadius:12))
                                }.buttonStyle(.plain).id(i)
                            }
                        }
                    }
                }.onAppear { if let active { proxy.scrollTo(active,anchor:.center) } }
            }
        }.padding(.horizontal,12)
    }

    private func adjust(_ seconds: Double) {
        if playerID != nil { reader.adjust(visit.offset+seconds) }
        else { running = false; elapsed = max(0,elapsed+seconds) }
    }

    private func jump(_ seconds: Double) {
        if playerID == nil { running = false; elapsed = seconds }
        else { playback.seek(seconds-visit.offset) }
        following = true
    }

    private func closePanel() { following = true; panel = .lyrics }

    private func choose(_ song: Song) {
        let offset = visit.song?.id == song.id ? visit.offset : 0
        reload(Visit(video:visit.video,song:song,offset:offset))
    }

    private func reload(_ next: Visit) {
        retryTranslation?.cancel()
        running = false
        elapsed = 0
        closePanel()
        reader.replace(next)
    }

    private func switchTo(video: Video, keepPlayer: Bool) {
        let linking = playerID == nil
        if !keepPlayer { playback = Playback(); playerID = video.id }
        let target = library.saved(video.id) ?? library.recent.first { $0.id == video.id && $0.song != nil }
        reload(target ?? Visit(video: video, song: linking ? visit.song?.summary : nil))
    }
}
