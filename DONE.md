# NekoSune Jarvis — Done

Completed items moved out of `TODO.md`, kept under the same headings.

---

# Current Implementation Progress

Implemented in the repository so far:

- [x] TypeScript Jarvis Core
- [x] Environment configuration and validation
- [x] Ollama / OpenAI-compatible chat endpoint
- [x] Permission manager
- [x] Plugin registry and permission-aware tool router
- [x] SQLite persistence
- [x] WebSocket event stream
- [x] Local notes, lists, timers, alarms and reminders
- [x] Local scheduler for timer/alarm/reminder events
- [x] Integration manager and health/status reporting
- [x] Home Assistant REST integration
- [x] MQTT publish/subscribe integration
- [x] SearXNG web search integration
- [x] Open-Meteo current weather integration
- [x] Spotify search/basic playback controls
- [x] Sandboxed local text file tools
- [x] Docker list/log/start/stop/restart tools
- [x] Wake-on-LAN tool
- [x] Piper CPU TTS provider
- [x] GitHub Actions TypeScript CI
- [x] Cross-platform desktop URL/app launch tools
- [x] Clipboard and desktop screenshot tools
- [x] Playwright Chromium browser automation
- [x] Google Gmail/Calendar/Drive token-based REST tools
- [x] Discord bot-mode REST tools
- [x] GitHub PAT REST tools
- [x] Manual multi-action routine engine
- [x] Flutter cross-platform HUD client
- [x] Animated Jarvis orb and responsive dashboard
- [x] Flutter chat/API client and WebSocket event client
- [x] OpenAI-compatible native function/tool calling loop
- [x] Persistent conversation history
- [x] Explicit SQLite long-term memory tools
- [x] sherpa-onnx CPU wake-word + VAD + SenseVoice satellite
- [x] Secure device pairing and heartbeat registry
- [x] Zero-dependency Node remote agent
- [x] Remote agent command queue and result reporting
- [x] PDF/DOCX/XLSX/PPTX generation tools
- [x] Jellyfin/Plex/Kodi media tools
- [x] Internet radio search tools
- [x] Local music scanning and metadata search
- [x] Event/time/MQTT/voice/webhook routine triggers
- [x] Persistent notification center and notification tools
- [x] Home Assistant AI tool integration
- [x] MQTT AI publish/subscribe tools
- [x] Calculator/unit conversion/time utilities
- [x] Place geocoding and weather-by-place
- [x] No-key YouTube search through SearXNG
- [x] Flutter persistent conversations, devices and notification panels
- [x] SSH saved-host command integration
- [x] Docker images/stats/inspect and Compose controls
- [x] Cross-platform systeminformation monitoring suite
- [x] Playwright tabs/forms/uploads/download capture
- [x] Permission-gated mouse/keyboard/window automation
- [x] Protected local shell, process kill and system power controls
- [x] Recursive workspace file search/copy/move/delete
- [x] RRULE recurring alarms/reminders and timer pause/resume/add/cancel
- [x] Edge TTS online no-key fallback beside Piper
- [x] mDNS/Bonjour + SSDP/UPnP discovery and Jarvis LAN advertisement
- [x] Native desktop notification delivery with persistent fallback
- [x] Optional bearer-token Core API protection for LAN clients
- [x] Flutter REST/WebSocket API-token support
- [x] Approval-gated local shell and process termination
- [x] AI model discovery and embeddings APIs
- [x] Expanded Spotify queue/library/device/playlist controls
- [x] Expanded Gmail/Calendar/Drive management tools
- [x] AES-256-GCM encrypted local secret vault
- [x] Persistent plugin enable/disable with execution enforcement
- [x] Searchable sensitive-action audit log API
- [x] Android ADB device/app/input/screenshot tools
- [x] Direct LAN Hue/Shelly/Tasmota integrations
- [x] Workspace-safe multimodal vision endpoint
- [x] Safe-method HTTP retry/rate-limit handling
- [x] News/image/video/site/date-filtered SearXNG search tools
- [x] PDF/DOCX reading and search tools
- [x] XLSX reading and cell/formula editing
- [x] PPTX text extraction
- [x] Approval flow for "ask" permissions (allow once / always allow / deny) in Core and Flutter
- [x] Permission decisions saved across restarts
- [x] Core test suite (`npm test`)
- [x] Voice satellite API-token support

