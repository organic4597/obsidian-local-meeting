# Install Local Meeting in Obsidian

[한국어](INSTALL.ko.md) · [Overview](../README.en.md)

**0.23.0 preview.** The store screenshots show 0.22.0. For the published plugin, follow the [stable guide](https://github.com/organic4597/obsidian-local-meeting/blob/main/docs/INSTALL.en.md).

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
