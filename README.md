# obd2-scanner

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-blue.svg)](https://python.org)
[![iOS 16.0+](https://img.shields.io/badge/iOS-16.0%2B-black.svg)](https://apple.com)
[![Swift 5](https://img.shields.io/badge/Swift-5-orange.svg)](https://swift.org)

`obd2-scanner` talks to ELM327 adapters over BLE or serial, plots live ECU metrics, decodes fault codes, and logs raw time-series drives to SQLite.

It runs as a local FastAPI server on desktop and as a native Swift + CoreBluetooth app on iOS.

## Screenshots

| Web dashboard | Mobile portrait | Mobile landscape |
| :---: | :---: | :---: |
| ![Web dashboard](docs/screenshots/web-dashboard.png) | ![Mobile portrait](docs/screenshots/mobile-portrait.png) | ![Mobile landscape](docs/screenshots/mobile-landscape.png) |
| *Desktop gauges, charts, and PID table* | *iOS portrait overview* | *Full-screen landscape gauges* |

## Quick start

### Web server

Requires Python 3.11+:

```bash
git clone https://github.com/bobinx/obd2-scanner.git
cd obd2-scanner
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python server.py
```

Open `http://127.0.0.1:8765`.

Supports ELM327-compatible BLE (Bluetooth Low Energy) and USB or Bluetooth serial adapters (CAN ISO 15765-4, KWP2000, and ISO 9141-2).

To connect:

1. Plug the ELM327 adapter into your car's OBD2 port and turn the ignition on.
2. Open **Garage**, tap **Scan**, and pick your BLE or serial adapter (or **Demo Adapter [SIM]** to test without hardware).
3. Select your vehicle profile and tap **Connect**.

### iOS app

Requires Xcode 15+ and iOS 16.0+:

1. Open `ios/OBD2Monitor.xcodeproj` in Xcode.
2. Set your Development Team and Bundle Identifier under **Signing & Capabilities**.
3. Build and run on an iPhone with Bluetooth enabled.

### Rebuilding the frontend

`static/app.bundle.js` is checked in prebuilt from `static/src/`. If you edit JSX:

```bash
deno check static/src/main.jsx
deno bundle --platform=browser --minify=false -o static/app.bundle.js static/src/main.jsx
```

### Tests

```bash
.venv/bin/python -m unittest discover -v -s tests
```

## How it works

**Adapters and protocols.** Connects over CoreBluetooth or `bleak` BLE and USB/Bluetooth serial. Handles CAN multi-PID batching alongside legacy KWP2000 and ISO 9141-2 ECUs.

**Diagnostics.** Reads Mode `01` readiness monitors, Mode `03`/`07`/`0A` DTCs (including ISO-TP multi-frame and multi-ECU replies), Mode `06` on-board tests, and read-only ELM327 commands.

**Raw trip logging.** Every connected drive saves raw ECU samples to SQLite and exports plain time-series CSVs with no derived columns. Turning **Session Recording** off in Garage skips SQLite writes and polls only the metrics shown on the active tab.

**Shared schema.** `shared/obd_schema.json` and `shared/vehicle_profiles.json` define the SQLite columns, PIDs, and vehicle limits (`cylinders`, `displacement`, `aspiration`, `redline`, `coolant/boost` thresholds) used by Python, Swift, and React.

## Build notes

Vibecoded from scratch.

- **Model:** Gemini Hydrogen (medium), Antigravity
- **Skills:** `grill-me`, `pstack-code-review`, `pstack-unslop`
