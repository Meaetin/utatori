import SwiftUI

private struct Lesson: Codable {
    struct Gloss: Codable { let text, meaning: String }
    let phrase, meaning, literal, grammar, sentence, translation: String
    let words: [Gloss]
    let example: Translation
}

private struct StudyRequest: Encodable {
    struct Hint: Encodable {
        let word, reading, gloss: String
        let lemma: String?
    }
    let line: String
    let units: [String]
    let scope: String
    let offset: Int
    let english, before, after: String?
    let dictionary: Hint?
}

@MainActor @Observable final class LessonCache {
    private struct Entry: Codable {
        let songID: Int
        var lessons: [String: Lesson]
    }

    private let file: URL
    private var history: [Entry] = []

    init(file: URL = URL.applicationSupportDirectory.appending(path: "study-notes.json")) {
        self.file = file
        if let data = try? Data(contentsOf: file),
           let saved = try? JSONDecoder().decode([Entry].self, from: data) {
            history = saved
        }
    }

    func open(songID: Int) {
        let existing = history.first { $0.songID == songID }
        history.removeAll { $0.songID == songID }
        history.insert(existing ?? Entry(songID: songID, lessons: [:]), at: 0)
        history = Array(history.prefix(5))
        persist()
    }

    func clear() {
        history.removeAll()
        try? FileManager.default.removeItem(at: file)
    }

    fileprivate var current: Int? { history.first?.songID }

    fileprivate func load(_ key: String) -> Lesson? { history.first?.lessons[key] }

    fileprivate func save(_ lesson: Lesson, key: String, songID: Int?) {
        guard current == songID, !history.isEmpty else { return }
        history[0].lessons[key] = lesson
        persist()
    }

    private func persist() {
        do {
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(history).write(to: file, options: [.atomic, .completeFileProtection])
        } catch {
            // The current device session can still reuse notes when storage is full.
        }
    }
}

struct StudyView: View {
    let line: String
    let units: [UnitGroup]
    let english, before, after: String?
    let furigana: Bool
    let engine: LanguageEngine
    let service: Service
    let cache: LessonCache
    let onCorrect: (Int, String) -> Void
    let close: () -> Void

    @State private var choice: Int?
    @State private var lesson: Lesson?
    @State private var definitions: [Definition] = []
    @State private var dictionaryFailed = false
    @State private var problem: String?
    @State private var retry = 0

    init(line: String, units: [UnitGroup], selectedStart: Int?, english: String?,
         before: String?, after: String?, furigana: Bool, engine: LanguageEngine,
         service: Service, cache: LessonCache, onCorrect: @escaping (Int, String) -> Void,
         close: @escaping () -> Void) {
        self.line = line
        self.units = units
        self.english = english
        self.before = before
        self.after = after
        self.furigana = furigana
        self.engine = engine
        self.service = service
        self.cache = cache
        self.onCorrect = onCorrect
        self.close = close
        _choice = State(initialValue: selectedStart)
    }

    private var words: [UnitGroup] { units.filter(\.isWord) }
    private var focus: UnitGroup? { words.first { $0.start == choice } }

