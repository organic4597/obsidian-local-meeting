# Install Local Meeting in Obsidian

[한국어](INSTALL.ko.md) · [Overview](../README.en.md)

**0.24.3** · The store screenshots show 0.22.0. The setup screens below show 0.23.0; see the text for the inline permission warnings, app refresh, and separate microphone/system transcription added in 0.24.2–0.24.3.

Use Obsidian desktop 1.13.0 or later on an Apple Silicon Mac with macOS 15 or later and at least 16 GB of memory. Allow about 3 GB for transcription or 4.5 GB with speaker detection, plus space for recordings. Setup prepares Python and models once. Recording, notes and review stay in Obsidian.

## 1. Enable the plugin

Open **Settings → Community plugins → Browse**. Allow community plugins if prompted. Screenshots show the Korean interface.

![Browse community plugins](images/install/browse.png)

Search for `pyochang`, select **Local Meeting** from `organic4597/obsidian-local-meeting` and click **Install**.

![Find the plugin by author](images/install/store.png)

Click **Enable**.

![Enable Local Meeting](images/install/enable.png)

## 2. Prepare the local engine

If you dismissed setup, reopen it at the top of **Settings → Local Meeting**.

![Setup banner](images/install/plugin-settings.png)

Select transcription only for a token-free setup. Download the full support DMG for a first install. Use the smaller update only when recommended.

![Plugin setup wizard](images/install/wizard.png)

Open the disk image and run **Local Meeting Installer**. Select the same option again. For speaker detection, accept the [Community-1 terms](https://huggingface.co/pyannote/speaker-diarization-community-1) and enter a [read token](https://huggingface.co/settings/tokens) from that account.

![Optional speaker setup](images/install/installer-final.png)

Start installation. When it finishes, return to Obsidian using the installer button. The installer closes and you can eject the disk image.

## 3. Open the meeting panel

If the wizard does not connect automatically, click the connection check button. Open the meeting panel from the success screen.

![Connection confirmed](images/install/connected.png)

The panel opens in standby. Get consent before starting a recording.

![Ready to record in Obsidian](images/install/ready.png)

## Permissions for system and app audio

**Microphone + entire system audio** and **Microphone + choose app…** check the required macOS permissions when you select them. If a required permission is missing, the setup window and app picker show a warning with a button that opens the matching **System Settings → Privacy & Security** pane.

- **System Audio Recording Only** or **Screen & System Audio Recording**: allow **Local Meeting Audio** or **Obsidian** to capture browser, meeting, or lecture audio. Either permission is accepted. Granting Screen & System Audio Recording also shows window titles and previews in the app picker.
- **Microphone**: allow microphone capture for the meeting.

Apps playing audio appear in the list; use **Refresh** to reload the list.

If a required permission is missing, the meeting setup window and app picker show an inline warning with a button that opens the matching System Settings pane. After changing permissions, quit and reopen Obsidian if the change does not take effect immediately.

## Source-separated recording and dual-track transcription

When you choose **Microphone + entire system audio** or **Microphone + choose app…**, Local Meeting keeps the existing mono `recording.wav` for playback and recovery and also writes `sources/microphone.wav`, `sources/system.wav`, and `sources.json` on the same timeline.

- Microphone and system/app audio are transcribed **separately in real time**, and each transcript segment records its source track.
- The microphone track uses a speech-band, adaptive noise-floor gate so quiet speech is not discarded. A soft gain is applied only to the microphone audio sent to ASR; the saved source WAV is unchanged. Empty microphone transcription regions are not saved as transcript segments.
- Speaker analysis runs separately on the microphone and online tracks and shows default names `Local N` and `Online N`. Microphone turns are limited to detected microphone transcript spans to avoid phantom local speakers.
- Source-separated recordings use about 345 MB per hour including the mono mix. The original `recording.wav` is always kept.
- If source files are missing or damaged, analysis falls back to the mixed recording with automatic speaker counts. Voice profile features are collected only from the consented microphone source.

### If live microphone text does not appear

- Check the **Microphone** permission and confirm the meeting setup warning is gone.
- Confirm the desired input device is connected and speak closer to the microphone if needed. Since 0.24.3, quiet microphone input is handled by adaptive detection and soft gain.
- Use headphones when playing system audio aloud to reduce speaker bleed into the microphone.
- After stopping, check that `sources/microphone.wav` exists in the meeting folder to confirm audio arrived. Quit and reopen Obsidian after changing permissions.
