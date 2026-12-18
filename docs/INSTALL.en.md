# Install Local Meeting in Obsidian

[한국어](INSTALL.ko.md) · [Overview](../README.en.md)

**0.22.0 stable**

Use Obsidian desktop 1.13.0 or later on an Apple Silicon Mac with macOS 15 or later and at least 16 GB of memory. Allow about 3 GB for transcription or 4.5 GB with speaker detection, plus space for recordings. Setup prepares Python and models once. Recording, notes and review stay in Obsidian.

## 1. Enable the plugin

Open **Settings → Community plugins → Browse**. Allow community plugins if prompted. Screenshots show the Korean interface.

![Browse community plugins](images/install/browse.png)

Search for `pyochang`, select **Local Meeting** from `organic4597/obsidian-local-meeting` and click **Install**.

![Find the plugin by author](images/install/store.png)

Click **Enable**.

![Enable Local Meeting](images/install/enable.png)

## 2. Prepare the local engine

Open the download page from the prompt. If dismissed, reopen it under **Settings → Local Meeting**.

![Initial download prompt](images/install/stable-prompt.png)

Download `local-meeting-support-0.22.0-macos-arm64.zip` from the [0.22.0 release](https://github.com/organic4597/obsidian-local-meeting/releases/tag/0.22.0). Extract it and choose one option.

- **Transcription only** — open Terminal in the extracted folder and run `bash "Install Local Meeting Support.command" --asr-only`. Turn off speaker detection in plugin settings before connecting.
- **With speakers** — accept the [Community-1 terms](https://huggingface.co/pyannote/speaker-diarization-community-1), run `Install Local Meeting Support.command` and supply a [read token](https://huggingface.co/settings/tokens) when prompted.

## 3. Connect in Obsidian

Wait for stage 4 to finish. In **Settings → Local Meeting**, click the reconnect button on the right. Choose a notes folder and get consent before starting a recording.

![Reconnect the local engine](images/install/stable-settings.png)
