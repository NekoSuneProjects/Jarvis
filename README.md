# NekoSune Jarvis

## Test on Windows x64

Open the **Windows Build** run for the pull request. Download and extract the **NekoSune-Jarvis-Windows-Setup** artifact, then run `NekoSune-Jarvis-Setup.exe`. Artifacts expire after one day. For a portable test, extract the entire portable archive and start `NekoSune Jarvis.exe` at its root.

The launcher starts the bundled core on `127.0.0.1:3000` and closes it when the window exits. Stop any development server using that port first. The default chat configuration expects Ollama with `qwen2.5:3b`. You can change providers in `core\.env` and restart Jarvis. Piper speech requires a Piper executable and voice model. Check `logs\core.log` if startup fails.

To build locally, install Node.js 22 x64, Flutter stable, Visual Studio with Desktop development with C++, and Inno Setup 6. From the repository root, run the following in PowerShell.

```powershell
.\packaging\windows\build.ps1
```

The script refreshes dependencies, compiles the core and UI, checks startup, and writes the installer and portable folder under `build-windows\<timestamp>\`. Keep the portable folder together. Once used, it can contain private settings and data.

## Overview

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

- **Topics:** `general`, `technology`, `gaming`, plus custom ones you save ("save a news topic for Formula 1").
- **Local news:** uses the weather home location.
- **Your sources:** favourite sources are shown first, and their feed joins the general headlines. Blocked sources are never shown.
- **Read aloud:** `news.read_aloud` reads headlines on the satellites.
- **Daily briefing:** `briefing.daily` gives today's weather, any weather alerts and the headlines you have not heard yet. Choose its topics with `news.briefing.topics`. To hear it every morning, make a routine on a schedule that runs `briefing.daily` with `readAloud: true`.

`NEWS_LOCALE` (such as `en-CA`) picks the country and language of Google News. By default it uses this computer's locale.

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
