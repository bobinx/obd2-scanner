# obd2-scanner

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-blue.svg)](https://python.org)
[![iOS 16.0+](https://img.shields.io/badge/iOS-16.0%2B-black.svg)](https://apple.com)
[![Swift 5](https://img.shields.io/badge/Swift-5-orange.svg)](https://swift.org)

Real-time OBD2 diagnostics, live telemetry charts, and raw SQLite/CSV trip logging over BLE or serial ELM327 adapters.

Runs as a local FastAPI web server on desktop and as a native Swift + CoreBluetooth iOS app.

---

## Screenshots

| Web Dashboard | Mobile Portrait | Mobile Landscape |
| :---: | :---: | :---: |
| ![Web dashboard](docs/screenshots/web-dashboard.png) | ![Mobile portrait](docs/screenshots/mobile-portrait.png) | ![Mobile landscape](docs/screenshots/mobile-landscape.png) |
| *Desktop live gauges, charts, and PID inspector* | *iOS portrait overview* | *Full-screen landscape gauges* |

---

## Quick start

### Web server (macOS / Linux / Windows)

Requires Python 3.11+:

```bash
git clone https://github.com/bobinx/obd2-scanner.git
cd obd2-scanner
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python server.py
```

Open `http://127.0.0.1:8765` in your browser. Select **Demo Adapter [SIM]** in Garage to test without a physical car.

### iOS app

Requires Xcode 15+ and iOS 16.0+:

1. Open `ios/OBD2Monitor.xcodeproj` in Xcode.
2. Set your Development Team and Bundle Identifier under **Signing & Capabilities**.
3. Build and run on an iPhone with Bluetooth enabled.

### Frontend bundle

`static/app.bundle.js` is prebuilt from `static/src/`. To rebuild after editing JSX:

```bash
deno check static/src/main.jsx
deno bundle --platform=browser --minify=false -o static/app.bundle.js static/src/main.jsx
```

### Tests

```bash
.venv/bin/python -m unittest discover -v -s tests
```

---

## Features

- **BLE & Serial ELM327:** Connects over CoreBluetooth / `bleak` BLE or USB/Bluetooth serial, with CAN multi-PID batching and legacy KWP2000 / ISO 9141-2 support.
- **Live Telemetry & Charts:** Block gauges, dual-axis charts (`O2 & Catalyst` narrowband/wideband lambda, `Fuel Trims & Rail`, `Drive`, `Turbo & Air`, `Temperatures`, `Fuel Economy`, `Voltage`), and `Custom compare`.
- **Health Passport & Diagnostics:** Mode `01` readiness monitors, Mode `03`/`07`/`0A` DTC decoding with ISO-TP multi-frame support, Mode `06` on-board tests, and read-only ELM327 console.
- **Raw Session Recording:** Logs raw ECU samples to SQLite and exports clean time-series CSVs without derived fields. Toggle **Session Recording** off in Garage for faster screen-only polling.
- **Vehicle Profiles:** Built-in presets plus custom vehicle builder in Garage (`cylinders`, `displacement`, `aspiration`, `redline`, `coolant/boost limits`) shared across Python, Swift, and React via `shared/`.
