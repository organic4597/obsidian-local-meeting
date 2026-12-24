import AppKit
import Foundation
import SwiftUI

// Unified user-run companion installer GUI for Obsidian Local Meeting.
// Wraps the existing bundled Install/Update .command script (and setup_runtime.py)
// so SHA-256 verification, pinned wheel hashes, resume-on-failure, and atomic receipts
// remain the single source of truth. Never invoked automatically by Obsidian.

private let isKorean: Bool = {
    if let env = ProcessInfo.processInfo.environment["LOCAL_MEETING_LANG"]?.lowercased() {
        return env.hasPrefix("ko")
    }
    return Locale.preferredLanguages.first?.lowercased().hasPrefix("ko") ?? true
}()

private func L(_ en: String, _ ko: String) -> String { isKorean ? ko : en }

private func installerFileNames() -> [String] {
    ["Install Local Meeting Support.command", "Update Local Meeting Support.command", "UPDATE-ONLY"]
}

private func containsInstallerFiles(_ directory: URL) -> Bool {
    let fm = FileManager.default
    return installerFileNames().contains { fm.fileExists(atPath: directory.appendingPathComponent($0).path) }
}

// App Translocation is private SPI, so resolve it dynamically and keep fallbacks.
// The installer is distributed outside the App Store; the public fallback is the
// mounted volume / user-selected folder below.
private func originalBundleDirectory(for appURL: URL) -> URL? {
    guard appURL.path.contains("/AppTranslocation/") else { return nil }
    typealias OriginalPath = @convention(c) (CFURL, UnsafeMutablePointer<Unmanaged<CFError>?>?) -> Unmanaged<CFURL>?
    guard let handle = dlopen("/System/Library/Frameworks/Security.framework/Security", RTLD_NOW) else { return nil }
    defer { dlclose(handle) }
    guard let symbol = dlsym(handle, "SecTranslocateCreateOriginalPathForURL") else { return nil }
    let function = unsafeBitCast(symbol, to: OriginalPath.self)
    var error: Unmanaged<CFError>?
    guard let result = function(appURL as CFURL, &error) else { return nil }
    return (result.takeRetainedValue() as URL).deletingLastPathComponent()
}

private func resolveBundleDirectory(appURL: URL) -> URL {
    let fm = FileManager.default
    let appDir = appURL.deletingLastPathComponent()
    var candidates: [URL] = []
    if let original = originalBundleDirectory(for: appURL) { candidates.append(original) }
    candidates.append(appDir)
    if let volumes = fm.mountedVolumeURLs(includingResourceValuesForKeys: nil, options: [.skipHiddenVolumes]) {
        candidates.append(contentsOf: volumes)
    }
    for candidate in candidates where containsInstallerFiles(candidate) { return candidate }
    return appDir
}

private func availableFreeGB() -> Double {
    let home = FileManager.default.homeDirectoryForCurrentUser
    let keys: Set<URLResourceKey> = [
        .volumeAvailableCapacityForImportantUsageKey,
        .volumeAvailableCapacityForOpportunisticUsageKey,
        .volumeAvailableCapacityKey,
    ]
    guard let values = try? home.resourceValues(forKeys: keys) else { return -1 }
    if let bytes = values.volumeAvailableCapacityForImportantUsage, bytes > 0 {
        return Double(bytes) / 1_073_741_824.0
    }
    if let bytes = values.volumeAvailableCapacityForOpportunisticUsage, bytes > 0 {
        return Double(bytes) / 1_073_741_824.0
    }
    if let bytes = values.volumeAvailableCapacity, bytes > 0 {
        return Double(bytes) / 1_073_741_824.0
    }
    return -1
}

private let communityModelURL = URL(string: "https://huggingface.co/pyannote/speaker-diarization-community-1")!
private let hfTokensURL = URL(string: "https://huggingface.co/settings/tokens")!
private let obsidianURL = URL(string: "obsidian://")!

enum InstallMode: String, CaseIterable, Identifiable {
    case asrOnly = "asr-only"
    case full = "full"
    var id: String { rawValue }
    var title: String {
        switch self {
        case .asrOnly: return L("Transcription only (Recommended)", "전사 전용 (추천 · 빠름)")
        case .full: return L("Transcription + Speaker diarization", "전사 + 화자 구분 포함")
        }
    }
    var subtitle: String {
        switch self {
        case .asrOnly: return L("No login or token needed · ~3 GB free space", "로그인·토큰 불필요 · 여유 공간 약 3 GB")
        case .full: return L("Requires free Hugging Face Read token · ~4.5 GB free space", "무료 Hugging Face 읽기 토큰 필요 · 여유 공간 약 4.5 GB")
        }
    }
    var requiredGB: Double { self == .asrOnly ? 3.0 : 4.5 }
}