> Checked items below mean the implementation exists in code. Items may still need UI, platform testing, OAuth setup, richer error handling, or end-to-end tests before the overall integration is considered production-ready.

---

# Core Integration Framework

- [x] Create shared integration interface
- [x] Add integration enable/disable toggle
- [x] Add per-integration permissions
- [x] Add OAuth token storage foundation
- [x] Add API key storage foundation
- [x] Add encrypted secrets storage
- [x] Add refresh-token support (untested against real providers)
- [x] Add integration health checks
- [x] Add rate-limit handling foundation
- [x] Add retry handling
- [x] Add timeout handling
- [x] Add audit logs for sensitive actions
- [x] Add integration versioning
- [x] Use the encrypted secret vault for integration credentials (`.env` is the fallback)
- [x] Add parameter schemas to every AI tool
- [x] Offer the AI only relevant, configured tools per message
- [x] Add WebSocket event support
- [x] Create plugin manifest format
- [x] Add per-device permissions
- [x] Add connection status UI
- [x] Add reconnect support
- [x] Add integration logs
- [x] Add integration capability discovery
- [x] Add plugin dependency system
- [x] Add plugin update system
- [x] Add integration test framework
- [x] Move SSH, Shelly and Tasmota passwords into the vault
- [x] Run approval requests for routine actions
- [x] Add mock integration mode for development
- [x] Add offline fallback support where possible
- [x] Add webhook event support
- [x] Add scheduled polling support
- [x] Add background event queue
- [x] Add integration error notifications

---

# AI Providers

## Ollama

- [x] Add Ollama-compatible endpoint setting
- [x] Add custom base URL
- [x] Add model selection
- [x] Add model auto-discovery
- [x] Add chat completion support
- [x] Add tool calling support
- [x] Add vision model support
- [x] Add embeddings support
- [x] Add connection test
- [x] Add timeout / reconnect handling
- [x] Add temperature setting
- [x] Add system prompt setting
- [x] Add streaming responses
- [x] Add per-model settings
- [x] Add context length setting

## OpenAI-Compatible APIs

- [x] Add generic OpenAI-compatible provider
- [x] Add endpoint setting
- [x] Add API key setting
- [x] Add model selection foundation
- [x] Add tool calls
- [x] Add vision
- [x] Add streaming
- [x] Add embeddings
- [x] Add provider presets
- [x] Add connection test

## Future AI Providers

