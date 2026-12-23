import SwiftUI

struct HomeView: View {
    let library: Library
    let lock: () -> Void
    @State private var choice: Visit?
    @State private var reset = UUID()
    @State private var clear: String?

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Button { reset = UUID() } label: {
                        HStack(spacing: 10) {
                            Songbird(size: 39)
                            Text("UtaTori").font(.system(size: 25, weight: .bold, design: .rounded)).tracking(-0.7)
                        }
                    }.buttonStyle(.plain).accessibilityLabel("UtaTori home")
                    Spacer()
                    Menu {
                        Button("Lock", systemImage: "lock", action: lock)
                        Link("Privacy and terms", destination: Service.origin.appending(path: "privacy"))
                        Link("Dictionary credits", destination: Service.origin.appending(path: "dict/credits.html"))
                        Link("Japanese analyzer credits", destination: Service.origin.appending(path: "morph/credits.html"))
                        Divider()
                        Button("Clear history", systemImage: "clock.arrow.circlepath", role: .destructive) { clear = "history" }
                        Button("Clear reading corrections", systemImage: "eraser", role: .destructive) { clear = "reading corrections" }
                    } label: {
                        Image(systemName: "ellipsis").frame(width: 42,height: 42)
                            .background(.white.opacity(0.08), in: .circle)
                    }.accessibilityLabel("Settings")
                }
                .padding(.vertical, 12)
                Text("Find a song").font(.largeTitle.bold()).tracking(-1.2).padding(.vertical, 16)
                SearchView(library: library, select: open) {
                    section("Favourites", library.favourites)
                    section("Recently opened", library.recent)
                    if library.recent.isEmpty && library.favourites.isEmpty {
                        section("Try a song", [Visit(video: Video(videoId: "_at-zfqPOqM", title: "マルボロ - Marlboro", channel: "tuki."))])
                    }
                }.id(reset)
            }
            .padding(.horizontal, 20)
            .background(RadialGradient(colors: [.lilac.opacity(0.16), .clear], center: .topLeading,
                                       startRadius: 0, endRadius: 480).ignoresSafeArea())
            .background(Color.midnight)
            .navigationDestination(item: $choice) { visit in
                ReaderView(library: library, start: visit)
            }
            .confirmationDialog("Clear \(clear ?? "") on this iPhone?", isPresented: Binding(
                get: { clear != nil }, set: { if !$0 { clear = nil } }), titleVisibility: .visible, presenting: clear) { kind in
                Button("Clear \(kind)",role: .destructive) {
                    if kind == "history" { library.clearHistory() } else { library.clearCorrections() }
                }
            }
        }
    }

    private func open(_ visit: Visit) {
        if visit.video != nil && visit.song == nil {
            choice = library.saved(visit.id) ?? library.recent.first { $0.id == visit.id && $0.song != nil } ?? visit
        } else { choice = visit }
    }

    @ViewBuilder private func section(_ title: String, _ items: [Visit]) -> some View {
        if !items.isEmpty {
            Text(title).font(.headline).padding(.top, 21).padding(.bottom, 5)
            ForEach(items) { item in
                Button { open(item) } label: {
                    TrackCell(visit: item, detail: item.video == nil ? "Lyrics" : "YouTube")
                }.buttonStyle(.plain)
                Divider()
            }
        }
    }
}
