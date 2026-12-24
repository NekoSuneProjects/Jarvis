NekoSune Jarvis 2.0.2 for Windows and Linux: the Jarvis UI and its backend (the Core) in one download. Nothing else to set up to start it.

## Download

- **NekoSune-Jarvis-2.0.2-Setup.exe**: installs for your user (no admin needed), with Start menu and desktop shortcuts.
- **NekoSune-Jarvis-2.0.2-Windows-Portable.zip**: unzip anywhere and run `NekoSune Jarvis.exe`.
- **NekoSune-Jarvis-2.0.2-Linux-x64.tar.gz**: for 64-bit Linux (Ubuntu 22.04, Debian 12, Fedora 38 or newer). Unpack it, run `./nekosune-jarvis`, and run `./install.sh` once to add it to your applications menu.
- **SHA256SUMS.txt**: checksums for all of them.

Starting **NekoSune Jarvis** starts the Core on `http://127.0.0.1:3000` and opens the UI. Your settings (`.env`), memory, models and logs are kept in `%APPDATA%\NekoSune Jarvis` when installed, or `~/.local/share/nekosune-jarvis` on Linux, so they survive updates and reinstalls. The Start menu has *NekoSune Jarvis Settings* and *NekoSune Jarvis Data Folder* shortcuts. The portable ZIP keeps everything in its own folder.

## What you need

- Windows 10 or 11, 64-bit, or 64-bit Linux with a desktop (GTK 3). The built-in browser and the Windows calendar work on Windows only.
- An AI to talk to: [Ollama](https://ollama.com) on this PC by default, or any provider added on the **AI Providers** page (OpenAI-compatible, OpenAI, Anthropic, Gemini, Groq, OpenRouter, OmniRoute and more).
- For "Hey Jarvis": Python 3.10 to 3.12 from python.org. The first start downloads the speech models.

## What's new in 2.0.2

- **Much faster start**: the Core is ready in about 2 seconds instead of 11, and the window opens straight away with the boot intro while the Core loads.
- **Instant greeting**: the spoken "Welcome home" is kept after the first start, so Jarvis speaks as soon as the music starts. Both greetings mention it when a new version is out.
- **Runs in the tray**: closing the window leaves Jarvis running in the notification area. Use **Open Jarvis** to bring it back, or **Quit Jarvis** to close the window and the Core together. Opening Jarvis while it is running just shows the window.
- **No more error box when closing**: closing the window no longer reports "Check port 3000".
- **Smoother updates**: the installer stops Jarvis and removes the old version before installing the new one. Your settings and data in AppData are kept.
- **Piper built in**: on first start, Jarvis downloads the Piper voice program and a British voice by itself. No setup needed.
- **Intro music from a link**: paste a Nextcloud share link, a Dropbox link or a direct MP3 link in **Settings → Sounds**. Jarvis downloads the song once and keeps a copy.
- The reactor shows the real version number.

## What's new in 2.0.1

- **Start-up greeting**: Jarvis welcomes you home by name over your own intro music. The music fades in at background level, Jarvis speaks over it, and the music fades out when the greeting ends. Choose your music file in **Settings → Sounds**; no music is bundled.
- **Morning briefing**: the first start each morning says good morning, then reads the top technology headlines (or another topic you choose), the weather for your home town and the time.
- **First-run setup**: after the boot intro, Jarvis asks your name, your region (UK, USA and more) and, optionally, your home town. Change them later in **Settings → Name & region**.
- **Boot intro and sound effects**: a reactor boot screen while the Core starts, and original interface sounds (boot, chimes, pop-ups, listening, clicks) with their own volume control.
- **Update check**: Jarvis tells you when a new version is on GitHub, with a download button.
- **Your data in AppData**: installed copies keep settings and data in your AppData folder, and an older install's settings are moved there on first start.
- **New installer and uninstaller**: both use the Jarvis look and icon. Uninstalling keeps your data unless you tick the box to remove it.
- **Jarvis icon** on the app, installer, tray, Linux window and applications menu.

## What's in 2.0.0

- **Jarvis UI**: Iron Man style HUD, World View (3D map, weather, ADS-B flights), built-in browser, Media Centre, PC Care, Games and more.
- **Voice**: "Hey Jarvis" on this PC, with a choice of speech recognition models: NVIDIA Parakeet (default, most accurate for English), SenseVoice, and Whisper tiny, base, small, medium, large v2, large v3 and turbo. Spoken replies with Piper or Edge voices, and follow-up questions without saying "Hey Jarvis" again.
- **News**: a News page with regions (UK, US, Ireland, Canada, Australia and more), topics and search. Spoken answers come from real, fetched stories.
- **Spotify**: song, album, artist and playlist requests by voice through the Spicetify integration (unofficial: it modifies the Spotify app, so use it at your own risk), alongside the official Spotify API integration.
- **AI providers**: switch between providers, set a time limit per provider, and set a backup AI for when the main one fails or is too slow.
- **Mail and calendar**: IMAP/SMTP accounts that fill in their own server settings from the email address, and the Windows calendar.
- **PC Care**: storage scan and safe cleanup of junk files (old logs, crash dumps, temp files, program caches) on any drive, including network drives. Files are read and classified first, and system folders are never touched. Hardware sensors without needing LibreHardwareMonitor running.
- **Games**: detects the running game and shows its features. Star Citizen voice commands, keybinds and ATC.
- **VRChat**: events, friends, and sign-in by password or QR code.
- **PC control and developer tools**: control the computer, search the web, and build and fix code.
