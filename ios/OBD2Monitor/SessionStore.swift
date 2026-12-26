import Foundation
import SQLite3

private let SQLITE_TRANSIENT = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

final class SessionStore {
    private let queue = DispatchQueue(label: "com.obd2scanner.app.sessionstore")
    private var db: OpaquePointer?
    private var insertStmt: OpaquePointer?
    private var updateCountStmt: OpaquePointer?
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
            if let insertStmt {
                sqlite3_finalize(insertStmt)
                self.insertStmt = nil
            }
            if let updateCountStmt {
                sqlite3_finalize(updateCountStmt)
                self.updateCountStmt = nil
            }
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

        let sampleColsDDL = GeneratedSchema.sampleColumns
            .map { "\($0.key) \($0.sqlType)" }
            .joined(separator: ",\n            ")
        execSQL("""
        CREATE TABLE IF NOT EXISTS samples (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
            ts REAL NOT NULL,
            elapsed_s REAL NOT NULL,
            hz REAL,
            poll_ms REAL,
            \(sampleColsDDL)
        );
        """)

        execSQL("CREATE INDEX IF NOT EXISTS idx_samples_session_ts ON samples(session_id, ts);")

        // Migrate existing databases lacking any newer schema columns.
        var existingCols: Set<String> = []
        var pragmaStmt: OpaquePointer?
        if sqlite3_prepare_v2(db, "PRAGMA table_info(samples);", -1, &pragmaStmt, nil) == SQLITE_OK, let pragmaStmt {
            defer { sqlite3_finalize(pragmaStmt) }
            while sqlite3_step(pragmaStmt) == SQLITE_ROW {
                let name = colText(pragmaStmt, 1)
                if !name.isEmpty {
                    existingCols.insert(name)
                }
            }
        }
        for col in GeneratedSchema.sampleColumns where !existingCols.contains(col.key) {
            execSQL("ALTER TABLE samples ADD COLUMN \(col.key) \(col.sqlType);")
        }

        // Crash recovery: close any session left in 'recording' state from a prior run.
        execSQL("""
        UPDATE sessions
        SET status = 'interrupted',
            ended_at = COALESCE((SELECT MAX(ts) FROM samples WHERE session_id = sessions.id), started_at)
        WHERE status = 'recording';
        """)

        let insertCols = (["session_id", "ts", "elapsed_s", "hz", "poll_ms"] + GeneratedSchema.sampleColumns.map(\.key))
            .joined(separator: ", ")
        let placeholders = Array(repeating: "?", count: 5 + GeneratedSchema.sampleColumns.count)
            .joined(separator: ", ")
        let insertSQL = "INSERT INTO samples (\(insertCols)) VALUES (\(placeholders));"
        sqlite3_prepare_v2(db, insertSQL, -1, &insertStmt, nil)

        let updateSQL = "UPDATE sessions SET sample_count = sample_count + 1 WHERE id = ?;"
        sqlite3_prepare_v2(db, updateSQL, -1, &updateCountStmt, nil)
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
            guard db != nil, let insertStmt else { return }

            let ts = doubleVal(metrics["timestamp"]) ?? Date().timeIntervalSince1970
            let startedAt = sessionStartTimes[sessionId] ?? lookupStartTime(sessionId: sessionId) ?? ts
            sessionStartTimes[sessionId] = startedAt
            let elapsedS = max(0.0, round((ts - startedAt) * 1000.0) / 1000.0)

            sqlite3_reset(insertStmt)
            sqlite3_clear_bindings(insertStmt)

            execSQL("BEGIN IMMEDIATE;")

            sqlite3_bind_int64(insertStmt, 1, sessionId)
            sqlite3_bind_double(insertStmt, 2, ts)
            sqlite3_bind_double(insertStmt, 3, elapsedS)
            bindOptionalDouble(insertStmt, index: 4, value: doubleVal(metrics["hz"]))
            bindOptionalDouble(insertStmt, index: 5, value: doubleVal(metrics["poll_ms"]))

            for (offset, col) in GeneratedSchema.sampleColumns.enumerated() {
                let paramIdx = Int32(offset + 6)
                switch col.bind {
                case .double:
                    bindOptionalDouble(insertStmt, index: paramIdx, value: doubleVal(metrics[col.key]))
                case .intOrDouble:
                    if let val = doubleVal(metrics[col.key]) {
                        sqlite3_bind_int64(insertStmt, paramIdx, Int64(val.rounded()))
                    } else {
                        sqlite3_bind_null(insertStmt, paramIdx)
                    }
                case .text:
                    if let str = stringVal(metrics[col.key]) {
                        bindText(insertStmt, index: paramIdx, value: str)
                    } else {
                        sqlite3_bind_null(insertStmt, paramIdx)
                    }
                }
            }

