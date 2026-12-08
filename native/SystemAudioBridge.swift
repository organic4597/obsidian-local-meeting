import Foundation
import CoreAudio
import AppKit
import Darwin

// Capture helper: stdout carries interleaved 48 kHz Float32 microphone/system samples.
// A private aggregate shares the input device clock with a drift-compensated tap.
// Default input device changes (e.g. AirPods connect/disconnect) trigger safe aggregate
// teardown and reconnection with explicit SWITCHED discontinuity diagnostics on stderr.
func check(_ value: OSStatus, _ operation: String) throws {
    if value != noErr { throw NSError(domain: operation, code: Int(value)) }
}
func scalar<T>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, _ value: inout T) throws {
    var address = AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var size = UInt32(MemoryLayout<T>.size)
    try withUnsafeMutablePointer(to: &value) { ptr in try check(AudioObjectGetPropertyData(object, &address, 0, nil, &size, ptr), "property") }
}
func deviceString(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? {
    var raw: Unmanaged<CFString>? = nil
    guard (try? scalar(object, selector, &raw)) != nil else { return nil }
    return raw?.takeUnretainedValue() as String?
}
func processes() throws -> [(pid_t, String)] {
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyProcessObjectList, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var size: UInt32 = 0
    try check(AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size), "process size")
    var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    if ids.isEmpty { return [] }
    try ids.withUnsafeMutableBytes { b in try check(AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, b.baseAddress!), "process list") }
    return ids.compactMap { id in
        var pid: pid_t = 0, running: UInt32 = 0
        guard (try? scalar(id, kAudioProcessPropertyPID, &pid)) != nil, (try? scalar(id, kAudioProcessPropertyIsRunningOutput, &running)) != nil, running != 0, pid > 0 else { return nil }
        let app = NSRunningApplication(processIdentifier: pid)
        return (pid, app?.localizedName ?? "프로세스 \(pid)")
    }
}
func processObject(_ pid: pid_t) throws -> AudioObjectID {
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyTranslatePIDToProcessObject, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var process = pid, object = AudioObjectID(0), size = UInt32(MemoryLayout<AudioObjectID>.size)
    try check(AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, UInt32(MemoryLayout<pid_t>.size), &process, &size, &object), "process")
    guard object != 0 else { throw NSError(domain: "선택한 앱의 오디오를 찾을 수 없습니다", code: 1) }
    return object
}
final class State {
    let lock = NSLock()
    var pendingBytes = 0
    var failure: String?
    var reconnectRequested = false
    func fail(_ message: String) { lock.lock(); defer { lock.unlock() }; if failure == nil { failure = message } }
    func clearFailure() { lock.lock(); defer { lock.unlock() }; failure = nil }
    func requestReconnect() { lock.lock(); defer { lock.unlock() }; reconnectRequested = true }
    func consumeReconnect() -> Bool { lock.lock(); defer { lock.unlock() }; let v = reconnectRequested; reconnectRequested = false; return v }
    func begin(_ bytes: Int) -> Bool {
        lock.lock(); defer { lock.unlock() }
        if failure != nil || reconnectRequested { return false }
        if bytes > 4 * 1024 * 1024 - pendingBytes { failure = "오디오 기록이 입력을 따라가지 못했습니다"; return false }
        pendingBytes += bytes
        return true
    }
    func end(_ bytes: Int) { lock.lock(); pendingBytes -= bytes; lock.unlock() }
    func error() -> String? { lock.lock(); defer { lock.unlock() }; return failure }
}
func extractMono(_ buffer: AudioBuffer, _ isFloat: Bool, _ isInt16: Bool) -> [Float]? {
    guard let raw = buffer.mData, buffer.mNumberChannels > 0 else { return nil }
    let channels = Int(buffer.mNumberChannels)
    if isFloat {
        let total = Int(buffer.mDataByteSize) / MemoryLayout<Float>.size
        let frames = total / channels
        guard frames > 0 else { return nil }
        let ptr = raw.assumingMemoryBound(to: Float.self)
        if channels == 1 { return Array(UnsafeBufferPointer(start: ptr, count: frames)) }
        var mono = [Float](repeating: 0, count: frames)
        let inv = 1.0 / Float(channels)
        for i in 0..<frames {
            var acc: Float = 0
            for c in 0..<channels { acc += ptr[i * channels + c] }
            mono[i] = acc * inv
        }
        return mono
    }
    if isInt16 {
        let total = Int(buffer.mDataByteSize) / MemoryLayout<Int16>.size
        let frames = total / channels
        guard frames > 0 else { return nil }
        let ptr = raw.assumingMemoryBound(to: Int16.self)
        var mono = [Float](repeating: 0, count: frames)
        let scale = 1.0 / (32768.0 * Float(channels))
        for i in 0..<frames {
            var acc: Float = 0
            for c in 0..<channels { acc += Float(ptr[i * channels + c]) }
            mono[i] = acc * scale
        }
        return mono
    }
    return nil
}
func resampleInterleaved(_ mic: [Float], _ sys: [Float], _ srcRate: Double) -> [Float] {
    let n = min(mic.count, sys.count)
    guard n > 0 else { return [] }
    if abs(srcRate - 48000.0) < 1.0 {
        var out = [Float](repeating: 0, count: n * 2)
        for i in 0..<n { out[i * 2] = mic[i]; out[i * 2 + 1] = sys[i] }
        return out
    }
    let ratio = srcRate / 48000.0
    let outFrames = max(1, Int((Double(n) / ratio).rounded()))
    var out = [Float](repeating: 0, count: outFrames * 2)
    for i in 0..<outFrames {
        let pos = min(Double(n - 1), Double(i) * ratio)
        let lo = Int(pos)
        let hi = min(n - 1, lo + 1)
        let frac = Float(pos - Double(lo))
        out[i * 2] = mic[lo] + (mic[hi] - mic[lo]) * frac
        out[i * 2 + 1] = sys[lo] + (sys[hi] - sys[lo]) * frac
    }
    return out
}
func runAggregate(_ tapUUID: String, _ writer: DispatchQueue, _ state: State, _ done: DispatchSemaphore, _ pids: [pid_t]?, _ isFirst: Bool, _ switchStartedMs: UInt64?) throws -> Bool {
    var aggregate: AudioObjectID = 0
    var input: AudioObjectID = 0
    try scalar(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDefaultInputDevice, &input)
    guard let uid = deviceString(input, kAudioDevicePropertyDeviceUID) else { throw NSError(domain: "마이크를 찾지 못했습니다", code: 1) }
    let deviceName = (deviceString(input, kAudioDevicePropertyDeviceNameCFString) ?? "기본 마이크").replacingOccurrences(of: "\n", with: " ")
    let spec: [String:Any] = [
        kAudioAggregateDeviceNameKey: "Local Meeting Capture",
        kAudioAggregateDeviceUIDKey: UUID().uuidString,
        kAudioAggregateDeviceIsPrivateKey: true,
        kAudioAggregateDeviceMainSubDeviceKey: uid,
        kAudioAggregateDeviceSubDeviceListKey: [[kAudioSubDeviceUIDKey: uid]],
        kAudioAggregateDeviceTapListKey: [[kAudioSubTapUIDKey: tapUUID, kAudioSubTapDriftCompensationKey: true]]
    ]
    try check(AudioHardwareCreateAggregateDevice(spec as CFDictionary, &aggregate), "aggregate")
    defer { if aggregate != 0 { AudioHardwareDestroyAggregateDevice(aggregate) } }
    var format = AudioStreamBasicDescription()
    var address = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyStreamFormat, mScope: kAudioObjectPropertyScopeInput, mElement: kAudioObjectPropertyElementMain)
    var size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
    try check(AudioObjectGetPropertyData(aggregate, &address, 0, nil, &size, &format), "input format")
    let isFloat = format.mFormatID == kAudioFormatLinearPCM && (format.mFormatFlags & kAudioFormatFlagIsFloat) != 0 && format.mBitsPerChannel == 32
    let isInt16 = format.mFormatID == kAudioFormatLinearPCM && (format.mFormatFlags & kAudioFormatFlagIsSignedInteger) != 0 && format.mBitsPerChannel == 16
    guard format.mSampleRate >= 8000, format.mSampleRate <= 192000, (isFloat || isInt16) else {
        throw NSError(domain: "지원하지 않는 마이크 오디오 형식입니다", code: 1)
    }
    let sampleRate = format.mSampleRate
    var proc: AudioDeviceIOProcID?
    try check(AudioDeviceCreateIOProcIDWithBlock(&proc, aggregate, nil) { _, data, _, _, _ in
        let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: data))
        guard buffers.count >= 2, let mic = extractMono(buffers[0], isFloat, isInt16), let sys = extractMono(buffers[1], isFloat, isInt16) else {
            state.fail("마이크와 시스템 오디오 스트림을 확인하지 못했습니다")
            return
        }
        let block = resampleInterleaved(mic, sys, sampleRate)
        let bytes = block.count * MemoryLayout<Float>.size
        guard bytes > 0, state.begin(bytes) else { return }
        writer.async {
            block.withUnsafeBytes { raw in
                var sent = 0
                while sent < raw.count {
                    let written = Darwin.write(STDOUT_FILENO, raw.baseAddress!.advanced(by: sent), raw.count - sent)
                    if written <= 0 { state.fail("오디오 전달이 중단됐습니다"); break }
                    sent += written
                }
            }
            state.end(bytes)
        }
    }, "audio callback")
    defer { if let proc { AudioDeviceDestroyIOProcID(aggregate, proc) } }
    try check(AudioDeviceStart(aggregate, proc), "capture start")
    if isFirst {
        fputs("READY 48000 2\n", stderr); fflush(stderr)
    } else if let started = switchStartedMs {
        let gapMs = max(0, Int64(Date().timeIntervalSince1970 * 1000) - Int64(started))
        fputs("SWITCHED \(gapMs) \(deviceName)\n", stderr); fflush(stderr)
    }
    var shouldReconnect = false
    while done.wait(timeout: .now() + 0.1) == .timedOut {
        if state.consumeReconnect() { shouldReconnect = true; break }
        if state.error() != nil { break }
        if let pids, pids.contains(where: { kill($0, 0) != 0 && errno == ESRCH }) {
            state.fail("선택한 앱이 종료되어 시스템 오디오 녹음을 중지했습니다")
            break
        }
    }
    _ = AudioDeviceStop(aggregate, proc)
    writer.sync {}
    return shouldReconnect
}
func capture(_ pids: [pid_t]?) throws {
    var tap: AudioObjectID = 0
    let desc: CATapDescription
    if let pids {
        guard !pids.isEmpty else { throw NSError(domain: "선택한 앱이 없습니다", code: 1) }
        desc = CATapDescription(monoMixdownOfProcesses: try pids.map { try processObject($0) })
    } else {
        desc = CATapDescription(monoGlobalTapButExcludeProcesses: [])
    }
    desc.name = "Local Meeting system audio"; desc.isPrivate = true; desc.muteBehavior = .unmuted
    try check(AudioHardwareCreateProcessTap(desc, &tap), "system tap")
    defer { if tap != 0 { AudioHardwareDestroyProcessTap(tap) } }
    let state = State(), writer = DispatchQueue(label: "localmeeting.audio.writer"), done = DispatchSemaphore(value: 0)
    var defaultInputAddr = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDefaultInputDevice, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    let listenerQueue = DispatchQueue(label: "localmeeting.audio.device")
    let listener: AudioObjectPropertyListenerBlock = { _, _ in state.requestReconnect() }
    let listenerStatus = AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &defaultInputAddr, listenerQueue, listener)
    defer {
        if listenerStatus == noErr {
            AudioObjectRemovePropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &defaultInputAddr, listenerQueue, listener)
        }
    }
    DispatchQueue.global().async { _ = readLine(); done.signal() }
    var isFirst = true
    var switchStartedMs: UInt64? = nil
    while true {
        do {
            let reconnect = try runAggregate(desc.uuid.uuidString, writer, state, done, pids, isFirst, switchStartedMs)
            isFirst = false
            if reconnect {
                state.clearFailure()
                switchStartedMs = UInt64(Date().timeIntervalSince1970 * 1000)
                Thread.sleep(forTimeInterval: 0.2)
                continue
            }
            if let error = state.error() { throw NSError(domain: error, code: 1) }
            break
        } catch {
            if isFirst { throw error }
            // Retry briefly if CoreAudio is still settling right after a hot-swap.
            var recovered = false
            for _ in 0..<3 {
                if done.wait(timeout: .now() + 0.25) == .success { return }
                state.clearFailure()
                do {
                    let again = try runAggregate(desc.uuid.uuidString, writer, state, done, pids, false, switchStartedMs)
                    recovered = true
                    if !again {
                        if let e = state.error() { throw NSError(domain: e, code: 1) }
                        return
                    }
                    switchStartedMs = UInt64(Date().timeIntervalSince1970 * 1000)
                    break
                } catch { continue }
            }
            if !recovered { throw error }
        }
    }
}
do {
    if CommandLine.arguments.contains("--list") {
        let data = try JSONSerialization.data(withJSONObject: processes().map { ["pid": $0.0, "name": $0.1] })
        FileHandle.standardOutput.write(data)
    } else if CommandLine.arguments.contains("--global") { try capture(nil) }
    else if let i = CommandLine.arguments.firstIndex(of: "--pid"), i + 1 < CommandLine.arguments.count, let pid = pid_t(CommandLine.arguments[i + 1]), pid > 0 { try capture([pid]) }
    else { throw NSError(domain: "오디오 캡처 대상을 선택하세요", code: 1) }
} catch { fputs("\(error)\n", stderr); exit(1) }
