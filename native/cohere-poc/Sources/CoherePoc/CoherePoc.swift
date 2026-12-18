import CohereTranscribe2
import Darwin
import Foundation
import MLX

// Experimental D1 feasibility PoC for Cohere Transcribe 2 (cohere_asr_v2) on MLX Swift.
// Uses CohereTranscribe2Model.fromModelDirectory for strictly local loading (no Hub/network).
// Supports:
//   1) Benchmark mode: --model <dir> --wav <path> [--language ko] [--mode clean|verbatim]
//                      [--word-timestamps] [--max-tokens 1024] [--runs 3] [--json]
//   2) Host contract mode: --host --model <dir> [--pcm-fd 3]

private let maxControlBytes = 1_048_576
private let protocolVersion = 1
private let sampleRate = 16_000

private func fail(_ message: String, code: Int32 = 2) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(code)
}

private func peakRSSBytes() -> UInt64 {
    var usage = rusage()
    guard getrusage(RUSAGE_SELF, &usage) == 0 else { return 0 }
    // On macOS ru_maxrss is in bytes.
    return UInt64(max(0, usage.ru_maxrss))
}

private func physFootprintBytes() -> UInt64 {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
    let kr = withUnsafeMutablePointer(to: &info) { ptr in
        ptr.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { intPtr in
            task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), intPtr, &count)
        }
    }
    guard kr == KERN_SUCCESS else { return 0 }
    return info.phys_footprint
}

private func extractWords(from output: STTOutput) -> [[String: Any]] {
    var words: [[String: Any]] = []
    for segment in output.segments ?? [] {
        guard let rawWords = segment["words"] as? [[String: Any]] else { continue }
        for item in rawWords {
            let word = (item["word"] as? String) ?? (item["text"] as? String) ?? ""
            guard !word.isEmpty else { continue }
            let start = (item["start"] as? NSNumber)?.doubleValue ?? 0.0
            let end = (item["end"] as? NSNumber)?.doubleValue ?? start
            words.append(["word": word, "start": start, "end": end])
        }
    }
    return words
}