- [x] Anthropic-compatible provider
- [x] Gemini provider (through Google's OpenAI-compatible endpoint)
- [x] Groq provider
- [x] OpenRouter provider
- [x] Local llama.cpp provider
- [x] LM Studio provider
- [x] Custom HTTP AI provider
- [x] Multi-provider fallback routing

---

# Voice Integrations

## Piper

- [x] Add Piper TTS provider
- [x] Add speed control
- [x] Add pitch control where supported
- [x] Add local voice model selection
- [x] Add UK English voices

## Edge TTS

- [x] Add Edge TTS provider
- [x] Add voice list
- [x] Add locale selection foundation
- [x] Add online/offline detection
- [x] Add voice preview (`GET /api/v1/voice/preview`)
- [x] Add speed control
- [x] Add pitch control
- [x] Add fallback voice if service fails (`EDGE_TTS_FALLBACK_VOICE`, then the next provider in `TTS_ORDER`)

## Custom TTS API

- [x] Add custom TTS endpoint
- [x] Add authentication support
- [x] Add voice parameter mapping
- [x] Add audio format setting
- [x] Add streamed audio response (streamed to disk as it arrives)
- [x] Add connection test

## sherpa-onnx

- [x] Add wake word detection (any English phrase, `--wake-word`)
- [x] Add VAD
- [x] Add STT (SenseVoice or Whisper tiny)
- [x] Add model download manager (`--download-models`)
- [x] Add model selection (`--asr`)
- [x] Add CPU-only mode (default; `--provider` for GPUs)
- [x] Add TTS (satellite offline voice; Piper voices spoken with piper-tts, as sherpa-onnx 2 dropped its phonemizer)

---

# Search / Web Integrations

## SearXNG

- [x] Add SearXNG endpoint
- [x] Add search query tool
- [x] Add categories
- [x] Add safe-search setting
- [x] Add result count setting
- [x] Add language setting
- [x] Add timeout handling
- [x] Add fallback search provider (DuckDuckGo, `SEARCH_FALLBACK=duckduckgo`)

## General Web Search

- [x] Add news search
- [x] Add image search
- [x] Add video search
- [x] Add site-specific search
- [x] Add date-filtered search
- [x] Add pluggable search provider interface
- [x] Add source citations
- [x] Add search result summarisation

## Playwright

- [x] Add browser launch
- [x] Add Chromium support
- [x] Add open URL
- [x] Add webpage reading
- [x] Add click
- [x] Add typing
- [x] Add form filling
- [x] Add tab control
- [x] Add downloads
- [x] Add uploads
- [x] Add page screenshots
- [x] Add browser action confirmation for sensitive actions
- [x] Add Firefox support
- [x] Add persistent profiles
- [x] Add cookie storage
- [x] Add login session support
- [x] Add safe autofill permissions
- [x] Add anti-loop protection

---

# Google Integrations

## Gmail

- [x] Add Google OAuth (untested, see "Last" stage)
- [x] Add Gmail connection
- [x] Read inbox foundation
- [x] Search email
- [x] Read email thread
- [x] Draft email
- [x] Reply to email foundation
- [x] Send email
- [x] Mark read/unread
- [x] Archive email
- [x] Delete email
- [x] Apply labels
- [x] Create labels
- [x] Approval before sending

## Google Calendar

- [x] Read calendars
- [x] List events
- [x] Read event details
- [x] Create event
- [x] Update event
- [x] Delete event
- [x] Find free time
- [x] Multiple calendar support

## Google Drive

- [x] Browse files
- [x] Search files
- [x] Download files
- [x] Upload files
- [x] Create folders
- [x] Move files
- [x] Rename files
- [x] Delete files

---

# Spotify

- [x] Add Spotify OAuth (untested, see "Last" stage)
- [x] Read current playback
- [x] Play
- [x] Pause
- [x] Resume
- [x] Next track
- [x] Previous track
- [x] Seek
- [x] Volume control
- [x] Search tracks
- [x] Search artists
- [x] Search albums
- [x] Search playlists
- [x] Play playlist
- [x] Queue track
- [x] Read queue
- [x] Read liked songs
- [x] Like track
- [x] Unlike track
- [x] Create playlist
- [x] Add track to playlist
- [x] Remove track from playlist
- [x] Select playback device
- [x] Transfer playback
- [x] Read recently played
- [x] Read user library foundation

---

# YouTube

- [x] Pause
- [x] Resume
- [x] Volume

---

# YouTube Music

- [x] Search artists
- [x] Search albums

---

# Jellyfin

- [x] Add Jellyfin server URL
- [x] Add API token
- [x] Search movies
- [x] Search shows
- [x] Search music
- [x] Stop playback
- [x] Server health check foundation
- [x] Add username/password pairing
- [x] Browse media
- [x] Play media
- [x] Pause
- [x] Resume
- [x] Select playback device
- [x] Continue watching
- [x] Recently added
- [x] User profiles
- [x] Library status

---

# Plex

- [x] Plex authentication
- [x] Browse libraries
- [x] Search media
- [x] Discover Plex servers
- [x] Play media
- [x] Pause
- [x] Resume
- [x] Stop
- [x] Choose player
- [x] Continue watching
- [x] Recently added

---

# Kodi

- [x] Add Kodi JSON-RPC endpoint
- [x] Authentication
- [x] Device discovery foundation
- [x] Play
- [x] Pause
- [x] Resume
- [x] Stop
- [x] Navigation controls
- [x] Volume
- [x] Search library
- [x] Open media
- [x] Read now playing

---

# Chromecast / Google Cast

- [x] Device discovery foundation

---

# Internet Radio

- [x] Search stations
- [x] Station metadata
- [x] Save favourites
- [x] Play stream URL
- [x] Current track metadata
- [x] Country filtering
- [x] Genre filtering
- [x] Custom stream URL support

---

# Local Music

- [x] Scan local music folders
- [x] Read metadata
- [x] Search tracks
- [x] Album art
- [x] Search artists
- [x] Search albums
- [x] Create local playlists
- [x] Shuffle
- [x] Repeat
- [x] Queue
- [x] Multi-room playback

---

# Discord

- [x] Read current user
- [x] Read server list
- [x] Read channels
- [x] Read recent messages
- [x] Send message
- [x] Approval before sending
- [x] Bot-token mode
- [x] Search messages
- [x] Reply to message
- [x] Read DMs
- [x] Send DM
- [x] Read mentions
- [x] Notification summary
- [x] Voice-channel presence where supported

---

# GitHub

- [x] GitHub OAuth / PAT support
- [x] List repositories
- [x] Read repository
- [x] Read issues
- [x] Create issue
- [x] Read pull requests
- [x] Read Actions runs
- [x] Permission confirmations for write actions
- [x] Search repositories
- [x] Clone repository
- [x] Pull repository
- [x] Update issue
- [x] Comment on issue
- [x] Create pull request
- [x] Review pull request
- [x] Read build logs
- [x] Re-run workflow
- [x] Read releases
- [x] Create release
- [x] Read branches
- [x] Create branch
- [x] Commit files
- [x] Push changes

---

# Home Assistant

- [x] Add Home Assistant URL
- [x] Add long-lived access token
- [x] Read entities
- [x] Turn entity on/off
- [x] Trigger service calls
- [x] Connection test
- [x] Read devices
- [x] Read areas
- [x] Set brightness
- [x] Set colour
- [x] Set temperature
- [x] Read sensors
- [x] Run scripts
- [x] Run scenes
- [x] Run automations
- [x] Read automation state
- [x] Presence integration
- [x] Alarm panel support
- [x] Media player support

---

# MQTT

- [x] Add MQTT broker settings
- [x] Username/password
- [x] Subscribe topics
- [x] Publish topics
- [x] Retained messages
- [x] QoS support
- [x] Trigger Jarvis routine from MQTT
- [x] MQTT permissions
- [x] TLS (custom CA, client certificates)
- [x] Home Assistant MQTT discovery (Jarvis appears as a device)
- [x] Publish Jarvis state to MQTT (retained status with a last will)
- [x] Publish voice assistant events

---

# Matter

- [x] Windows support

---

# Zigbee

- [x] Battery information

---

# Philips Hue

- [x] Brightness

---

# Tasmota

- [x] Power control

---

# Shelly

- [x] Shelly foundation discovery

---

# Smart TVs

## Android TV / Google TV

- [x] ADB support
- [x] Open app
- [x] Input navigation
- [x] Text input
- [x] Read current app

---

# Windows Integration

- [x] Application launcher
- [x] Process manager
- [x] Mouse control
- [x] Keyboard control
- [x] Clipboard
- [x] Screenshots
- [x] Window manager
- [x] Audio volume
- [x] Per-app audio control
- [x] PowerShell
- [x] CMD
- [x] Services
- [x] Task Scheduler
- [x] Notifications
- [x] Battery
- [x] CPU
- [x] RAM
- [x] GPU
- [x] Disk
- [x] Network
- [x] Wi-Fi
- [x] Bluetooth
- [x] Shutdown
- [x] Restart
- [x] Sleep
- [x] Lock
- [x] Wake-on-LAN sender
- [x] Windows startup support
- [x] Tray integration

---

# Raspberry Pi

- [x] Wake word
- [x] Local STT
- [x] Local TTS foundation
- [x] Remote AI fallback
- [x] Headless mode
- [x] Auto-start service
- [x] Watchdog

---

# macOS

- [x] Flutter macOS project scaffold

---

# Android

- [x] Flutter Android app scaffold
- [x] Assistant chat
- [x] Device status foundation

---

# Docker

- [x] List containers
- [x] Read container status
- [x] Start container
- [x] Stop container
- [x] Restart container
- [x] Read logs
- [x] Inspect container
- [x] Read stats
- [x] List images
- [x] Pull image
- [x] Docker Compose support
- [x] Start stack
- [x] Stop stack
- [x] Restart stack
- [x] Update stack foundation
- [x] Confirmation for destructive commands
- [x] Remove container
- [x] Remove image
- [x] List Compose stacks
- [x] Remote Docker support

---

# SSH

- [x] SSH connection manager
- [x] Password auth
- [x] SSH key auth
- [x] Saved hosts
- [x] Run command
- [x] Permission prompts
- [x] Agent support
- [x] Host key verification
- [x] Stream output
- [x] Upload file
- [x] Download file
- [x] SFTP browser
- [x] Remote service control
- [x] Remote logs
- [x] Secure credential storage

---

# Remote Jarvis Agents

- [x] Agent pairing
- [x] Device identity
- [x] Windows agent foundation
- [x] Linux agent foundation
- [x] Raspberry Pi agent foundation
- [x] macOS agent foundation
- [x] Heartbeat
- [x] Device online/offline state foundation
- [x] Remote commands
- [x] Remote system stats
- [x] Remote app launching
- [x] Device revoke
- [x] Audit log
- [x] TLS (with certificate pinning)
- [x] Mutual authentication (device token plus pinned core certificate)
- [x] Remote screenshots
- [x] Remote notifications
- [x] Remote file transfer
- [x] Remote power actions
- [x] Per-device permissions

---

# Notifications

- [x] Smart-home notifications foundation
- [x] Jarvis notification summary foundation
- [x] Priority filtering
- [x] Quiet hours
- [x] Read aloud option

---

# Weather

- [x] Weather provider interface
- [x] Current conditions
- [x] Temperature
- [x] Feels-like temperature
- [x] Hourly forecast
- [x] Daily forecast
- [x] Rain probability
- [x] Wind
- [x] Sunrise
- [x] Sunset
- [x] Weather alerts
- [x] Multiple saved locations
- [x] Home location setting
- [x] Unit preference

---

# News

- [x] General news search
- [x] Technology news
- [x] Gaming news
- [x] Local news
- [x] Custom topics
- [x] Daily briefing
- [x] Source citations
- [x] Avoid duplicate stories
- [x] Read-aloud mode
- [x] User-defined blocked sources
- [x] User-defined favourite sources

---

# Maps / Directions

- [x] Search places
- [x] Location provider interface
- [x] Get directions
- [x] Travel time
- [x] Distance
- [x] Saved locations
- [x] Home
- [x] Work / college custom location
- [x] Open route externally

---

# Alarms

- [x] One-time alarms
- [x] TTS alarm
- [x] Local alarm database
- [x] Recurring alarms
- [x] Weekday alarms
- [x] Named alarms
- [x] Snooze
- [x] Dismiss (Core side; satellites do not stop ringing on `alarm.dismissed` yet)
- [x] Offline operation
- [x] Custom alarm sounds (played by satellites from their sounds folder)

---

# Timers

- [x] Multiple timers
- [x] Named timers
- [x] Pause timer
- [x] Resume timer
- [x] Cancel timer
- [x] Timer notifications
- [x] Timer TTS
- [x] Add time
- [x] Remove time
- [x] Offline operation

---

# Reminders

- [x] Time reminder
- [x] Date reminder
- [x] Recurring reminder
- [x] Read reminder aloud
- [x] Reminder priority
- [x] Snooze
- [x] Complete
- [x] Device-state reminder
- [x] Presence reminder

---

# Notes

- [x] Create note
- [x] Delete note
- [x] Edit note
- [x] Search notes
- [x] Tag notes
- [x] Pin notes
- [x] Markdown support (bodies kept as Markdown)
- [x] Export notes (Markdown)
- [x] Voice-created notes

---

# Lists

- [x] Shopping list
- [x] Todo list
- [x] Custom lists
- [x] Add item
- [x] Check item
- [x] Clear checked
- [x] Remove item
- [x] Read list aloud
- [x] Share list (plain text or Markdown)

---

# Routines

- [x] Routine editor
- [x] Voice trigger
- [x] Time trigger
- [x] Webhook trigger
- [x] MQTT trigger
- [x] Multiple actions
- [x] Delays
- [x] Conditions
- [x] Enable / disable
- [x] Manual run
- [x] Branching
- [x] Routine logs
- [x] Import / export routines
- [x] Device trigger
- [x] Presence trigger

---

# IF / THEN Automation Engine

- [x] Trigger system
- [x] Condition system
- [x] Action system
- [x] Webhooks
- [x] Loop prevention
- [x] AND conditions
- [x] OR conditions
- [x] NOT conditions
- [x] Time windows
- [x] Device state
- [x] Network state
- [x] Presence (Home Assistant person entities)
- [x] Weather (through a tool condition)
- [x] MQTT
- [x] System state (through a tool condition)
- [x] AI condition
- [x] Cooldown

---

# Announcements

- [x] Announce to one room
- [x] Announce everywhere
- [x] TTS announcements
- [x] Chime sound
- [x] Routine announcement

---

# Device Discovery

- [x] Hue foundation bridge discovery
- [x] Shelly foundation discovery
- [x] mDNS
- [x] SSDP
- [x] UPnP
- [x] DLNA discovery
- [x] Manual device add
- [x] Device naming
- [x] Room assignment
- [x] Device icons
- [x] Device online/offline state
- [x] Jarvis agent discovery

---

# Wake-on-LAN

- [x] Add device MAC address
- [x] Add broadcast address
- [x] Send magic packet
- [x] Device online detection

---

# File Integrations

## PDF

- [x] Create PDF
- [x] Read PDF
- [x] Search PDF
- [x] Summarise PDF
- [x] Add images
- [x] Add tables
- [x] Export PDF

## DOCX

- [x] Create DOCX
- [x] Read DOCX
- [x] Search DOCX
- [x] Edit DOCX
- [x] Add headings
- [x] Add tables
- [x] Add images

## XLSX

- [x] Create XLSX
- [x] Read XLSX
- [x] Edit cells
- [x] Formulas
- [x] Multiple sheets foundation
- [x] Tables

## PPTX

- [x] Create PPTX
- [x] Read PPTX
- [x] Edit PPTX (replace text on slides and notes)
- [x] Add images
- [x] Add charts
- [x] Apply themes

## General Files

- [x] TXT
- [x] JSON
- [x] File search
- [x] CSV
- [x] HTML (read as text)
- [x] ZIP
- [x] Folder search
- [x] Rename
- [x] Move
- [x] Copy
- [x] Delete with confirmation
- [x] File watcher
- [x] Markdown

---

# System Monitoring

- [x] CPU usage
- [x] CPU temperature
- [x] RAM usage
- [x] GPU usage
- [x] GPU VRAM
- [x] GPU temperature
- [x] Disk usage
- [x] Network upload
- [x] Network download
- [x] Wi-Fi information
- [x] Running processes
- [x] Uptime
- [x] Disk health
- [x] Battery
- [x] Running services
- [x] Docker stats
- [x] Alerts
- [x] History graphs

---

# DLNA / UPnP

- [x] Discover DLNA devices
- [x] Discover media renderers
- [x] Discover media servers
- [x] Browse media
- [x] Play media
- [x] Pause
- [x] Stop
- [x] Volume
- [x] Read playback state

---

# Authentication / Security

- [x] TLS (TLS_CERT_FILE / TLS_KEY_FILE; not yet tried with a real certificate)
- [x] Secure WebSocket (wss when TLS is on)
- [x] OS keychain support (Windows DPAPI, Linux Secret Service)
- [x] Local user accounts
- [x] Device pairing code
- [x] QR pairing
- [x] Refresh tokens
- [x] Session expiry
- [x] Device revoke
- [x] Integration revoke
- [x] Secret encryption
- [x] Audit logs
- [x] Emergency disable
- [x] Local-only mode
- [x] LAN-only remote control
- [x] Permission profiles

---

# Recommended Integration Order

## Stage 5

- [x] Tasmota foundation

---

# Desktop HUD, World View and AI switching

## Desktop app

- [x] Iron Man-style HUD theme, arc reactor and holographic pop-up windows
- [x] Home dashboard: AI providers, live system monitor, browser workspace, quick apps, media, smart home, activity, notifications
- [x] Pages for every area, with the Core URL and token editable at runtime
- [x] Windows and Linux builds

## World View

- [x] 3D globe with terrain, base maps and display looks
- [x] ADS-B flights, emergencies, military, aircraft search and cockpit view
- [x] Local ADS-B receiver support
- [x] Satellites, orbits and ISS pass predictions
- [x] Earthquakes, weather radar timeline and hurricanes
- [x] NDBC ocean stations
- [x] Amateur radio repeaters
- [x] Historic storm reports (SPC)
- [x] Airport ATC frequencies and SDR listening (RTL-SDR, HackRF)
- [x] Live TV channels
- [x] Turbulence and icing PIREPs
- [x] Ships (AIS, with a key)
- [x] Voice and chat control of the globe

## AI providers

- [x] Saved provider profiles with keys in the vault
- [x] Switch provider while running, kept across restarts
- [x] Test a provider and list its models before saving
- [x] AI Providers page and switching from the Home panel

## Voice

- [x] The Core runs the voice satellite on its own computer, so "Hey Jarvis" works out of the box
- [x] Automatic Python environment, requirements and model setup
- [x] Satellite status and start / stop / restart in the app

## Browser and media

- [x] Built-in browser in the desktop app (WebView2), driven by Jarvis over CDP
- [x] Browser pops up only when Jarvis browses or searches; no Chrome window
- [x] `browser.search` and search results shown for web searches
- [x] Music playing in any app (Spotify, browsers, VLC...) with artwork and controls
- [x] Spotify fallback when it publishes no media session
- [x] Upcoming timers, alarms and reminders on the Home screen
- [x] Search results read back from the browser (title, address, snippet) and `browser.read_result`
- [x] Jarvis's answer pops up over the open browser

## Computer use

- [x] Screen reading with Windows OCR and UI Automation, plus vision when available
- [x] Click text, press controls, type and hardware keys
- [x] `computer.use`: step-by-step goals with safety stops and emergency stop
- [x] File search through the Windows Search index

## Coding

- [x] Project discovery, tree, read, search and backed-up edits inside `DEV_PROJECT_ROOTS`
- [x] Build, test, lint and run for Node, Flutter, .NET, Rust, Go, Python, CMake and Make
- [x] Compiler errors parsed to file and line; `dev.fix` fixes builds in rounds

## Games

- [x] Star Citizen voice commands from CachePilot (187 commands, ATC and more)
- [x] The player's own Star Citizen keybinds read from actionmaps.xml
- [x] Ship and on-foot profiles, confirm codes, custom commands, focus check
- [x] Voice fast path without the AI, and a Games page

## PC care

- [x] Drive usage, biggest folders and files, big system files with advice
- [x] Junk cleanup plans with protected types, places and secret scanning; apply only when asked
- [x] Hardware sensors (LibreHardwareMonitor / KitsuMonitor bridge), NVIDIA GPU, crash history
- [x] PC Care page
- [x] Windows system folders and credential stores are never scanned, read or cleaned
- [x] CCleaner-style per-program rules (game launchers, Star Citizen, VRChat, OBS, chat apps, VS Code, driver installers) and old logs / crash reports of all programs
- [x] Leftover finder for any drive: D:, USB, mapped network drives and \\\\server\\share; scans report leftovers seen

## Voice fixes

- [x] Microphone picker for "Hey Jarvis", remembered by name, with a live level meter
- [x] Piper and Edge TTS work out of the box from the voice satellite's environment
- [x] Speak button on the Voice page plays through the announce route (no more "Speech failed")
- [x] Wake word keeps listening while Jarvis thinks; saying "Hey Jarvis" again cancels the wait, and slow AI answers get "Still thinking" and a spoken timeout

## Accounts

- [x] Thunderbird-style mail auto-fill (presets, provider autoconfig, ISPDB, MX, SRV, server guessing)

- [x] Email over IMAP / SMTP: presets for Gmail, Yahoo, iCloud, Zoho, Fastmail, GMX, AOL, Proton Bridge, custom servers and SMTP relays
- [x] Windows calendar: read every synced calendar and Outlook, add and remove events in a Jarvis calendar
- [x] VRChat: password with 2FA or QR code sign-in, events, friends online, event reminders

## Voice, AI, games, Spotify and sensors (December 2026)

- [x] Spoken replies made for listening (no markdown or links, long lists cut down), so long answers are still spoken
- [x] Microphone stays open after any question Jarvis asks; follow-ups use the last two hours of talk and the last web search
- [x] Searches and news run straight away instead of asking for a topic
- [x] "Still thinking" keeps the thinking animation
- [x] Per-profile AI time limit and a backup AI for when the active one fails or is too slow
- [x] Games page follows the running game, shows only its features, and recognises unsupported games; game.json describes each game
- [x] Jarvis for Spotify: Spicetify extension (song requests, queue, controls) with one-click install, pairing, and a GitHub Actions build and release
- [x] Hardware sensors without LibreHardwareMonitor running: built-in reader of its verified library, with a verified installer
- [x] News page with regions, topics and search; news questions are answered from real fetched stories (no invented links), with follow-ups and "read them"
- [x] Spicetify search fixed for current Spotify (GraphQL search instead of the refused Web API, library for own playlists); renamed "Spicetify integration" with a ban-risk warning and installer link; the official one is "Spotify (official API)"; error pop-ups show the real reason
- [x] Speech recognition: Parakeet TDT 0.6B v2 (new default, far better with names) plus Whisper tiny, base, small, medium, large v2, large v3 and turbo, chosen on the Voice page
- [x] "Play X", "queue X" and "play it now" go straight to Spotify, so the reply is what really played; says when Spotify is not connected
- [x] Windows release 2.0.0: GitHub Actions builds the Core and the Jarvis UI into a Setup EXE and a portable ZIP, smoke-tests them, and publishes a GitHub Release on a v* tag
- [x] Linux build: the release workflow also builds a Linux x64 tar.gz (Core, Node, Jarvis UI, launcher and menu installer), smoke-tested on a virtual display
- [x] Jarvis icon on the app, the launcher, the installer, the tray and the Linux window and menu
- [x] Windows and Linux builds also run on pushes to main and feature branches; only a v* tag publishes
- [x] Boot intro with progress until the Core answers, which can be skipped
- [x] Update check: GitHub releases are checked at start and every 6 hours, with an update button, a dialog and a download link
- [x] Start-up greeting spoken over your own intro music, which fades in at background level and fades out after the greeting (Settings → Sounds)
- [x] Original interface sound effects (boot, chimes, pop-ups, listening, clicks), with volume, an off switch and your own replacements
- [x] First-run setup after the boot intro: your name, region (news, units) and home town (weather)
- [x] "Welcome home, NAME" start-up line (editable), and a once-a-day morning briefing with headlines, weather and the time, spoken over the intro music
- [x] Fixed: the start-up greeting stopping halfway (the music now waits for the whole greeting before fading)
- [x] Installed copies keep settings and data in %APPDATA%\NekoSune Jarvis (Linux: ~/.local/share/nekosune-jarvis); the portable ZIP keeps them in its own folder
- [x] Installer and uninstaller in the Jarvis look; uninstall keeps your data unless you choose to remove it
- [x] Faster start: heavy libraries load on first use (Core ready in about 2 s instead of 11); the window opens at once
- [x] Spoken welcome kept after the first start, so the voice comes in with the music; greetings mention new versions
- [x] Tray mode: closing the window keeps the Core running; Quit closes both; a second launch shows the window
- [x] Fixed: the UI crashed on close (0xC000041D) and the launcher showed "Check port 3000"
- [x] Installer removes the old version first and keeps AppData; Piper and a voice download on first start; intro music from a Nextcloud or other link