struct ExistingInstall {
    let version: String
    let mode: String // "asr-only" | "full"
}

enum InstallerPhase: Equatable {
    case ready
    case running
    case succeeded
    case failed(String)
}

@MainActor
final class InstallerModel: ObservableObject {
    @Published var mode: InstallMode = .asrOnly
    @Published var hfToken: String = ""
    @Published var phase: InstallerPhase = .ready
    @Published var stepIndex: Int = 0
    @Published var stepLabel: String = ""
    @Published var showLogs: Bool = false
    @Published var logLines: [String] = []
    @Published var existing: ExistingInstall? = nil

    @Published var bundleDir: URL
    let targetRoot: URL
    @Published var isUpdateOnly: Bool
    let isAppleSilicon: Bool
    let macOSMajor: Int
    let freeGB: Double

    private var process: Process? = nil

    init() {
        let appURL = Bundle.main.bundleURL.standardizedFileURL
        let resolvedBundle = resolveBundleDirectory(appURL: appURL)
        self.bundleDir = resolvedBundle
        self.targetRoot = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/obsidian-local-meeting/runtime", isDirectory: true)
        self.isUpdateOnly = FileManager.default.fileExists(atPath: resolvedBundle.appendingPathComponent("UPDATE-ONLY").path)
        var sysinfo = utsname()
        uname(&sysinfo)
        let machine = withUnsafePointer(to: &sysinfo.machine) {
            $0.withMemoryRebound(to: CChar.self, capacity: Int(_SYS_NAMELEN)) { String(cString: $0) }
        }
        self.isAppleSilicon = (machine == "arm64")
        self.macOSMajor = ProcessInfo.processInfo.operatingSystemVersion.majorVersion
        self.freeGB = availableFreeGB()
        self.existing = Self.detectExisting(at: targetRoot)
        if let ex = existing, ex.mode == "full" {
            self.mode = .full
        }
    }

    static func detectExisting(at root: URL) -> ExistingInstall? {
        let receipt = root.appendingPathComponent("installation.json")
        guard let data = try? Data(contentsOf: receipt),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        let bundleVer = (json["bundleVersion"] as? String) ?? ""
        let pluginVer = (json["version"] as? String) ?? ""
        let version = bundleVer.isEmpty ? pluginVer : bundleVer
        let mode: String
        if let m = json["mode"] as? String, !m.isEmpty {
            mode = m
        } else if let rt = json["runtime"] as? [String: Any],
                  let cp = rt["communityPython"] as? String, !cp.isEmpty {
            mode = "full"
        } else {
            mode = "asr-only"
        }
        return ExistingInstall(version: version, mode: mode)
    }

    var scriptURL: URL {
        let name = isUpdateOnly ? "Update Local Meeting Support.command" : "Install Local Meeting Support.command"
        return bundleDir.appendingPathComponent(name)
    }

    var scriptExists: Bool {
        FileManager.default.fileExists(atPath: scriptURL.path)
    }

    var storageKnown: Bool { freeGB >= 0 }
    var spaceOK: Bool {
        isUpdateOnly || existing != nil || !storageKnown || freeGB >= (mode.requiredGB - 0.5)
    }

    var canStart: Bool {
        guard phase != .running, isAppleSilicon, macOSMajor >= 15, scriptExists else { return false }
        return spaceOK
    }

    func locateBundle() {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = false
        panel.allowsMultipleSelection = false
        panel.directoryURL = URL(fileURLWithPath: "/Volumes")
        panel.prompt = L("Select", "선택")
        panel.message = L(
            "Select the folder that contains Install Local Meeting Support.command or Update Local Meeting Support.command.",
            "Install Local Meeting Support.command 또는 Update Local Meeting Support.command 파일이 있는 폴더를 선택하세요."
        )
        if panel.runModal() == .OK, let url = panel.url {
            bundleDir = url
            isUpdateOnly = FileManager.default.fileExists(atPath: url.appendingPathComponent("UPDATE-ONLY").path)
        }
    }

    var primaryActionTitle: String {
        if isUpdateOnly { return L("Start Lightweight Update", "경량 업데이트 시작") }
        if let ex = existing {
            if ex.mode == "asr-only" && mode == .full {
                return L("Add Speaker Diarization", "화자 구분 추가 설치")
            }
            return L("Update / Repair Installation", "업데이트 / 다시 확인")
        }
        return L("Start Installation", "설치 시작")
    }

