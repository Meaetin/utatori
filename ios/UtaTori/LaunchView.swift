import SwiftUI

struct LaunchView: View {
    var body: some View {
        ZStack {
            Color.midnight.ignoresSafeArea()
            VStack(spacing: 18) {
                Songbird(size: 100)
                Text("UtaTori")
                    .font(.system(size: 38, weight: .bold, design: .rounded))
                    .tracking(-1)
                ProgressView().padding(.top, 16)
            }
        }
    }
}

#Preview { LaunchView().preferredColorScheme(.dark) }
