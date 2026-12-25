# Local Meeting

Record and transcribe Korean meetings in Obsidian on your Apple Silicon Mac.

**[Website](https://organic4597.github.io/obsidian-local-meeting/?lang=en) · [10-second demo](https://organic4597.github.io/obsidian-local-meeting/?lang=en#demo) · [Download](https://github.com/organic4597/obsidian-local-meeting/releases/latest) · [Installation](https://github.com/organic4597/obsidian-local-meeting/blob/main/docs/INSTALL.en.md) · [한국어](https://github.com/organic4597/obsidian-local-meeting/blob/main/README.md)**

[![Open the Local Meeting website](https://raw.githubusercontent.com/organic4597/obsidian-local-meeting/main/docs/images/home-en.png)](https://organic4597.github.io/obsidian-local-meeting/?lang=en)

**Recording, transcription and speaker detection run on your Mac.** You can use all three without an OpenAI account. If you connect an external provider, check the automatic summary setting before recording.

## Requirements

- Apple Silicon Mac running macOS 15 or later and Obsidian desktop 1.13.0 or later.
- At least 16 GB of memory. Use 24 GB or more to process a previous meeting while recording the next one.
- About 4.5 GB of free space for the full installation, or 3 GB for transcription only. Allow extra space for recordings.

## Install

**0.24.3** · [Screenshot guide](https://github.com/organic4597/obsidian-local-meeting/blob/main/docs/INSTALL.en.md)

### 1. Enable the plugin

In **Settings → Community plugins → Browse**, search for `pyochang`, select **Local Meeting**, then click **Install** and **Enable**.

### 2. Install the speech engine

Open **Install voice engine** from Local Meeting settings, the floating control or the command palette in Obsidian. Open the recommended DMG or extract the ZIP. Run **Local Meeting Installer** once to prepare Python 3.11 and Cohere Transcribe 2. When setup finishes, return to Obsidian and eject the disk image. Recording, transcription and review all stay in the plugin.

- Transcription only requires no token. For speaker detection, accept the [Community-1 terms](https://huggingface.co/pyannote/speaker-diarization-community-1) and provide a [Hugging Face read token](https://huggingface.co/settings/tokens) in the installer.
- Compatible installations can use the smaller update. Use the full installer if compatibility checks fail.

### 3. Connect and record

Open **Settings → Local Meeting** and select **자동으로 다시 연결** (reconnect). Choose a folder for your notes. Ask participants for consent, then start a meeting. Allow microphone access and, for online meetings, system audio access.

When recording an online meeting, choose the app playing the other participants from **마이크 + 앱 선택…**. The picker shows app icons, names and window details instead of process numbers. If window thumbnails are unavailable, the app icon and name remain selectable and recording still works. Selecting a window records the app’s audio as a whole. Browser tab-only capture and browser extensions are not supported.

If microphone, system audio, or screen recording permission is missing, the meeting setup window and app picker show an inline warning with a button that opens the matching **System Settings → Privacy & Security** pane. For system audio, either **System Audio Recording Only** or **Screen & System Audio Recording** is accepted; microphone uses the **Microphone** pane. After changing permissions, quit and reopen Obsidian if the change does not take effect immediately.

## During and after a meeting

![Record and take notes, review speaker labels, then optionally summarize and schedule follow-ups.](https://raw.githubusercontent.com/organic4597/obsidian-local-meeting/main/docs/images/workflow-en.png)

[Explore settings ↗](https://organic4597.github.io/obsidian-local-meeting/?lang=en#tour)

- Type in the note while the transcript appears below it. Your notes and manual corrections are preserved.
- When recording **Microphone + entire system audio** or **Microphone + choose app…**, the microphone and system/app tracks are transcribed separately in real time. Quiet microphone speech is detected with an adaptive noise-floor gate and soft gain, and empty microphone regions are not emitted as transcript segments. After recording, source-aware speaker analysis assigns `Local N` / `Online N` speakers, including when local and online speech overlap.
- Select a timestamp to replay the original audio. You can rename speakers or run speaker detection later if you keep the recording and install Community-1.
- Review optional AI summaries, tasks and proposed dates. Use your ChatGPT account or a localhost Ollama/MLX-LM server. Confirm events before saving them to macOS Calendar.

## Storage and privacy

Notes and summaries live in the vault. The plugin stores each meeting as one `recording.wav` outside the vault, alongside separate recovery data, in owner-only session folders and files. Source-separated recordings also keep `sources/microphone.wav`, `sources/system.wav` and `sources.json` on the same timeline; they use about 345 MB per hour including the mix. Deleting a note does not delete the recording or optional local voice profiles. Settings can delete recordings after a confirmed retention period or after successful transcription/summarization; automatic deletion moves audio to the macOS Trash, and a command can delete the current meeting note and recording together.

OpenAI sign-in uses `auth.openai.com`. Manual or automatic summaries can send notes, speaker names, transcript text and timestamps to `api.openai.com`. Audio and voice features stay local. Credentials use Obsidian SecretStorage. Alternatively, localhost-only Ollama/MLX-LM summarization sends summary text only to your Mac's local server; remote endpoints and OpenAI credentials are not accepted. The plugin has no usage tracking. Calendar access uses EventKit and follows your Mac’s sync settings.

[Report an issue](https://github.com/organic4597/obsidian-local-meeting/issues) without including meeting content, recordings or credentials.

## License

The plugin uses the [MIT license](LICENSE). [Bundled instructions](skills/README.ko.md), [third-party components](third-party/README.md) and model weights are subject to their respective licenses.
