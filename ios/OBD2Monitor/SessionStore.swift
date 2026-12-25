import Foundation
import SQLite3

private let SQLITE_TRANSIENT = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

final class SessionStore {
    private static let rawNumericKeys: [String] = [
        "hz", "poll_ms",
        "rpm", "speed", "coolant_temp", "throttle", "accel_pedal", "engine_load",
        "intake_temp", "map_kpa", "baro_kpa", "maf_gps", "rail_pressure_kpa",
        "timing_adv", "stft", "ltft", "o2_b1s1", "o2_b1s1_stft", "o2_b1s2",
        "o2_b1s2_stft", "ctrl_mod_v", "battery_v", "equiv_ratio", "cat_temp_b1s1",
        "ambient_temp", "oil_temp", "fuel_level_pct",
        "run_time_s", "mil_dist_km", "warmups_since_clear", "dist_since_clear_km",
    ]

    private static let rawTextKeys: [String] = ["fuel_status", "fuel_type"]

    private static let csvColumns: [String] = [
        "timestamp_iso", "elapsed_s", "hz", "poll_ms",
        "rpm", "speed", "coolant_temp", "throttle", "accel_pedal", "engine_load",
        "intake_temp", "map_kpa", "baro_kpa", "maf_gps", "rail_pressure_kpa",
        "timing_adv", "stft", "ltft", "o2_b1s1", "o2_b1s1_stft", "o2_b1s2",
        "o2_b1s2_stft", "ctrl_mod_v", "battery_v", "equiv_ratio", "cat_temp_b1s1",
        "ambient_temp", "oil_temp", "fuel_level_pct", "fuel_status", "fuel_type",
        "run_time_s", "mil_dist_km", "warmups_since_clear", "dist_since_clear_km",
    ]

    private let queue = DispatchQueue(label: "com.modaxe.obd2monitor.sessionstore")
    private var db: OpaquePointer?
    private var sessionStartTimes: [Int64: Double] = [:]