            guard sqlite3_step(insertStmt) == SQLITE_DONE else {
                execSQL("ROLLBACK;")
                return
            }

            if let updateCountStmt {
                sqlite3_reset(updateCountStmt)
                sqlite3_clear_bindings(updateCountStmt)
                sqlite3_bind_int64(updateCountStmt, 1, sessionId)
                if sqlite3_step(updateCountStmt) != SQLITE_DONE {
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

    private func computeSessionSampleStats(db: OpaquePointer) -> [Int64: [String: Any]] {
        var stats: [Int64: [String: Any]] = [:]
        let aggSQL = """
        SELECT session_id, AVG(battery_v), MAX(coolant_temp), MAX(speed), MAX(rpm)
        FROM samples
        GROUP BY session_id;
        """
        var aggStmt: OpaquePointer?
        if sqlite3_prepare_v2(db, aggSQL, -1, &aggStmt, nil) == SQLITE_OK, let aggStmt {
            defer { sqlite3_finalize(aggStmt) }
            while sqlite3_step(aggStmt) == SQLITE_ROW {
                let sid = sqlite3_column_int64(aggStmt, 0)
                var entry: [String: Any] = [:]
                if sqlite3_column_type(aggStmt, 1) != SQLITE_NULL {
                    entry["avg_battery_v"] = round(sqlite3_column_double(aggStmt, 1) * 100.0) / 100.0
                }
                if sqlite3_column_type(aggStmt, 2) != SQLITE_NULL {
                    entry["max_coolant_temp"] = round(sqlite3_column_double(aggStmt, 2) * 10.0) / 10.0
                }
                if sqlite3_column_type(aggStmt, 3) != SQLITE_NULL {
                    entry["max_speed"] = round(sqlite3_column_double(aggStmt, 3) * 10.0) / 10.0
                }
                if sqlite3_column_type(aggStmt, 4) != SQLITE_NULL {
                    entry["max_rpm"] = Int(round(sqlite3_column_double(aggStmt, 4)))
                }
                stats[sid] = entry
            }
        }

        let speedSQL = """
        SELECT session_id, ts, speed
        FROM samples
        WHERE speed IS NOT NULL
        ORDER BY session_id ASC, ts ASC, id ASC;
        """
        var speedStmt: OpaquePointer?
        if sqlite3_prepare_v2(db, speedSQL, -1, &speedStmt, nil) == SQLITE_OK, let speedStmt {
            defer { sqlite3_finalize(speedStmt) }
            var prevSid: Int64?
            var prevTs: Double = 0
            var prevSpeed: Double = 0
            var distBySid: [Int64: Double] = [:]
            var countBySid: [Int64: Int] = [:]
            while sqlite3_step(speedStmt) == SQLITE_ROW {
                let sid = sqlite3_column_int64(speedStmt, 0)
                let ts = sqlite3_column_double(speedStmt, 1)
                let spd = max(0.0, sqlite3_column_double(speedStmt, 2))
                countBySid[sid, default: 0] += 1
                if prevSid == sid {
                    let dt = ts - prevTs
                    if dt > 0.0 && dt <= 5.0 {
                        distBySid[sid, default: 0.0] += ((prevSpeed + spd) / 2.0) * (dt / 3600.0)
                    }
                }
                prevSid = sid
                prevTs = ts
                prevSpeed = spd
            }
            for (sid, cnt) in countBySid where cnt >= 2 {
                var entry = stats[sid] ?? [:]
                entry["trip_km"] = round((distBySid[sid] ?? 0.0) * 100.0) / 100.0
                stats[sid] = entry
            }
        }
        return stats
    }

    func listSessions() -> [[String: Any]] {
        queue.sync {
            guard let db else { return [] }
            let sampleStats = computeSessionSampleStats(db: db)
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
                let st = sampleStats[id] ?? [:]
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
                results.append([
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
                    "trip_km": st["trip_km"] ?? NSNull(),
                    "avg_battery_v": st["avg_battery_v"] ?? NSNull(),
                    "max_coolant_temp": st["max_coolant_temp"] ?? NSNull(),
                    "max_speed": st["max_speed"] ?? NSNull(),
                    "max_rpm": st["max_rpm"] ?? NSNull(),
                ])
            }
            return results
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

            var lines: [String] = [GeneratedSchema.csvColumns.joined(separator: ",")]

            let selectCols = (["ts", "elapsed_s", "hz", "poll_ms"] + GeneratedSchema.sampleColumns.map(\.key))
                .joined(separator: ", ")
            let sampleSQL = """
            SELECT \(selectCols)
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
            if colText(checkStmt, 0) == "recording" {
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

    private func bindOptionalDouble(_ stmt: OpaquePointer, index: Int32, value: Double?) {
        if let value {
            sqlite3_bind_double(stmt, index, value)
        } else {
            sqlite3_bind_null(stmt, index)
        }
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
