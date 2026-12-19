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
- [x] Gemini provider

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
- [x] Add voice preview
- [x] Add speed control
- [x] Add pitch control
- [x] Add fallback voice if service fails

---

## sherpa-onnx

- [x] Add wake word detection
- [x] Add VAD
- [x] Add STT
- [x] Add CPU-only mode

## Custom TTS API

- [x] Add custom TTS endpoint
- [x] Add authentication support
- [x] Add voice parameter mapping
- [x] Add audio format setting
- [x] Add streamed audio response
- [x] Add connection test

# Search / Web Integrations

## SearXNG

- [x] Add SearXNG endpoint
- [x] Add search query tool
- [x] Add categories
- [x] Add safe-search setting
- [x] Add result count setting
- [x] Add language setting
- [x] Add timeout handling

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
- [x] RSVP to event
- [x] Read upcoming schedule
- [x] Reminder integration
- [x] Timezone support
- [x] Recurring event support

## Google Drive

- [x] Browse files
- [x] Search files
- [x] Download files
- [x] Upload files
- [x] Create folders
- [x] Move files
- [x] Rename files
- [x] Delete files
- [x] Read Google Docs
- [x] Read Sheets
- [x] Read Slides
- [x] Share files
- [x] Create Google Docs
- [x] Create Sheets
- [x] Create Slides
- [x] Edit Docs
- [x] Edit Sheets
- [x] Edit Slides
- [x] Read comments
- [x] Reply to comments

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
- [x] Play album
- [x] Play artist

---

# YouTube

- [x] Pause
- [x] Resume
- [x] Volume
- [x] Search YouTube
- [x] Queue videos
- [x] Read video metadata
- [x] Read channel metadata
- [x] Read playlists
- [x] Open videos externally

---

# YouTube Music

- [x] Search artists
- [x] Search albums
- [x] Search songs
- [x] Search playlists
- [x] Start playback
- [x] Queue songs
- [x] Read current track
- [x] Playlist support

---

# Jellyfin

- [x] Add Jellyfin server URL
- [x] Add API token
- [x] Search movies
- [x] Search shows
- [x] Search music
- [x] Stop playback
- [x] Server health check foundation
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
- [x] Plex account support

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
- [x] Dashboard device grouping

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
- [x] TLS
- [x] Topic browser
- [x] Device auto-discovery
- [x] Home Assistant MQTT discovery
- [x] Publish Jarvis state to MQTT
- [x] Publish voice assistant events

---

# Matter

- [x] Windows support

---

# Zigbee

- [x] Battery information
- [x] Integrate through Home Assistant first
- [x] Zigbee2MQTT support
- [x] Device discovery via MQTT
- [x] Read device state
- [x] Control devices
- [x] Sensor readings
- [x] Light control
- [x] Button events

---

# Philips Hue

- [x] Brightness
- [x] Bridge discovery
- [x] Bridge pairing
- [x] List rooms
- [x] List lights
- [x] Turn lights on/off
- [x] Colour
- [x] Colour temperature
- [x] Scenes
- [x] Groups
- [x] Entertainment zones
- [x] Local LAN control

---

# Tasmota

- [x] Power control
- [x] HTTP control
- [x] MQTT control
- [x] Device discovery
- [x] Sensor values
- [x] Energy values
- [x] Device information
- [x] Rules support
- [x] Local-only support

---

# Shelly

- [x] Shelly foundation discovery
- [x] Gen1 support
- [x] Gen2+ RPC support
- [x] Switch control
- [x] Relay control
- [x] Sensor reading
- [x] Energy monitoring
- [x] Device information
- [x] Local network control

---

# Smart TVs

## Android TV / Google TV

- [x] ADB support
- [x] Open app
- [x] Input navigation
- [x] Text input
- [x] Read current app
- [x] Device discovery
- [x] Pairing
- [x] Media controls
- [x] Volume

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

---

# macOS

- [x] Flutter macOS project scaffold
- [x] Application launcher
- [x] Keyboard control
- [x] Mouse control
- [x] Screenshots
- [x] Clipboard
- [x] AppleScript support
- [x] Shell support
- [x] Notifications
- [x] Audio control
- [x] CPU / RAM / disk
- [x] Battery
- [x] Network
- [x] Shutdown / restart / sleep

---

# Android

- [x] Flutter Android app scaffold
- [x] Assistant chat
- [x] Device status foundation
- [x] Microphone permission
- [x] Notifications permission
- [x] Wake-word foreground service
- [x] Battery status
- [x] Network status
- [x] Notification reading
- [x] Media remote
- [x] Presence detection
- [x] Background service
- [x] Bluetooth device support
- [x] Local alarms
- [x] Local timers
- [x] Deep links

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
- [x] Upload file
- [x] Download file
- [x] SFTP browser
- [x] Remote service control
- [x] Remote logs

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
- [x] TLS
- [x] Remote screenshots
- [x] Remote notifications
- [x] Remote file transfer
- [x] Remote power actions
- [x] Per-device permissions

---

# Notifications

