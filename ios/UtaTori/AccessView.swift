import SwiftUI

struct AccessView: View {
    let unlock: (String) async throws -> Void
    @State private var passphrase = ""
    @State private var waiting = false
    @State private var errorMessage: String?
    @FocusState private var focused: Bool

    var body: some View {
        GeometryReader { space in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 14) {
                        Songbird(size: 64)
                        Text("UtaTori")
                            .font(.system(size: 40, weight: .bold, design: .rounded))
                            .tracking(-1.4)
                    }
                    Text("Learn Japanese, one lyric at a time.")
                        .font(.title3.weight(.medium))
                        .foregroundStyle(.secondary)
                        .padding(.top, 20)
                    Text("Private passphrase")
                        .font(.subheadline.weight(.semibold))
                        .padding(.top, 42)
                    HStack {
                        Image(systemName: "lock").foregroundStyle(.secondary)
                        SecureField("Passphrase", text: $passphrase)
                            .textContentType(.password)
                            .focused($focused)
                            .onSubmit(submit)
                            .submitLabel(.go)
                    }
                    .padding(16)
                    .background(.white.opacity(0.065), in: .rect(cornerRadius: 16))
                    .overlay(RoundedRectangle(cornerRadius: 16).stroke(focused ? Color.lilac : .white.opacity(0.15)))
                    .padding(.vertical, 14)
                    Button(action: submit) {
                        Group {
                            if waiting { ProgressView().tint(Color.midnight) }
                            else { Label("Unlock", systemImage: "lock.open") }
                        }
                        .font(.headline)
                        .frame(maxWidth: .infinity, minHeight: 52)
                        .foregroundStyle(Color.midnight)
                        .background(Color.lilac, in: .rect(cornerRadius: 16))
                    }
                    .disabled(passphrase.isEmpty || waiting)
                    .opacity(passphrase.isEmpty ? 0.65 : 1)
                    if let errorMessage {
                        Text(errorMessage).font(.callout).foregroundStyle(.orange).padding(.top, 12)
                    }
                    Link("Privacy and terms", destination: Service.origin.appending(path: "privacy"))
                        .font(.footnote).padding(.top, 24)
                }
                .frame(maxWidth: 430)
                .padding(28)
                .frame(maxWidth: .infinity, minHeight: space.size.height)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(RadialGradient(colors: [Color.lilac.opacity(0.18), .clear], center: .topLeading,
                                   startRadius: 0, endRadius: 500))
        .background(Color.midnight)
    }

    private func submit() {
        guard !waiting && !passphrase.isEmpty else { return }
        focused = false
        waiting = true
        errorMessage = nil
        Task {
            defer { waiting = false }
            do { try await unlock(passphrase); passphrase = "" }
            catch { errorMessage = error.localizedDescription }
        }
    }
}

#Preview { AccessView { _ in }.preferredColorScheme(.dark) }
