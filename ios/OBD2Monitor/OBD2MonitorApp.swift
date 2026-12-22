import SwiftUI
import WebKit

struct OBDWebView: UIViewRepresentable {
    @MainActor
    final class Coordinator {
        let bridge = WebBridge()
    }

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        let ucc = config.userContentController
        let script = WKUserScript(source: WebBridge.bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        ucc.addUserScript(script)
        ucc.add(context.coordinator.bridge, name: "obdBridge")

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 9/255, green: 13/255, blue: 19/255, alpha: 1)
        webView.scrollView.backgroundColor = UIColor(red: 9/255, green: 13/255, blue: 19/255, alpha: 1)
        context.coordinator.bridge.attach(to: webView)

        if let url = Bundle.main.url(forResource: "index", withExtension: "html") {
            webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "obdBridge")
    }
}

@main
struct OBD2MonitorApp: App {
    var body: some Scene {
        WindowGroup {
            ZStack {
                Color(red: 9/255, green: 13/255, blue: 19/255)
                    .ignoresSafeArea()
                OBDWebView()
            }
            .preferredColorScheme(.dark)
        }
    }
}
