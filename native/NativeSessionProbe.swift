import Foundation
import CryptoKit
import SQLite3

// Experimental native verification probe for P2.3.
// - verify-model: computes the same model manifest digest as Python stage_artifacts.model_digest.
// - read-store / write-store: checks bidirectional SQLite compatibility with Python Store/RevisionStore.
// No network access and no Python dependency.

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(2)
}

func digestFile(_ url: URL) -> String {
    var hasher = SHA256()
    let handle = try! FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    while true {
        let data = handle.readData(ofLength: 1024 * 1024)
        if data.isEmpty { break }
        hasher.update(data: data)
    }
    return hasher.finalize().map { String(format: "%02x", $0) }.joined()
}

func verifyModel(path: String, expected: String?) {
    let root = URL(fileURLWithPath: path).resolvingSymlinksInPath().standardizedFileURL
    let allowed: Set<String> = ["json", "yaml", "safetensors", "bin", "npz"]
    guard let enumerator = FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.isRegularFileKey]) else { fail("Cannot inspect model folder") }
    var files: [String] = []
    for case let url as URL in enumerator {
        let values = try? url.resourceValues(forKeys: [.isRegularFileKey])
        guard values?.isRegularFile == true, allowed.contains(url.pathExtension) else { continue }
        let parts = url.resolvingSymlinksInPath().standardizedFileURL.pathComponents
        let relative = parts.dropFirst(root.pathComponents.count).joined(separator: "/")
        files.append(relative)
    }
    files.sort()
    guard !files.isEmpty else { fail("No model verification files") }
    var hasher = SHA256()
    for relative in files {
        hasher.update(data: Data(relative.utf8))
        hasher.update(data: Data(digestFile(root.appendingPathComponent(relative)).utf8))
    }
    let digest = hasher.finalize().map { String(format: "%02x", $0) }.joined()
    let report: [String: Any] = ["sha256": digest, "files": files.count]
    let data = try! JSONSerialization.data(withJSONObject: report, options: [.sortedKeys])
    print(String(data: data, encoding: .utf8)!)
    if let expected, expected.lowercased() != digest { exit(3) }
}

func openDatabase(_ path: String, readOnly: Bool) -> OpaquePointer {
    var db: OpaquePointer?
    let flags = readOnly ? SQLITE_OPEN_READONLY : (SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE)
    guard sqlite3_open_v2(path, &db, flags, nil) == SQLITE_OK, let opened = db else { fail("Cannot open SQLite store") }
    return opened
}

func textColumn(_ statement: OpaquePointer?, _ index: Int32) -> String {
    guard let pointer = sqlite3_column_text(statement, index) else { return "" }
    return String(cString: pointer)
}

func ensureSchema(_ db: OpaquePointer) {
    let statements = [
        "CREATE TABLE IF NOT EXISTS chunks(id INTEGER PRIMARY KEY, path TEXT UNIQUE NOT NULL, start REAL NOT NULL, end REAL NOT NULL, state TEXT NOT NULL DEFAULT 'pending', result TEXT, error TEXT)",
        "CREATE INDEX IF NOT EXISTS open_chunks ON chunks(start,id) WHERE state!='done'",
        "CREATE INDEX IF NOT EXISTS chunk_bounds ON chunks(start,end)",
        "CREATE TABLE IF NOT EXISTS utterances(id TEXT PRIMARY KEY,start INTEGER,end INTEGER,revision INTEGER,value TEXT NOT NULL,acked INTEGER DEFAULT 0)",
        "CREATE INDEX IF NOT EXISTS utterance_time ON utterances(start,id)",
        "CREATE TABLE IF NOT EXISTS native_words(id TEXT PRIMARY KEY, value TEXT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS revisions(sequence INTEGER PRIMARY KEY AUTOINCREMENT,utterance TEXT,revision INTEGER,value TEXT NOT NULL,created REAL NOT NULL)",
        "CREATE TABLE IF NOT EXISTS quality_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)"
    ]
    for sql in statements {
        if sqlite3_exec(db, sql, nil, nil, nil) != SQLITE_OK { fail("Cannot create store schema") }
    }
}

func readStore(_ directory: String) {
    let db = openDatabase(directory + "/queue.sqlite", readOnly: false)
    defer { sqlite3_close(db) }
    _ = sqlite3_exec(db, "PRAGMA query_only=ON", nil, nil, nil)
    func rows(_ sql: String, columns: [String]) -> [[String: Any]] {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK else { fail("Cannot read store: " + sql + " -> " + String(cString: sqlite3_errmsg(db))) }
        defer { sqlite3_finalize(statement) }
        var result: [[String: Any]] = []
        while sqlite3_step(statement) == SQLITE_ROW {
            var row: [String: Any] = [:]
            for (index, name) in columns.enumerated() {
                if sqlite3_column_type(statement, Int32(index)) == SQLITE_INTEGER {
                    row[name] = Int(sqlite3_column_int64(statement, Int32(index)))
                } else if sqlite3_column_type(statement, Int32(index)) == SQLITE_NULL {
                    row[name] = NSNull()
                } else {
                    row[name] = textColumn(statement, Int32(index))
                }
            }
            result.append(row)
        }
        return result
    }
    let report: [String: Any] = [
        "chunks": rows("SELECT id,path,start,end,state,result,error FROM chunks ORDER BY id", columns: ["id", "path", "start", "end", "state", "result", "error"]),
        "utterances": rows("SELECT id,start,end,revision,value,acked FROM utterances ORDER BY start,id", columns: ["id", "start", "end", "revision", "value", "acked"]),
        "nativeWords": rows("SELECT id,value FROM native_words ORDER BY id", columns: ["id", "value"]),
        "revisions": rows("SELECT sequence,utterance,revision,value,created FROM revisions ORDER BY sequence", columns: ["sequence", "utterance", "revision", "value", "created"]),
        "meta": rows("SELECT key,value FROM quality_meta ORDER BY key", columns: ["key", "value"])
    ]
    let data = try! JSONSerialization.data(withJSONObject: report, options: [.sortedKeys])
    print(String(data: data, encoding: .utf8)!)
}

