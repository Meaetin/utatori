import SwiftUI

struct RootView: View {
    private struct Session: Decodable { let authorized: Bool }
    private struct Confirmation: Decodable { let ok: Bool }

    private let service = Service()
    @State private var authorized: Bool?
    @State private var library: Library?
    @State private var problem: String?

    var body: some View {
        Group {
            if Service.origin.host()?.hasSuffix(".invalid") == true {
                ContentUnavailableView("Set up UtaTori", systemImage: "gearshape",
                    description: Text("Set UTATORI_WORKER_HOST in ios/Local.xcconfig to your Worker hostname and rebuild the app."))
            } else if let authorized {
                if authorized {
                    if let library {
                        HomeView(library: library) { Task { await lock() } }
                    } else {
                        LaunchView().task { library = Library(service: service) }
                    }
                } else {
                    AccessView { passphrase in
                        let result: Confirmation = try await service.post("login", ["passphrase": passphrase])
                        self.authorized = result.ok
                    }
                }
            } else {
                LaunchView()
                    .task {
                        do {
                            let result: Session = try await service.get("session")
                            authorized = result.authorized
                        } catch {
                            problem = error.localizedDescription
                            authorized = false
                        }
                    }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .sessionExpired)) { _ in
            if authorized == true { library = nil; authorized = false }
        }
        .alert("Connection issue", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(problem ?? "")
        }
    }

    private func lock() async {
        do {
            let _: Confirmation = try await service.post("logout", [String:String]())
            library = nil
            authorized = false
        } catch { problem = error.localizedDescription }
    }
}