- [x] Smart-home notifications foundation
- [x] Jarvis notification summary foundation
- [x] Windows notifications
- [x] Linux notifications
- [x] macOS notifications
- [x] Android notifications
- [x] System alerts
- [x] Server alerts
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
- [x] Future Android navigation integration

---

# Alarms

- [x] One-time alarms
- [x] TTS alarm
- [x] Local alarm database
- [x] Recurring alarms
- [x] Weekday alarms
- [x] Named alarms
- [x] Custom alarm sounds
- [x] Snooze
- [x] Dismiss
- [x] Cross-device sync
- [x] Offline operation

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
- [x] Cross-device sync
- [x] Offline operation

---

# Reminders

- [x] Time reminder
- [x] Date reminder
- [x] Recurring reminder
- [x] Read reminder aloud
- [x] Snooze
- [x] Complete
- [x] Cross-device sync

---

# Notes

- [x] Create note
- [x] Delete note
- [x] Edit note
- [x] Search notes
- [x] Tag notes
- [x] Pin notes
- [x] Voice-created notes
- [x] Markdown support
- [x] Export notes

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
- [x] Share list
- [x] Cross-device sync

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
- [x] Device trigger
- [x] Presence trigger
- [x] Branching
- [x] Routine logs
- [x] Import / export routines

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
- [x] Presence
- [x] Weather
- [x] Calendar
- [x] Email
- [x] MQTT
- [x] System state
- [x] AI condition
- [x] Cooldown

---

# Announcements

- [x] Announce to one room
- [x] Announce everywhere
- [x] TTS announcements
- [x] Chime sound
- [x] Routine announcement
- [x] Announce to multiple rooms
- [x] Volume ducking
- [x] Scheduled announcement
- [x] Emergency announcement mode

---

# Device Discovery

- [x] Hue foundation bridge discovery
- [x] Shelly foundation discovery
- [x] mDNS
- [x] SSDP
- [x] UPnP
- [x] MQTT discovery
- [x] Jarvis agent discovery
- [x] DLNA discovery
- [x] Manual device add
- [x] Device naming
- [x] Room assignment
- [x] Device icons
- [x] Device online/offline state

---

# Wake-on-LAN

- [x] Add device MAC address
- [x] Add broadcast address
- [x] Send magic packet
- [x] Windows sender
- [x] Linux sender
- [x] Raspberry Pi sender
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
- [x] Add slides
- [x] Add images
- [x] Add charts
- [x] Apply themes

## General Files

- [x] TXT
- [x] JSON
- [x] File search
- [x] Markdown
- [x] CSV
- [x] HTML
- [x] ZIP
- [x] Folder search
- [x] Rename
- [x] Move
- [x] Copy
- [x] Delete with confirmation
- [x] File watcher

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

# Recommended Integration Order

## Stage 5

- [x] Tasmota foundation
- [x] Hue
- [x] Shelly
- [x] DLNA
- [x] Jellyfin
- [x] Plex
- [x] Kodi

## Stage 1

- [x] Ollama
- [x] sherpa-onnx
- [x] Piper
- [x] Windows
- [x] Linux
- [x] Local files
- [x] System monitoring
- [x] Timers
- [x] Alarms
- [x] Notes
- [x] Lists

## Stage 2

- [x] Playwright
- [x] SearXNG
- [x] Spotify
- [x] YouTube
- [x] Home Assistant
- [x] MQTT
- [x] Docker
- [x] SSH

## Stage 3

- [x] Gmail
- [x] Google Calendar
- [x] Google Drive
- [x] GitHub
- [x] Discord
- [x] Android

## Stage 4

- [x] Raspberry Pi satellite
- [x] Remote Jarvis agents
- [x] Multi-room audio
- [x] Announcements
- [x] Device discovery

# SoundCloud

- [x] Search SoundCloud
- [x] Play tracks
- [x] Queue
- [x] Search artists
- [x] Search playlists
- [x] Open track externally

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

# Tuya

- [x] Home Assistant-based support first
- [x] Device discovery
- [x] Smart plug control
- [x] Light control
- [x] Sensor reading
- [x] Device state
- [x] Energy monitoring where supported

# Linux Integration

- [x] Application launcher
- [x] Process manager
- [x] Window manager
- [x] X11 input support
- [x] Wayland support
- [x] Clipboard
- [x] Screenshots
- [x] PipeWire audio
- [x] PulseAudio fallback
- [x] Shell commands
- [x] systemd services
- [x] Notifications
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
- [x] Wake-on-LAN
- [x] Autostart support

# Multi-Room Audio

- [x] Discover Jarvis speakers
- [x] Speaker groups
- [x] Room names
- [x] Play to one room
- [x] Play to multiple rooms
- [x] Whole-home playback
- [x] Volume per room
- [x] Group volume
- [x] Internet radio
- [x] Spotify handoff
- [x] Announcement ducking

# Home Presence

- [x] Phone Wi-Fi presence
- [x] Home Assistant presence
- [x] Device ping
- [x] Home / Away state
- [x] Per-user presence
- [x] Presence-triggered routines
- [x] Privacy controls