private func readExact(_ fd: Int32, _ count: Int) -> Data? {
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

private func readControl() -> [String: Any]? {
    guard let header = readExact(0, 4) else { return nil }
    let size = header.withUnsafeBytes { $0.load(as: UInt32.self).bigEndian }
    guard Int(size) <= maxControlBytes else { fail("Control message too large") }
    guard let body = readExact(0, Int(size)) else { return nil }
    guard let value = try? JSONSerialization.jsonObject(with: body) as? [String: Any] else {
        fail("Invalid control JSON")
    }
    return value
}

private func writeControl(_ value: [String: Any]) {
    guard let body = try? JSONSerialization.data(withJSONObject: value),
          body.count <= maxControlBytes else { fail("Invalid output message") }
    var size = UInt32(body.count).bigEndian
    FileHandle.standardOutput.write(Data(bytes: &size, count: 4))
    FileHandle.standardOutput.write(body)
}

private func intValue(_ message: [String: Any], _ key: String) -> Int? {
    guard let value = message[key] as? NSNumber else { return nil }
    if CFGetTypeID(value) == CFBooleanGetTypeID() { return nil }
    let number = value.doubleValue
    guard number.isFinite && number.rounded() == number else { return nil }
    return value.intValue
}

private func loadWAV(_ url: URL) throws -> (Int, MLXArray) {
    let data = try Data(contentsOf: url)
    guard data.count >= 44,
          String(data: data[0..<4], encoding: .ascii) == "RIFF",
          String(data: data[8..<12], encoding: .ascii) == "WAVE" else {
        throw STTError.invalidInput("Unsupported WAV header: \(url.lastPathComponent)")
    }
    func u16(_ o: Int) -> UInt16 { data.subdata(in: o..<(o + 2)).withUnsafeBytes { $0.load(as: UInt16.self).littleEndian } }
    func u32(_ o: Int) -> UInt32 { data.subdata(in: o..<(o + 4)).withUnsafeBytes { $0.load(as: UInt32.self).littleEndian } }
    var offset = 12
    var audioFormat: UInt16 = 0
    var channels: UInt16 = 0
    var rate: UInt32 = 0
    var bitsPerSample: UInt16 = 0
    var pcmRange: Range<Int>? = nil
    while offset + 8 <= data.count {
        let id = String(data: data[offset..<(offset + 4)], encoding: .ascii) ?? ""
        let size = Int(u32(offset + 4))
        let bodyStart = offset + 8
        let bodyEnd = min(data.count, bodyStart + size)
        if id == "fmt ", size >= 16 {
            audioFormat = u16(bodyStart)
            channels = u16(bodyStart + 2)
            rate = u32(bodyStart + 4)
            bitsPerSample = u16(bodyStart + 14)
        } else if id == "data" {
            pcmRange = bodyStart..<bodyEnd
        }
        offset = bodyStart + size + (size & 1)
    }
    guard let range = pcmRange, channels >= 1, rate > 0 else {
        throw STTError.invalidInput("WAV missing fmt/data chunk")
    }
    let ch = Int(channels)
    var mono: [Float] = []
    if audioFormat == 1, bitsPerSample == 16 {
        let count = range.count / 2
        mono.reserveCapacity(count / ch)
        data[range].withUnsafeBytes { raw in
            let ptr = raw.bindMemory(to: Int16.self)
            var i = 0
            while i + ch <= count {
                var sum: Float = 0
                for c in 0..<ch { sum += Float(Int16(littleEndian: ptr[i + c])) / 32768.0 }
                mono.append(sum / Float(ch))
                i += ch
            }
        }
    } else if audioFormat == 3, bitsPerSample == 32 {
        let count = range.count / 4
        mono.reserveCapacity(count / ch)
        data[range].withUnsafeBytes { raw in
            let ptr = raw.bindMemory(to: Float.self)
            var i = 0
            while i + ch <= count {
                var sum: Float = 0
                for c in 0..<ch { sum += ptr[i + c] }
                mono.append(sum / Float(ch))
                i += ch
            }
        }
    } else {
        throw STTError.invalidInput("WAV must be 16-bit PCM or 32-bit float (got fmt=\(audioFormat) bits=\(bitsPerSample))")
    }
    return (Int(rate), MLXArray(mono))
}

private func argValue(_ args: [String], _ flag: String) -> String? {
    guard let idx = args.firstIndex(of: flag), idx + 1 < args.count else { return nil }
    return args[idx + 1]
}

@main
struct CoherePoc {
    static func main() async {
        let args = Array(CommandLine.arguments.dropFirst())
        guard let modelPath = argValue(args, "--model"), !modelPath.isEmpty else {
            fail("Usage: local-meeting-cohere-poc --model <dir> (--wav <path> [options] | --host [--pcm-fd 3])")
        }
        let modelURL = URL(fileURLWithPath: modelPath, isDirectory: true).standardizedFileURL
        guard FileManager.default.fileExists(atPath: modelURL.appendingPathComponent("config.json").path) else {
            fail("Model directory missing config.json: \(modelURL.path)")
        }

        let loadStart = DispatchTime.now().uptimeNanoseconds
        let model: CohereTranscribe2Model
        do {
            model = try await CohereTranscribe2Model.fromModelDirectory(modelURL)
        } catch {
            fail("Failed to load model: \(error)")
        }
        let loadMs = Double(DispatchTime.now().uptimeNanoseconds - loadStart) / 1_000_000.0

        if args.contains("--host") {
            let pcmFD = Int32(argValue(args, "--pcm-fd") ?? "3") ?? 3
            runHost(model: model, pcmFD: pcmFD, loadMs: loadMs)
            return
        }

        guard let wavPath = argValue(args, "--wav"), !wavPath.isEmpty else {
            fail("Missing --wav <path> (or pass --host)")
        }
        let language = argValue(args, "--language") ?? "ko"
        let modeRaw = argValue(args, "--mode") ?? "clean"
        let mode: CohereTranscribe2Options.TranscriptMode = (modeRaw == "verbatim") ? .verbatim : .clean
        let wordTimestamps = args.contains("--word-timestamps")
        let maxTokens = Int(argValue(args, "--max-tokens") ?? "1024") ?? 1024
        let runs = max(1, Int(argValue(args, "--runs") ?? "1") ?? 1)
        let emitJSON = args.contains("--json")

        let wavURL = URL(fileURLWithPath: wavPath).standardizedFileURL
        let loadedRate: Int
        let audio: MLXArray
        do {
            (loadedRate, audio) = try loadWAV(wavURL)
        } catch {
            fail("Failed to load WAV: \(error)")
        }

        let params = STTGenerateParameters(maxTokens: maxTokens, temperature: 0, language: language)
        let options = CohereTranscribe2Options(
            transcriptMode: mode,
            wordTimestamps: wordTimestamps,
            inputSampleRate: loadedRate
        )

        var runResults: [[String: Any]] = []
        var lastText = ""
        var lastWords: [[String: Any]] = []

        for runIdx in 1...runs {
            Memory.peakMemory = 0
            let t0 = DispatchTime.now().uptimeNanoseconds
            let output: STTOutput
            do {
                output = try model.generate(audio: audio, generationParameters: params, options: options)
            } catch {
                fail("Inference failed on run \(runIdx): \(error)")
            }
            let inferMs = Double(DispatchTime.now().uptimeNanoseconds - t0) / 1_000_000.0
            lastText = output.text.trimmingCharacters(in: .whitespacesAndNewlines)
            lastWords = wordTimestamps ? extractWords(from: output) : []
            runResults.append([
                "run": runIdx,
                "inferMs": inferMs,
                "mlxPeakBytes": Memory.peakMemory,
                "mlxActiveBytes": Memory.activeMemory,
                "mlxCacheBytes": Memory.cacheMemory,
                "peakRssBytes": peakRSSBytes(),
                "physFootprintBytes": physFootprintBytes(),
            ])
        }

        let durationSec = Double(audio.shape[0]) / Double(max(1, loadedRate))
        if emitJSON {
            let payload: [String: Any] = [
                "engine": "cohere_asr_v2_mlx_swift",
                "sampleRate": loadedRate,
                "durationSec": durationSec,
                "language": language,
                "transcriptMode": mode.rawValue,
                "wordTimestamps": wordTimestamps,
                "supportsWordTimestamps": model.supportsWordTimestamps,
                "loadMs": loadMs,
                "text": lastText,
                "words": lastWords,
                "runs": runResults,
            ]
            guard let data = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]),
                  let str = String(data: data, encoding: .utf8) else {
                fail("Failed to encode JSON")
            }
            print(str)
        } else {
            print("loadMs=\(String(format: "%.1f", loadMs)) durationSec=\(String(format: "%.3f", durationSec))")
            for r in runResults {
                print("run=\(r["run"]!) inferMs=\(String(format: "%.1f", r["inferMs"] as! Double)) mlxPeakBytes=\(r["mlxPeakBytes"]!) peakRssBytes=\(r["peakRssBytes"]!)")
            }
            print("text=\(lastText)")
            if wordTimestamps {
                print("words=\(lastWords.count)")
            }
        }
    }

    static func runHost(model: CohereTranscribe2Model, pcmFD: Int32, loadMs: Double) {
        var started = false
        var meetingId = ""
        var language = "ko"
        var mode: CohereTranscribe2Options.TranscriptMode = .clean
        var wantWordTimestamps = false
        var nextSequence = 1
        var nextFrame: Int? = nil
        var utteranceStart = 0
        var partialRevision = 0
        var lastFinal: [String: Any]? = nil
        var confirmedFrame = 0
        var pcmBuffer: [Float] = []

        while let message = readControl() {
            guard let type = message["type"] as? String else { fail("Missing message type") }
            switch type {
            case "start":
                guard let mId = message["meetingId"] as? String, !mId.isEmpty,
                      intValue(message, "protocol") == protocolVersion,
                      intValue(message, "sampleRate") == sampleRate,
                      let gen = intValue(message, "generation"), gen >= 0,
                      let lang = message["language"] as? String, !lang.isEmpty else {
                    fail("Invalid start message")
                }
                started = true
                meetingId = mId
                language = lang
                if let m = message["transcriptMode"] as? String, m == "verbatim" {
                    mode = .verbatim
                } else {
                    mode = .clean
                }
                wantWordTimestamps = (message["wordTimestamps"] as? Bool) ?? model.supportsWordTimestamps
                nextSequence = 1
                nextFrame = nil
                utteranceStart = 0
                partialRevision = 0
                lastFinal = nil
                confirmedFrame = 0
                pcmBuffer.removeAll(keepingCapacity: true)
                // NOTE: D1/D2 PoC placeholder partial; not true incremental streaming output.
                writeControl([
                    "type": "ready",
                    "protocol": protocolVersion,
                    "engine": "cohere_asr_v2_mlx_swift",
                    "loadMs": loadMs,
                    "incremental": true,
                    "wordTimestamps": model.supportsWordTimestamps,
                    "maxInputMs": 30000,
                    "sampleRate": sampleRate,
                ])
            case "append":
                guard started,
                      let sequence = intValue(message, "sequence"), sequence == nextSequence,
                      let start = intValue(message, "startFrame"),
                      let end = intValue(message, "endFrame"),
                      let samples = intValue(message, "samples"),
                      end > start, samples == end - start,
                      samples <= 30000 * 16 else { fail("Invalid append message") }
                if let expected = nextFrame {
                    guard start == expected else { fail("Append frames are not contiguous") }
                } else {
                    guard start >= confirmedFrame else { fail("Confirmed audio cannot be replayed") }
                    utteranceStart = start
                    partialRevision = 0
                }
                guard let raw = readExact(pcmFD, samples * 4) else { exit(0) }
                raw.withUnsafeBytes { ptr in
                    let floats = ptr.bindMemory(to: Float.self)
                    pcmBuffer.append(contentsOf: floats)
                }
                nextSequence += 1
                nextFrame = end
                partialRevision += 1
                // NOTE: D1/D2 PoC placeholder partial; not true incremental streaming output.
                writeControl([
                    "type": "partial",
                    "utteranceId": "u_\(utteranceStart)",
                    "revision": partialRevision,
                    "startFrame": utteranceStart,
                    "endFrame": end,
                    "text": "…",
                ])
            case "flush":
                guard started else { fail("Not started") }
                if let end = nextFrame, end > utteranceStart, !pcmBuffer.isEmpty {
                    partialRevision = max(1, partialRevision)
                    let audio = MLXArray(pcmBuffer)
                    let params = STTGenerateParameters(maxTokens: 1024, temperature: 0, language: language)
                    let options = CohereTranscribe2Options(
                        transcriptMode: mode,
                        wordTimestamps: wantWordTimestamps && model.supportsWordTimestamps,
                        inputSampleRate: sampleRate
                    )
                    let output: STTOutput
                    do {
                        output = try model.generate(audio: audio, generationParameters: params, options: options)
                    } catch {
                        fail("Flush inference failed: \(error)")
                    }
                    let text = output.text.trimmingCharacters(in: .whitespacesAndNewlines)
                    var final: [String: Any] = [
                        "type": "final",
                        "meetingId": meetingId,
                        "utteranceId": "u_\(utteranceStart)",
                        "revision": partialRevision,
                        "startFrame": utteranceStart,
                        "endFrame": end,
                        "text": text,
                    ]
                    if options.wordTimestamps {
                        final["words"] = extractWords(from: output)
                    }
                    writeControl(final)
                    lastFinal = final
                    confirmedFrame = end
                    utteranceStart = end
                    pcmBuffer.removeAll(keepingCapacity: true)
                }
                var flushed: [String: Any] = ["type": "flushed", "cursorFrame": confirmedFrame]
                if let lastFinal { flushed["lastFinal"] = lastFinal }
                writeControl(flushed)
            case "close":
                started = false
                pcmBuffer.removeAll()
                // NOTE: D1/D2 PoC placeholder partial; not true incremental streaming output.
                writeControl(["type": "closed"])
                exit(0)
            default:
                fail("Unknown message type")
            }
        }
        exit(0)
    }
}