    func start() {
        guard canStart else { return }
        logLines.removeAll()
        stepIndex = 1
        stepLabel = isUpdateOnly
            ? L("Verifying bundle and updating support files…", "번들 검증 및 지원 파일 업데이트 중…")
            : L("Checking integrity and preparing dedicated Python…", "무결성 검증 및 전용 Python 준비 중…")
        phase = .running

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/bash")
        proc.currentDirectoryURL = bundleDir
        var args = [scriptURL.path, "--non-interactive"]
        if !isUpdateOnly && mode == .asrOnly {
            args.append("--asr-only")
        }
        proc.arguments = args

        var env = ProcessInfo.processInfo.environment
        env["LOCAL_MEETING_LANG"] = isKorean ? "ko" : "en"
        env["PYTHONUNBUFFERED"] = "1"
        let trimmedToken = hfToken.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedToken.isEmpty && mode == .full {
            // Pass token only via environment; never via argv or logged output.
            env["HF_TOKEN"] = trimmedToken
        }
        proc.environment = env

        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = pipe
        self.process = proc

        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let chunk = String(data: data, encoding: .utf8) else { return }
            Task { @MainActor [weak self] in
                self?.ingest(chunk: chunk)
            }
        }

        proc.terminationHandler = { [weak self] finished in
            pipe.fileHandleForReading.readabilityHandler = nil
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.process = nil
                self.existing = Self.detectExisting(at: self.targetRoot)
                if finished.terminationStatus == 0 {
                    self.stepIndex = 4
                    self.stepLabel = L("Installation complete!", "설치가 완료되었습니다!")
                    self.hfToken = ""
                    self.phase = .succeeded
                } else if case .failed = self.phase {
                    return
                } else {
                    let msg = self.lastMeaningfulError()
                        ?? L("Installation stopped (exit code \(finished.terminationStatus)). Open logs for details or run again to resume.",
                             "설치가 중단되었습니다 (코드 \(finished.terminationStatus)). 상세 로그를 확인하거나 다시 실행하면 이어서 설치합니다.")
                    self.showLogs = true
                    self.phase = .failed(msg)
                }
            }
        }

        do {
            try proc.run()
        } catch {
            phase = .failed(error.localizedDescription)
        }
    }

    func cancel() {
        guard let proc = process else { return }
        proc.terminate()
        phase = .failed(L("Installation cancelled. You can run it again to resume.", "설치를 중단했습니다. 다시 실행하면 이어서 설치합니다."))
    }

    private func ingest(chunk: String) {
        let lines = chunk.replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .split(separator: "\n", omittingEmptySubsequences: true)
            .map(String.init)
        for line in lines {
            if line.contains("[1/4]") {
                stepIndex = 1
                stepLabel = L("Step 1/4 · Preparing dedicated Python", "1/4 단계 · 전용 Python 준비 중")
            } else if line.contains("[2/4]") {
                stepIndex = 2
                stepLabel = L("Step 2/4 · Installing speech engine", "2/4 단계 · 음성 엔진 및 지원 파일 설치 중")
            } else if line.contains("[3/4]") {
                stepIndex = 3
                stepLabel = L("Step 3/4 · Downloading model weights", "3/4 단계 · 모델 다운로드 중 (몇 분 걸릴 수 있습니다)")
            } else if line.contains("[4/4]") {
                stepIndex = 4
                stepLabel = L("Step 4/4 · Verifying offline and saving receipt", "4/4 단계 · 오프라인 동작 점검 및 저장 중")
            }
            // Never accidentally retain an hf_ token if echoed by a subprocess.
            let sanitized = line.replacingOccurrences(of: #"hf_[A-Za-z0-9]+"#, with: "hf_***", options: .regularExpression)
            logLines.append(sanitized)
        }
        if logLines.count > 400 {
            logLines.removeFirst(logLines.count - 400)
        }
    }

    private func lastMeaningfulError() -> String? {
        for line in logLines.reversed() {
            if line.contains("설치 실패:") || line.contains("Hugging Face") || line.contains("무결성") || line.contains("integrity") {
                return line
            }
        }
        return nil
    }

    func openObsidian() {
        if let app = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == "md.obsidian" }) {
            if app.activate(options: [.activateAllWindows]) { NSApp.terminate(nil) }
        } else {
            if NSWorkspace.shared.open(obsidianURL) { NSApp.terminate(nil) }
        }
    }
}

