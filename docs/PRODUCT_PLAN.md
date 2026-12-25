# OBD2 Monitor — Product Plan & TestFlight v1 Roadmap

*Last updated: 2026-12-26*

## 1. Product Vision & Positioning
**"BeepBeep UX + Mechanic-Grade Truth"**

- **Target Audience:**
  - **Primary:** Indian DIY car owners & enthusiasts (daily fuel spend in ₹, PUC/emission health, driving smoothness/efficiency, multi-car households).
  - **Secondary:** Used-car buyers & pre-purchase inspectors (1-tap tamper check, readiness monitors, red-flag summary).
- **Inspiration & Differentiation:**
  - Inspired by [beepbeephub.com](https://beepbeephub.com) (friendly Tripper + Mechanic split, zero ads, privacy-first local storage).
  - Differentiated by deeper diagnostic rigor: Mode `06` on-board test decoding, `0131`/`0130` cleared-code tamper detection, O2 B1S1/B1S2 catalyst analysis (including single-O2 `0xFF` calibration handling), and raw time-series SQLite-to-CSV exports with zero derived pollution.
- **Business Model:** Free, zero ads, privacy-first local storage (`obd2_sessions.db`) to validate demand in the market.
- **Launch Strategy:** **iOS TestFlight / App Store first** (built on existing Swift + WKWebView + CoreBluetooth app), then Android port once validated.

---

## 2. Core Feature Pillars

### A. Health Passport ("Vehicle Health & Stats") — *Read-Only Offline Wedge*
100% deterministic, offline, instant verdict with zero AI/server dependency and **zero write actions**:
- **Single Unified Verdict (`PASS` / `CAUTION` / `RED FLAG`):** Combines used-car tamper checks and PUC/emission readiness into one card with 3 grouped check sections:
  1. **Tamper & Faults:** `0131` (km since codes cleared), `0130` (warm-ups since clear), `0101` readiness monitors, `03`/`07`/`0A` (stored/pending/permanent DTCs), and Mode `06` on-board test pass/fail counts.
  2. **Emissions & PUC:** Catalyst readiness (`0101`), Closed-Loop status (`0103`), Catalyst temp (`013C`), `STFT`/`LTFT` trim health, and `O2 B1S1` / `B1S2` (properly handling single-O2 `0xFF` calibration).
  3. **12V & Thermal:** `battery_v` / `ctrl_mod_v` resting & charging health + coolant temp.
- **Read-Only Faults & Mode `06`:** Safe `Read codes` and `Mode 06 On-Board Tests` live in `Passport`, plus **Share Report**.
- **Separate ECU Write / Maintenance (`Garage`):** `Clear Fault Codes (Mode 04)` is isolated in a dedicated **ECU Write / Maintenance** card at the bottom of `Garage` with double confirmation.

### B. Live Dashboard (`Overview | Charts | Mechanic` Progressive Disclosure)
Keeps 100% of existing telemetry, charting, and debug tools while keeping mobile clean:
- **`Overview` (default):** All 6 KPI cards, Driving Score + 0–60/0–100 Performance Timer, and Active Out-of-Normal Anomalies.
- **`Charts`:** All 5 chart groups (`O2 & Catalyst`, `Fuel Trims & Rail`, `Drive`, `Turbo & Air`, `Temperatures`) + `Custom compare` (`Normalize 0–100%`).
- **`Mechanic`:** Full live PIDs table (with min/max & `Show unsupported`), Alerts log, and strictly read-only Raw Console.
- *(Desktop/iPad widths keep Overview, Charts, and Mechanic visible together.)*

### C. Tripper: Drive Stories & Long-Term Trends
Built on top of the existing `SessionStore` SQLite database (`sessions` + raw `samples`):
1. **Post-Drive Summary ("Drive Story"):** Shown right after disconnect — duration, distance, fuel spent (₹), smoothness/eco score, harsh accel/brake events, and any anomalies flagged during the drive. (Kept strictly separate from raw CSV exports.)
2. **Long-Term Health Trends:** Cross-session SQLite queries tracking resting battery voltage drop, LTFT drift, and fuel efficiency over weeks.
3. **Phone-Only Trip Mode (Phase 2):** Optional CoreLocation/CoreMotion logging without an OBD dongle.

### D. My Garage & Custom Car Builder
- Keep `Generic` auto-detect (`supported_pids` + `0151` capabilities).
- Replace/augment hardcoded vehicle presets with a local **Custom Car Builder** (`localStorage` / SQLite):
  - Car nickname, displacement (cc), cylinder count, Turbo/NA, Fuel type (Petrol / E20 / Diesel), Redline RPM, and Fuel price (₹/L).
  - Seamless multi-car switching for households with 2+ cars.

### E. Onboarding & Adapter Reliability
- **First-Run Demo Mode:** New users can explore Live, Charts, Health Passport, and Sessions CSV without owning a dongle yet.
- **Adapter Compatibility Tester:** 1-tap diagnostic check for cheap ELM327 v1.5/v2.1 BLE clones with clear pairing guidance.
- **Raw Snapshot & CSV Sharing:** 1-tap raw telemetry snapshot (`Share Report` / Header Share) and raw SQLite-to-CSV export in `Trips` for sharing clean session/diagnostic data externally (e.g., to Gemini).

---

## 3. Phased TestFlight v1 Roadmap

| Phase | Scope | Key Deliverables |
| --- | --- | --- |
| **Phase 1: App Shell & Garage** | Custom Car Builder + Onboarding | Custom car CRUD, `Generic` fallback, first-run Demo prompt, Apple Developer Program enrollment for TestFlight |
| **Phase 2: Health Passport & Drive Story** | Offline Diagnostics + Post-Drive Card | 1-tap Used-Car Checkup, 1-tap PUC Readiness, Post-Drive Summary sheet on disconnect |
| **Phase 3: Long-Term Trends** | Multi-session Insights | Cross-session battery/LTFT/efficiency trends, clean raw snapshot & CSV sharing to external tools (in-app AI deferred) |
| **Phase 4: TestFlight Beta** | Real-world Validation | Beta test with Indian car communities (ELM327 v1.5/v2.1, Vgate, Modaxe) before Android port |

---

## 4. Non-Negotiable Invariants
- **Raw CSV Integrity:** Exported session CSVs remain 100% raw ECU/adapter time-series data (no derived metrics).
- **Read-Only Safety:** Console remains strictly read-only; DTC clear (`04`) always requires double confirmation.
- **Compatibility:** Must continue working cleanly across both modern CAN (`i20`) and older KWP2000/ISO 9141-2 (`Alto 800`) ECUs.

---

## 5. Change Log
- **2026-12-26:** Initial product plan drafted from `/grill-me` product interview.
- **2026-12-26 (v1 Build):** Updated `Live` tab to preserve 100% of existing KPIs, charts, Driving Score, Performance Timer, PIDs, Alerts, and Read-Only Console via `Overview | Charts | Mechanic` progressive disclosure; implementing Custom Car Builder (`custom_profile`), `Passport` (Used-Car & PUC Checkups), `Trips` (Drive Stories + Cross-Session Trends + Raw CSV), `Garage`, and Opt-In AI Mechanic.
- **2026-12-26 (iOS Polish & AI Removal):** Removed in-app AI Mechanic modal/key/buttons in favor of clean Raw Snapshot & CSV sharing to Gemini; added iPhone 16 full-screen `env(safe-area-inset-top/bottom)` support & `/api/theme` status bar sync; moved primary mobile navigation to a fixed bottom tab bar (`Passport | Live | Trips | Garage`) with compact single-row header; added Light & AMOLED Dark themes, KPI block gauges, and `012F` fuel level PID.
- **2026-12-26 (IA Alignment):** Reordered tabs to `Live · Passport · Trips · Garage` (always launching on `Live` with a compact Connect/Demo banner when disconnected); unified Used-Car + PUC checks into a single **Vehicle Health & Stats** Passport (3 grouped sections, strictly read-only); isolated **Clear Fault Codes (Mode 04)** into a separate **ECU Write / Maintenance** card in `Garage`.