    private let isoFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(secondsFromGMT: 0)
        f.dateFormat = "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'"
        return f
    }()

    private let filenameDateFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(secondsFromGMT: 0)
        f.dateFormat = "yyyyMMdd_HHmmss"
        return f
    }()

    init() {
        queue.sync {
            openAndInitialize()
        }
    }

    deinit {
        queue.sync {
            if let db {
                sqlite3_close(db)
                self.db = nil
            }
        }
    }

    private func openAndInitialize() {
        guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
            return
        }
        let dbURL = docs.appendingPathComponent("obd2_sessions.db")
        var handle: OpaquePointer?
        let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX
        guard sqlite3_open_v2(dbURL.path, &handle, flags, nil) == SQLITE_OK, let handle else {
            if let handle { sqlite3_close(handle) }
            return
        }
        db = handle

        execSQL("PRAGMA journal_mode=WAL;")
        execSQL("PRAGMA foreign_keys=ON;")

        execSQL("""
        CREATE TABLE IF NOT EXISTS sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            started_at REAL NOT NULL,
            ended_at REAL,
            status TEXT NOT NULL,
            mode TEXT NOT NULL,
            address TEXT NOT NULL DEFAULT '',
            vehicle TEXT NOT NULL,
            vehicle_name TEXT NOT NULL,
            elm_version TEXT NOT NULL DEFAULT '',
            protocol TEXT NOT NULL DEFAULT '',
            supported_pids TEXT NOT NULL DEFAULT '[]',
            sample_count INTEGER NOT NULL DEFAULT 0
        );
        """)

        execSQL("""
        CREATE TABLE IF NOT EXISTS samples (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
            ts REAL NOT NULL,
            elapsed_s REAL NOT NULL,
            hz REAL,
            poll_ms REAL,
            rpm REAL,
            speed REAL,
            coolant_temp REAL,
            throttle REAL,
            accel_pedal REAL,
            engine_load REAL,
            intake_temp REAL,
            map_kpa REAL,
            baro_kpa REAL,
            maf_gps REAL,
            rail_pressure_kpa REAL,
            timing_adv REAL,
            stft REAL,
            ltft REAL,
            o2_b1s1 REAL,
            o2_b1s1_stft REAL,
            o2_b1s2 REAL,
            o2_b1s2_stft REAL,
            ctrl_mod_v REAL,
            battery_v REAL,
            equiv_ratio REAL,
            cat_temp_b1s1 REAL,
            ambient_temp REAL,
            oil_temp REAL,
            fuel_level_pct REAL,
            fuel_status TEXT,
            fuel_type TEXT,
            run_time_s REAL,
            mil_dist_km REAL,
            warmups_since_clear INTEGER,
            dist_since_clear_km REAL
        );
        """)

        execSQL("CREATE INDEX IF NOT EXISTS idx_samples_session_ts ON samples(session_id, ts);")

        // Migrate existing databases that lack fuel_level_pct.
        var hasFuelLevelPct = false
        var pragmaStmt: OpaquePointer?
        if sqlite3_prepare_v2(db, "PRAGMA table_info(samples);", -1, &pragmaStmt, nil) == SQLITE_OK, let pragmaStmt {
            defer { sqlite3_finalize(pragmaStmt) }
            while sqlite3_step(pragmaStmt) == SQLITE_ROW {
                if colText(pragmaStmt, 1) == "fuel_level_pct" {
                    hasFuelLevelPct = true
                    break
                }
            }
        }
        if !hasFuelLevelPct {
            execSQL("ALTER TABLE samples ADD COLUMN fuel_level_pct REAL;")
        }

        // Crash recovery: close any session left in 'recording' state from a prior run.
        execSQL("""
        UPDATE sessions
        SET status = 'interrupted',
            ended_at = COALESCE((SELECT MAX(ts) FROM samples WHERE session_id = sessions.id), started_at)
        WHERE status = 'recording';
        """)
    }

    @discardableResult
    private func execSQL(_ sql: String) -> Bool {
        guard let db else { return false }
        return sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK
    }

    func startSession(
        mode: String,
        address: String,
        vehicle: String,
        vehicleName: String,
        elmVersion: String,
        protocolName: String,
        supportedPids: [String]
    ) -> Int64 {
        queue.sync {
            guard let db else { return 0 }
            let now = Date().timeIntervalSince1970
            let pidsJSON: String = {
                if let data = try? JSONSerialization.data(withJSONObject: supportedPids),
                   let str = String(data: data, encoding: .utf8) {
                    return str
                }
                return "[]"
            }()

            let sql = """
            INSERT INTO sessions (started_at, status, mode, address, vehicle, vehicle_name, elm_version, protocol, supported_pids, sample_count)
            VALUES (?, 'recording', ?, ?, ?, ?, ?, ?, ?, 0);
            """
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
                return 0
            }
            defer { sqlite3_finalize(stmt) }

            sqlite3_bind_double(stmt, 1, now)
            bindText(stmt, index: 2, value: mode)
            bindText(stmt, index: 3, value: address)
            bindText(stmt, index: 4, value: vehicle)
            bindText(stmt, index: 5, value: vehicleName)
            bindText(stmt, index: 6, value: elmVersion)
            bindText(stmt, index: 7, value: protocolName)
            bindText(stmt, index: 8, value: pidsJSON)

            guard sqlite3_step(stmt) == SQLITE_DONE else { return 0 }
            let sid = sqlite3_last_insert_rowid(db)
            sessionStartTimes[sid] = now
            return sid
        }
    }

    func recordSample(sessionId: Int64, metrics: [String: Any]) {
        guard sessionId > 0 else { return }
        queue.sync {
            guard let db else { return }

            let ts = doubleVal(metrics["timestamp"]) ?? Date().timeIntervalSince1970
            let startedAt = sessionStartTimes[sessionId] ?? lookupStartTime(sessionId: sessionId) ?? ts
            sessionStartTimes[sessionId] = startedAt
            let elapsedS = max(0.0, round((ts - startedAt) * 1000.0) / 1000.0)

            let insertSQL = """
            INSERT INTO samples (
                session_id, ts, elapsed_s,
                hz, poll_ms,
                rpm, speed, coolant_temp, throttle, accel_pedal, engine_load,
                intake_temp, map_kpa, baro_kpa, maf_gps, rail_pressure_kpa,
                timing_adv, stft, ltft, o2_b1s1, o2_b1s1_stft, o2_b1s2,
                o2_b1s2_stft, ctrl_mod_v, battery_v, equiv_ratio, cat_temp_b1s1,
                ambient_temp, oil_temp, fuel_level_pct,
                run_time_s, mil_dist_km, warmups_since_clear, dist_since_clear_km,
                fuel_status, fuel_type
            ) VALUES (
                ?, ?, ?,
                ?, ?,
                ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?, ?,
                ?, ?
            );
            """

            var insertStmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, insertSQL, -1, &insertStmt, nil) == SQLITE_OK, let insertStmt else {
                return
            }
            defer { sqlite3_finalize(insertStmt) }

            execSQL("BEGIN IMMEDIATE;")

            sqlite3_bind_int64(insertStmt, 1, sessionId)
            sqlite3_bind_double(insertStmt, 2, ts)
            sqlite3_bind_double(insertStmt, 3, elapsedS)

            var paramIdx: Int32 = 4
            for key in Self.rawNumericKeys {
                if let val = doubleVal(metrics[key]) {
                    if key == "warmups_since_clear" {
                        sqlite3_bind_int64(insertStmt, paramIdx, Int64(val.rounded()))
                    } else {
                        sqlite3_bind_double(insertStmt, paramIdx, val)
                    }
                } else {
                    sqlite3_bind_null(insertStmt, paramIdx)
                }
                paramIdx += 1
            }

            for key in Self.rawTextKeys {
                if let str = stringVal(metrics[key]) {
                    bindText(insertStmt, index: paramIdx, value: str)
                } else {
                    sqlite3_bind_null(insertStmt, paramIdx)
                }
                paramIdx += 1
            }

            guard sqlite3_step(insertStmt) == SQLITE_DONE else {
                execSQL("ROLLBACK;")
                return
            }

            let updateSQL = "UPDATE sessions SET sample_count = sample_count + 1 WHERE id = ?;"
            var updateStmt: OpaquePointer?
            if sqlite3_prepare_v2(db, updateSQL, -1, &updateStmt, nil) == SQLITE_OK, let updateStmt {
                defer { sqlite3_finalize(updateStmt) }
                sqlite3_bind_int64(updateStmt, 1, sessionId)
                if sqlite3_step(updateStmt) != SQLITE_DONE {
                    execSQL("ROLLBACK;")
                    return
                }
            }

            execSQL("COMMIT;")
        }
    }

    func endSession(sessionId: Int64, status: String = "completed") {
        guard sessionId > 0 else { return }
        queue.sync {
            guard let db else { return }
            let now = Date().timeIntervalSince1970
            let sql = "UPDATE sessions SET ended_at = ?, status = ? WHERE id = ? AND status = 'recording';"
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else { return }
            defer { sqlite3_finalize(stmt) }
            sqlite3_bind_double(stmt, 1, now)
            bindText(stmt, index: 2, value: status)
            sqlite3_bind_int64(stmt, 3, sessionId)
            sqlite3_step(stmt)
            sessionStartTimes.removeValue(forKey: sessionId)
        }
    }

    func listSessions() -> [[String: Any]] {
        queue.sync {
            guard let db else { return [] }
            let sql = """
            SELECT id, started_at, ended_at, status, mode, address, vehicle, vehicle_name, elm_version, protocol, sample_count
            FROM sessions
            ORDER BY started_at DESC, id DESC;
            """
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else { return [] }
            defer { sqlite3_finalize(stmt) }

            var results: [[String: Any]] = []
            let now = Date().timeIntervalSince1970
            while sqlite3_step(stmt) == SQLITE_ROW {
                let id = sqlite3_column_int64(stmt, 0)
                let startedAt = sqlite3_column_double(stmt, 1)
                let endedAt: Double? = sqlite3_column_type(stmt, 2) == SQLITE_NULL ? nil : sqlite3_column_double(stmt, 2)
                let status = colText(stmt, 3)
                let mode = colText(stmt, 4)
                let address = colText(stmt, 5)
                let vehicle = colText(stmt, 6)
                let vehicleName = colText(stmt, 7)
                let elmVersion = colText(stmt, 8)
                let proto = colText(stmt, 9)
                let sampleCount = sqlite3_column_int64(stmt, 10)

                let durationS = max(0.0, round(((endedAt ?? now) - startedAt) * 10.0) / 10.0)
                let item: [String: Any] = [
                    "id": id,
                    "started_at": startedAt,
                    "started_at_iso": formatISO(startedAt),
                    "ended_at": endedAt ?? NSNull(),
                    "ended_at_iso": endedAt.map { formatISO($0) } ?? NSNull(),
                    "duration_s": durationS,
                    "status": status,
                    "mode": mode,
                    "address": address,
                    "vehicle": vehicle,
                    "vehicle_name": vehicleName,
                    "elm_version": elmVersion,
                    "protocol": proto,
                    "sample_count": sampleCount,
                ]
                results.append(item)
            }
            return results
        }
    }

    func getSessionTrends(limit: Int = 30) -> [String: Any] {
        queue.sync {
            let emptySummary: [String: Any] = [
                "total_sessions": 0,
                "latest_battery_v": NSNull(),
                "avg_battery_v": NSNull(),
                "avg_ltft": NSNull(),
                "max_coolant_temp": NSNull(),
            ]
            guard let db else {
                return ["sessions": [], "summary": emptySummary]
            }

            let clampedLimit = max(1, limit)
            let sql = """
            SELECT
                s.id, s.started_at, s.ended_at, s.status, s.mode, s.vehicle, s.vehicle_name, s.sample_count,
                AVG(m.battery_v), MIN(m.battery_v), AVG(m.ctrl_mod_v),
                AVG(m.ltft), AVG(m.stft), MAX(m.coolant_temp),
                AVG(m.speed), MAX(m.speed), MAX(m.rpm)
            FROM sessions s
            LEFT JOIN samples m ON m.session_id = s.id
            WHERE s.status IN ('completed', 'interrupted') OR s.sample_count > 0
            GROUP BY s.id
            ORDER BY s.started_at DESC, s.id DESC
            LIMIT ?;
            """
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else {
                return ["sessions": [], "summary": emptySummary]
            }
            defer { sqlite3_finalize(stmt) }
            sqlite3_bind_int(stmt, 1, Int32(clampedLimit))

            var sessions: [[String: Any]] = []
            var latestBatteryV: Double?
            var batteryValues: [Double] = []
            var ltftValues: [Double] = []
            var maxCoolantOverall: Double?

            while sqlite3_step(stmt) == SQLITE_ROW {
                let id = sqlite3_column_int64(stmt, 0)
                let startedAt = sqlite3_column_double(stmt, 1)
                let endedAt: Double? = sqlite3_column_type(stmt, 2) == SQLITE_NULL ? nil : sqlite3_column_double(stmt, 2)
                let status = colText(stmt, 3)
                let mode = colText(stmt, 4)
                let vehicle = colText(stmt, 5)
                let vehicleName = colText(stmt, 6)
                let sampleCount = sqlite3_column_int64(stmt, 7)

                let avgBatteryV = colOptionalDouble(stmt, 8, decimals: 2)
                let minBatteryV = colOptionalDouble(stmt, 9, decimals: 2)
                let avgCtrlModV = colOptionalDouble(stmt, 10, decimals: 2)
                let avgLtft = colOptionalDouble(stmt, 11, decimals: 2)
                let avgStft = colOptionalDouble(stmt, 12, decimals: 2)
                let maxCoolantTemp = colOptionalDouble(stmt, 13, decimals: 1)
                let avgSpeed = colOptionalDouble(stmt, 14, decimals: 1)
                let maxSpeed = colOptionalDouble(stmt, 15, decimals: 1)
                let maxRpm = colOptionalDouble(stmt, 16, decimals: 0)

                if let b = avgBatteryV {
                    if latestBatteryV == nil { latestBatteryV = b }
                    batteryValues.append(b)
                }
                if let l = avgLtft {
                    ltftValues.append(l)
                }
                if let c = maxCoolantTemp {
                    maxCoolantOverall = maxCoolantOverall.map { max($0, c) } ?? c
                }

                let durationS: Any = endedAt.map { max(0.0, (($0 - startedAt) * 1000.0).rounded() / 1000.0) } ?? NSNull()
                sessions.append([
                    "id": id,
                    "started_at": startedAt,
                    "started_at_iso": formatISO(startedAt),
                    "duration_s": durationS,
                    "vehicle": vehicle,
                    "vehicle_name": vehicleName,
                    "mode": mode,
                    "status": status,
                    "sample_count": sampleCount,
                    "avg_battery_v": avgBatteryV ?? NSNull(),
                    "min_battery_v": minBatteryV ?? NSNull(),
                    "avg_ctrl_mod_v": avgCtrlModV ?? NSNull(),
                    "avg_ltft": avgLtft ?? NSNull(),
                    "avg_stft": avgStft ?? NSNull(),
                    "max_coolant_temp": maxCoolantTemp ?? NSNull(),
                    "avg_speed": avgSpeed ?? NSNull(),
                    "max_speed": maxSpeed ?? NSNull(),
                    "max_rpm": maxRpm ?? NSNull(),
                ])
            }

            let overallAvgBattery: Double? = batteryValues.isEmpty
                ? nil
                : round((batteryValues.reduce(0.0, +) / Double(batteryValues.count)) * 100.0) / 100.0
            let overallAvgLtft: Double? = ltftValues.isEmpty
                ? nil
                : round((ltftValues.reduce(0.0, +) / Double(ltftValues.count)) * 100.0) / 100.0

            let summary: [String: Any] = [
                "total_sessions": sessions.count,
                "latest_battery_v": latestBatteryV ?? NSNull(),
                "avg_battery_v": overallAvgBattery ?? NSNull(),
                "avg_ltft": overallAvgLtft ?? NSNull(),
                "max_coolant_temp": maxCoolantOverall ?? NSNull(),
            ]
            return ["sessions": sessions, "summary": summary]
        }
    }

    func exportSessionCSV(sessionId: Int64) -> (filename: String, csv: String)? {
        queue.sync {
            guard let db else { return nil }

            let metaSQL = "SELECT started_at, mode, vehicle FROM sessions WHERE id = ?;"
            var metaStmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, metaSQL, -1, &metaStmt, nil) == SQLITE_OK, let metaStmt else { return nil }
            defer { sqlite3_finalize(metaStmt) }
            sqlite3_bind_int64(metaStmt, 1, sessionId)
            guard sqlite3_step(metaStmt) == SQLITE_ROW else { return nil }

            let startedAt = sqlite3_column_double(metaStmt, 0)
            let mode = sanitizeFilenamePart(colText(metaStmt, 1))
            let vehicle = sanitizeFilenamePart(colText(metaStmt, 2))
            let stamp = filenameDateFormatter.string(from: Date(timeIntervalSince1970: startedAt))
            let filename = "obd2_\(vehicle)_\(mode)_\(stamp)Z_s\(sessionId).csv"

            var lines: [String] = [Self.csvColumns.joined(separator: ",")]

            let sampleSQL = """
            SELECT ts, elapsed_s, hz, poll_ms,
                   rpm, speed, coolant_temp, throttle, accel_pedal, engine_load,
                   intake_temp, map_kpa, baro_kpa, maf_gps, rail_pressure_kpa,
                   timing_adv, stft, ltft, o2_b1s1, o2_b1s1_stft, o2_b1s2,
                   o2_b1s2_stft, ctrl_mod_v, battery_v, equiv_ratio, cat_temp_b1s1,
                   ambient_temp, oil_temp, fuel_level_pct, fuel_status, fuel_type,
                   run_time_s, mil_dist_km, warmups_since_clear, dist_since_clear_km
            FROM samples
            WHERE session_id = ?
            ORDER BY ts ASC, id ASC;
            """
            var sampleStmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, sampleSQL, -1, &sampleStmt, nil) == SQLITE_OK, let sampleStmt else {
                return (filename: filename, csv: lines.joined(separator: "\n") + "\n")
            }
            defer { sqlite3_finalize(sampleStmt) }
            sqlite3_bind_int64(sampleStmt, 1, sessionId)

            let colCount = sqlite3_column_count(sampleStmt)
            while sqlite3_step(sampleStmt) == SQLITE_ROW {
                var row: [String] = []
                row.reserveCapacity(Int(colCount))

                let ts = sqlite3_column_double(sampleStmt, 0)
                row.append(formatISO(ts))

                for idx in 1..<colCount {
                    switch sqlite3_column_type(sampleStmt, idx) {
                    case SQLITE_NULL:
                        row.append("")
                    case SQLITE_INTEGER:
                        row.append(String(sqlite3_column_int64(sampleStmt, idx)))
                    case SQLITE_FLOAT:
                        row.append(String(sqlite3_column_double(sampleStmt, idx)))
                    case SQLITE_TEXT:
                        row.append(escapeCSV(colText(sampleStmt, idx)))
                    default:
                        row.append("")
                    }
                }
                lines.append(row.joined(separator: ","))
            }

            return (filename: filename, csv: lines.joined(separator: "\n") + "\n")
        }
    }

    func deleteSession(sessionId: Int64) -> String {
        queue.sync {
            guard let db else { return "not_found" }

            let checkSQL = "SELECT status FROM sessions WHERE id = ?;"
            var checkStmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, checkSQL, -1, &checkStmt, nil) == SQLITE_OK, let checkStmt else {
                return "not_found"
            }
            defer { sqlite3_finalize(checkStmt) }
            sqlite3_bind_int64(checkStmt, 1, sessionId)
            guard sqlite3_step(checkStmt) == SQLITE_ROW else {
                return "not_found"
            }
            let status = colText(checkStmt, 0)
            if status == "recording" {
                return "recording"
            }

            let delSQL = "DELETE FROM sessions WHERE id = ?;"
            var delStmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, delSQL, -1, &delStmt, nil) == SQLITE_OK, let delStmt else {
                return "not_found"
            }
            defer { sqlite3_finalize(delStmt) }
            sqlite3_bind_int64(delStmt, 1, sessionId)
            guard sqlite3_step(delStmt) == SQLITE_DONE else {
                return "not_found"
            }
            sessionStartTimes.removeValue(forKey: sessionId)
            return "deleted"
        }
    }

    // MARK: - Helpers

    private func lookupStartTime(sessionId: Int64) -> Double? {
        guard let db else { return nil }
        let sql = "SELECT started_at FROM sessions WHERE id = ?;"
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else { return nil }
        defer { sqlite3_finalize(stmt) }
        sqlite3_bind_int64(stmt, 1, sessionId)
        guard sqlite3_step(stmt) == SQLITE_ROW else { return nil }
        return sqlite3_column_double(stmt, 0)
    }

    private func bindText(_ stmt: OpaquePointer, index: Int32, value: String) {
        value.withCString { cStr in
            sqlite3_bind_text(stmt, index, cStr, -1, SQLITE_TRANSIENT)
        }
    }

    private func colText(_ stmt: OpaquePointer, _ index: Int32) -> String {
        guard let cStr = sqlite3_column_text(stmt, index) else { return "" }
        return String(cString: cStr)
    }

    private func colOptionalDouble(_ stmt: OpaquePointer, _ index: Int32, decimals: Int = 2) -> Double? {
        guard sqlite3_column_type(stmt, index) != SQLITE_NULL else { return nil }
        let v = sqlite3_column_double(stmt, index)
        guard v.isFinite else { return nil }
        let factor = pow(10.0, Double(decimals))
        return (v * factor).rounded() / factor
    }

    private func doubleVal(_ v: Any?) -> Double? {
        guard let v else { return nil }
        if v is NSNull || v is Bool { return nil }
        if let d = v as? Double { return d.isFinite ? d : nil }
        if let i = v as? Int { return Double(i) }
        if let n = v as? NSNumber {
            let d = n.doubleValue
            return d.isFinite ? d : nil
        }
        return nil
    }

    private func stringVal(_ v: Any?) -> String? {
        guard let s = v as? String, !s.isEmpty else { return nil }
        return s
    }

    private func formatISO(_ epoch: Double) -> String {
        isoFormatter.string(from: Date(timeIntervalSince1970: epoch))
    }

    private func sanitizeFilenamePart(_ raw: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "_-"))
        let cleaned = raw.unicodeScalars.map { allowed.contains($0) ? Character($0) : "_" }
        let s = String(cleaned)
        return s.isEmpty ? "unknown" : s
    }

    private func escapeCSV(_ value: String) -> String {
        if value.contains(",") || value.contains("\"") || value.contains("\n") || value.contains("\r") {
            return "\"" + value.replacingOccurrences(of: "\"", with: "\"\"") + "\""
        }
        return value
    }
}
