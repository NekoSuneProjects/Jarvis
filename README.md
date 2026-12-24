# NekoSune Jarvis

A cross-platform, self-hosted **Jarvis-style AI assistant** designed to combine the best parts of a desktop AI agent, Alexa, Google Home, smart-home automation, computer control, voice interaction, media control, memory, vision, and developer tools.

NekoSune Jarvis is intended to run across:

- Windows
- Linux
- Raspberry Pi
- macOS
- Android
- iOS *(future / planned)*

The goal is to provide one shared assistant ecosystem where desktops, laptops, Raspberry Pi devices, phones, smart-home devices, servers, and media devices can all communicate through the same assistant.

---

## Download for Windows and Linux

Get the latest build from [GitHub Releases](https://github.com/NekoSuneProjects/Jarvis/releases). Each one contains the Jarvis UI and the Core (the backend), ready to run: start **NekoSune Jarvis** and both start.

- **Windows:** the Setup EXE, or the portable ZIP.
- **Linux (x64):** the `.tar.gz`. Unpack it, run `./nekosune-jarvis`, and run `./install.sh` once to add it to your applications menu. It needs GTK 3, which desktop Linux has.

The [Windows and Linux Build](.github/workflows/windows.yml) workflow builds them; pushing a tag such as `v2.0.0` publishes a release. To build one yourself: on Windows run `packaging/windows/build.ps1` (needs Node, Flutter, Visual Studio C++ and Inno Setup 6). On Linux, run `npm ci && npm run build && npm run build:spicetify && npm prune --omit=dev`, then `flutter build linux --release` in `apps/jarvis_ui`, then `packaging/linux/stage.sh <folder>`, and copy `node_modules` into `<folder>/core`.

Jarvis checks GitHub for a newer release when it starts and every few hours. When there is one, an update button shows in the top bar. To turn the check off, go to **Settings → Updates**. A Linux build also needs GStreamer (`libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev`) for sound.

## Where your settings are kept

- **Installed (Setup EXE):** your settings (`.env`), memory, accounts, models and logs are kept in `%APPDATA%\NekoSune Jarvis`, not in the app folder, so they survive updates and reinstalls. The first start of a new version moves an older install's `core\.env` and `core\data` there. The Start menu has shortcuts to the folder and to the settings file.
- **Portable (ZIP):** `portable.txt` beside the launcher keeps everything in the app's own folder. Delete it to use `%APPDATA%` instead.
- **Linux:** `~/.local/share/nekosune-jarvis`, or the app folder when `portable.txt` is there.
- `JARVIS_HOME` chooses any other folder.

The installer and uninstaller use the Jarvis look. Uninstalling keeps your data unless you tick **Also remove downloaded voice and speech models** or **Also remove ALL my Jarvis data**. Both start unticked.

## First-run setup

After the boot intro, the first start asks:
- what Jarvis should call you;
- your region (UK, USA and others), which sets your news and Celsius or Fahrenheit;
- optionally, your home town, for the morning weather.

To change these later, go to **Settings → Name & region**.

## Start-up intro and sounds

When the app opens, it shows a boot intro until the Core answers. Skip it with Esc, Space or Enter. Then Jarvis greets you by name over your own intro music: "Welcome home, NAME. Our services are going to be running optimally soon. Please go and get yourself a cuppa tea while we begin setting up." You can edit this line.

The first start each morning (5:00 to 12:00) plays a morning briefing instead: "Good morning, NAME", the top three technology headlines (or another topic), the weather for your home town, and the time.

The music works like this:

- the music fades in at background level;
- the greeting is spoken over it;
- the music fades out once the greeting ends.

To change it, go to **Settings → Sounds**:
- the music file (any MP3, WAV, OGG, M4A or FLAC on your PC, or `data/sounds/startup.mp3`);
- how loud the music is under the voice;
- where in the song to start;
- what Jarvis calls you;
- whether the greeting is spoken.

There's a **Test start-up** button. No music is bundled.

Jarvis also has interface sound effects: boot, chimes, pop-ups, listening and clicks. They're original sounds made by `scripts/sounds/make_fx.py`, and they play on top of the music. Set their volume, or turn them off, in the same dialog. To use your own sound, put a file named `boot`, `blip`, `online`, `notify`, `listen`, `error` or `click` (`.mp3`, `.wav` or `.ogg`) in `data/sounds`.

## ✨ Main Features

### 🤖 AI Assistant

- Ollama support
- OpenAI-compatible API support
- Tool calling
- Conversation context
- Long-term memory
- Vision model support
- Local and remote AI support
- Multiple configurable AI providers
- Custom personalities
- Custom assistant name
- Custom wake phrase

Example commands:

```text
"Hey Neko, explain quantum computing."

"Summarise this error."

"What is on my screen?"

"Help me fix this Docker container."

"Remember that this server is my media server."
```

---

# 🖥️ Cross-Platform Support

| Platform | Support |
|---|---|
| Windows 10 / 11 | ✅ Full |
| Linux x64 | ✅ Full |
| Linux ARM64 | ✅ Planned / Full Target |
| Raspberry Pi | ✅ Lightweight / Satellite |
| macOS Intel | 🛠 Source Support |
| macOS Apple Silicon | 🛠 Source Support |
| Android | ✅ Planned / Full Client |
| iOS | 🔮 Future |
| Web Dashboard | 🔮 Optional |

macOS and iOS project files can be included, but Apple application builds must be compiled and signed on macOS hardware.

---

# 🏗️ Architecture

```text
                           ┌────────────────────────────────┐
                           │       NEKOSUNE JARVIS UI       │
                           │                                │
                           │ Flutter                        │
                           │ Windows / Linux / Raspberry Pi │
                           │ macOS / Android / future iOS   │
                           │                                │
                           │ HUD + Orb + Chat + Dashboard   │
                           │ animations / visualizer        │
                           └───────────────┬────────────────┘
                                           │
                                  WebSocket / IPC
                                           │
                    ┌──────────────────────▼─────────────────────┐
                    │               JARVIS CORE                 │
                    │           Node.js / TypeScript            │
                    │                                            │
                    │ • tool router                              │
                    │ • permissions                              │
                    │ • conversation state                       │
                    │ • intent router                            │
                    │ • automation engine                        │
                    │ • plugin manager                           │
                    │ • device registry                          │
                    │ • routines                                 │
                    │ • alarms / reminders / timers              │
                    │ • multi-room coordination                  │
                    └─────┬─────────────┬───────────────┬────────┘
                          │             │               │
              ┌───────────▼──────┐ ┌────▼─────────┐ ┌──▼──────────────┐
              │     AI BRAIN     │ │    VOICE     │ │     MEMORY      │
              │                  │ │              │ │                 │
              │ Ollama           │ │ Wake word    │ │ SQLite          │
              │ OpenAI APIs      │ │ VAD          │ │ Vector memory   │
              │ Vision models    │ │ STT          │ │ Conversations   │
              │ Tool calling     │ │ TTS          │ │ Devices/People  │
              └───────────┬──────┘ └────┬─────────┘ └─────────────────┘
                          │             │
                          │             ├─ sherpa-onnx
                          │             ├─ Piper
                          │             ├─ Edge TTS
                          │             └─ optional remote TTS
                          │
                          ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                              JARVIS TOOLS                                 │
├─────────────────┬──────────────────┬──────────────────┬───────────────────┤
│ COMPUTER        │ WEB / BROWSER    │ COMMUNICATION    │ MEDIA             │
│                 │                  │                  │                   │
│ mouse           │ web search       │ Gmail            │ Spotify           │
│ keyboard        │ Playwright       │ Calendar         │ YouTube           │
│ screenshots     │ webpage reading  │ Google Drive     │ YouTube Music     │
│ open programs   │ browser tabs     │ Discord          │ SoundCloud        │
│ close programs  │ downloads        │ notifications    │ local music       │
│ window control  │ forms            │ announcements    │ radio             │
│ clipboard       │ page actions     │ intercom         │ media keys        │
│ PowerShell      │ autofill         │                  │ volume            │
├─────────────────┼──────────────────┼──────────────────┼───────────────────┤
│ FILES           │ SMART HOME       │ DEVELOPMENT      │ SYSTEM            │
│                 │                  │                  │                   │
│ PDF             │ Home Assistant   │ GitHub           │ CPU               │
│ DOCX            │ MQTT             │ terminals        │ RAM               │
│ XLSX            │ Matter           │ scripts          │ GPU               │
│ PPTX            │ Zigbee*          │ Docker           │ temperatures      │
│ TXT / MD        │ Hue              │ SSH              │ disk space        │
│ JSON / CSV      │ Tuya             │ logs             │ network           │
│ folders         │ Tasmota          │ services         │ battery           │
│ file search     │ smart plugs      │ containers       │ Wi-Fi             │
├─────────────────┼──────────────────┼──────────────────┼───────────────────┤
│ ASSISTANT       │ AUTOMATION       │ DEVICES          │ VISION            │
│                 │                  │                  │                   │
│ alarms          │ routines         │ phone            │ screenshot read   │
│ reminders       │ IF/THEN rules    │ PCs              │ UI understanding  │
│ timers          │ schedules        │ Raspberry Pi     │ error detection   │
│ shopping lists  │ events           │ smart speakers   │ button finding    │
│ notes           │ conditions       │ TVs              │ visual Q&A        │
│ weather         │ triggers         │ Chromecast       │ OCR when needed   │
│ calculations    │ webhooks         │ tablets          │                   │
│ conversions     │ device states    │ NAS              │                   │
└─────────────────┴──────────────────┴──────────────────┴───────────────────┘
```

---

# 🎙️ Voice Assistant

NekoSune Jarvis should support both lightweight offline voice processing and optional higher-quality remote voice services.

**Try it now.** With the Core running (`npm run dev`) and a voice set up (Piper, a custom TTS server, or `pip install edge-tts`):

```bash
cd services/voice_satellite
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python satellite.py --download-models
```

Say "hey jarvis", wait for the blip, and ask something; the answer is spoken back. Choose your own wake words with `--wake-word "hey neko"`. See [services/voice_satellite/README.md](services/voice_satellite/README.md) for stopping alarms by voice, follow-up questions, spoken approvals and the other options.

## Voice Pipeline

```text
Microphone
   │
   ▼
Wake Word Detector
   │
   ▼
Voice Activity Detection
   │
   ▼
Speech-to-Text
   │
   ▼
Intent Router / AI
   │
   ▼
Tool Execution
   │
   ▼
Text-to-Speech
```

---

## Wake Words

Configurable wake phrases such as:

```text
Hey Neko
Hey Jarvis
Neko
Computer
Hey NekoSune
```

---

### "Hey Jarvis" on this computer

The desktop app has no microphone of its own: the wake word is heard by the voice satellite. The Core now runs one itself on the computer it runs on (`VOICE_SATELLITE_LOCAL=auto`). The first start needs Python 3.10–3.12 installed; the Core makes a virtual environment in its data folder, installs `services/voice_satellite/requirements.txt` and downloads the models (a few minutes), then listens for "hey jarvis" and "jarvis". It signs in with a token that changes on every start, so it works with `JARVIS_API_TOKEN` and accounts on.

The **Voice Control** page shows its state, the microphone and its log, with Start, Stop and Restart. Pick the **speech recognition model** under the microphone; the satellite restarts and downloads it the first time:

| Model | Languages | Download | Notes |
| --- | --- | --- | --- |
| Parakeet TDT 0.6B v2 (default) | English | 480 MB | The most accurate here, best with names, artists and songs; fast on a CPU |
| SenseVoice | English, Chinese, Japanese, Korean, Cantonese | 1 GB | Weaker on English names |
| Whisper tiny / base / small / medium (`.en`) | English | 112 / 198 / 606 / 1817 MB | Bigger is more accurate and slower; medium takes a few seconds per command on a CPU |
| Whisper large v2 / large v3 | Many | 1.1 / 1 GB | Very accurate; 20 s or more per command without a GPU |
| Whisper large v3 turbo | Many | 537 MB | Nearly large v3 accuracy; about 10 to 15 s per command without a GPU (Parakeet takes 1 to 2 s) |

Only the int8 copies are unpacked. Put the models on another drive with `VOICE_SATELLITE_MODELS_DIR`. The API: `GET /api/v1/voice/satellite/local/speech-models`, `POST .../speech-model {model}` (admin).

"Play Bangarang by Skrillex", "queue Livin' on a Prayer", "play my workout playlist", and "play it now" (the song you just asked about) go straight to Spotify without the AI, so the answer is always what really played; if Spotify is not connected, Jarvis says so. Pick another microphone with `VOICE_SATELLITE_ARGS=--device N` (`python -m sounddevice` lists them). `GET /api/v1/voice/satellite/local` gives the same status; `POST .../start|stop|restart` are admin-only.


**Choosing the microphone:** Voice Control → This computer lists your microphones; pick the one you talk into. A level bar shows whether it hears you: a red, empty bar means that microphone hears nothing (muted, or the wrong one). Jarvis remembers the microphone by name, so plugging devices in or out does not move it to another one.

**Speaking back:** Jarvis uses Piper with the voice the satellite downloaded, and Edge TTS from the satellite's own Python environment, so both work without extra setup.

**Talking back and forth:** spoken requests get short spoken answers. Long replies, such as a list of 60 VRChat friends, are read as "the first few, and 54 more. The full answer is on screen"; markdown and links are never read out. When Jarvis asks you something ("which topic?"), the microphone stays open for 8 seconds, so just answer without "Hey Jarvis". Jarvis remembers the last two hours of talk and your last web search, so "search for Bon Jovi" then "is he still alive?" searches for whether Bon Jovi is still alive. While it works, "Hey Jarvis" still wakes it (and drops the slow answer); after 15 seconds it says "Still thinking" and the app keeps showing thinking.
## Listening Modes

```text
OFF
Microphone completely disabled

WAKE WORD
Only activates when the wake phrase is detected

CONTINUOUS
Natural conversation mode

PUSH TO TALK
Keyboard / controller / mouse activation

STREAMER
Optimised for use while gaming or streaming
```

---

# 🔊 Lightweight TTS / Speech

The default voice stack should work without a dedicated GPU.

Suggested engines:

### sherpa-onnx

Used for:

- Speech recognition
- Keyword spotting
- Voice activity detection
- Text-to-speech

### Piper

CPU-friendly local TTS.

### Edge TTS

Optional online TTS requiring very little local CPU.

### Remote TTS

Custom API endpoint for users with a dedicated speech server.

Example configuration:

```text
Voice Engine

● Sherpa ONNX
  CPU: Low
  GPU: Not Required

○ Piper
  CPU: Low
  GPU: Not Required

○ Edge TTS
  CPU: Very Low
  Internet: Required

○ Remote API
  Processing: Remote
```

---

# 🥧 Raspberry Pi Mode

Raspberry Pi devices can operate as lightweight Jarvis satellites.

```text
Raspberry Pi
      │
      │ Voice command
      ▼
Local Wake Word
      │
      ▼
Local Intent Router
      │
      ├── Local command → execute instantly
      │
      └── AI request → send to remote Ollama server
```

Local capabilities:

- Wake word
- VAD
- Lightweight STT
- Lightweight TTS
- Timers
- Alarms
- Smart-home commands
- MQTT
- Home Assistant
- Media control
- Intercom
- Local routines
- Announcements

Heavy tasks can be sent to another machine.

---

# ⚡ Local Intent Routing

Simple commands should not require an LLM.

Example:

```text
"Volume 40%"
```

becomes:

```text
Intent:
MEDIA_VOLUME

Value:
40

Action:
set_volume(40)
```

This makes common commands fast and reliable.

LLM calls are reserved for more complex requests.

---

# 🧠 Memory

Long-term assistant memory using SQLite and optional vector search.

Possible memory categories:

```text
People
Preferences
Devices
Projects
Applications
Servers
Conversation summaries
Tasks
Locations
Notes
```

Memory controls:

```text
[✓] Conversations
[✓] Preferences
[✓] Projects
[✓] Devices
[ ] Sensitive Data

[ View Memory ]
[ Edit ]
[ Forget ]
[ Clear ]
```

Passwords, authentication secrets, and private keys should never be stored in long-term memory by default.

---

# 🖱️ Computer Control

Jarvis can control supported desktop operating systems.

Capabilities:

- Open applications
- Close applications
- Mouse movement
- Mouse click
- Double click
- Keyboard typing
- Keyboard shortcuts
- Window management
- Clipboard
- Screenshots
- Active window detection
- Volume
- PowerShell
- Shell commands
- Lock PC
- Shutdown
- Restart
- Open URLs

Example commands:

```text
"Open Discord."

"Close Steam."

"Open Spotify."

"Move this window to my second monitor."

"Take a screenshot."

"What's this error?"

"Click the Settings button."

"Type this message."

"Turn my PC volume down."

"Lock my PC."
```

---

# 👁️ Vision

Jarvis can optionally understand what is displayed on a screen.

Example pipeline:

```text
Screenshot
   │
   ▼
Vision Model
   │
   ▼
Screen Understanding
   │
   ▼
Tool Planner
   │
   ▼
Action
```

Example commands:

```text
"What's on my screen?"

"Why did this application crash?"

"Where is the settings button?"

"Click the green button."

"Read this error message."
```

---

# 🌐 Browser Automation

Browser automation should prefer webpage structure over screen coordinates.

Suggested browser backend:

```text
Playwright
```

Capabilities:

- Web search
- Open pages
- Read webpages
- Browse websites
- Form interaction
- Downloads
- Search pages
- Follow links
- Autofill
- Browser tab management
- Website status checks

Example commands:

```text
"Search the web for this error."

"Open YouTube."

"Find this on GitHub."

"Download this file."

"Read this webpage."

"Fill this form."

"Check whether my website is online."
```

---

# 📄 File Creation

Jarvis can create and manage files.

Supported formats:

```text
PDF
DOCX
XLSX
PPTX
TXT
Markdown
HTML
JSON
CSV
Images
ZIP archives
```

Example commands:

```text
"Create a PDF."

"Make me a Word document."

"Create an Excel spreadsheet."

"Make a PowerPoint."

"Save this as JSON."

"Create a project folder."

"Find the file containing this text."
```

---

# 📧 Communication Integrations

Planned integrations:

- Gmail
- Google Calendar
- Google Drive
- Discord
- Notifications
- GitHub
- Future messaging integrations

Example commands:

```text
"Do I have any important emails?"

"What's on my calendar tomorrow?"

"Find my latest document in Google Drive."

"Read my Discord notifications."

"Check my GitHub issues."
```

---

# 🎵 Media

Supported / planned:

- Spotify
- YouTube
- YouTube Music
- SoundCloud
- Local music
- Internet radio
- Jellyfin
- Plex
- DLNA
- Kodi
- Chromecast

Example commands:

```text
"Play Frenchcore."

"Skip this song."

"Turn Spotify down to 40%."

"Play music downstairs."

"Play my gaming playlist."

"Pause the TV."

"Open YouTube."

"Cast this video downstairs."
```

---

# 🏠 Smart Home

NekoSune Jarvis is intended to act as a self-hosted alternative to Alexa and Google Home.

Integrations:

- Home Assistant
- MQTT
- Matter
- Zigbee via compatible bridges
- Philips Hue
- Tuya
- Tasmota
- Shelly
- Smart plugs
- Smart lights
- Sensors
- Thermostats
- TVs
- Media devices

Example commands:

```text
"Turn my bedroom light on."

"Make the lights green."

"Turn everything downstairs off."

"What's the bedroom temperature?"

"Is my door closed?"

"Set my lights to 30%."

"Turn my PC plug on."
```

---

# ⏰ Alexa / Google Home Style Features

## Alarms

```text
"Set an alarm for 7:30 AM."

"Wake me up in two hours."

"Set an alarm every weekday."
```

Alarms are stored and executed locally instead of relying on the LLM.

---

## Timers

Supports multiple named timers.

```text
"Set a pizza timer for 15 minutes."

"Set a tea timer for 3 minutes."

"How long is left on the pizza timer?"
```

Example:

```text
Pizza      12:43 remaining
Laundry    38:12 remaining
Tea         2:51 remaining
```

---

## Reminders

Supported types:

- Time reminders
- Date reminders
- Recurring reminders
- Device-state reminders
- Location reminders where supported

Examples:

```text
"Remind me at 8 PM."

"Remind me every Friday."

"Remind me when I get home."

"Remind me when my download finishes."
```

---

## Notes

```text
"Take a note."

"Remember this project idea."

"Create a note called server upgrades."
```

Explicit notes remain separate from automatic assistant memory.

---

## Lists

Supports custom lists.

Examples:

```text
Shopping
Projects
Games
Server Tasks
College
Music Ideas
```

Commands:

```text
"Add milk to my shopping list."

"Add a USB cable."

"What's on my shopping list?"
```

---

# 🔁 Routines

Jarvis can run Alexa-style routines.

Example:

```text
Routine:
Good Morning

→ Stop alarm
→ Turn bedroom light on
→ Brightness 25%
→ Read weather
→ Read calendar
→ Read reminders
→ Start Spotify
```

Another example:

```text
Routine:
Good Night

→ Pause music
→ Turn lights off
→ Lock PC
→ Enable Do Not Disturb
→ Read next alarm
```

---

# 🧩 IF / THEN Automations

Advanced routines can use conditions.

Example:

```text
IF
time > 22:00

AND
PC == ON

THEN
say:
"It's getting late."
```

Another example:

```text
IF
phone joins home Wi-Fi

THEN
set presence = HOME

AND
run Welcome Home routine
```

---

# 📢 Multi-Room Assistant

Multiple Jarvis devices can act as assistant satellites.

Example:

```text
Bedroom Pi
      │
Living Room Pi
      │
Main PC
      │
Android Phone
      │
Laptop
      │
      ▼
NekoSune Jarvis Server
```

Commands:

```text
"Play music downstairs."

"Announce dinner is ready everywhere."

"Broadcast that I'm going out."

"Stop music upstairs."

"Call the bedroom."
```

---

# 📞 Intercom

Supported through peer-to-peer or local network audio.

Suggested transport:

```text
WebRTC
```

Example:

```text
Living Room Pi
       ↕
Bedroom Pi
```

---

# 🔍 Device Discovery

Possible discovery methods:

- mDNS
- SSDP
- UPnP
- MQTT
- Matter
- Home Assistant

Detected devices could include:

```text
Samsung TV
Chromecast
Raspberry Pi
Smart Bulb
Smart Plug
Desktop PC
Laptop
NAS
Printer
Home Assistant
MQTT Broker
```

---

# 📱 Android Client

The Android client should function as a real assistant, not just a remote.

Planned capabilities:

- Wake phrase
- Microphone
- TTS
- Notifications
- Battery status
- Reminders
- Timers
- Smart-home control
- PC remote control
- Media remote
- Jarvis chat
- Device presence
- Wake-on-LAN
- Remote actions

Example:

```text
"Turn my PC on."

"Open Steam on my PC."

"What's my PC GPU temperature?"
```

---

# 🍎 iOS

iOS support is planned for the future.

The shared architecture should be designed from the beginning so that the iOS client can later reuse:

- Core API
- Authentication
- Device protocol
- UI components
- Assistant state
- Integrations
- Voice services where supported

Apple builds must be compiled and signed using macOS hardware.

---

# 🖥️ Remote PC / Server Agents

Optional Jarvis agents can run on remote machines.

```text
MAIN JARVIS
      │
      ├──── Windows Gaming PC
      │         Jarvis Agent
      │
      ├──── Linux Server
      │         Jarvis Agent
      │
      ├──── Raspberry Pi
      │         Jarvis Agent
      │
      └──── Laptop
                Jarvis Agent
```

Example remote commands:

```text
"What's my gaming PC GPU temperature?"

"Restart Docker on my server."

"Check disk space on my NAS."

"Restart nginx."

"Show me the last 50 log lines."
```

---

# 👨‍💻 Developer / Server Tools

Planned tools:

- GitHub
- Git
- Docker
- SSH
- Terminal
- PowerShell
- Bash
- Process monitoring
- Logs
- Service management
- Port monitoring
- Network diagnostics

Examples:

```text
"Check Docker containers."

"Restart nginx."

"SSH into my server."

"Why did this container crash?"

"Show GPU usage."

"What's using port 8080?"

"Check my GitHub issues."

"Clone this repository."

"Run npm install."

"Build this project."
```

---

# 📊 System Monitoring

Jarvis can display or read:

- CPU usage
- RAM usage
- GPU usage
- GPU temperature
- CPU temperature
- Disk usage
- Battery
- Network traffic
- Wi-Fi
- Running processes
- Services
- Docker containers

Example dashboard:

```text
╭─────────────────────────────────────────╮
│              NEKOSUNE AI                │
│                                         │
│                    ◉                    │
│                Listening                │
│                                         │
│ ▁▃▅▇▆▃▂▅▇▅▃▁                           │
│                                         │
├─────────────────────────────────────────┤
│ Bedroom       21.4°C       Lights ON    │
│ PC            ONLINE       GPU 46°C     │
│ Phone         71%          HOME         │
├─────────────────────────────────────────┤
│ Timer: Pizza                  12:31      │
│ Alarm: Tomorrow               07:00      │
╰─────────────────────────────────────────╯
```

---

# 🎨 UI

The UI should feel like a real Jarvis interface rather than a standard chatbot.

Planned visual features:

- Sci-fi HUD
- Animated central orb
- Audio waveform
- Rotating rings
- Particle effects
- Thinking animation
- Listening animation
- Speaking animation
- Error animation
- System graphs
- Transparent mode
- Borderless mode
- Fullscreen mode
- Floating mini assistant
- Multi-monitor support
- Audio-reactive visualiser
- Custom themes
- Dark mode
- Green / blue / purple / red / rainbow themes

---

# ⚙️ Performance Modes

```text
ULTRA
Desktop gaming PCs
Full effects
Particles
Blur
Advanced animations

BALANCED
Normal PCs and laptops

LIGHTWEIGHT
Raspberry Pi
Integrated graphics
Reduced effects

HEADLESS
No graphical interface
Voice assistant only
```

---

# 🔐 Permissions

Because Jarvis can control the operating system, permissions must be built into the core.

Example permissions:

```text
Safe
✓ Weather
✓ Timers
✓ Music
✓ System information

Computer
✓ Mouse
✓ Keyboard
✓ Open applications
✓ Screenshots

Files
✓ Read
✓ Create
? Move
? Delete

System
? PowerShell
? Shell commands
? Docker
? SSH

Sensitive
? Install software
? Admin commands
? Shutdown machines
? Delete files
```

Permission modes:

```text
Allow
Allow Once
Ask Every Time
Deny
```

Example confirmation:

```text
Jarvis wants to execute:

Remove-Item C:\Example

[ Allow Once ]
[ Always Allow ]
[ Deny ]
```

---

# 🔌 Plugin System

Jarvis should use a plugin-based architecture.

Example:

```text
plugins/
├── spotify/
├── youtube/
├── gmail/
├── google-drive/
├── calendar/
├── discord/
├── github/
├── weather/
├── home-assistant/
├── windows/
├── browser/
└── docker/
```

Each plugin exposes tools.

Example:

```ts
export default {
  name: "spotify",

  tools: [
    "spotify.play",
    "spotify.pause",
    "spotify.next",
    "spotify.previous",
    "spotify.search",
    "spotify.volume"
  ]
};
```

---

# 📂 Proposed Repository Structure

```text
NekoSuneJarvis/
│
├── apps/
│   ├── desktop-mobile/
│   │   └── Flutter
│   │
│   ├── web-dashboard/
│   └── tray/
│
├── core/
│   ├── agent/
│   ├── llm/
│   ├── vision/
│   ├── intents/
│   ├── tools/
│   ├── permissions/
│   ├── memory/
│   └── plugins/
│
├── voice/
│   ├── wakeword/
│   ├── vad/
│   ├── stt/
│   └── tts/
│
├── assistant/
│   ├── alarms/
│   ├── timers/
│   ├── reminders/
│   ├── notes/
│   ├── lists/
│   ├── routines/
│   └── announcements/
│
├── automation/
│   ├── triggers/
│   ├── conditions/
│   ├── actions/
│   └── scheduler/
│
├── computer/
│   ├── windows/
│   ├── linux/
│   ├── macos/
│   ├── input/
│   ├── screenshots/
│   └── window-manager/
│
├── browser/
│   ├── playwright/
│   ├── search/
│   └── downloads/
│
├── integrations/
│   ├── spotify/
│   ├── youtube/
│   ├── gmail/
│   ├── google-calendar/
│   ├── google-drive/
│   ├── discord/
│   ├── github/
│   ├── home-assistant/
│   ├── mqtt/
│   └── matter/
│
├── documents/
│   ├── pdf/
│   ├── docx/
│   ├── xlsx/
│   └── pptx/
│
├── devices/
│   ├── discovery/
│   ├── satellites/
│   ├── android/
│   ├── raspberry-pi/
│   └── remote-agent/
│
├── media/
│   ├── spotify/
│   ├── youtube/
│   ├── radio/
│   ├── local/
│   └── multiroom/
│
├── server/
│   ├── api/
│   ├── websocket/
│   ├── auth/
│   └── device-registry/
│
├── shared/
│   ├── models/
│   ├── protocol/
│   └── config/
│
└── platform/
    ├── windows/
    ├── linux/
    ├── raspberry-pi/
    ├── macos/
    ├── android/
    └── ios/
```

---

# 🌐 Offline Support

Core features should remain available without the internet.

Offline:

```text
✓ Wake word
✓ Speech recognition
✓ TTS
✓ Time
✓ Alarms
✓ Timers
✓ Reminders
✓ Volume
✓ Local music
✓ Computer control
✓ MQTT
✓ Home Assistant LAN
✓ Smart-home actions
✓ Routines
✓ Shutdown / restart
```

Online / Remote:

```text
Web search
Cloud email
Spotify cloud
YouTube
Remote AI
Complex research
Cloud integrations
```

---

# 🗺️ Development Roadmap

## Phase 1 — Core

- [ ] Flutter desktop application
- [ ] Node.js / TypeScript Jarvis Core
- [ ] Ollama integration
- [ ] OpenAI-compatible API support
- [ ] Basic chat
- [ ] Settings system
- [ ] Plugin loader
- [ ] Permission manager
- [ ] SQLite database

## Phase 2 — Voice

- [ ] Wake word
- [ ] VAD
- [ ] Local STT
- [ ] Piper / sherpa-onnx TTS
- [ ] Edge TTS
- [ ] Push-to-talk
- [ ] Continuous conversation

## Phase 3 — Desktop Control

- [ ] Application launcher
- [ ] Keyboard
- [ ] Mouse
- [ ] Screenshots
- [ ] Window management
- [ ] Clipboard
- [ ] PowerShell
- [ ] Bash
- [ ] Linux support
- [ ] macOS source support

## Phase 4 — Browser / Vision

- [ ] Playwright
- [ ] Web search
- [ ] Webpage reading
- [ ] Downloads
- [ ] Vision model
- [ ] Screen understanding
- [ ] Visual interaction

## Phase 5 — Alexa / Google Home Features

- [ ] Timers
- [ ] Alarms
- [ ] Reminders
- [ ] Notes
- [ ] Lists
- [ ] Routines
- [ ] Announcements
- [ ] Intercom
- [ ] Multi-room assistant

## Phase 6 — Smart Home

- [ ] Home Assistant
- [ ] MQTT
- [ ] Matter
- [ ] Device discovery
- [ ] Smart lights
- [ ] Sensors
- [ ] Smart plugs
- [ ] TVs
- [ ] Media devices

## Phase 7 — Integrations

- [ ] Spotify
- [ ] YouTube
- [ ] Gmail
- [ ] Google Calendar
- [ ] Google Drive
- [ ] Discord
- [ ] GitHub
- [ ] Jellyfin
- [ ] Plex

## Phase 8 — Mobile

- [ ] Android client
- [ ] Notifications
- [ ] Mobile microphone
- [ ] Mobile TTS
- [ ] Phone presence
- [ ] Wake-on-LAN
- [ ] Remote PC control
- [ ] iOS project preparation

## Phase 9 — Remote Agents

- [ ] Windows agent
- [ ] Linux agent
- [ ] Raspberry Pi satellite
- [ ] Secure pairing
- [ ] Remote commands
- [ ] Remote telemetry
- [ ] Device permissions

---

# 🎯 Project Goal

The goal of NekoSune Jarvis is to create a self-hosted assistant that combines:

```text
Jarvis
+
Alexa
+
Google Home
+
Desktop AI Agent
+
Smart Home
+
Voice Assistant
+
Computer Automation
+
Developer Assistant
+
Media Controller
+
Multi-device Assistant
```

into one platform that the user owns and controls.

It should work both as:

```text
A full animated desktop assistant
```

and:

```text
A tiny Raspberry Pi voice satellite
```

while sharing the same assistant identity, memory, integrations, routines, permissions, devices, and AI services.

---

# ⚠️ Security

NekoSune Jarvis can potentially control computers, files, servers, smart-home devices, and online services.

The project should therefore follow these rules:

- Never expose remote control APIs directly to the public internet without authentication.
- Require device pairing.
- Encrypt device communication.
- Store OAuth tokens securely.
- Never log passwords.
- Never store private keys in assistant memory.
- Require confirmation for destructive operations.
- Provide per-device permissions.
- Provide per-plugin permissions.
- Provide an emergency assistant disable switch.
- Keep audit logs for sensitive actions.

---

# 📜 License

A license has not yet been selected.

Recommended options:

- MIT
- Apache-2.0
- GPL-3.0

---

# 🚧 Status

NekoSune Jarvis is currently a planned project / work in progress.

The architecture and feature set may change during development.



## AI providers

Pick one with `AI_PROVIDER`. `AI_BASE_URL` and `AI_MODEL` can be left empty to use the preset:

| `AI_PROVIDER` | Default URL | Needs |
|---|---|---|
| `ollama` | `http://127.0.0.1:11434/v1` | nothing; chats through Ollama's own `/api/chat` so context length works |
| `openai-compatible` | `http://127.0.0.1:11434/v1` | any `/chat/completions` server |
| `openai` | `https://api.openai.com/v1` | `AI_API_KEY`, `AI_MODEL` |
| `anthropic` | `https://api.anthropic.com` | `AI_API_KEY` or `ANTHROPIC_API_KEY` (or `ant auth login`); model defaults to `claude-opus-5-5` |
| `gemini` | Google's OpenAI-compatible endpoint | `AI_API_KEY`, `AI_MODEL` |
| `groq` | `https://api.groq.com/openai/v1` | `AI_API_KEY`, `AI_MODEL` |
| `openrouter` | `https://openrouter.ai/api/v1` | `AI_API_KEY`; model defaults to `openrouter/auto` |
| `omniroute` | `OMNIROUTE_URL` + `/v1` | `OMNIROUTE_API_KEY` (or `AI_API_KEY`), `AI_MODEL` |
| `lmstudio` | `http://127.0.0.1:1234/v1` | nothing; uses the first loaded model if `AI_MODEL` is empty |
| `llamacpp` | `http://127.0.0.1:8080/v1` | nothing; uses the served model if `AI_MODEL` is empty |
| `custom-http` | none | `AI_BASE_URL`, plus `AI_CUSTOM_REQUEST_TEMPLATE` / `AI_CUSTOM_RESPONSE_PATH` |

When you switch away from Ollama, clear the old `AI_BASE_URL`, or it will still point at Ollama.

`anthropic` also works with other servers that speak the Messages API: set `AI_BASE_URL`. On `api.anthropic.com` Jarvis turns on prompt caching and the server-side refusal fallback, and has the API drop thinking blocks invalidated when the tool list grows, instead of rejecting the request. Current Claude models reject `temperature`, so `AI_TEMPERATURE` is not sent to them. Only a per-model `temperature` is.

**Per-model settings.** `AI_MODEL_SETTINGS_JSON` overrides `temperature`, `topP`, `contextLength`, `maxTokens`, `systemPrompt`, `effort` (Anthropic) and `keepAlive` (Ollama) for one model. A key ending in `*` matches by prefix:

```env
AI_MODEL_SETTINGS_JSON={"qwen2.5*":{"contextLength":16384},"claude-opus-5-5":{"effort":"high","maxTokens":32000}}
```

**Fallback routing.** `AI_FALLBACKS_JSON` lists providers tried in order when the main one fails. While streaming, Jarvis only moves on if no text has been sent yet:

```env
AI_FALLBACKS_JSON=[{"provider":"groq","model":"llama-3.3-70b-versatile","apiKeyEnv":"GROQ_API_KEY"},{"provider":"ollama"}]
```

**Custom HTTP.** In the template, a string that is exactly `"{{messages}}"` becomes the message array; `{{model}}`, `{{prompt}}`, `{{system}}`, `{{conversation}}` and `{{temperature}}` are filled in anywhere. Custom HTTP providers cannot call tools.

```env
AI_CUSTOM_REQUEST_TEMPLATE={"model":"{{model}}","messages":"{{messages}}"}
AI_CUSTOM_RESPONSE_PATH=result.text
```

**API:**

- `POST /api/v1/chat/stream` takes the same body as `/api/v1/chat` and answers with server-sent events: `delta` (`{text, step}`), then `done` with the full reply, or `error`. Deltas are also published on the event socket as `chat.delta`.
- `POST /api/v1/ai/test` checks every configured provider: reachability, model list, and a one-word prompt. Send `{"chat": false}` to skip the prompt or `{"index": 1}` for one provider.
- `GET /api/v1/ai/providers` lists the configured chain and the presets.

### Switching providers while Jarvis runs

The provider in `.env` is the built-in profile. Save more in the desktop app (**AI Providers** in the sidebar, or the tune button on the Home AI panel): OpenAI, your own OpenAI-compatible API, Anthropic, Gemini, Groq, OpenRouter, OmniRoute, LM Studio, llama.cpp, Ollama or a custom HTTP API. Each can be tested, list the models its server offers, and be switched to without restarting; the choice is kept across restarts. API keys go into the encrypted vault (`ai.key.<id>`) and are never returned by the API. The `.env` fallbacks (`AI_FALLBACKS_JSON`) stay behind whichever profile is active.

| Route | |
|---|---|
| `GET /api/v1/ai/profiles` | profiles, the active one, presets |
| `POST /api/v1/ai/profiles` | save `{label, provider, baseUrl?, model?, apiKey?, temperature?, headers?, requestTemplate?, responsePath?}` (admin) |
| `POST /api/v1/ai/profiles/:id/activate` | switch (admin) |
| `DELETE /api/v1/ai/profiles/:id` | remove (admin) |
| `POST /api/v1/ai/profiles/test` | try `{id}` or unsaved settings |
| `POST /api/v1/ai/profiles/models` | the models a server offers |
| `POST /api/v1/ai/backup` | `{id}` sets the backup AI, `{id: null}` clears it (admin) |

**Slow providers:** each profile has a **time limit** (Advanced > Time limit, 5-600 seconds; 60 by default), and one profile can be the **backup** ("Use as backup" on the AI Providers page). When the active AI fails or runs out of time, the backup answers instead, so voice is never left silent. For example: OmniRoute active with a 30 second limit, and local Ollama as the backup. Some OmniRoute routes are slow or do not answer at all (`auto/coding:free` gave nothing in 150 seconds when tested; `ps4llm/Qwen3.5-9B` and `auto/best-chat` took 17-19 seconds for a short reply): use **Test** on the profile to check one before choosing it.

## LAN security

Jarvis binds to `127.0.0.1` by default. If you expose the Core on your LAN for Android, Raspberry Pi or another computer, set a strong API token:

```env
JARVIS_HOST=0.0.0.0
JARVIS_API_TOKEN=replace-with-a-long-random-token
```

Regular `/api/v1/*` endpoints then require:

```http
Authorization: Bearer <JARVIS_API_TOKEN>
```

Remote Node agents do not use this shared token. They pair once through `JARVIS_PAIRING_CODE` and receive their own device bearer token.

Flutter example:

```bash
flutter run \
  --dart-define=JARVIS_BASE_URL=http://192.168.1.10:3000 \
  --dart-define=JARVIS_API_TOKEN=replace-with-a-long-random-token
```

## Spotify requests (Spicetify integration)

> **Use at your own risk.** There are two Spotify integrations. **Spotify (official API)** (see "Connecting Google and Spotify" below) uses Spotify's official Web API and is the safe one. The **Spicetify integration** is unofficial: Spicetify modifies the Spotify app, which is against Spotify's terms, so your Spotify account could be suspended or banned. Installer: <https://spicetify.app/docs/getting-started>.

"Hey Jarvis, play Livin' on a Prayer by Bon Jovi", "queue some Daft Punk", "play my workout playlist", "skip", "like this song". These work through **Jarvis for Spotify**, an extension for the Spotify app that runs with [Spicetify](https://spicetify.app). It uses Spotify's own sign-in in the app, so no Spotify developer app or OAuth is needed.

1. Install Spicetify (PowerShell: `iwr -useb https://raw.githubusercontent.com/spicetify/cli/main/install.ps1 | iex`).
2. In Jarvis, **Media Centre > Spicetify integration > Install extension**. Jarvis builds the extension, copies it to Spicetify's `Extensions` folder with its pairing code filled in, turns it on and runs `spicetify apply` (Spotify restarts).
3. Spotify connects to Jarvis by itself whenever both are running.

The extension only does what Jarvis asks (search, play, queue, controls) and only accepts Jarvis on this PC (`ws://127.0.0.1:3000/api/v1/spicetify/ws`, checked with a pairing code from the vault). Tools: `spotify.request`, `spotify.find`, `spotify.app.control`, `spotify.app.now`; they are offered to the AI only while Spotify is connected. Source: `extensions/spicetify-jarvis`; `npm run build:spicetify` builds `dist/jarvis.js`. The **Spotify extension** GitHub workflow builds and checks it on every change, and a `spicetify-v*` tag publishes `jarvis.js` as a release. A copy installed by hand from a release asks once for the pairing code shown on the Media Centre page.

Search uses the same search as Spotify's own search box (its GraphQL queries `searchDesktop`, `searchModalResults` or `searchSuggestions`, whichever the installed version has), because Spotify now refuses Web API calls made from inside the app (429). Your own playlists come from your library. If search stops working after a Spotify update, `GET /api/v1/spicetify/diagnose?q=...` (admin) shows what this Spotify version offers.

## Connecting Google and Spotify

Jarvis signs in through your browser and refreshes access by itself. Tokens are kept in the encrypted vault. You need your own app registration for each service. The steps below assume the default port, 3000.

**Spotify**

1. Create an app at <https://developer.spotify.com/dashboard> with the Web API enabled.
2. Add the redirect URI `http://127.0.0.1:3000/oauth/callback/spotify`.
3. Set `SPOTIFY_CLIENT_ID`.

**Google**

1. In <https://console.cloud.google.com>, enable the Gmail, Calendar and Drive APIs.
2. Set up the OAuth consent screen and add yourself as a test user.
3. Create an OAuth client of type **Desktop app**.
4. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

While the Google app's publishing status is "Testing", Google expires the sign-in after 7 days and you have to connect again.

Then press **Connect** in the app. The sign-in page opens on the computer running the Core, because the redirect goes to `127.0.0.1`.

## Storing tokens in the vault

Tokens can be kept encrypted instead of in `.env`. A vault value takes priority over the `.env` value with the same name:

```bash
curl -X POST http://127.0.0.1:3000/api/v1/secrets \
  -H "content-type: application/json" \
  -d '{"name":"GITHUB_TOKEN","value":"..."}'
```

Add `-H "Authorization: Bearer <JARVIS_API_TOKEN>"` if an API token is set. Supported names: `GITHUB_TOKEN`, `DISCORD_BOT_TOKEN`, `JELLYFIN_API_KEY`, `PLEX_TOKEN`, `KODI_PASSWORD`, `HUE_USERNAME`, `SPOTIFY_CLIENT_ID`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `HOME_ASSISTANT_TOKEN`, `MQTT_PASSWORD` and `OMNIROUTE_API_KEY`. `HOME_ASSISTANT_TOKEN` and `MQTT_PASSWORD` need a restart to take effect.

**Device passwords.** SSH, Shelly and Tasmota passwords can be stored in the vault too. The name is the prefix followed by the device's alias, upper-cased, with other characters turned into `_`:

| Device | Vault name |
|---|---|
| SSH host `nas` in `SSH_HOSTS_JSON` | `SSH_PASSWORD_NAS`, and `SSH_PASSPHRASE_NAS` for a key passphrase |
| Shelly device `desk-lamp` | `SHELLY_PASSWORD_DESK_LAMP` |
| Tasmota device `fan` | `TASMOTA_PASSWORD_FAN` |

A vault password replaces the one in the JSON setting. Once the vault value is stored, remove the password from `.env`; Jarvis warns at startup while one is still there.

## Integrations

`GET /api/v1/integrations` shows each integration's state, last error, last connection and next retry. A failed connection or health check is retried after 5 s, doubling up to 5 minutes. Jarvis sends a notification when an integration stops responding and another when it comes back. Change how often health is checked with `INTEGRATION_HEALTH_SECONDS` (default 60).

| Route | Purpose |
|---|---|
| `POST /api/v1/integrations/:id/reconnect` | Reconnect now |
| `POST /api/v1/integrations/:id/test` | Connection test for Settings (Home Assistant reports its version and response time) |
| `GET /api/v1/integrations/:id/logs` | One integration's log (connections, failures, tool errors) |
| `GET /api/v1/integration-logs` | All integration logs |
| `GET /api/v1/capabilities` | What Jarvis can do now, with the tools and integrations behind each capability |

The dashboard shows the same states, with a **Reconnect** button.

**Mock mode.** For development without real hardware, set `JARVIS_MOCK_INTEGRATIONS=home-assistant,mqtt` (or `all`). Home Assistant then answers from a set of in-memory lights, switches and sensors, and MQTT messages stay inside Jarvis.

**Offline fallback.** When the network is down, weather, place lookups and Home Assistant state reads return the last answer from the past 7 days, marked `offline.stale: true`. `/health` reports `network`.

**Testing an integration.** `src/testing/integration-harness.ts` has `withMockFetch()` to fake HTTP services and `checkIntegrationContract()` to check an integration behaves as the manager expects. See `test/integrations.test.ts`.

## Device permissions

A device (a satellite, or a client that sends `deviceId` with chat) can have its own permission rules, but they can only make a capability stricter than the global rule, never looser:

```bash
curl -X PATCH http://127.0.0.1:3000/api/v1/devices/kitchen-pi/permissions/desktop.input \
  -H "content-type: application/json" -d '{"decision":"deny"}'
```

Send `"decision": null` to remove the rule. `GET /api/v1/devices/:id/permissions` lists them.

## Routine approvals

When a routine reaches a step whose permission is `ask`, it pauses and creates an approval, and Jarvis sends a notification. Approving runs that step and the rest of the routine; denying stops it.

## Routines and IF/THEN conditions

A routine has a trigger, conditions that must all pass, and actions. Actions are `tool`, `delay`, `event` and `if`:

```json
{
  "name": "Evening lights",
  "trigger": { "type": "mqtt", "topic": "home/front_door/opened", "cooldownSeconds": 600 },
  "conditions": [
    { "time": { "after": "17:00", "before": "23:30" } },
    { "any": [{ "entity": "person.alex", "equals": "home" }, { "network": "offline" }] },
    { "not": { "entity": "light.living_room", "equals": "on" } }
  ],
  "actions": [
    {
      "type": "if",
      "conditions": [{ "entity": "sensor.outdoor_lux", "lt": 50 }],
      "then": [{ "type": "tool", "tool": "home_assistant.light.set", "input": { "entityId": "light.living_room", "brightnessPct": 70 } }],
      "else": [{ "type": "tool", "tool": "notifications.send", "input": { "title": "Still bright", "body": "Lights left off" } }]
    }
  ]
}
```

Triggers are `manual`, `event`, `mqtt`, `voice`, `time` and `webhook`; any of them can have `cooldownSeconds`, which stops it running again too soon. Running a routine from the API ignores the cooldown.

Conditions:

| Condition | Passes when |
|---|---|
| `{ "all": [...] }`, `{ "any": [...] }`, `{ "not": {...} }` | All, any or none of the inner conditions pass |
| `{ "time": { "after": "22:00", "before": "07:00", "days": [1,2,3,4,5] } }` | Now is in the window (it may cross midnight); days start with 0 for Sunday |
| `{ "entity": "light.desk", "attribute": "brightness", "gt": 100 }` | A Home Assistant entity's state, or one of its attributes, compares true |
| `{ "tool": "system.monitor.summary", "path": "cpu.loadPercent", "lt": 80 }` | A read-only tool's result compares true: system state, weather, anything a tool can read |
| `{ "mqtt": "home/door", "path": "open", "equals": true }` | The last message on an MQTT topic (optionally a field of its JSON) compares true |
| `{ "network": "offline" }` | Jarvis is online or offline |
| `{ "ai": "Does this message sound urgent?" }` | The AI answers yes about what triggered the routine |
| `{ "path": "event.payload.text", "contains": "lights" }` | A value from the trigger compares true. In an `if`, `last` is the previous step's result |

Comparisons are `equals`, `notEquals`, `contains`, `gt`, `gte`, `lt`, `lte`, `in`, `matches` (a regular expression) and `exists`. `"21"` equals `21`, and `"on"` or `"home"` equals `true`. A tool that fails or needs approval makes its condition fail.

| Route | Purpose |
|---|---|
| `POST /api/v1/routines` | Create (checked; a bad routine gets a 400 that says what is wrong) |
| `PUT /api/v1/routines/:id`, `DELETE /api/v1/routines/:id` | Replace or delete |
| `GET /api/v1/routines/:id/runs`, `GET /api/v1/routines/runs` | Run log: trigger, outcome, results and errors |
| `GET /api/v1/routines/export` | Every routine as one JSON file |
| `POST /api/v1/routines/import?mode=merge` | Import; `merge` updates routines with the same name, `add` keeps both, `replace` deletes the others first |

The AI can list and run routines and read their logs with `routines.list`, `routines.run` and `routines.logs`.

## Webhooks, polling and the event queue

**Incoming webhooks.** Create a source and keep the secret it returns; it is shown once:

```bash
curl -X POST http://127.0.0.1:3000/api/v1/webhooks/sources -H "content-type: application/json" -d '{"name":"github"}'
```

Services then POST to `/api/v1/webhooks/in/github` with the secret in the `x-jarvis-webhook-secret` header (or `?secret=`). Each one becomes a `webhook.github` event that IF/THEN automations can react to. This route does not need the API token.

**Outgoing webhooks.** `POST /api/v1/webhooks/subscriptions` with `{"url":"...","events":["integration.*","routine.*"]}` sends matching events to the URL. Each request carries `x-jarvis-event` and `x-jarvis-signature: sha256=<HMAC of the body>`, signed with the secret returned when you subscribe. `*` matches every event except chat streaming and integration logs.

**Polling.** `POST /api/v1/polls` with `{"name":"front door","tool":"home_assistant.state","input":{"entityId":"binary_sensor.front_door"},"watch":"state","intervalSeconds":60}` runs a tool on a schedule and publishes `poll.changed` when the watched value changes.

**Event queue.** Webhook deliveries and incoming webhooks go through a queue stored in SQLite, so they survive a restart and are retried with backoff. `GET /api/v1/queue` lists jobs, and `POST /api/v1/queue/:id/retry` retries a failed one.

## Plugins

Every plugin has a manifest. `GET /api/v1/plugins/:id/manifest` shows one, and `GET /api/v1/plugins/manifest-schema` gives the JSON Schema. A plugin can depend on other plugins by version range (`^1.2.0`, `~0.3.1`, `>=1.0.0 <2.0.0`, `||`). It cannot be enabled while a dependency is missing or disabled, and disabling a plugin disables the plugins that depend on it.

**External plugins.** Set `JARVIS_PLUGINS_DIR` to a folder. Each subfolder with a `jarvis-plugin.json` is loaded at startup:

```json
{
  "id": "greeter",
  "name": "Greeter",
  "version": "1.0.0",
  "jarvis": ">=0.1.0",
  "main": "index.js",
  "capabilities": ["greeter.read"],
  "permissions": { "greeter.read": "allow" },
  "dependencies": { "weather": "^0.1.0" },
  "updateUrl": "https://example.com/greeter/latest.json"
}
```

`main` exports `createPlugin(context)`, which returns `{ tools: [...] }`. External plugins run inside the Core with full rights, so only install code you trust.

**Updates.** `updateUrl` returns `{"version":"1.1.0","url":"https://.../greeter-1.1.0.zip","sha256":"..."}`. The `plugins.check_updates` and `plugins.update` tools check and install it. The zip must match the sha256. The old version is kept as a backup folder, and the new one loads on the next restart.

## Music and radio

### Music playing in other apps

Jarvis sees what any app on its computer is playing (Spotify, Chrome, Edge, Firefox, VLC, Apple Music, TIDAL...) and can play, pause and skip it. The Home media panel shows it when Jarvis's own player is idle, with the app's name, artwork and progress. Ask "what's playing?" (`media.now_playing`) or "skip this song" (`media.system.control`).

- Windows reads the system media sessions. For Spotify versions that publish none, it reads Spotify's own window (its accessibility tree, then the window title); controls then fall back to the media keys.
- Linux uses `playerctl` (MPRIS).
- Artwork is looked up on Deezer, then iTunes, from the title and artist (`MEDIA_NOW_PLAYING_ARTWORK=false` turns that off).
- `GET /api/v1/media/now-playing`, `POST /api/v1/media/now-playing/play|pause|toggle|next|previous|stop`, and `POST /api/v1/media/now-playing/source` with `{"source": "spotify"}` (or `auto`) to follow one app.


Ask for a station, artist, album or playlist and Jarvis plays it. Music plays on the computer running the Core, on voice satellites, or in several rooms at once ("play jazz radio everywhere").

- **Players:** the Core and each satellite need [mpv](https://mpv.io) or ffmpeg's `ffplay`. `MEDIA_PLAYER=auto` tries mpv, then ffplay.
- **Default speakers:** `MEDIA_DEFAULT_ZONES` sets where music plays when no room is named. `core` is this computer; satellites are named by their `--name`.
- **Multi-room:** rooms start together but are not sample-synced. The first room decides when a track has ended.
- **Pausing:** pausing stops the player and remembers the position, and resuming starts again from there. Radio restarts live.

**Internet radio** comes from [Radio Browser](https://www.radio-browser.info), searchable by name, country or genre. Save favourites, including your own stream URLs. While a station plays, the dashboard shows the current song when the station sends it.

**Local music:** set `LOCAL_MUSIC_DIR`. Tags are indexed into the database on the first search, and `music.local.scan` picks up changes. You can:

- search by artist, album or genre
- keep playlists
- play shuffled
- set repeat to off, one or all
- manage a queue

Album art is served at `/api/v1/media/tracks/<id>/art`.

The dashboard shows a **Now playing** card with play/pause, previous, next and stop. `GET /api/v1/media/status` returns the same information, and `POST /api/v1/media/<pause|resume|stop|next|previous>` controls playback.

## Web search

Web, news, image, video and YouTube searches use SearXNG (`SEARXNG_URL`) or an [OmniRoute](https://github.com/diegosouzapw/OmniRoute) gateway, or both:

```bash
SEARCH_PROVIDER=omniroute
OMNIROUTE_URL=https://omni.example.com   # or .../v1, or a full .../search URL
OMNIROUTE_API_KEY=...            # or store it in the vault as OMNIROUTE_API_KEY
OMNIROUTE_SEARCH_PROVIDER=searxng-search
```

`SEARCH_PROVIDER` is tried first, and the other one takes over if it fails. OmniRoute's search takes only a query, so news, image and video searches go to SearXNG first when both are set.

`SEARCH_FALLBACK=duckduckgo` adds DuckDuckGo as a last resort that needs no key or server. It does plain web searches only, and it sends your queries to DuckDuckGo, so it is off by default.

Search results are numbered with their source sites so the AI can cite them as `[1]`. `web.search.summarise` searches and has the AI write a short answer from the results, with numbered sources.

### Other OmniRoute endpoints

With `OMNIROUTE_URL` and `OMNIROUTE_API_KEY` set, Jarvis can also use the rest of the gateway. Files it gets back are saved in the workspace under `omniroute/`.

| Tool | Endpoint | Permission |
|---|---|---|
| `omniroute.models` | `GET /v1/models` | `ai.read` (allow) |
| `omniroute.embeddings` | `/v1/embeddings` | `ai.read` |
| `omniroute.rerank` | `/v1/rerank` | `ai.read` |
| `omniroute.moderate` | `/v1/moderations` | `ai.read` |
| `omniroute.image.generate` / `omniroute.image.edit` | `/v1/images/generations`, `/v1/images/edits` | `ai.generate` (ask) |
| `omniroute.transcribe` | `/v1/audio/transcriptions` | `ai.generate` |
| `omniroute.speech` | `/v1/audio/speech` | `ai.generate` |
| `omniroute.music.generate` | `/v1/music/generations` | `ai.generate` |
| `omniroute.video.generate` | `/v1/videos/generations` | `ai.generate` |
| `omniroute.api` | any other `/v1/...` path, such as `/v1/batches`, `/v1/files` or `/v1/responses` | `ai.gateway` (ask) |

Chat goes through `AI_PROVIDER=omniroute`, which uses `OMNIROUTE_URL/v1/chat/completions` and needs `AI_MODEL`, such as one listed by `omniroute.models`.

## News and the daily briefing

Headlines come from RSS feeds and Google News, so no key is needed. If `SEARXNG_URL` is set, news searches also use SearXNG. Every result names its source and link, and the same story from several outlets is merged into one.

- **News page:** pick a region (UK, US, Ireland, Canada, Australia, India, Germany, France, Japan and more, or World), then a topic, or search. Click a story to open it in the built-in browser, or press Read aloud. The region you pick is saved and used everywhere, including voice.
- **Topics:** top stories, world, national, business, technology, science, health, sport, entertainment and gaming, plus custom ones you save ("save a news topic for Formula 1").
- **Asking by voice or chat:** "what's the UK news?", "any sport news in the US?", "Bon Jovi news". Jarvis fetches the real stories itself before the AI answers, so even a small model cannot make up stories or links. Follow-ups work: "tell me about AI" searches the news in the same region, and "read them" reads out the stories it just found, word for word.
- **Local news:** uses the weather home location.
- **Your sources:** favourite sources are shown first, and their feed joins the general headlines. Blocked sources are never shown.
- **Read aloud:** `news.read_aloud` reads headlines on the satellites.
- **Daily briefing:** `briefing.daily` gives today's weather, any weather alerts and the headlines you have not heard yet. Choose its topics with `news.briefing.topics`. To hear it every morning, make a routine on a schedule that runs `briefing.daily` with `readAloud: true`.

The region set on the News page (or with `news.region.set`) wins. Without one, `NEWS_LOCALE` (such as `en-CA`) picks the country and language of Google News, and by default the computer's locale. The API: `GET /api/v1/news?region=gb&topic=technology` or `&q=AI&range=day`, `GET /api/v1/news/regions`, `POST /api/v1/news/region`.

## Weather

Weather comes from Open-Meteo and needs no key. It includes:

- current conditions
- an hourly forecast (up to 7 days)
- a daily forecast (up to 16 days) with chance of rain, wind and gusts, sunrise and sunset

**Alerts** come from Environment Canada and the US National Weather Service. Elsewhere there are none.

Save places by name ("save my cottage in Muskoka"), and mark one as **home**. Home is used whenever no place is given, and by the briefing and local news. Units are a saved preference: Celsius or Fahrenheit; km/h, mph, m/s or knots; mm or inches.

## GitHub

With `GITHUB_TOKEN` set, Jarvis can:

- search repositories
- update, comment on and close issues
- open pull requests
- review pull requests: read the diff, then approve, request changes or comment on lines
- read the logs of failed Actions jobs, and re-run failed jobs
- list and create releases and branches
- commit several files straight to a branch, without a clone

**Local clones** go in `GITHUB_CLONE_DIR` (default `<JARVIS_FILES_ROOT>/repos`). `git.clone`, `git.pull`, `git.status`, `git.branch`, `git.commit` and `git.push` work there. The token is handed to git for each command and never written into the clone's settings. Everything that changes something asks first (`development.write`).

## Docker hosts

Every Docker tool takes an optional `host`. It can be:

- a name from `DOCKER_HOSTS_JSON`, such as `{"nas":"ssh://me@192.168.1.20"}`
- `context:<name>`, for a docker context
- an `ssh://` or `tcp://` URL

There are also tools to remove containers and images, and to list Compose stacks. Removing asks first.

## Notifications

Notifications have a priority: `low`, `normal`, `high` or `critical`. `GET /api/v1/notifications?minPriority=high` and the `notifications.list` tool filter by it, and `POST /api/v1/notifications/read-all` marks everything read.

`QUIET_HOURS=22:00-07:00` keeps everything but critical notifications from popping up or speaking during those hours. They are still saved. Alarms and timers ring anyway, and reminders follow their own priority. `NOTIFY_READ_ALOUD=high` reads high and critical notifications out on the voice satellites (`critical` and `all` also work).

## Notes, lists, alarms and reminders

- **Notes:** edit (`assistant.note.update`, or `PATCH /api/v1/notes/:id`), add text, tag, pin, search by words or tag (`GET /api/v1/notes/search?q=&tag=`), delete, and export as Markdown (`GET /api/v1/notes/export?tag=`). Bodies are kept as Markdown.
- **Lists:** remove an item by name or ID, tick items, delete a list, share it as text or a Markdown checklist (`GET /api/v1/lists/:name/share?format=markdown`), and read it aloud on the satellites.
- **Alarms:** repeat on `days` such as `["weekdays"]` or `["monday","friday"]` (or any RRULE), carry a `sound`, and can be snoozed (`assistant.alarm.snooze`, default 9 minutes) or dismissed. With no ID, these act on the alarm that rang last. A snoozed alarm is a one-off copy; the repeating one still rings next time.
- **Reminders:** have a priority, and can be listed by it.

## Text-to-speech

Jarvis tries the providers in `TTS_ORDER` (default `piper,custom,edge`), skipping any that are not set up and moving on when one fails. If the Edge voice fails, `EDGE_TTS_FALLBACK_VOICE` is tried first.

**Custom TTS API.** Point `CUSTOM_TTS_URL` at any HTTP TTS service. The default body suits OpenAI-style `/v1/audio/speech` servers; change it with `CUSTOM_TTS_BODY`, for example:

```bash
CUSTOM_TTS_URL=http://tts.lan:5002/api/tts
CUSTOM_TTS_METHOD=GET
CUSTOM_TTS_BODY={"text":"{{text}}","speaker_id":"{{voice}}","length_scale":"{{speed}}"}
CUSTOM_TTS_FORMAT=wav
CUSTOM_TTS_AUTH_HEADER=X-Api-Key
CUSTOM_TTS_AUTH_SCHEME=
```

A value that is only a placeholder keeps its type, so `"{{speed}}"` becomes a number (`+10%` becomes `1.1`). The audio is written to disk as it streams in.

| Route | Purpose |
|---|---|
| `GET /api/v1/voice/preview?provider=edge&voice=en-GB-RyanNeural&rate=+10%` | Hear a voice before choosing it |
| `POST /api/v1/voice/tts/test` with `{"provider":"custom"}` | Check a provider works and how fast it is |

## Home Assistant

Besides reading states and calling services, the AI has tools for areas, devices (by area), sensors (by type, such as temperature), presence (people and trackers), lights (brightness, colour name or hex, colour temperature), thermostats, scenes, scripts, automations (list, trigger, turn on or off), media players and alarm panels. Areas and devices come from Home Assistant templates, so they need no extra setup.

## MQTT state and discovery

Once connected, Jarvis publishes `jarvis/status` (`online`, retained, with a last will of `offline`) and the events in `MQTT_PUBLISH_EVENTS` to topics such as `jarvis/events/timer/finished`, as JSON. With `MQTT_HA_DISCOVERY=true` it also appears in Home Assistant as a device with a status sensor and a last-event sensor. For TLS, use an `mqtts://` URL and, if needed, `MQTT_CA_FILE`, `MQTT_CERT_FILE` and `MQTT_KEY_FILE`.

## Files

Inside `JARVIS_FILES_ROOT`, besides text files, Jarvis can read and write CSV, read HTML as text with its links, make, list and unpack ZIP files (entries that would land outside the folder are refused, and existing files are kept unless `overwrite` is true), rename files, and watch folders. `files.watch` publishes a `files.changed` event for each change, so a routine can react to new files. Watches last until Jarvis restarts.

## Wake-on-LAN online check

Save a device with its `host` (`network.wol.save`), then `network.wol.status` checks whether it is up, and `network.wol` with `waitSeconds` waits for it to come up after waking it. The check tries a few common TCP ports; any answer, even a refusal, counts as online, so it needs no ping permission.

## Browser

### The built-in browser

The desktop app has a real Chromium browser built in (Microsoft Edge WebView2, already part of Windows 10 and 11). When the app is open on the same computer as the Core, it offers that browser to the Core, and every `browser.*` tool drives it: no separate Chrome window opens, and you see what Jarvis does, signed in as you. The browser stays out of the way on the Home screen and pops up over the app when Jarvis browses or searches ("search for the weather in Leeds", `browser.search`, or a `web.search` the AI runs); hide it with the button at its top right, or open it from **Open Browser** or **Browser & Web**.

- With the app closed, Jarvis browses in a hidden browser instead (`BROWSER_MODE=app`, the default). `BROWSER_MODE=window` brings back the separate Chrome / Edge window.
- Signing in to sites happens in the built-in browser, so it needs the app open.
- `BROWSER_SEARCH_URL` picks the search page (Google by default; `%s` is the search).
- **Reading the results back:** `browser.search` returns each result's title, address and snippet (Google, Bing, DuckDuckGo, Brave and others) plus any answer shown on the page, so Jarvis answers from what is on the screen and names the sites. `browser.read_result` opens a result ("read the second one") and reads the page. While the browser is open, Jarvis's answer pops up over it.
- The app keeps its browser data in `%LOCALAPPDATA%\NekoSuneJarvis\Browser`. Its DevTools port listens only on 127.0.0.1, and the Core only accepts it from the same computer (`POST /api/v1/browser/app`, `GET` for the state).


Jarvis drives its own browser window with Playwright: Chrome or Edge (`BROWSER_CHANNEL`), or Firefox with `BROWSER_ENGINE=firefox`. Firefox needs Playwright's build of it: run `npx playwright-core install firefox` once.

- **Profiles:** the browser keeps its cookies, sign-ins and site data in a profile (`BROWSER_PROFILE`, default `default`) under `data/browser-profiles`. `browser.restart` switches profile, engine or visibility; an empty profile keeps nothing. Cookies that only last until the browser closes are kept for the profile too, encrypted in the vault.
- **Cookies:** `browser.cookies` lists names, sites and expiry dates, never the values. `browser.cookies.clear` deletes all cookies or one site's, which signs you out of it.
- **Signing in:** "sign me in to GitHub" opens the sign-in page in the visible window. You sign in yourself, and Jarvis waits until the page you name appears. Jarvis never sees what you type. `browser.session.save` and `browser.session.load` keep a set of sign-ins (cookies and site storage), encrypted in the vault, to restore later or in another profile.
- **Autofill:** you save a login through the API, never through chat:

  ```http
  POST /api/v1/browser/logins
  {"name": "router", "url": "https://192.168.1.1", "username": "admin", "password": "..."}
  ```

  `browser.autofill` then fills it in, after you approve (`browser.autofill` is `ask` by default). It only works on the exact site the login was saved for (https, or http on localhost), the password only goes into a real password field, and the AI never gets the username or password back. `browser.type` refuses password fields. `GET /api/v1/browser/logins` lists names and sites; `DELETE /api/v1/browser/logins/:name` removes one.
- **Loop protection:** if the AI repeats the same action on the same page and target 5 times within a minute, or makes more than 60 browser actions in a minute, Jarvis stops it with an error telling it to try something else. The limit clears by itself after a minute.

## Windows

On Windows, Jarvis can also:

- **Sound:** set the speaker volume and mute, and each app's volume in the mixer ("turn Spotify down to 30").
- **Services:** list them, and start, stop or restart one. Controlling services usually needs Jarvis to run as administrator.
- **Task Scheduler:** list, run, enable and disable tasks. Jarvis can also create tasks that run once, daily, weekly or at sign-in, in a `\Jarvis\` folder; it only deletes tasks there.
- **Wi-Fi:** show the connection, nearby networks and saved networks, and connect to or disconnect from a saved network.
- **Bluetooth:** list paired devices, and turn the Bluetooth or Wi-Fi radio on or off.
- **Windows:** snap a window to a half or corner of the screen, or onto another monitor, and move or resize it.
- **Power:** sleep, hibernate, sign out, and shut down or restart after a delay; you can also cancel a pending shutdown.
- **Start at sign-in:** `windows.startup` with `enabled: true`.
- **Tray icon:** `JARVIS_TRAY=true` adds a notification-area icon with Open, Restart and Quit. `JARVIS_TRAY_OPEN` sets what Open opens.
- **Desktop notifications:** important Jarvis notifications (`DESKTOP_NOTIFICATIONS=high`) also show as Windows notifications. Use `all` for every notification, or `off`.
- **Shell:** shell commands can run in CMD or PowerShell 7 as well as Windows PowerShell.

`system.monitor.part` answers quick questions about the CPU, memory, GPU, disks, battery or network. Wake-on-LAN can save devices by name ("wake the gaming PC").

## Desktop automation requirements

Mouse/keyboard automation uses `@nut-tree-fork/nut-js`.

- Windows: supported through the native provider.
- Linux: X11/XWayland is required by the current nut.js stack; Wayland-native automation is not available through nut.js.
- macOS: Accessibility permission is required for input automation.
- Linux window focus/minimize/maximize/close additionally uses `wmctrl`.

Desktop input, window control, local shell and power operations are permission-gated and default to `ask`.

## Accounts, security and remote access

- **Accounts:** create the first account on the Jarvis computer with `POST /api/v1/auth/users` (it is an admin). From then on every request needs a token: `POST /api/v1/auth/login` gives a 15-minute access token and a refresh token; `POST /api/v1/auth/refresh` swaps the refresh token for new ones (each works once, and reusing an old one ends the session). Admins manage users and see all sessions; anyone can sign out their own. Five wrong passwords from one address block it for five minutes.
- **Network:** `JARVIS_NETWORK_MODE=lan` (default) refuses connections from outside the local network; `local` allows only this computer.
- **TLS:** set `TLS_CERT_FILE` and `TLS_KEY_FILE` for https and wss. Agents pin the certificate when they pair, so a self-signed one is safe.
- **Emergency stop:** say "Jarvis, emergency stop" or `POST /api/v1/security/emergency-stop`. Every tool is refused, pending approvals are dropped and playback stops until an admin calls `POST /api/v1/security/resume`.
- **Permission profiles:** `balanced`, `strict`, `relaxed` and `guest`, or save your own: `GET /api/v1/permissions/profiles`, `POST /api/v1/permissions/profiles/:name/apply`.
- **QR pairing:** `POST /api/v1/pairing/codes` makes a one-time code (10 minutes) with a QR code to scan.
- **Revoking:** `POST /api/v1/integrations/:id/revoke` deletes an integration's stored credentials.
- **Vault key:** `JARVIS_KEY_STORE=os` keeps the vault key in Windows DPAPI or the Linux Secret Service.
- **Remote agents** (`agents/node-agent`): screenshots, notifications, file transfer (`JARVIS_AGENT_SHARE`, `JARVIS_AGENT_INBOX`) and power actions (only with `JARVIS_AGENT_ALLOW_POWER=true`).

## Media servers, maps, devices and more

- **Jellyfin:** browse, play on a named TV, pause/resume/stop, continue watching, recently added, profiles and library status. Sign in with `POST /api/v1/media/jellyfin/sign-in`.
- **Plex:** find servers, pick a player, play/pause/resume/stop, On Deck, recently added. **Kodi:** remote buttons, volume, library search, open media, now playing. **DLNA/UPnP:** find TVs, speakers and media servers, browse, play a URL, pause, stop, volume, state.
- **SSH:** agent sign-in, host keys checked (remembered on first use, changes refused), live output, SFTP list/upload/download, `systemctl` control and logs.
- **Maps:** directions, travel time, distance and links to Google, OpenStreetMap or Apple Maps. Save home, work or college with `maps.location.save`.
- **Devices:** add devices by hand or from a scan, name them, give them rooms and icons; Jarvis checks every few minutes whether they are online. Routines and reminders can trigger on a device or Home Assistant entity changing, or on someone arriving or leaving ("remind me to take the bins out when I get home").
- **Voice notes:** "take a note that..." is saved at once, even when the AI is offline.
- **Documents:** build PDFs and Word documents with headings, tables and images; edit Word files; convert Markdown, HTML, Word and PDF; themed PowerPoint decks with charts and images; Excel tables; PDF summaries.
- **System health:** disk health, battery, services, history graphs (`GET /api/v1/monitor/graph.svg?metric=cpu`) and alerts.
- **Piper voices:** `voice.piper.voices` (UK English by default), `voice.piper.download`, `voice.piper.install`. The satellite can speak offline with `--local-tts` (`pip install piper-tts`).
- **Raspberry Pi / Linux:** `sudo scripts/linux/install-services.sh [--satellite]` starts Jarvis at boot with a systemd watchdog.

## Using the PC (computer use)

Like the computer-use modes of Claude and ChatGPT, Jarvis can see the screen and work the PC itself. Everything that clicks or types asks first (`computer.input`, `computer.keyboard`, `computer.control` are `ask`), and the emergency stop halts it between steps.

- `computer.screen.read`: the active window, its buttons and fields (Windows UI Automation) and all visible text (Windows' built-in OCR, so it works in any app, including games and Electron apps). Add a question and a vision model looks at the screenshot too.
- `computer.screen.click_text` ("click Save"), `computer.ui.press` (a button or field by name, or fill it in), `computer.click`, `computer.type_text`, `computer.press_keys` (hardware scan codes, so games see them).
- `computer.use {goal}`: "open Notepad and write my shopping list", "turn on Bluetooth in Settings". Jarvis looks, does one step, looks again, up to `maxSteps`. With a vision model (`ai.vision`) it also sees the screenshot; without one it works from the text and controls. It stops and hands over at sign-in, payment, purchase and delete confirmations, and never types passwords. Each step shows in the app as a pop-up.
- `computer.find_files` finds files anywhere by name through the Windows Search index; `computer.open` opens an app, file, folder or web address.

All of this runs through one PowerShell helper that stays open (no install needed); its first use takes a couple of seconds while it starts.

## Coding

Set `DEV_PROJECT_ROOTS` (for example `D:\DEV`) and Jarvis can work on the projects in it, and only there:

- `dev.projects`, `dev.tree`, `dev.read`, `dev.search` to find and read code.
- `dev.edit` changes a file (an exact replacement, or a whole new file), keeping a backup in `data/dev-backups` (asks first).
- `dev.run` builds, tests, lints, type-checks, installs or runs with the project's own tools: npm / pnpm / yarn, Flutter / Dart, .NET, Cargo, Go, Python (pytest, ruff), CMake, Make. Errors come back as file, line and message (TypeScript, C#, gcc / clang, Go, Rust, Dart, Python).
- `dev.fix` builds, reads the errors and the code around them, edits, and builds again, for up to 6 rounds until it passes ("fix the build in KitsuMonitor"). It fixes causes, not by deleting tests or turning checks off.

## Games (Star Citizen and more)

While a supported game is running and has the focus, say its commands and Jarvis presses the keys at once, without waiting for the AI: "request landing", "hail ATC", "landing gear", "flight ready", "quantum drive", "deploy countermeasures", "power to shields", "fps mode" when you get out of the seat. 187 Star Citizen commands come with Jarvis, from [CachePilot](https://github.com/cachenetworks/CachePilot) (MIT; see `games/star-citizen/LICENSE-CachePilot.txt`): ATC, flight, power, shields, weapons, targeting, mining, salvage, scanning, mobiGlas, on foot, EVA, ground vehicles, camera and checklists.

- **Your keybinds:** Jarvis reads your Star Citizen bindings (`user\client\0\Profiles\default\actionmaps.xml`, or an exported layout in `controls\mappings`, newest first, in LIVE, PTU or the other channels) and uses your keys for each action. `game.keymap` lists the files and picks one.
- **Profiles:** ship and fps (on foot) each have their own commands; say "ship mode" or "fps mode", or pick it on the **Games** page.
- **Safety:** keys only go to the game while it is the active window, with a 1.5 second cooldown. "Self destruct" asks you to read back a code first.
- **Your own commands:** "when I say open the doors press K" saves a command (`game.command.save`) to `data/games/<game>/commands/custom.json`.
- **Run as administrator:** Star Citizen ignores keys sent by programs that are not running as administrator, so start the Core from an administrator terminal to play.
- **Other games:** add a folder under `data/games` (or `GAMES_DIR`) with a `game.json` (`id`, `name`, `processes`, optional `profiles`, `profileLabels`, `hint` and `features`: `voice-commands`, `profiles`, `keymap`, `atc`) and `commands/*.json` in the same format as `games/star-citizen`.
- **Auto-detect:** the **Games** page follows the game that is running (checked every 10 seconds) and shows only what that game supports. Playing a game Jarvis has no commands for yet (anything run from a Steam, Epic, GOG, Riot, Ubisoft, EA, Xbox or Games folder) shows its name and hides all options. Pick a game at the top to look through its commands while it is not running; they work once it is.

## PC care: storage, cleanup and hardware

- `storage.drives` and `storage.scan` show how full each drive is and what fills it (biggest folders and files; reads sizes only), plus large system files such as the hibernation file and WSL / Docker disks, with advice.
- `storage.inspect` reads a file or folder before anything is suggested: what is in it, how old it is, whether it is a known cache, and whether it holds protected or sensitive files.
- `storage.cleanup.plan` lists junk (temp files, browser and app caches, crash dumps, thumbnails) and how much each frees. It removes nothing. Graphics shader caches, Spotify's cache, developer caches and old installers in Downloads are only included when you ask for them by name.
- `storage.cleanup.apply` cleans up a plan only when you ask (`storage.clean` is `ask`).
- **Programs, like CCleaner:** each installed program's own logs, crash reports and caches have a rule (Steam, Star Citizen and the RSI Launcher, Epic, Battle.net, EA, Ubisoft, GOG, VRChat logs, OBS, Discord, Slack, Teams, Zoom, VS Code, Unity, Java, NVIDIA / AMD driver installers). Only rules for programs on this PC show up. `old-logs` finds every program's logs over 30 days old, crash dumps and crash reports in AppData, ProgramData and Program Files; databases' own `.log` files (Chrome LevelDB, IndexedDB) are left alone. Opt-in: `app-steam-shaders`, `app-vrchat-cache`, `app-adobe-media-cache`.
- **Any drive:** `storage.drives` lists local, USB and mapped network drives. `storage.scan` works on `D:\`, a USB drive or `\\server\share`, and reports leftovers it sees on the way. `storage.cleanup.plan` with `roots: ["D:\\"]` (or **Find leftovers** on the PC Care page) lists that drive's crash dumps, old logs, temp files over 14 days old and chkdsk fragments.

**Windows itself is never read.** Scans, inspections and cleanup skip `C:\Windows`, `System Volume Information`, `$Recycle.Bin`, `Recovery`, `Boot`, `EFI`, the Windows upgrade folders and the Windows credential, key and certificate stores in AppData and ProgramData. Program Files, Program Files (x86), Users and ProgramData are scanned as normal. To clear Windows' own temp files and update downloads, use Windows' Disk Cleanup or Storage Sense; the cleanup plan says so.

What is never removed, wherever it is:

- documents, text and notes, spreadsheets, PDFs, pictures and videos, source code, config files, keys and certificates, password-manager and wallet files, databases and mail (`.txt`, `.md`, `.docx`, `.pdf`, `.xlsx`, `.csv`, `.json`, `.env`, `.pem`, `.key`, `.kdbx`, `.wallet`, `.sqlite`, `.pst` and more);
- anything in Documents, Desktop, Pictures, Videos, Music, OneDrive or Dropbox, `.ssh`, `.gnupg`, `.aws`, password-manager and crypto-wallet folders, game saves, Windows and Program Files, `.git`;
- files whose name suggests they matter (password, wallet, seed, backup, tax, invoice, passport...);
- files whose contents look like passwords, API keys, tokens, private keys, seed phrases, card numbers or bank details (files up to 2 MB are read to check);
- files changed since the plan was made, files in use, and files newer than the category's minimum age.

Each file is checked again just before it goes. Caches are deleted; your own files (old installers) go to the Recycle Bin. `storage.recycle_bin.empty` empties it, only when asked.

**Hardware** (from KitsuMonitor): `hardware.sensors` reads every temperature, fan, clock, load, voltage and power sensor from LibreHardwareMonitor's web server or KitsuMonitor's sensor bridge (`HARDWARE_SENSORS_URL`, default `http://127.0.0.1:8085/data.json`). `hardware.gpu` reads NVIDIA cards through nvidia-smi. `hardware.crashes` lists blue screens, unexpected restarts, app crashes, graphics driver resets, disk and WHEA hardware errors from the event logs, with crash dump files. All of it is on the **PC Care** page. Without either running, Jarvis reads the sensors itself through LibreHardwareMonitor's library: it uses KitsuMonitor's verified copy if there is one, or **Install sensor library** on the PC Care page downloads the official release, checked against GitHub's SHA-256 digest. CPU temperatures also need LibreHardwareMonitor's PawnIO driver (run LibreHardwareMonitor once as administrator).

## Email over IMAP and SMTP

Add any email account on **Email & Calendar → Email accounts**: Gmail, Yahoo, iCloud, Zoho, Fastmail, GMX, AOL and Proton Mail (through Proton Mail Bridge) have their servers filled in; **Custom server** takes any IMAP and SMTP server, and **SMTP only** a sending relay (Brevo, Mailgun, SendGrid, your own). Most providers want an app password rather than your normal one; the form says where to make it. Jarvis tests both connections when you save. Passwords are kept encrypted in the vault, only an admin can add accounts, and they are never given to the AI.

**Auto-fill, like Thunderbird:** type the address and the servers are filled in. Jarvis checks the built-in presets, then the provider's own autoconfig file (`autoconfig.<domain>`, `/.well-known/autoconfig`), Thunderbird's ISP database, the domain's MX record (Google Workspace, Microsoft 365, Zoho hosting...), DNS SRV records, and finally tries `imap.`, `mail.` and `smtp.` on the usual ports. Only the domain is sent; the address and password stay on this PC (`POST /api/v1/mail/autoconfig`).

Then ask: "any new emails?", "read the one from the bank", "reply saying I'll be there", "move it to Archive" (`mail.list`, `mail.read`, `mail.send`, `mail.update`, `mail.folders`). Sending asks first (`communication.send` is `ask`).

Outlook.com, Hotmail and Microsoft 365 no longer accept passwords for IMAP or SMTP; they need a Microsoft sign-in (OAuth), which comes with the Microsoft connection.

## Windows calendar

`wincal.events` reads every calendar the Windows Calendar app syncs (add Outlook.com, Microsoft 365, Google or iCloud accounts in Windows **Settings → Accounts → Email & accounts**), plus classic Outlook's calendar while Outlook is open. `wincal.create` adds events to a calendar called **Jarvis**, which Windows Calendar shows beside the others, and `wincal.delete` removes only events in that calendar. The next 7 days are on the Email & Calendar page.

## VRChat

Sign in on **Email & Calendar → VRChat** with your username or email and password (then the code from your authenticator app, your email or a recovery code), or with **Sign in with QR code**: scan it with your phone while signed in to vrchat.com and approve, as in VRCX. Your password goes only to VRChat and is not stored; the session is kept encrypted in the vault.

- `vrchat.events`: events from groups you follow, featured events, the whole calendar for a month, or a search ("what VRChat events are on tonight?").
- `vrchat.friends`: friends online now.
- Jarvis tells you `VRCHAT_EVENT_REMIND_MINUTES` (default 15) before an event of a group you follow starts.
- VRChat asks every app for contact details: set `VRCHAT_CONTACT` to an email or web address of yours. Requests are paced, and Jarvis pauses when VRChat asks it to slow down.

Built on the `vrchat` npm SDK, as KitsuNexus is.

## Desktop app (HUD)

`apps/jarvis_ui` is a Flutter app for Windows and Linux in an Iron Man-style HUD: arc reactor, live gauges, browser workspace, media, smart home, activity, and holographic pop-up windows for approvals, timers, alarms, reminders and alerts. Ctrl+Space opens the command console. The Core URL and token can be changed in Settings.

```bash
cd apps/jarvis_ui
flutter run -d windows          # or: flutter build windows
# another Core: --dart-define=JARVIS_BASE_URL=http://192.168.1.10:3000 --dart-define=JARVIS_API_TOKEN=...
```

## World View

`/world` (or **World View → Open 3D Globe** in the app) is a 3D globe: live flights (adsb.lol, OpenSky fallback, plus your own receiver via `ADSB_LOCAL_URL`), emergency squawks and military aircraft, satellites from CelesTrak with orbits and ISS passes, earthquakes, RainViewer radar with a timeline, hurricanes, NDBC ocean buoys, SPC storm reports for any past date, turbulence and icing PIREPs, amateur radio repeaters, airport ATC frequencies, live TV from iptv-org and, with `AISSTREAM_API_KEY`, ships. Base maps: dark, night lights, satellite and streets, with 3D terrain; FLIR, night vision, CRT and noir looks. Ask the planet questions in its chat box, or ask Jarvis ("show flights over London", "when can I see the ISS?"): the `world.*` tools move the globe. With an RTL-SDR or HackRF and `rtl_fm` / `rx_fm` installed, `world.atc.listen` plays an airport's tower frequency (asks first). Data sources need no keys except ships.
