import SwiftUI

/// Wrap complete word groups. Each row shares one text baseline, including kana without ruby.
struct WordFlow: Layout {
    var gap: CGFloat = 5
    var rowGap: CGFloat = 6

    private func arrange(_ views: Subviews, width: CGFloat?) -> (frames: [CGRect], size: CGSize) {
        let limit = width ?? .infinity
        var frames: [CGRect] = []
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowStart = 0
        var rowHeight: CGFloat = 0
        var widest: CGFloat = 0
        for view in views {
            var size = view.sizeThatFits(.unspecified)
            if size.width > limit {
                size = view.sizeThatFits(.init(width: limit, height: nil))
            }
            if x > 0, x + size.width > limit {
                y += rowHeight + rowGap
                x = 0
                rowHeight = 0
                rowStart = frames.count
            }
            if size.height > rowHeight {
                for i in rowStart..<frames.count { frames[i].origin.y += size.height - rowHeight }
                rowHeight = size.height
            }
            frames.append(CGRect(origin: .init(x: x, y: y + rowHeight - size.height), size: size))
            widest = max(widest, x + size.width)
            x += size.width + gap
        }
        return (frames, CGSize(width: widest, height: y + rowHeight))
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        arrange(subviews, width: proposal.width).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let frames = arrange(subviews, width: bounds.width).frames
        for (view, frame) in zip(subviews, frames) {
            view.place(at: .init(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                       anchor: .topLeading, proposal: .init(frame.size))
        }
    }
}

struct RubyWord: View {
    let parts: [Part]
    let furigana: Bool
    let size: CGFloat

    var body: some View {
        HStack(alignment: .bottom, spacing: 0) {
            ForEach(parts.indices, id: \.self) { i in
                VStack(spacing: 1) {
                    if furigana {
                        Text(verbatim: parts[i].reading ?? " ")
                            .font(.system(size: max(10, size * 0.48), weight: .medium))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Text(verbatim: parts[i].text)
                        .font(.system(size: size, weight: .semibold))
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .environment(\.locale, Locale(identifier: "ja"))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(parts.map(\.text).joined())
    }
}

struct WordChoices: View {
    let units: [UnitGroup]
    let furigana: Bool
    var study = false
    var selectedStart: Int?
    let select: (Int?) -> Void

    @ScaledMetric(relativeTo: .title2) private var lyricSize = 23.0
    @ScaledMetric(relativeTo: .body) private var studySize = 18.0

    var body: some View {
        let showRuby = furigana && units.contains { $0.parts.contains { $0.reading?.isEmpty == false } }
        let size = study ? studySize : lyricSize
        WordFlow(gap: study ? 6 : 4) {
            ForEach(units) { unit in
                if unit.isWord {
                    let selected = study && selectedStart == unit.start
                    Button { select(unit.start) } label: {
                        RubyWord(parts: unit.parts.isEmpty ? [Part(text: unit.text)] : unit.parts,
                                 furigana: showRuby, size: size)
                            .padding(.horizontal, study ? 9 : 0)
                            .padding(.vertical, study ? 4 : 2)
                            .frame(minWidth: study ? 44 : nil, minHeight: study ? (showRuby ? 48 : 44) : 36)
                            .contentShape(Rectangle())
                            .overlay(alignment: .bottom) {
                                if !study { Rectangle().frame(height: 1).opacity(0.28) }
                            }
                            .background {
                                if study {
                                    RoundedRectangle(cornerRadius: 10)
                                        .fill(selected ? Color.lilac : Color.white.opacity(0.06))
                                        .stroke(.white.opacity(0.12), lineWidth: 1)
                                }
                            }
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(selected ? Color.midnight : Color.primary)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                    .accessibilityIdentifier("word-\(unit.start)")
                } else if !unit.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Text(verbatim: unit.text)
                        .font(.system(size: size, weight: .semibold))
                        .frame(minHeight: study ? (showRuby ? 48 : 44) : 36)
                        .accessibilityHidden(true)
                }
            }
        }
    }
}

struct LyricRow: View {
    let text: String
    let units: [UnitGroup]
    let english: String?
    let furigana: Bool
    let active: Bool
    let timestamp: String?
    let canJump: Bool
    let jump: () -> Void
    let select: (Int?) -> Void

    var body: some View {
        let studyable = units.contains(where: \.isWord)
        HStack(alignment: .center, spacing: 11) {
            if let timestamp {
                Button(action: jump) {
                    VStack(spacing: 3) {
                        Image(systemName: "play.fill").font(.caption)
                        Text(timestamp).font(.caption2.monospacedDigit().weight(.semibold))
                    }
                    .frame(minWidth: 44, minHeight: 48)
                    .background(.white.opacity(0.055), in: .rect(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12)
                        .stroke(active ? Color.lilac : Color.white.opacity(0.14)))
                }
                .foregroundStyle(active ? Color.lilac : .white.opacity(0.85))
                .buttonStyle(.plain)
                .disabled(!canJump)
                .accessibilityLabel("Jump to \(timestamp)")
            }
            VStack(alignment: .leading, spacing: 6) {
                if studyable {
                    WordChoices(units: units, furigana: furigana, select: select)
                } else {
                    Text(verbatim: text)
                        .font(.title2.bold())
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let english, !english.isEmpty {
                    Text(verbatim: english)
                        .font(.body.weight(.medium))
                        .foregroundStyle(active ? Color.lilac : Color.white.opacity(0.86))
                        .fixedSize(horizontal: false, vertical: true)
                        .allowsHitTesting(false)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background {
                if studyable {
                    Button { select(nil) } label: {
                        Color.clear.contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Study whole sentence, \(text)")
                }
            }
            .opacity(active ? 1 : 0.76)
        }
        .padding(.vertical, 13)
        .padding(.horizontal, 12)
        .background(active ? Color.lilac.opacity(0.08) : Color.clear, in: .rect(cornerRadius: 16))
    }
}

#Preview("Timed lyric") {
    LyricRow(
        text: "歌を聴こう",
        units: [
            UnitGroup(text: "歌", start: 0, parts: [Part(text: "歌", reading: "うた")]),
            UnitGroup(text: "を", start: 1, parts: [Part(text: "を")]),
            UnitGroup(text: "聴こう", start: 2, parts: [Part(text: "聴", reading: "き"), Part(text: "こう")])
        ],
        english: "Let’s listen to a song.", furigana: true, active: true,
        timestamp: "0:17", canJump: true, jump: {}, select: { _ in }
    )
    .padding()
    .preferredColorScheme(.dark)
}