# Authentication / Security

- [x] Device pairing code
- [x] TLS
- [x] Secure WebSocket
- [x] Device revoke
- [x] Secret encryption
- [x] Audit logs
- [x] Emergency disable
- [x] Local-only mode
- [x] LAN-only remote control
- [x] Permission profiles

# Next 100 Implementation TODOs

- [x] 001. Add automatic Piper Jarvis medium voice download
- [x] 002. Add automatic Piper Jarvis high voice download
- [x] 003. Add Piper model download checksum validation
- [x] 004. Add interrupted Piper download resume handling
- [x] 005. Add Piper model download progress reporting
- [x] 006. Add Piper model cache cleanup command
- [x] 007. Add Piper voice selection API endpoint
- [x] 008. Add Piper voice selection in Flutter settings
- [x] 009. Add Piper voice preview button
- [x] 010. Add Piper fallback error message when binary is missing
- [x] 012. Detect bundled Piper binary before PATH lookup
- [x] 013. Add Windows installer option for Piper voice model preload
- [x] 014. Add Windows installer option to skip model preload
- [x] 015. Add Windows portable launcher health check
- [x] 016. Add Windows launcher log file
- [x] 017. Add Windows launcher graceful core shutdown
- [x] 018. Add Windows Start Menu shortcut for logs
- [x] 019. Add Windows Start Menu shortcut for settings
- [x] 020. Add Windows uninstall cleanup option for cached models
- [x] 021. Add manual GitHub Actions portable ZIP toggle
- [x] 022. Add manual GitHub Actions installer EXE toggle
- [x] 023. Add manual GitHub Actions release publishing toggle
- [x] 024. Add manual GitHub Actions release tag input
- [x] 025. Add manual GitHub Actions Jarvis base URL input validation
- [x] 026. Add manual GitHub Actions Piper voice preset input
- [x] 027. Add GitHub Actions build summary with artifact links
- [x] 029. Add GitHub Actions cache for Flutter pub dependencies
- [x] 030. Add GitHub Actions timeout limits for stuck builds
- [x] 031. Add CI job that verifies TypeScript formatting
- [x] 032. Add CI job that runs TypeScript tests
- [x] 033. Add CI job that validates environment schema defaults
- [x] 034. Add CI job that validates Flutter formatting
- [x] 035. Add CI job that runs Flutter tests
- [x] 036. Add CI job that smoke-tests Windows executable startup
- [x] 037. Add CI job that validates installer creation
- [x] 038. Add CI job that verifies release assets exist
- [x] 039. Add CI failure log artifact upload
- [x] 040. Add CI dependency vulnerability audit
- [x] 041. Add /health details for Piper availability
- [x] 042. Add /health details for selected voice
- [x] 043. Add /health details for AI provider reachability
- [x] 044. Add /health details for database state
- [x] 045. Add /health details for writable data directory
- [x] 046. Add /health details for browser automation availability
- [x] 047. Add /health details for ADB availability
- [x] 048. Add /health details for smart-home integrations
- [x] 049. Add /health degraded-state reporting
- [x] 050. Add /health startup diagnostics history
- [x] 051. Add structured JSON logging
- [x] 052. Add rotating local log files
- [x] 053. Add configurable log levels
- [x] 054. Add request correlation IDs
- [x] 055. Add tool-call audit logging
- [x] 056. Add TTS latency metrics
- [x] 057. Add AI response latency metrics
- [x] 058. Add WebSocket connection metrics
- [x] 059. Add integration reconnect metrics
- [x] 060. Add optional diagnostics export ZIP
- [x] 061. Add settings API for assistant name
- [x] 062. Add settings API for AI endpoint
- [x] 063. Add settings API for AI model
- [x] 064. Add settings API for TTS provider
- [x] 065. Add settings API for Piper voice
- [x] 066. Add settings API for wake-word mode
- [x] 067. Add settings persistence in SQLite
- [x] 068. Add settings validation errors to UI
- [x] 069. Add settings import/export
- [x] 070. Add settings reset-to-defaults
- [x] 071. Add first-run setup wizard
- [x] 072. Add first-run AI provider test
- [x] 075. Add first-run Piper voice download screen
- [x] 076. Add first-run permissions explanation
- [x] 077. Add first-run local-only mode option
- [x] 078. Add first-run Home Assistant optional setup
- [x] 079. Add first-run Discord optional setup
- [x] 080. Add first-run completion health check
- [x] 081. Add conversation history search
- [x] 082. Add conversation delete controls
- [x] 083. Add per-conversation export
- [x] 084. Add memory enable/disable control
- [x] 085. Add memory review screen
- [x] 086. Add tool permission confirmation UI
- [x] 087. Add dangerous action confirmation flow
- [x] 088. Add per-tool allow/deny rules
- [x] 089. Add per-device permission profiles
- [x] 090. Add emergency stop button
- [x] 091. Add Windows notification support
- [x] 092. Add Linux notification support
- [x] 093. Add notification action buttons
- [x] 098. Add auto-start-on-login option
