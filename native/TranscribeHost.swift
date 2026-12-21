import Foundation
import Darwin

// Experimental native transcription host contract.
// Control: length-prefixed JSON on stdin/stdout (max 1 MiB).
// PCM: 16 kHz mono Float32 little-endian samples on a separate local pipe.
// No network sockets, external ports or model files are opened here.
let maxControlBytes = 1_048_576
let protocolVersion = 1
let sampleRate = 16_000

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(2)
}

func readExact(_ fd: Int32, _ count: Int) -> Data? {
    if count == 0 { return Data() }
    var buffer = Data(count: count)
    var offset = 0
    while offset < count {
        let got = buffer.withUnsafeMutableBytes { raw -> Int in
            guard let base = raw.baseAddress else { return -1 }
            return Darwin.read(fd, base.advanced(by: offset), count - offset)
        }
        if got <= 0 { return nil }
        offset += got
    }
    return buffer
}

func readControl() -> [String: Any]? {
    guard let header = readExact(0, 4) else { return nil }
    let size = header.withUnsafeBytes { $0.load(as: UInt32.self).bigEndian }
    guard Int(size) <= maxControlBytes else { fail("Control message too large") }
    guard let body = readExact(0, Int(size)) else { return nil }
    guard let value = try? JSONSerialization.jsonObject(with: body) as? [String: Any] else { fail("Invalid control JSON") }
    return value
}

func writeControl(_ value: [String: Any]) {
    guard let body = try? JSONSerialization.data(withJSONObject: value), body.count <= maxControlBytes else { fail("Invalid output message") }
    var size = UInt32(body.count).bigEndian
    let header = Data(bytes: &size, count: 4)
    FileHandle.standardOutput.write(header)
    FileHandle.standardOutput.write(body)
}

func intValue(_ message: [String: Any], _ key: String) -> Int? {
    guard let value = message[key] as? NSNumber else { return nil }
    if CFGetTypeID(value) == CFBooleanGetTypeID() { return nil }
    let number = value.doubleValue
    guard number.isFinite && number.rounded() == number else { return nil }
    return value.intValue
}

func stringValue(_ message: [String: Any], _ key: String) -> String? {
    return message[key] as? String
}

var pcmFD: Int32 = 3
if let index = CommandLine.arguments.firstIndex(of: "--pcm-fd"), index + 1 < CommandLine.arguments.count,
   let parsed = Int32(CommandLine.arguments[index + 1]) {
    pcmFD = parsed
}

var started = false
var meetingId = ""
var generation = 0
var nextSequence = 1
var nextFrame: Int? = nil
var utteranceStart = 0
var partialRevision = 0
var lastFinal: [String: Any]? = nil
var confirmedFrame = 0

while let message = readControl() {
    guard let type = stringValue(message, "type") else { fail("Missing message type") }
    switch type {
    case "start":
        guard stringValue(message, "meetingId")?.isEmpty == false,
              intValue(message, "protocol") == protocolVersion,
              intValue(message, "sampleRate") == sampleRate,
              let gen = intValue(message, "generation"), gen >= 0,
              stringValue(message, "language")?.isEmpty == false else { fail("Invalid start message") }
        started = true
        meetingId = stringValue(message, "meetingId") ?? ""
        generation = gen
        nextSequence = 1
        nextFrame = nil
        utteranceStart = 0
        partialRevision = 0
        lastFinal = nil
        confirmedFrame = 0
        writeControl(["type": "ready", "protocol": protocolVersion, "incremental": true, "wordTimestamps": false, "maxInputMs": 30000, "sampleRate": sampleRate])
    case "append":
        guard started, let sequence = intValue(message, "sequence"), sequence == nextSequence,
              let start = intValue(message, "startFrame"), let end = intValue(message, "endFrame"),
              let samples = intValue(message, "samples"), end > start, samples == end - start,
              samples <= 30000 * 16 else { fail("Invalid append message") }
        if let expected = nextFrame {
            guard start == expected else { fail("Append frames are not contiguous") }
        } else {
            guard start >= confirmedFrame else { fail("Confirmed audio cannot be replayed") }
            utteranceStart = start
            partialRevision = 0
        }
        if readExact(pcmFD, samples * 4) == nil { exit(0) }
        nextSequence += 1
        nextFrame = end
        partialRevision += 1
        writeControl(["type": "partial", "utteranceId": "u_\(utteranceStart)", "revision": partialRevision, "startFrame": utteranceStart, "endFrame": end, "text": "…"])
    case "flush":
        guard started else { fail("Not started") }
        if let end = nextFrame, end > utteranceStart {
            partialRevision = max(1, partialRevision)
            let final: [String: Any] = ["type": "final", "meetingId": meetingId, "utteranceId": "u_\(utteranceStart)", "revision": partialRevision, "startFrame": utteranceStart, "endFrame": end, "text": "native-host"]
            writeControl(final)
            lastFinal = final
            confirmedFrame = end
            utteranceStart = end
        }
        var flushed: [String: Any] = ["type": "flushed", "cursorFrame": confirmedFrame]
        if let lastFinal { flushed["lastFinal"] = lastFinal }
        writeControl(flushed)
    case "close":
        started = false
        writeControl(["type": "closed"])
        exit(0)
    default:
        fail("Unknown message type")
    }
}
exit(0)
