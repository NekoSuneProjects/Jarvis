NekoSune Jarvis 2.0.0 for Windows and Linux: the Jarvis UI and its backend (the Core) in one download. Nothing else to set up to start it.

## Download

- **NekoSune-Jarvis-2.0.0-Setup.exe**: installs for your user (no admin needed), with Start menu and desktop shortcuts.
- **NekoSune-Jarvis-2.0.0-Windows-Portable.zip**: unzip anywhere and run `NekoSune Jarvis.exe`.
- **NekoSune-Jarvis-2.0.0-Linux-x64.tar.gz**: for 64-bit Linux (Ubuntu 22.04, Debian 12, Fedora 38 or newer). Unpack it, run `./nekosune-jarvis`, and run `./install.sh` once to add it to your applications menu.
- **SHA256SUMS.txt**: checksums for all of them.

Starting **NekoSune Jarvis** starts the Core on `http://127.0.0.1:3000` and opens the UI. Settings are in `core/.env` (on Windows also in the Start menu: *NekoSune Jarvis Settings*), and logs are in `logs/`.

## What you need

- Windows 10 or 11, 64-bit, or 64-bit Linux with a desktop (GTK 3). The built-in browser and the Windows calendar work on Windows only.
- An AI to talk to: [Ollama](https://ollama.com) on this PC by default, or any provider added on the **AI Providers** page (OpenAI-compatible, OpenAI, Anthropic, Gemini, Groq, OpenRouter, OmniRoute and more).
- For "Hey Jarvis": Python 3.10 to 3.12 from python.org. The first start downloads the speech models.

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
