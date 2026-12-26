import SwiftUI
import WebKit

struct OBDWebView: UIViewRepresentable {
    let isDarkTheme: Bool
    let onThemeChange: (Bool) -> Void

    @MainActor
    final class Coordinator {
        let bridge = WebBridge()
    }

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    private var themeUIColor: UIColor {
        isDarkTheme ? UIColor.black : UIColor(red: 241/255, green: 245/255, blue: 249/255, alpha: 1)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        let ucc = config.userContentController
        let script = WKUserScript(source: WebBridge.bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        ucc.addUserScript(script)
        ucc.add(context.coordinator.bridge, name: "obdBridge")

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.backgroundColor = themeUIColor
        webView.scrollView.backgroundColor = themeUIColor
        context.coordinator.bridge.onThemeChange = onThemeChange
        context.coordinator.bridge.attach(to: webView)

        if let url = Bundle.main.url(forResource: "index", withExtension: "html") {
            webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        context.coordinator.bridge.onThemeChange = onThemeChange
        uiView.backgroundColor = themeUIColor
        uiView.scrollView.backgroundColor = themeUIColor
    }

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        coordinator.bridge.disconnect()
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "obdBridge")
    }
}

@main
struct OBD2MonitorApp: App {
    @State private var isDarkTheme: Bool = (UserDefaults.standard.object(forKey: "obd2_is_dark_theme") as? Bool) ?? true

    var body: some Scene {
        WindowGroup {
            ZStack {
                (isDarkTheme ? Color.black : Color(red: 241/255, green: 245/255, blue: 249/255))
                    .ignoresSafeArea()
                OBDWebView(isDarkTheme: isDarkTheme) { dark in
                    isDarkTheme = dark
                }
                .ignoresSafeArea()
            }
            .preferredColorScheme(isDarkTheme ? .dark : .light)
        }
    }
}
