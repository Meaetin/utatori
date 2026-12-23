import SwiftUI

@main
struct UtaToriApp: App {
    var body: some Scene {
        WindowGroup {
            RootView()
                .preferredColorScheme(.dark)
                .tint(.lilac)
        }
    }
}

extension Color {
    static let lilac = Color(red: 0.84, green: 0.75, blue: 0.99)
    static let midnight = Color(red: 0.066, green: 0.063, blue: 0.094)
}

struct Songbird: View {
    var size: CGFloat

    var body: some View {
        Image("Songbird")
            .resizable()
            .frame(width: size, height: size)
            .clipShape(RoundedRectangle(cornerRadius: size * 0.24, style: .continuous))
            .accessibilityHidden(true)
    }
}