struct ContentView: View {
    @ObservedObject var model: InstallerModel

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 12) {
                Image(systemName: "waveform.circle.fill")
                    .font(.system(size: 38))
                    .foregroundStyle(.tint)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Obsidian Local Meeting")
                        .font(.title2.bold())
                    Text(model.isUpdateOnly
                         ? L("Lightweight Support Update", "로컬 음성 엔진 경량 업데이트")
                         : L("One-time setup for the Obsidian plugin", "Obsidian 플러그인용 음성 엔진 설치"))
                        .foregroundStyle(.secondary)
                }
                Spacer()
            }

            preflightBar

            if case .succeeded = model.phase {
                completedView
            } else {
                if !model.isUpdateOnly {
                    modePicker
                } else {
                    Text(L("Updates support scripts and verifies your existing models offline without downloading again.",
                           "기존 Python과 모델을 다시 받지 않고 지원 파일만 오프라인으로 업데이트·검증합니다."))
                        .font(.callout)
                        .foregroundStyle(.secondary)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(.quaternary.opacity(0.45), in: RoundedRectangle(cornerRadius: 8))
                }

                if model.phase == .running || !model.logLines.isEmpty {
                    progressView
                }

                if case .failed(let message) = model.phase {
                    Label(message, systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(.red)
                        .font(.callout)
                        .textSelection(.enabled)
                }
            }

            if model.phase == .ready {
                Label(L("After setup, return to Local Meeting in Obsidian to record, transcribe and take notes.",
                        "설치 후 Obsidian의 Local Meeting에서 녹음하고 회의록을 작성하세요."),
                      systemImage: "arrow.uturn.backward.circle")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            Spacer(minLength: 4)

            HStack {
                Text(L("System Python, PATH, notes, and recordings are never modified.",
                       "시스템 Python·PATH·기존 회의록·녹음 파일은 건드리지 않습니다."))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Spacer()
                if model.phase == .running {
                    Button(L("Cancel", "중단"), role: .cancel) { model.cancel() }
                } else if case .succeeded = model.phase {
                    Button(L("Close", "닫기")) { NSApp.terminate(nil) }
                    Button(L("Return to Obsidian", "Obsidian으로 돌아가기")) {
                        model.openObsidian()
                    }
                    .buttonStyle(.borderedProminent)
                } else {
                    if !model.scriptExists {
                        Button(L("Locate Installer…", "설치 파일 위치 선택")) { model.locateBundle() }
                    }
                    Button(model.primaryActionTitle) { model.start() }
                        .buttonStyle(.borderedProminent)
                        .disabled(!model.canStart)
                }
            }
        }
        .padding(22)
        .frame(width: 560, height: model.showLogs ? 640 : 490)
        .animation(.easeInOut(duration: 0.15), value: model.showLogs)
        .animation(.easeInOut(duration: 0.15), value: model.mode)
    }

    private var preflightBar: some View {
        HStack(spacing: 8) {
            badge(ok: model.isAppleSilicon, text: model.isAppleSilicon ? "Apple Silicon" : L("Intel unsupported", "Intel 미지원"))
            badge(ok: model.macOSMajor >= 15, text: "macOS \(model.macOSMajor)")
            let spaceOk = model.spaceOK
            let spaceText = !model.storageKnown
                ? L("Storage check unavailable", "저장 공간 확인 불가")
                : spaceOk
                    ? L("Storage ready", "저장 공간 충분")
                    : String(format: L("%.1f GB free", "여유 %.1f GB"), model.freeGB)
            badge(ok: spaceOk, text: spaceText)
            if let ex = model.existing {
                badge(ok: true, text: ex.mode == "full"
                      ? L("Installed: Full", "설치됨: 화자 포함")
                      : L("Installed: ASR only", "설치됨: 전사 전용"))
            }
            Spacer()
        }
    }

    private func badge(ok: Bool, text: String) -> some View {
        Label(text, systemImage: ok ? "checkmark.circle.fill" : "xmark.circle.fill")
            .font(.caption.weight(.medium))
            .foregroundStyle(ok ? .green : .red)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background((ok ? Color.green : Color.red).opacity(0.12), in: Capsule())
    }

    private var modePicker: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(InstallMode.allCases) { option in
                Button {
                    if model.phase != .running { model.mode = option }
                } label: {
                    HStack(alignment: .top, spacing: 10) {
                        Image(systemName: model.mode == option ? "largecircle.fill.circle" : "circle")
                            .foregroundStyle(model.mode == option ? Color.accentColor : Color.secondary)
                            .padding(.top, 2)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(option.title).font(.headline)
                            Text(option.subtitle).font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                    }
                    .padding(11)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(
                        RoundedRectangle(cornerRadius: 8)
                            .fill(model.mode == option ? Color.accentColor.opacity(0.1) : Color.secondary.opacity(0.07))
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 8)
                            .stroke(model.mode == option ? Color.accentColor : Color.clear, lineWidth: 1.5)
                    )
                }
                .buttonStyle(.plain)
                .disabled(model.phase == .running)
            }

            if model.mode == .full {
                VStack(alignment: .leading, spacing: 8) {
                    Text(L("Hugging Face Read token (first-time Community-1 access)",
                           "Hugging Face 읽기 토큰 (Community-1 최초 1회 필요)"))
                        .font(.caption.bold())
                    HStack(spacing: 8) {
                        Button(L("1. Agree to Model Terms", "1. 모델 약관 동의 열기")) {
                            NSWorkspace.shared.open(communityModelURL)
                        }
                        Button(L("2. Create Read Token", "2. 읽기 토큰 발급 열기")) {
                            NSWorkspace.shared.open(hfTokensURL)
                        }
                        Button(L("Paste", "붙여넣기")) {
                            if let text = NSPasteboard.general.string(forType: .string) {
                                model.hfToken = text.trimmingCharacters(in: .whitespacesAndNewlines)
                            }
                        }
                    }
                    .controlSize(.small)
                    SecureField(L("hf_… (leave blank if already logged in)", "hf_… (이미 로그인되어 있으면 비워 두세요)"), text: $model.hfToken)
                        .textFieldStyle(.roundedBorder)
                        .disabled(model.phase == .running)
                }
                .padding(10)
                .background(.quaternary.opacity(0.35), in: RoundedRectangle(cornerRadius: 8))
            }
        }
    }

    private var progressView: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                if model.phase == .running {
                    ProgressView().controlSize(.small)
                }
                Text(model.stepLabel).font(.callout.weight(.medium))
                Spacer()
                Button(model.showLogs ? L("Hide log", "로그 숨기기") : L("Show log", "상세 로그")) {
                    model.showLogs.toggle()
                }
                .buttonStyle(.link)
                .font(.caption)
            }
            ProgressView(value: Double(model.stepIndex), total: 4.0)
            if model.showLogs {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 2) {
                            ForEach(Array(model.logLines.enumerated()), id: \.offset) { idx, line in
                                Text(line)
                                    .font(.system(.caption2, design: .monospaced))
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .id(idx)
                            }
                        }
                        .padding(6)
                    }
                    .frame(height: 150)
                    .background(Color(nsColor: .textBackgroundColor), in: RoundedRectangle(cornerRadius: 6))
                    .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color.secondary.opacity(0.25)))
                    .onChange(of: model.logLines.count) { _, newCount in
                        if newCount > 0 { proxy.scrollTo(newCount - 1, anchor: .bottom) }
                    }
                }
            }
        }
    }

    private var completedView: some View {
        VStack(spacing: 12) {
            Image(systemName: "checkmark.seal.fill")
                .font(.system(size: 48))
                .foregroundStyle(.green)
            Text(L("Installation complete!", "설치가 완료되었습니다!"))
                .font(.title3.bold())
            Text(L("Return to Obsidian and the setup wizard will detect and connect the local engine automatically (or click Check Connection).",
                   "Obsidian으로 돌아가면 설치 마법사가 로컬 엔진을 자동으로 감지해 연결합니다. (또는 '연결 확인' 버튼을 누르세요.)"))
                .font(.callout)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 420)
        }
        .frame(maxWidth: .infinity, minHeight: 220)
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    var window: NSWindow?
    var model: InstallerModel?

    nonisolated override init() {
        super.init()
    }

    private func installMainMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem()
        main.addItem(appItem)
        let appMenu = NSMenu()
        appItem.submenu = appMenu
        appMenu.addItem(withTitle: L("Quit Local Meeting Installer", "Local Meeting 설치기 종료"),
                        action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        let editItem = NSMenuItem()
        main.addItem(editItem)
        let editMenu = NSMenu(title: L("Edit", "편집"))
        editItem.submenu = editMenu
        editMenu.addItem(withTitle: L("Undo", "실행 취소"), action: Selector(("undo:")), keyEquivalent: "z")
        let redo = editMenu.addItem(withTitle: L("Redo", "다시 실행"), action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: L("Cut", "오려두기"), action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: L("Copy", "복사"), action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: L("Paste", "붙여넣기"), action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: L("Select All", "전체 선택"), action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        NSApp.mainMenu = main
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        installMainMenu()
        let model = InstallerModel()
        self.model = model
        let win = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 560, height: 490),
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        win.title = L("Local Meeting Installer", "Local Meeting 통합 설치기")
        win.isReleasedWhenClosed = false
        win.center()
        win.contentView = NSHostingView(rootView: ContentView(model: model))
        win.makeKeyAndOrderFront(nil)
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        self.window = win
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