    // The line and its neighbours distinguish different uses of the same phrase.
    private var key: String {
        [before ?? "", line, after ?? "", words.map { String($0.start) }.joined(separator: ","),
         focus.map { String($0.start) } ?? "sentence",
         focus?.corrected == true ? focus?.reading ?? "" : ""].joined(separator: "\n")
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Phrase study").font(.headline).accessibilityAddTraits(.isHeader)
                Spacer()
                Button(action: close) {
                    Image(systemName: "xmark.circle.fill")
                        .font(.title2).symbolRenderingMode(.hierarchical)
                        .frame(width: 44, height: 44)
                }
                .accessibilityLabel("Close study")
            }
            .padding(.leading, 18).padding(.trailing, 8)
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        Text("Choose a word").font(.subheadline).foregroundStyle(.secondary)
                        Spacer()
                        Button("Whole sentence") { choose(nil) }
                            .font(.subheadline.weight(.semibold))
                            .buttonStyle(.borderedProminent)
                            .buttonBorderShape(.capsule)
                            .tint(focus == nil ? Color.lilac : .white.opacity(0.09))
                            .foregroundStyle(focus == nil ? Color.midnight : .lilac)
                            .accessibilityAddTraits(focus == nil ? .isSelected : [])
                    }
                    WordChoices(units: units, furigana: furigana, study: true,
                                selectedStart: choice, select: choose)
                    Divider()
                    Text(verbatim: focus?.text ?? line)
                        .font(focus == nil ? .title2.bold() : .title.bold())
                        .fixedSize(horizontal: false, vertical: true)
                    if let lesson {
                        Text(verbatim: focus == nil ? (english ?? lesson.translation) : lesson.meaning)
                            .font(.title3.weight(.medium)).foregroundStyle(Color.lilac)
                    } else if let problem {
                        Text(problem).font(.callout).foregroundStyle(.secondary)
                        Button("Retry explanation", systemImage: "arrow.clockwise") {
                            self.problem = nil
                            retry += 1
                        }.buttonStyle(.bordered)
                    } else {
                        HStack(spacing: 10) {
                            ProgressView().controlSize(.small)
                            Text("Preparing AI explanation…").font(.callout)
                        }.foregroundStyle(.secondary)
                    }
                    if let focus {
                        DictionaryView(unit: focus, definitions: definitions, failed: dictionaryFailed,
                                       save: { onCorrect(focus.start, $0) })
                            .id(focus.start)
                    }
                    if let lesson { explanation(lesson) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 18).padding(.vertical, 12)
                .padding(.bottom, 22)
            }
            .id(choice)
            .scrollDismissesKeyboard(.interactively)
        }
        .background(Color(red: 0.115, green: 0.109, blue: 0.15))
        .task(id: "\(retry):\(key)") { await explain() }
    }

    private func choose(_ start: Int?) {
        guard choice != start else { return }
        lesson = nil
        definitions = []
        problem = nil
        choice = start
    }

    @MainActor private func explain() async {
        let songID = cache.current
        let identifier = key
        problem = nil
        lesson = cache.load(identifier)
        dictionaryFailed = false
        var hint: StudyRequest.Hint?
        if let focus {
            do {
                let found = try await engine.dictionary(focus)
                try Task.checkCancellation()
                definitions = found
                if let entry = found.first(where: { $0.reading == focus.reading }),
                   !entry.meaning.isEmpty, focus.text.utf16.count <= 80,
                   entry.reading.range(of: #"^[ぁ-ゖー]+$"#, options: .regularExpression) != nil {
                    hint = .init(word: focus.text, reading: entry.reading,
                                 gloss: String(entry.meaning.prefix(120)), lemma: nil)
                }
            } catch {
                guard !Task.isCancelled else { return }
                dictionaryFailed = true
            }
        }
        guard lesson == nil, !Task.isCancelled, cache.current == songID else { return }
        guard let start = (focus ?? words.first)?.start, line.utf16.count <= 200 else {
            problem = "No study groups are available for this line."
            return
        }
        let request = StudyRequest(line: line, units: words.map(\.text),
                                   scope: focus == nil ? "sentence" : "word", offset: start,
                                   english: context(english, limit: 600), before: context(before), after: context(after),
                                   dictionary: hint)
        do {
            let result: Lesson = try await service.post("study", request)
            try Task.checkCancellation()
            guard result.phrase == (focus?.text ?? line), result.words.map(\.text) == (focus.map { [$0.text] } ?? words.map(\.text)) else {
                problem = "The explanation didn’t match the selected words."
                return
            }
            lesson = result
            cache.save(result, key: identifier, songID: songID)
        } catch {
            if !Task.isCancelled { problem = error.localizedDescription }
        }
    }

    private func context(_ text: String?, limit: Int = 200) -> String? {
        guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              text.rangeOfCharacter(from: .newlines) == nil, text.utf16.count <= limit else { return nil }
        return text
    }

    @ViewBuilder private func explanation(_ lesson: Lesson) -> some View {
        Divider()
        lessonText("Literally", lesson.literal)
        lessonText("How it works", lesson.grammar)
        if focus == nil {
            VStack(spacing: 0) {
                ForEach(lesson.words.indices, id: \.self) { index in
                    let gloss = lesson.words[index]
                    if words.indices.contains(index) {
                        let unit = words[index]
                        Button { choose(unit.start) } label: {
                            HStack(spacing: 14) {
                                RubyWord(parts: unit.parts, furigana: furigana, size: 18)
                                Spacer()
                                Text(verbatim: gloss.meaning).font(.callout).multilineTextAlignment(.trailing)
                                Image(systemName: "chevron.right").font(.caption).foregroundStyle(.secondary)
                            }
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                        }.buttonStyle(.plain)
                        Divider()
                    }
                }
            }
        }
        if focus != nil || lesson.sentence != line {
            VStack(alignment: .leading, spacing: 6) {
                sectionLabel("In the song")
                Text(verbatim: lesson.sentence).font(.title3.weight(.medium))
                Text(verbatim: english ?? lesson.translation).foregroundStyle(.secondary)
            }
        }
        VStack(alignment: .leading, spacing: 7) {
            sectionLabel("Another example")
            WordFlow(gap: 0, rowGap: 3) {
                ForEach(lesson.example.parts.indices, id: \.self) { index in
                    RubyWord(parts: [lesson.example.parts[index]], furigana: furigana, size: 19)
                }
            }
            Text(verbatim: lesson.example.english).foregroundStyle(.secondary)
        }
        Text("AI explanation · Readings and interpretations can vary.")
            .font(.caption).foregroundStyle(.secondary)
    }

    private func sectionLabel(_ text: String) -> some View {
        Text(text).font(.subheadline.weight(.semibold)).foregroundStyle(Color.lilac)
    }

    private func lessonText(_ label: String, _ body: String) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            sectionLabel(label)
            Text(verbatim: body).lineSpacing(3)
        }
    }
}

