import SwiftUI
import WebKit

#if os(iOS)
struct OBDWebView: UIViewRepresentable {
    private let bridge = WebBridge()

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        let ucc = config.userContentController
        let script = WKUserScript(source: WebBridge.bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        ucc.addUserScript(script)
        ucc.add(bridge, name: "obdBridge")

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 9/255, green: 13/255, blue: 19/255, alpha: 1)
        webView.scrollView.backgroundColor = UIColor(red: 9/255, green: 13/255, blue: 19/255, alpha: 1)
        bridge.attach(to: webView)

        if let url = Bundle.main.url(forResource: "index", withExtension: "html") {
            webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
#elseif os(macOS)
struct OBDWebView: NSViewRepresentable {
    private let bridge = WebBridge()

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        let ucc = config.userContentController
        let script = WKUserScript(source: WebBridge.bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        ucc.addUserScript(script)
        ucc.add(bridge, name: "obdBridge")

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.setValue(false, forKey: "drawsBackground")
        bridge.attach(to: webView)

        if let url = Bundle.main.url(forResource: "index", withExtension: "html") {
            webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        }
        return webView
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {}
}
#endif

@main
struct OBD2MonitorApp: App {
    var body: some Scene {
        WindowGroup("OBD2 Monitor") {
            ZStack {
                Color(red: 9/255, green: 13/255, blue: 19/255)
                    .ignoresSafeArea()
                OBDWebView()
            }
            .preferredColorScheme(.dark)
            #if os(macOS)
            .frame(minWidth: 1024, minHeight: 720)
            #endif
        }
    }
}
