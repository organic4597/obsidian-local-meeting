import Foundation
import AVFoundation
import CoreAudio
import AppKit
import Darwin
import ScreenCaptureKit

// Korean is the source language. Runtime locale files override the bundled
// English catalog, which in turn falls back to the Korean source strings.
func argumentValue(_ name: String) -> String? {
    let args = CommandLine.arguments
    guard let index = args.firstIndex(of: name), index + 1 < args.count else { return nil }
    return args[index + 1]
}
func argumentValues(_ name: String) -> [String] {
    let args = CommandLine.arguments
    var values: [String] = []
    for (index, arg) in args.enumerated() where arg == name && index + 1 < args.count {
        values.append(args[index + 1])
    }
    return values
}
func validLocaleCode(_ value: String) -> Bool {
    guard (2...35).contains(value.count) else { return false }
    return value.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }
}
func normalizedLocale(_ value: String?) -> String {
    let text = (value ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    return validLocaleCode(text) ? text : "ko"
}
func stringMap(_ value: Any?) -> [String: String] {
    guard let raw = value as? [String: Any] else { return [:] }
    var result: [String: String] = [:]
    for (key, value) in raw {
        guard let text = value as? String, !text.isEmpty else { continue }
        result[key] = text
    }
    return result
}
func loadLocaleStrings(directory: String?, locale: String) -> [String: String] {
    guard let directory, !directory.isEmpty, validLocaleCode(locale) else { return [:] }
    let url = URL(fileURLWithPath: directory, isDirectory: true).appendingPathComponent("\(locale).json")
    guard let data = try? Data(contentsOf: url),
          let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return [:] }
    if let declared = object["locale"] as? String, declared != locale { return [:] }
    var strings = stringMap(object["messages"])
    for (key, value) in stringMap(object["native"]) { strings[key] = value }
    return strings
}
func loadLocaleStrings(directories: [String], locale: String) -> [String: String] {
    for directory in directories {
        let strings = loadLocaleStrings(directory: directory, locale: locale)
        if !strings.isEmpty { return strings }
    }
    return [:]
}
let helperLanguage = normalizedLocale(argumentValue("--language"))
let helperLocaleDirectories = argumentValues("--locale-dir")
let localeStrings = loadLocaleStrings(directories: helperLocaleDirectories, locale: helperLanguage)
let englishStrings: [String: String] = [
    "마이크 권한이 필요합니다. 시스템 설정 → 개인정보 보호 및 보안 → 마이크에서 Local Meeting Audio를 허용한 뒤 다시 시도하세요.": "Microphone permission is required. Allow Local Meeting Audio in System Settings → Privacy & Security → Microphone, then try again.",
    "시스템 오디오 녹음 권한이 필요합니다. 시스템 설정 → 개인정보 보호 및 보안 → 시스템 오디오 녹음만 또는 화면 및 시스템 오디오 녹음에서 Obsidian 또는 Local Meeting Audio를 허용한 뒤 다시 시도하세요.": "System audio recording permission is required. Allow Obsidian or Local Meeting Audio in System Settings → Privacy & Security → System Audio Recording Only or Screen & System Audio Recording, then try again.",
    "알 수 없는 앱": "Unknown app",
    "선택한 앱의 오디오를 찾을 수 없습니다": "Could not find audio for the selected app.",
    "오디오 기록이 입력을 따라가지 못했습니다": "Audio recording could not keep up with the input.",
    "마이크를 찾지 못했습니다": "No microphone was found.",
    "기본 마이크": "Default microphone",
    "지원하지 않는 마이크 오디오 형식입니다": "Unsupported microphone audio format.",
    "마이크와 시스템 오디오 스트림을 확인하지 못했습니다": "Could not verify the microphone and system audio streams.",
    "오디오 전달이 중단됐습니다": "Audio delivery was interrupted.",
    "선택한 앱이 종료되어 녹음을 중지했습니다.": "The selected app quit, so recording was stopped.",
    "선택한 앱이 종료되어 시스템 오디오 녹음을 중지했습니다": "The selected app quit, so system audio recording was stopped.",
    "선택한 앱이 없습니다": "No app is selected.",
    "오디오 대상 형식이 올바르지 않습니다": "Invalid audio target format.",
    "오디오 대상은 최대 64개까지 선택할 수 있습니다": "You can select up to 64 audio targets.",
    "앱 감시 대상이 올바르지 않습니다": "Invalid app watch target.",
    "오디오 캡처 대상을 선택하세요": "Select an audio capture target.",
]
func tr(_ source: String) -> String {
    if let translated = localeStrings[source], !translated.isEmpty { return translated }
    if helperLanguage.lowercased().hasPrefix("ko") { return source }
    return englishStrings[source] ?? source
}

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
func processBundleId(_ object: AudioObjectID) -> String? {
    var raw: Unmanaged<CFString>? = nil
    guard (try? scalar(object, kAudioProcessPropertyBundleID, &raw)) != nil else { return nil }
    return raw?.takeUnretainedValue() as String?
}
func outputProcesses() throws -> [(pid: pid_t, bundleId: String?)] {
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyProcessObjectList, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var size: UInt32 = 0
    try check(AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size), "process size")
    var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    if ids.isEmpty { return [] }
    try ids.withUnsafeMutableBytes { b in try check(AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, b.baseAddress!), "process list") }
    var result: [(pid: pid_t, bundleId: String?)] = []
    var seen = Set<pid_t>()
    for id in ids {
        var pid: pid_t = 0, running: UInt32 = 0
        guard (try? scalar(id, kAudioProcessPropertyPID, &pid)) != nil, (try? scalar(id, kAudioProcessPropertyIsRunningOutput, &running)) != nil, running != 0, pid > 0 else { continue }
        guard seen.insert(pid).inserted else { continue }
        result.append((pid: pid, bundleId: processBundleId(id)))
    }
    return result
}
func parentPid(_ pid: pid_t) -> pid_t? {
    var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.stride
    let result = mib.withUnsafeMutableBufferPointer { buffer in
        sysctl(buffer.baseAddress, UInt32(buffer.count), &info, &size, nil, 0)
    }
    guard result == 0, size > 0 else { return nil }
    let ppid = info.kp_eproc.e_ppid
    return ppid > 0 && ppid != pid ? ppid : nil
}
func executablePath(_ pid: pid_t) -> String? {
    var buffer = [CChar](repeating: 0, count: 4096)
    let length = proc_pidpath(pid, &buffer, UInt32(buffer.count))
    guard length > 0 else { return nil }
    return String(cString: buffer)
}
func infoPlistValue(_ bundle: URL, _ key: String) -> String? {
    let url = bundle.appendingPathComponent("Contents/Info.plist")
    guard let data = try? Data(contentsOf: url),
          let object = try? PropertyListSerialization.propertyList(from: data, format: nil),
          let dictionary = object as? [String: Any],
          let value = dictionary[key] as? String,
          !value.isEmpty else { return nil }
    return value
}
func bundleInfo(inExecutablePath path: String) -> (identifiers: [String], displayName: String?) {
    var identifiers: [String] = []
    var displayName: String? = nil
    var url = URL(fileURLWithPath: path)
    for _ in 0..<16 {
        if url.pathExtension.lowercased() == "app" {
            if let identifier = infoPlistValue(url, "CFBundleIdentifier") { identifiers.append(identifier) }
            if displayName == nil {
                displayName = infoPlistValue(url, "CFBundleDisplayName") ?? infoPlistValue(url, "CFBundleName")
            }
        }
        let parent = url.deletingLastPathComponent()
        if parent.path == url.path || parent.path == "/" { break }
        url = parent
    }
    return (identifiers, displayName)
}
func regularHostApp(pid: pid_t, bundleId: String?, executablePath: String?, regularApps: [NSRunningApplication]) -> NSRunningApplication? {
    var current: pid_t? = pid
    var visited = Set<pid_t>()
    for _ in 0..<16 {
        guard let candidate = current, candidate > 0, visited.insert(candidate).inserted else { break }
        if let app = NSRunningApplication(processIdentifier: candidate), app.activationPolicy == .regular, !app.isTerminated {
            return app
        }
        current = parentPid(candidate)
    }
    var identifiers: [String] = []
    if let bundleId, !bundleId.isEmpty { identifiers.append(bundleId) }
    if let executablePath { identifiers.append(contentsOf: bundleInfo(inExecutablePath: executablePath).identifiers) }
    for identifier in identifiers {
        if let app = regularApps.first(where: { candidate in
            guard let candidateBundle = candidate.bundleIdentifier, !candidateBundle.isEmpty else { return false }
            return candidateBundle == identifier || identifier.hasPrefix(candidateBundle + ".")
        }) { return app }
    }
    if identifiers.contains(where: { $0.hasPrefix("com.apple.WebKit") }) || (executablePath?.contains("WebKit.framework") ?? false) {
        if let safari = regularApps.first(where: { $0.bundleIdentifier == "com.apple.Safari" }) { return safari }
    }
    return nil
}
func processDisplayName(app: NSRunningApplication?, bundleId: String?, executablePath: String?) -> String {
    if let name = app?.localizedName, !name.isEmpty { return name }
    if let executablePath {
        if let name = bundleInfo(inExecutablePath: executablePath).displayName, !name.isEmpty { return name }
        let file = URL(fileURLWithPath: executablePath).lastPathComponent
        if !file.isEmpty { return file }
    }
    if let bundleId, !bundleId.isEmpty { return bundleId }
    return tr("알 수 없는 앱")
}
func screenCaptureAllowed(request: Bool) -> Bool {
    if CGPreflightScreenCaptureAccess() { return true }
    return request ? CGRequestScreenCaptureAccess() : false
}
final class PermissionResult {
    private let lock = NSLock()
    private var finished = false
    private var granted = false
    func complete(_ ok: Bool) {
        lock.lock()
        if !finished { finished = true; granted = ok }
        lock.unlock()
    }
    func wait(seconds: Double) -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline {
            lock.lock(); let done = finished, result = granted; lock.unlock()
            if done { return result }
            _ = RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.05))
        }
        lock.lock(); let done = finished, result = granted; lock.unlock()
        return done && result
    }
}
func microphoneAllowed(request: Bool) -> Bool {
    let status = AVCaptureDevice.authorizationStatus(for: .audio)
    if status == .authorized { return true }
    guard status == .notDetermined, request else { return false }
    let result = PermissionResult()
    AVCaptureDevice.requestAccess(for: .audio) { ok in result.complete(ok) }
    return result.wait(seconds: 30)
}
func audioCaptureAllowed(request: Bool) -> Bool? {
    typealias Preflight = @convention(c) (CFString, CFDictionary?) -> Bool
    typealias Request = @convention(c) (CFString, CFDictionary?, @convention(block) (Bool) -> Void) -> Void
    guard let handle = dlopen("/System/Library/PrivateFrameworks/TCC.framework/TCC", RTLD_NOW) else { return nil }
    defer { dlclose(handle) }
    guard let preflightSymbol = dlsym(handle, "TCCAccessPreflight") else { return nil }
    let preflight = unsafeBitCast(preflightSymbol, to: Preflight.self)
    let service = "kTCCServiceAudioCapture" as CFString
    if preflight(service, nil) { return true }
    guard request, let requestSymbol = dlsym(handle, "TCCAccessRequest") else { return false }
    let requestFn = unsafeBitCast(requestSymbol, to: Request.self)
    let result = PermissionResult()
    requestFn(service, nil) { ok in result.complete(ok) }
    return result.wait(seconds: 60)
}
func systemAudioAllowed(request: Bool) -> Bool? {
    // "Screen & System Audio Recording" also grants system audio capture.
    if screenCaptureAllowed(request: request) { return true }
    return audioCaptureAllowed(request: request)
}
func cacheDirectory() -> URL {
    let directory = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("local-meeting-audio", isDirectory: true)
    try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    return directory
}
func cacheName(_ value: String) -> String {
    var hash: UInt64 = 1469598103934665603
    for byte in value.utf8 { hash ^= UInt64(byte); hash = hash &* 1099511628211 }
    return String(hash, radix: 16)
}
func writePng(_ image: NSImage, size: NSSize, to url: URL) -> Bool {
    guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width), pixelsHigh: Int(size.height), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return false }
    NSGraphicsContext.saveGraphicsState()
    if let context = NSGraphicsContext(bitmapImageRep: rep) {
        NSGraphicsContext.current = context
        image.draw(in: NSRect(origin: .zero, size: size), from: .zero, operation: .sourceOver, fraction: 1)
    }
    NSGraphicsContext.restoreGraphicsState()
    guard let data = rep.representation(using: .png, properties: [:]) else { return false }
    return (try? data.write(to: url, options: .atomic)) != nil
}
func writePng(_ image: CGImage, to url: URL) -> Bool {
    guard let data = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else { return false }
    return (try? data.write(to: url, options: .atomic)) != nil
}
final class SyncResult<T> {
    private let lock = NSLock()
    private let semaphore = DispatchSemaphore(value: 0)
    private var value: T?
    private var finished = false
    func complete(_ result: T?) {
        lock.lock()
        if finished { lock.unlock(); return }
        value = result
        finished = true
        lock.unlock()
        semaphore.signal()
    }
    func wait(seconds: Double) -> T? {
        guard semaphore.wait(timeout: .now() + seconds) == .success else { return nil }
        lock.lock()
        defer { lock.unlock() }
        return value
    }
}
let maxListThumbnails = 12
let maxListThumbnailSeconds = 2.0
let maxThumbnailWaitSeconds = 0.35
func shareableWindows(allowed: Bool) -> [SCWindow] {
    guard allowed else { return [] }
    let contentBox = SyncResult<SCShareableContent>()
    SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: false) { content, _ in
        contentBox.complete(content)
    }
    guard let content = contentBox.wait(seconds: 1.0) else { return [] }
    return content.windows
}
func windowsForPids(_ windows: [SCWindow], _ pids: Set<pid_t>, key: String, thumbnailBudget: inout Int, thumbnailDeadline: Date) -> [[String: Any]] {
    guard !pids.isEmpty, !windows.isEmpty else { return [] }
    let matched = windows.filter { window in
        guard let owner = window.owningApplication, pids.contains(owner.processID) else { return false }
        guard let title = window.title, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        return window.frame.width > 0 && window.frame.height > 0
    }
    var result: [[String: Any]] = []
    let directory = cacheDirectory()
    for window in matched {
        if result.count >= 8 { break }
        var entry: [String: Any] = ["title": String((window.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines).prefix(300))]
        let remaining = thumbnailDeadline.timeIntervalSinceNow
        if thumbnailBudget > 0 && remaining > 0.05 {
            thumbnailBudget -= 1
            let filter = SCContentFilter(desktopIndependentWindow: window)
            let config = SCStreamConfiguration()
            let width = max(1.0, window.frame.width), height = max(1.0, window.frame.height)
            let scale = min(320.0 / width, 200.0 / height)
            config.width = max(1, min(320, Int((width * scale).rounded())))
            config.height = max(1, min(200, Int((height * scale).rounded())))
            config.showsCursor = false
            let imageBox = SyncResult<CGImage>()
            SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) { image, _ in
                imageBox.complete(image)
            }
            let wait=min(maxThumbnailWaitSeconds,max(0.05,remaining))
            if let image = imageBox.wait(seconds: wait) {
                let url = directory.appendingPathComponent("thumb-\(key)-\(window.windowID).png")
                if writePng(image, to: url) { entry["thumbnailPath"] = url.path }
            }
        }
        result.append(entry)
    }
    return result
}
func audioApps(screenAllowed: Bool) throws -> [[String: Any]] {
    struct Group {
        var name: String
        var bundleId: String?
        var appPid: pid_t?
        var icon: NSImage?
        var pids: [pid_t]
    }
    var groups: [String: Group] = [:]
    let regularApps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && !$0.isTerminated }
    for process in try outputProcesses() {
        let pid = process.pid
        let app = NSRunningApplication(processIdentifier: pid)
        let path = executablePath(pid)
        let bundleId = app?.bundleIdentifier ?? process.bundleId
        let host = regularHostApp(pid: pid, bundleId: bundleId, executablePath: path, regularApps: regularApps)
        let key: String
        if let host {
            key = "pid:\(host.processIdentifier)"
        } else if let bundleId, !bundleId.isEmpty {
            key = "bundle:\(bundleId)"
        } else {
            key = "pid:\(pid)"
        }
        if var existing = groups[key] {
            if !existing.pids.contains(pid) && existing.pids.count < 64 { existing.pids.append(pid) }
            groups[key] = existing
        } else {
            let resolvedBundle = host?.bundleIdentifier ?? bundleId
            let name = host?.localizedName ?? processDisplayName(app: app, bundleId: bundleId, executablePath: path)
            groups[key] = Group(name: name, bundleId: resolvedBundle, appPid: host?.processIdentifier, icon: host?.icon ?? app?.icon, pids: [pid])
        }
    }
    if groups.isEmpty { return [] }
    let directory = cacheDirectory()
    let shareable = shareableWindows(allowed: screenAllowed)
    var thumbnailBudget = maxListThumbnails
    let thumbnailDeadline = Date().addingTimeInterval(maxListThumbnailSeconds)
    var result: [[String: Any]] = []
    for (_, group) in groups {
        let sortedPids = Array(Set(group.pids)).sorted()
        guard !sortedPids.isEmpty else { continue }
        let id = group.bundleId.flatMap { $0.isEmpty ? nil : $0 } ?? "app:\(sortedPids.map(String.init).joined(separator: "."))"
        let key = cacheName(id)
        var entry: [String: Any] = ["id": id, "name": group.name, "pids": sortedPids.map(Int.init)]
        if let bundleId = group.bundleId, !bundleId.isEmpty { entry["bundleId"] = bundleId }
        if let appPid = group.appPid { entry["appPid"] = Int(appPid) }
        if let icon = group.icon {
            let url = directory.appendingPathComponent("icon-\(key).png")
            if writePng(icon, size: NSSize(width: 32, height: 32), to: url) { entry["iconPath"] = url.path }
        }
        var ownerPids = Set(sortedPids)
        if let appPid = group.appPid { ownerPids.insert(appPid) }
        entry["windows"] = windowsForPids(shareable, ownerPids, key: key, thumbnailBudget: &thumbnailBudget, thumbnailDeadline: thumbnailDeadline)
        result.append(entry)
    }
    return result.sorted { String(describing: $0["name"] ?? "") < String(describing: $1["name"] ?? "") }
}
func processObject(_ pid: pid_t) throws -> AudioObjectID {
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyTranslatePIDToProcessObject, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var process = pid, object = AudioObjectID(0), size = UInt32(MemoryLayout<AudioObjectID>.size)
    try check(AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, UInt32(MemoryLayout<pid_t>.size), &process, &size, &object), "process")
    guard object != 0 else { throw NSError(domain: tr("선택한 앱의 오디오를 찾을 수 없습니다"), code: 1) }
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
        if bytes > 4 * 1024 * 1024 - pendingBytes { failure = tr("오디오 기록이 입력을 따라가지 못했습니다"); return false }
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
func runAggregate(_ tapUUID: String, _ writer: DispatchQueue, _ state: State, _ done: DispatchSemaphore, _ pids: [pid_t]?, _ watchAppPid: pid_t?, _ isFirst: Bool, _ switchStartedMs: UInt64?) throws -> Bool {
    var aggregate: AudioObjectID = 0
    var input: AudioObjectID = 0
    try scalar(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDefaultInputDevice, &input)
    guard let uid = deviceString(input, kAudioDevicePropertyDeviceUID) else { throw NSError(domain: tr("마이크를 찾지 못했습니다"), code: 1) }
    let deviceName = (deviceString(input, kAudioDevicePropertyDeviceNameCFString) ?? tr("기본 마이크")).replacingOccurrences(of: "\n", with: " ")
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
        throw NSError(domain: tr("지원하지 않는 마이크 오디오 형식입니다"), code: 1)
    }
    let sampleRate = format.mSampleRate
    var proc: AudioDeviceIOProcID?
    try check(AudioDeviceCreateIOProcIDWithBlock(&proc, aggregate, nil) { _, data, _, _, _ in
        let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: data))
        guard buffers.count >= 2, let mic = extractMono(buffers[0], isFloat, isInt16), let sys = extractMono(buffers[1], isFloat, isInt16) else {
            state.fail(tr("마이크와 시스템 오디오 스트림을 확인하지 못했습니다"))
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
                    if written <= 0 { state.fail(tr("오디오 전달이 중단됐습니다")); break }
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
        if let watchAppPid {
            let alive = NSRunningApplication(processIdentifier: watchAppPid).map { !$0.isTerminated } ?? false
            if !alive {
                state.fail(tr("선택한 앱이 종료되어 녹음을 중지했습니다."))
                break
            }
        }
        if let pids, pids.allSatisfy({ kill($0, 0) != 0 && errno == ESRCH }) {
            state.fail(tr("선택한 앱이 종료되어 시스템 오디오 녹음을 중지했습니다"))
            break
        }
    }
    _ = AudioDeviceStop(aggregate, proc)
    writer.sync {}
    return shouldReconnect
}
func capture(_ pids: [pid_t]?, watchAppPid: pid_t? = nil) throws {
    guard microphoneAllowed(request: false) else {
        throw NSError(domain: tr("마이크 권한이 필요합니다. 시스템 설정 → 개인정보 보호 및 보안 → 마이크에서 Local Meeting Audio를 허용한 뒤 다시 시도하세요."), code: 1)
    }
    if systemAudioAllowed(request: false) == false {
        throw NSError(domain: tr("시스템 오디오 녹음 권한이 필요합니다. 시스템 설정 → 개인정보 보호 및 보안 → 시스템 오디오 녹음만 또는 화면 및 시스템 오디오 녹음에서 Obsidian 또는 Local Meeting Audio를 허용한 뒤 다시 시도하세요."), code: 1)
    }
    if let watchAppPid {
        guard let app = NSRunningApplication(processIdentifier: watchAppPid), !app.isTerminated else {
            throw NSError(domain: tr("선택한 앱이 종료되어 녹음을 중지했습니다."), code: 1)
        }
    }
    var tap: AudioObjectID = 0
    let desc: CATapDescription
    if let pids {
        guard !pids.isEmpty, pids.count <= 64 else { throw NSError(domain: tr("선택한 앱이 없습니다"), code: 1) }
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
            let reconnect = try runAggregate(desc.uuid.uuidString, writer, state, done, pids, watchAppPid, isFirst, switchStartedMs)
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
                    let again = try runAggregate(desc.uuid.uuidString, writer, state, done, pids, watchAppPid, false, switchStartedMs)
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
func parsePid(_ raw: String) throws -> pid_t {
    let value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !value.isEmpty, value.allSatisfy({ $0.isASCII && $0.isNumber }), let parsed = Int(value), parsed > 0, parsed <= Int(Int32.max) else {
        throw NSError(domain: tr("오디오 대상 형식이 올바르지 않습니다"), code: 1)
    }
    return pid_t(parsed)
}
func parsePids(_ raw: String) throws -> [pid_t] {
    let parts = raw.split(separator: ",", omittingEmptySubsequences: false)
    guard !parts.isEmpty, parts.count <= 64 else { throw NSError(domain: tr("오디오 대상은 최대 64개까지 선택할 수 있습니다"), code: 1) }
    var pids: [pid_t] = []
    var seen = Set<pid_t>()
    for part in parts {
        let pid = try parsePid(String(part))
        if seen.insert(pid).inserted { pids.append(pid) }
    }
    guard !pids.isEmpty else { throw NSError(domain: tr("선택한 앱이 없습니다"), code: 1) }
    return pids
}
func watchAppPid(_ args: [String]) throws -> pid_t? {
    guard let index = args.firstIndex(of: "--watch-app-pid") else { return nil }
    guard index + 1 < args.count else { throw NSError(domain: tr("앱 감시 대상이 올바르지 않습니다"), code: 1) }
    return try parsePid(args[index + 1])
}
do {
    let args = CommandLine.arguments
    if args.contains("--permissions") {
        let requestAudio = args.contains("--request-audio")
        let requestMic = args.contains("--request-mic")
        let requestScreen = args.contains("--request-screen")
        var payload: [String: Any] = [
            "screenCaptureAllowed": screenCaptureAllowed(request: requestScreen),
            "microphoneAllowed": microphoneAllowed(request: requestMic),
        ]
        if let audio = systemAudioAllowed(request: requestAudio) { payload["audioCaptureAllowed"] = audio }
        else { payload["audioCaptureAllowed"] = NSNull() }
        let data = try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
        FileHandle.standardOutput.write(data)
    } else if args.contains("--list") {
        let screen = screenCaptureAllowed(request: args.contains("--request-screen"))
        let apps = try audioApps(screenAllowed: screen)
        let data: Data
        if args.contains("--structured") {
            let mic = microphoneAllowed(request: false)
            let audio = systemAudioAllowed(request: false)
            let payload: [String: Any] = [
                "apps": apps,
                "screenCaptureAllowed": screen,
                "microphoneAllowed": mic,
                "audioCaptureAllowed": audio.map { $0 as Any } ?? NSNull(),
            ]
            data = try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
        } else {
            data = try JSONSerialization.data(withJSONObject: apps)
        }
        FileHandle.standardOutput.write(data)
    } else if args.contains("--global") {
        try capture(nil)
    } else if let i = args.firstIndex(of: "--pids") {
        guard i + 1 < args.count else { throw NSError(domain: tr("오디오 캡처 대상을 선택하세요"), code: 1) }
        try capture(try parsePids(args[i + 1]), watchAppPid: try watchAppPid(args))
    } else if let i = args.firstIndex(of: "--pid") {
        guard i + 1 < args.count else { throw NSError(domain: tr("오디오 캡처 대상을 선택하세요"), code: 1) }
        try capture([try parsePid(args[i + 1])], watchAppPid: try watchAppPid(args))
    } else {
        throw NSError(domain: tr("오디오 캡처 대상을 선택하세요"), code: 1)
    }
} catch { fputs("\(error)\n", stderr); exit(1) }