private struct DictionaryView: View {
    let unit: UnitGroup
    let definitions: [Definition]
    let failed: Bool
    let save: (String) -> Void

    @State private var editing = false
    @State private var kana = ""
    @State private var invalid = false
    @FocusState private var focused: Bool

    private var hasKanji: Bool {
        unit.text.range(of: #"[\p{Han}々]"#, options: .regularExpression) != nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if hasKanji {
                HStack {
                    Text(verbatim: unit.reading ?? "No reading")
                        .font(.headline).foregroundStyle(.secondary)
                    Spacer()
                    Button(editing ? "Cancel" : (unit.corrected == true ? "Edit correction" : "Correct reading")) {
                        kana = unit.reading ?? ""
                        invalid = false
                        editing.toggle()
                        focused = editing
                    }
                    .font(.subheadline.weight(.medium)).frame(minHeight: 36)
                }
                if editing {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("How is \(unit.text) sung here?").font(.subheadline)
                        HStack {
                            TextField("ひらがな", text: $kana)
                                .focused($focused).autocorrectionDisabled()
                                .textInputAutocapitalization(.never)
                                .textFieldStyle(.roundedBorder)
                                .submitLabel(.done)
                                .onSubmit(commit)
                            Button("Save", action: commit)
                                .buttonStyle(.borderedProminent).foregroundStyle(Color.midnight)
                        }
                        if invalid {
                            Text("Enter the full reading in hiragana or katakana.")
                                .font(.footnote).foregroundStyle(.orange)
                        }
                        if unit.corrected == true {
                            Button("Restore automatic reading") { editing = false; save("") }
                                .font(.subheadline)
                        }
                    }
                }
                if editing || unit.corrected == true {
                    Text("Applies only to this word in this line on this iPhone.")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            if failed {
                Text("Dictionary unavailable.").font(.footnote).foregroundStyle(.secondary)
            } else if !definitions.isEmpty {
                DisclosureGroup("Readings & meanings") {
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(definitions.indices, id: \.self) { index in
                            let entry = definitions[index]
                            VStack(alignment: .leading, spacing: 3) {
                                HStack {
                                    if let spelling = entry.spelling, spelling != unit.text {
                                        Text(verbatim: spelling).bold()
                                    }
                                    Text(verbatim: entry.reading).foregroundStyle(Color.lilac)
                                }
                                Text(verbatim: entry.meaning).foregroundStyle(.secondary)
                            }
                            Divider()
                        }
                        Text("JMdict · EDRDG · CC BY-SA 4.0").font(.caption).foregroundStyle(.secondary)
                    }.padding(.top, 8)
                }.font(.callout)
            }
        }
    }

    private func commit() {
        let value = kana.trimmingCharacters(in: .whitespacesAndNewlines)
            .precomposedStringWithCompatibilityMapping
            .applyingTransform(.hiraganaToKatakana, reverse: true) ?? ""
        guard value.utf16.count <= 60,
              value.range(of: #"^[ぁ-ゖー]*[ぁ-ゖ][ぁ-ゖー]*$"#, options: .regularExpression) != nil else {
            invalid = true
            return
        }
        editing = false
        save(value)
    }
}