func writeStore(_ directory: String, fixture: String) {
    guard let payload = try? JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: fixture))) as? [String: Any],
          let segment = payload["utterance"] as? [String: Any],
          let ident = segment["id"] as? String,
          let start = segment["start"] as? NSNumber,
          let end = segment["end"] as? NSNumber else { fail("Invalid store fixture") }
    var body = segment
    body.removeValue(forKey: "revision")
    body.removeValue(forKey: "eventId")
    let revision = (segment["revision"] as? NSNumber)?.intValue ?? 1
    var stored = body
    stored["revision"] = revision
    stored["eventId"] = "\(ident):\(revision)"
    let encodedStored = String(data: try! JSONSerialization.data(withJSONObject: stored, options: [.sortedKeys]), encoding: .utf8)!
    let db = openDatabase(directory + "/queue.sqlite", readOnly: false)
    defer { sqlite3_close(db) }
    ensureSchema(db)
    if sqlite3_exec(db, "BEGIN IMMEDIATE", nil, nil, nil) != SQLITE_OK { fail("Cannot begin transaction") }
    func execute(_ sql: String, _ values: [Any]) -> Bool {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK else { return false }
        defer { sqlite3_finalize(statement) }
        for (index, value) in values.enumerated() {
            let position = Int32(index + 1)
            if let text = value as? String {
                sqlite3_bind_text(statement, position, text, -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self))
            } else if let number = value as? NSNumber {
                if CFGetTypeID(number) == CFBooleanGetTypeID() {
                    sqlite3_bind_int(statement, position, number.boolValue ? 1 : 0)
                } else if number.doubleValue.rounded() == number.doubleValue {
                    sqlite3_bind_int64(statement, position, number.int64Value)
                } else {
                    sqlite3_bind_double(statement, position, number.doubleValue)
                }
            } else {
                sqlite3_bind_null(statement, position)
            }
        }
        return sqlite3_step(statement) == SQLITE_DONE
    }
    let ok = execute("INSERT INTO utterances(id,start,end,revision,value,acked) VALUES(?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET start=excluded.start,end=excluded.end,revision=excluded.revision,value=excluded.value", [ident, start, end, revision, encodedStored]) &&
        execute("INSERT INTO revisions(utterance,revision,value,created) VALUES(?,?,?,?)", [ident, revision, encodedStored, Date().timeIntervalSince1970])
    var alignmentOK = true
    if let alignment = payload["alignment"] {
        let encoded = String(data: try! JSONSerialization.data(withJSONObject: alignment, options: [.sortedKeys]), encoding: .utf8)!
        alignmentOK = execute("INSERT OR REPLACE INTO native_words VALUES(?,?)", [ident, encoded])
    }
    var cursorOK = true
    if let cursor = payload["cursor"] {
        let encoded: String
        if let number = cursor as? NSNumber {
            if CFGetTypeID(number) == CFBooleanGetTypeID() {
                encoded = number.boolValue ? "true" : "false"
            } else if number.doubleValue.rounded() == number.doubleValue {
                encoded = String(number.int64Value)
            } else {
                encoded = String(number.doubleValue)
            }
        } else if let text = cursor as? String {
            encoded = String(data: try! JSONSerialization.data(withJSONObject: [text], options: []), encoding: .utf8)!.dropFirst().dropLast().description
        } else {
            fail("Unsupported cursor value")
        }
        cursorOK = execute("INSERT OR REPLACE INTO quality_meta VALUES(?,?)", ["cursor", encoded])
    }
    if !ok || !alignmentOK || !cursorOK || sqlite3_exec(db, "COMMIT", nil, nil, nil) != SQLITE_OK {
        _ = sqlite3_exec(db, "ROLLBACK", nil, nil, nil)
        fail("Cannot write store fixture")
    }
    print("{\"written\":true}")
}

let arguments = Array(CommandLine.arguments.dropFirst())
guard let command = arguments.first else { fail("Usage: verify-model|read-store|write-store") }
switch command {
case "verify-model":
    guard arguments.count >= 2 else { fail("Missing model path") }
    let expected = arguments.count >= 4 && arguments[2] == "--expected" ? arguments[3] : nil
    verifyModel(path: arguments[1], expected: expected)
case "read-store":
    guard arguments.count >= 2 else { fail("Missing session directory") }
    readStore(arguments[1])
case "write-store":
    guard arguments.count >= 3 else { fail("Missing session directory or fixture") }
    writeStore(arguments[1], fixture: arguments[2])
default:
    fail("Unknown command")
}
