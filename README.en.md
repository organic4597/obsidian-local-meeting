# Obsidian Local Meeting

**Local Korean & multilingual meeting recording, transcription, and optional speaker diarization for Obsidian on Apple Silicon Mac.**

[한국어](README.md) · English · [Korean Install Guide](docs/INSTALL.ko.md) · [Privacy & Permissions (KO)](docs/PRIVACY.ko.md) · [Developer Guide](docs/DEVELOPMENT.md)

[![CI](https://github.com/organic4597/obsidian-local-meeting/actions/workflows/ci.yml/badge.svg)](https://github.com/organic4597/obsidian-local-meeting/actions/workflows/ci.yml)
[![Latest Release](https://img.shields.io/github/v/release/organic4597/obsidian-local-meeting)](https://github.com/organic4597/obsidian-local-meeting/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

---

## Overview

Obsidian Local Meeting captures microphone and macOS system/app audio locally, streams Korean/multilingual speech-to-text on-device with **Cohere Transcribe 2 (2B 8-bit MLX)** (with built-in word timestamps and Clean/Verbatim transcript styles; legacy Qwen3-ASR also supported), and optionally refines speaker labels after the meeting using `pyannote/speaker-diarization-community-1` on Apple MPS.

- **100% Local Audio & Transcription**: Audio never leaves your Mac. Every meeting records continuously to a single `recording.wav` outside the Vault with crash recovery and automatic microphone hot-swap reconnection.
- **Diarization On/Off Fast Mode**: Toggle speaker diarization off globally or per meeting to skip Community-1 and commit/summarize immediately (original `recording.wav` and native word alignments are preserved so you can re-run diarization anytime later).
- **Note-Safe Live Transcription**: Type freely in the active note during recording—cursor position, Korean IME composition, and manually edited lines are preserved.
- **Click-to-Play Audio Ranges**: Jump straight to any timestamped transcript line or summary range in the local `recording.wav`.
- **Optional AI Summary & Mac Calendar**: Connect your ChatGPT account or a localhost Ollama/MLX-LM server to generate structured summaries, action items, schedule candidates, and terminology suggestions (text only—no audio sent), and save confirmed events to macOS Calendar via EventKit.

## Requirements

- **Mac**: Apple Silicon (M1–M4) only (Intel Mac, Windows, Linux, and mobile are not supported)
- **OS**: macOS 15 (Sequoia) or later
- **Obsidian**: Desktop 1.13.0 or later
- **Memory**: 16 GB minimum / 24 GB+ recommended (24 GB+ enables concurrent background diarization while recording the next meeting; 16 GB prioritizes the active recording and defers background post-processing)
- **Disk**: ~4.5 GB free space (~3 GB with `--asr-only` if skipping Community-1 diarization)

## Installation

To comply with Obsidian Community Plugin policies, the plugin itself ships only `main.js`, `manifest.json`, and `styles.css`. It **never** downloads Python, packages, or model weights, and **never** invokes the companion installer automatically.

1. **Install the Obsidian Plugin**:
   - From **Obsidian Community Plugins** (once listed), or via **BRAT** using `organic4597/obsidian-local-meeting`.
2. **Run the Companion Runtime Installer (one-time)**:
   - Download `local-meeting-support-<version>-macos-arm64.zip` from [GitHub Releases](https://github.com/organic4597/obsidian-local-meeting/releases/latest).
   - Unzip it and **Right-click (Control-click) → Open** `Install Local Meeting Support.command`.
   - The installer verifies bundled SHA-256 checksums, sets up isolated Python 3.11 environments under `~/Library/Application Support/obsidian-local-meeting/runtime` (without touching system Python or `PATH`), downloads pre-quantized `mlx-community/cohere-transcribe-2.0-8bit` (2.57 GB), and guides you through accepting the gated [Community-1 license](https://huggingface.co/pyannote/speaker-diarization-community-1) and entering a Hugging Face Read token.
   - *Tip*: If you only want transcription & summary without speaker diarization, run `bash "Install Local Meeting Support.command" --asr-only` (no Hugging Face token required) and turn off **화자 구분 사용** in plugin settings.
3. **Reconnect in Obsidian**:
   - Open **Obsidian → Settings → Community Plugins → Local Meeting** and click **자동으로 다시 연결** (Auto-reconnect).
   - Grant macOS Microphone and System Audio Recording permissions on your first recording.

## Privacy, Network & Vault Disclosures

- **No telemetry**: The plugin implements no analytics or usage tracking.
- **Local external storage**: Recordings (`recording.wav`), SQLite queues, local voice profiles (opt-in), and isolated runtime/model files live outside the Obsidian Vault to keep Vault sync lightweight and support recovery.
- **Optional OpenAI integration**: Uses `auth.openai.com` for browser sign-in and `api.openai.com` for summaries only when the user connects an account and triggers summarization. Credentials are stored in Obsidian `SecretStorage`. Only meeting text and notes are transmitted—never audio or voice embeddings.
- **Optional localhost LLM**: Ollama/MLX-LM summarization accepts only `localhost`, `127.0.0.1`, or `[::1]` endpoints. Summary text stays on your Mac, and OpenAI credentials are never sent to the local server.
- **Optional macOS Calendar**: Uses local EventKit; no Apple ID credentials are stored by the plugin.

## License & Third-Party Notices

- Plugin source code: [MIT License](LICENSE).
- Bundled prompt skills & third-party notices: [skills/README.ko.md](skills/README.ko.md), [third-party/README.md](third-party/README.md).
- Model weights (`CohereLabs/cohere-transcribe-2.0` / `mlx-community/cohere-transcribe-2.0-8bit` under Apache 2.0, `pyannote/speaker-diarization-community-1`) and inference packages (`mlx-audio` under MIT) are installed directly by the user via the separate companion installer and remain governed by their respective upstream licenses.
