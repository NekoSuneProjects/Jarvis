# NekoSune Jarvis — Integration TODO

This checklist tracks the major integrations planned for NekoSune Jarvis.

Use this file alongside `README.md` to implement integrations in manageable stages.

Completed items live in `DONE.md`.

---

# Voice Integrations

## sherpa-onnx

- [ ] Add wake word detection
- [ ] Add VAD
- [ ] Add STT
- [ ] Add TTS
- [ ] Add model download manager
- [ ] Add model selection
- [ ] Add CPU-only mode
- [ ] Add ARM64 support
- [ ] Add Raspberry Pi testing
- [ ] Add Android support
- [ ] Add macOS support
- [ ] Add future iOS support

## Piper

- [ ] Add local voice model selection
- [ ] Add UK English voices
- [ ] Add Raspberry Pi support
- [ ] Add Windows support
- [ ] Add Linux support
- [ ] Add macOS support

## Edge TTS

- [ ] Add voice preview
- [ ] Add speed control
- [ ] Add pitch control
- [ ] Add fallback voice if service fails

## Custom TTS API

- [ ] Add custom TTS endpoint
- [ ] Add authentication support
- [ ] Add voice parameter mapping
- [ ] Add audio format setting
- [ ] Add streamed audio response
- [ ] Add connection test

---

# Search / Web Integrations

## SearXNG

- [ ] Add fallback search provider

## General Web Search

- [ ] Add pluggable search provider interface
- [ ] Add source citations
- [ ] Add search result summarisation

## Playwright

- [ ] Add Firefox support
- [ ] Add persistent profiles
- [ ] Add cookie storage
- [ ] Add login session support
- [ ] Add safe autofill permissions
- [ ] Add anti-loop protection

---

# Google Integrations

## Gmail

- [ ] Read attachments
- [ ] Forward email
- [ ] Important-email detection
- [ ] Email summaries
- [ ] New-email notifications
- [ ] Support multiple Gmail accounts

## Google Calendar

- [ ] RSVP to event
- [ ] Read upcoming schedule
- [ ] Reminder integration
- [ ] Timezone support
- [ ] Recurring event support
- [ ] Calendar notifications

## Google Drive

- [ ] Read Google Docs
- [ ] Read Sheets
- [ ] Read Slides
- [ ] Share files
- [ ] Create Google Docs
- [ ] Create Sheets
- [ ] Create Slides
- [ ] Edit Docs
- [ ] Edit Sheets
- [ ] Edit Slides
- [ ] Read comments
- [ ] Reply to comments
- [ ] Multiple Drive account support

---

# Spotify

- [ ] Play album
- [ ] Play artist
- [ ] Handle no-active-device state

---

# YouTube

- [ ] Search YouTube
- [ ] Embedded player
- [ ] Play video
- [ ] Seek
- [ ] Fullscreen
- [ ] Queue videos
- [ ] Read video metadata
- [ ] Read channel metadata
- [ ] Read playlists
- [ ] Open videos externally
- [ ] Cast to supported device
- [ ] YouTube account OAuth
- [ ] Watch history support
- [ ] Subscription support

---

# YouTube Music

- [ ] Search songs
- [ ] Search playlists
- [ ] Start playback
- [ ] Queue songs
- [ ] Read current track
- [ ] Read library
- [ ] Read liked songs
- [ ] Playlist support
- [ ] Account authentication

---

# SoundCloud

- [ ] Search SoundCloud
- [ ] Play tracks
- [ ] Pause
- [ ] Resume
- [ ] Queue
- [ ] Search artists
- [ ] Search playlists
- [ ] Read likes
- [ ] Account authentication where available
- [ ] Open track externally

---

# Jellyfin

- [ ] Add username/password pairing
- [ ] Browse media
- [ ] Play media
- [ ] Pause
- [ ] Resume
- [ ] Select playback device
- [ ] Continue watching
- [ ] Recently added
- [ ] User profiles
- [ ] Library status

---

# Plex

- [ ] Discover Plex servers
- [ ] Play media
- [ ] Pause
- [ ] Resume
- [ ] Stop
- [ ] Choose player
- [ ] Continue watching
- [ ] Recently added
- [ ] Plex account support

---

# Kodi

- [ ] Play
- [ ] Pause
- [ ] Resume
- [ ] Stop
- [ ] Navigation controls
- [ ] Volume
- [ ] Search library
- [ ] Open media
- [ ] Read now playing

---

# Chromecast / Google Cast

- [ ] Cast YouTube
- [ ] Cast local media
- [ ] Cast URLs
- [ ] Pause
- [ ] Resume
- [ ] Stop
- [ ] Volume
- [ ] Read cast status
- [ ] Multi-device support

---

# DLNA / UPnP

- [ ] Discover DLNA devices
- [ ] Discover media renderers
- [ ] Discover media servers
- [ ] Browse media
- [ ] Play media
- [ ] Pause
- [ ] Stop
- [ ] Volume
- [ ] Read playback state

---

# Discord

- [ ] Discord OAuth
- [ ] Search messages
- [ ] Reply to message
- [ ] Read DMs
- [ ] Send DM
- [ ] Read mentions
- [ ] Notification summary
- [ ] Voice-channel presence where supported
- [ ] User OAuth mode

---

# Home Assistant

- [ ] Connection test
- [ ] Read devices
- [ ] Read areas
- [ ] Set brightness
- [ ] Set colour
- [ ] Set temperature
- [ ] Read sensors
- [ ] Run scripts
- [ ] Run scenes
- [ ] Run automations
- [ ] Read automation state
- [ ] Subscribe to state changes
- [ ] Presence integration
- [ ] Alarm panel support
- [ ] Media player support
- [ ] Dashboard device grouping

---

# MQTT

- [ ] TLS
- [ ] Topic browser
- [ ] Device auto-discovery
- [ ] Home Assistant MQTT discovery
- [ ] Publish Jarvis state to MQTT
- [ ] Publish voice assistant events

---

# Matter

- [ ] Research Matter controller architecture
- [ ] Add Matter device discovery
- [ ] Pair Matter device
- [ ] Read device state
- [ ] Control lights
- [ ] Control switches
- [ ] Read sensors
- [ ] Thermostat support
- [ ] Device removal
- [ ] Fabric management
- [ ] Secure credential storage
- [ ] Linux support
- [ ] Android support
- [ ] macOS support
- [ ] Future iOS support

---

# Zigbee

- [ ] Integrate through Home Assistant first
- [ ] Zigbee2MQTT support
- [ ] Device discovery via MQTT
- [ ] Read device state
- [ ] Control devices
- [ ] Sensor readings
- [ ] Light control
- [ ] Button events
- [ ] Direct coordinator support as future option

---

# Philips Hue

- [ ] Bridge discovery
- [ ] Bridge pairing
- [ ] List rooms
- [ ] List lights
- [ ] Turn lights on/off
- [ ] Colour
- [ ] Colour temperature
- [ ] Scenes
- [ ] Groups
- [ ] Entertainment zones
- [ ] Local LAN control

---

# Tuya

- [ ] Home Assistant-based support first
- [ ] Local Tuya support where possible
- [ ] Cloud Tuya optional
- [ ] Device discovery
- [ ] Smart plug control
- [ ] Light control
- [ ] Sensor reading
- [ ] Device state
- [ ] Energy monitoring where supported

---

# Tasmota

- [ ] HTTP control
- [ ] MQTT control
- [ ] Device discovery
- [ ] Sensor values
- [ ] Energy values
- [ ] Device information
- [ ] Rules support
- [ ] Local-only support

---

# Shelly

- [ ] Gen1 support
- [ ] Gen2+ RPC support
- [ ] Switch control
- [ ] Relay control
- [ ] Sensor reading
- [ ] Energy monitoring
- [ ] Device information
- [ ] Local network control

---

# Smart TVs

## Samsung TV

- [ ] Device discovery
- [ ] Pairing
- [ ] Power support where available
- [ ] Volume
- [ ] Mute
- [ ] Input
- [ ] App launch
- [ ] Media controls
- [ ] Read state

## Android TV / Google TV

- [ ] Device discovery
- [ ] Pairing
- [ ] Media controls
- [ ] Volume

## LG webOS

- [ ] Device discovery
- [ ] Pairing
- [ ] Power
- [ ] Volume
- [ ] App launch
- [ ] Media controls
- [ ] Input control

---

# Linux Integration

- [ ] Application launcher
- [ ] Process manager
- [ ] Window manager
- [ ] X11 input support
- [ ] Wayland support
- [ ] Clipboard
- [ ] Screenshots
- [ ] PipeWire audio
- [ ] PulseAudio fallback
- [ ] Shell commands
- [ ] systemd services
- [ ] Notifications
- [ ] CPU
- [ ] RAM
- [ ] GPU
- [ ] Disk
- [ ] Network
- [ ] Wi-Fi
- [ ] Bluetooth
- [ ] Shutdown
- [ ] Restart
- [ ] Sleep
- [ ] Lock
- [ ] Wake-on-LAN
- [ ] Autostart support
- [ ] Tray support

---

# Raspberry Pi

- [ ] Raspberry Pi OS support
- [ ] Debian ARM64 support
- [ ] Headless mode
- [ ] Lightweight UI mode
- [ ] USB microphone support
- [ ] USB speaker support
- [ ] Bluetooth audio
- [ ] GPIO integration
- [ ] MQTT
- [ ] Home Assistant
- [ ] Intercom
- [ ] Multi-room audio
- [ ] Local alarms
- [ ] Local timers
- [ ] Kiosk mode
- [ ] Auto-start service
- [ ] Watchdog
- [ ] Offline mode

---

# macOS

- [ ] Application launcher
- [ ] Accessibility permission guide
- [ ] Keyboard control
- [ ] Mouse control
- [ ] Screenshots
- [ ] Clipboard
- [ ] AppleScript support
- [ ] Shell support
- [ ] Notifications
- [ ] Audio control
- [ ] CPU / RAM / disk
- [ ] Battery
- [ ] Network
- [ ] Shutdown / restart / sleep
- [ ] Manual build documentation
- [ ] Code signing documentation
- [ ] Notarisation documentation
- [ ] Test on Intel Mac
- [ ] Test on Apple Silicon Mac

---

# Android

- [ ] Microphone permission
- [ ] Notifications permission
- [ ] Wake-word foreground service
- [ ] STT
- [ ] TTS
- [ ] Push-to-talk
- [ ] Smart-home control
- [ ] Battery status
- [ ] Network status
- [ ] Notification reading
- [ ] Notification actions where allowed
- [ ] Wake-on-LAN
- [ ] Remote PC control
- [ ] Media remote
- [ ] Presence detection
- [ ] Background service
- [ ] Bluetooth device support
- [ ] Local alarms
- [ ] Local timers
- [ ] Deep links
- [ ] Share-to-Jarvis action
- [ ] Android Auto research

---

# iOS — Future

- [ ] Flutter iOS project
- [ ] Microphone
- [ ] TTS
- [ ] STT
- [ ] Push notifications
- [ ] Local notifications
- [ ] Smart-home control
- [ ] Assistant chat
- [ ] Media remote
- [ ] Device status
- [ ] Background limitations research
- [ ] Siri Shortcuts integration
- [ ] App Intents integration
- [ ] Apple Home integration research
- [ ] Build documentation
- [ ] Signing documentation
- [ ] TestFlight process
- [ ] Requires macOS build environment

---

# SSH

- [ ] Agent support
- [ ] Host key verification
- [ ] Stream output
- [ ] Upload file
- [ ] Download file
- [ ] SFTP browser
- [ ] Remote service control
- [ ] Remote logs
- [ ] Secure credential storage

---

# Remote Jarvis Agents

- [ ] TLS
- [ ] Mutual authentication
- [ ] Remote screenshots
- [ ] Remote notifications
- [ ] Remote file transfer
- [ ] Remote power actions
- [ ] Per-device permissions

---

# Notifications

- [ ] Windows notifications
- [ ] Linux notifications
- [ ] macOS notifications
- [ ] Android notifications
- [ ] Future iOS notifications
- [ ] Email notifications
- [ ] GitHub notifications
- [ ] Discord notifications
- [ ] System alerts
- [ ] Server alerts
- [ ] Priority filtering
- [ ] Quiet hours
- [ ] Read aloud option

---

# Maps / Directions

- [ ] Location provider interface
- [ ] Get directions
- [ ] Travel time
- [ ] Distance
- [ ] Saved locations
- [ ] Home
- [ ] Work / college custom location
- [ ] Open route externally
- [ ] Future Android navigation integration

---

# Alarms

- [ ] Local alarm database
- [ ] Recurring alarms
- [ ] Weekday alarms
- [ ] Named alarms
- [ ] Custom alarm sounds
- [ ] Snooze
- [ ] Dismiss
- [ ] Cross-device sync
- [ ] Offline operation

---

# Timers

- [ ] Add time
- [ ] Remove time
- [ ] Cross-device sync
- [ ] Offline operation

---

# Reminders

- [ ] Device-state reminder
- [ ] Presence reminder
- [ ] Location reminder
- [ ] Reminder priority
- [ ] Snooze
- [ ] Complete
- [ ] Cross-device sync

---

# Notes

- [ ] Edit note
- [ ] Search notes
- [ ] Tag notes
- [ ] Pin notes
- [ ] Voice-created notes
- [ ] Markdown support
- [ ] Sync between devices
- [ ] Export notes

---

# Lists

- [ ] Remove item
- [ ] Read list aloud
- [ ] Share list
- [ ] Cross-device sync

---

# Routines

- [ ] Device trigger
- [ ] Presence trigger
- [ ] Branching
- [ ] Routine logs
- [ ] Import / export routines

---

# IF / THEN Automation Engine

- [ ] AND conditions
- [ ] OR conditions
- [ ] NOT conditions
- [ ] Time windows
- [ ] Device state
- [ ] Network state
- [ ] Presence
- [ ] Weather
- [ ] Calendar
- [ ] Email
- [ ] MQTT
- [ ] System state
- [ ] AI condition
- [ ] Cooldown

---

# Multi-Room Audio

- [ ] Discover Jarvis speakers
- [ ] Speaker groups
- [ ] Room names
- [ ] Play to one room
- [ ] Play to multiple rooms
- [ ] Whole-home playback
- [ ] Volume per room
- [ ] Group volume
- [ ] Playback sync research
- [ ] Local audio streaming
- [ ] Internet radio
- [ ] Spotify handoff
- [ ] Announcement ducking

---

# Intercom

- [ ] WebRTC audio
- [ ] Call room
- [ ] Call device
- [ ] Accept / reject
- [ ] Auto-answer option
- [ ] Push-to-talk
- [ ] Full duplex
- [ ] Device mute
- [ ] Call notification
- [ ] LAN-only mode
- [ ] Encrypted audio

---

# Announcements

- [ ] Announce to multiple rooms
- [ ] Volume ducking
- [ ] Scheduled announcement
- [ ] Emergency announcement mode

---

# Device Discovery

- [ ] mDNS
- [ ] SSDP
- [ ] UPnP
- [ ] MQTT discovery
- [ ] Home Assistant discovery
- [ ] Jarvis agent discovery
- [ ] Chromecast discovery
- [ ] DLNA discovery
- [ ] Manual device add
- [ ] Device naming
- [ ] Room assignment
- [ ] Device icons
- [ ] Device online/offline state

---

# Wake-on-LAN

- [ ] Android sender
- [ ] Windows sender
- [ ] Linux sender
- [ ] Raspberry Pi sender
- [ ] Device online detection
- [ ] Optional automatic app launch after wake

---

# File Integrations

## PDF

- [ ] Summarise PDF
- [ ] Add images
- [ ] Add tables
- [ ] Export PDF

## DOCX

- [ ] Edit DOCX
- [ ] Add headings
- [ ] Add tables
- [ ] Add images

## XLSX

- [ ] Tables
- [ ] Charts

## PPTX

- [ ] Edit PPTX
- [ ] Add slides
- [ ] Add images
- [ ] Add charts
- [ ] Apply themes

## General Files

- [ ] Markdown
- [ ] CSV
- [ ] HTML
- [ ] ZIP
- [ ] Folder search
- [ ] Rename
- [ ] Move
- [ ] Copy
- [ ] Delete with confirmation
- [ ] File watcher

---

# System Monitoring

- [ ] Disk health
- [ ] Battery
- [ ] Running services
- [ ] Docker stats
- [ ] Alerts
- [ ] History graphs

---

# Home Presence

- [ ] Phone Wi-Fi presence
- [ ] Bluetooth presence
- [ ] Home Assistant presence
- [ ] Device ping
- [ ] Router integration option
- [ ] Home / Away state
- [ ] Per-user presence
- [ ] Presence-triggered routines
- [ ] Privacy controls

---

# Authentication / Security

- [ ] Local user accounts
- [ ] Device pairing code
- [ ] QR pairing
- [ ] TLS
- [ ] Secure WebSocket
- [ ] Refresh tokens
- [ ] Session expiry
- [ ] Device revoke
- [ ] Integration revoke
- [ ] Secret encryption
- [ ] OS keychain support
- [ ] Android secure storage
- [ ] macOS Keychain
- [ ] Future iOS Keychain
- [ ] Audit logs
- [ ] Emergency disable
- [ ] Local-only mode
- [ ] LAN-only remote control
- [ ] Permission profiles

---

# Recommended Integration Order

## Stage 1

- [ ] Ollama
- [ ] sherpa-onnx
- [ ] Piper
- [ ] Windows
- [ ] Linux
- [ ] Local files
- [ ] System monitoring
- [ ] Timers
- [ ] Alarms
- [ ] Notes
- [ ] Lists

## Stage 2

- [ ] Playwright
- [ ] SearXNG
- [ ] Spotify
- [ ] YouTube
- [ ] Home Assistant
- [ ] MQTT
- [ ] Docker
- [ ] SSH

## Stage 3

- [ ] Gmail
- [ ] Google Calendar
- [ ] Google Drive
- [ ] GitHub
- [ ] Discord
- [ ] Android

## Stage 4

- [ ] Raspberry Pi satellite
- [ ] Remote Jarvis agents
- [ ] Multi-room audio
- [ ] Intercom
- [ ] Announcements
- [ ] Device discovery

## Stage 5

- [ ] Matter
- [ ] Hue
- [ ] Tuya
- [ ] Shelly
- [ ] Chromecast
- [ ] DLNA
- [ ] Jellyfin
- [ ] Plex
- [ ] Kodi

## Stage 6

- [ ] macOS testing
- [ ] iOS preparation
- [ ] Siri Shortcuts
- [ ] App Intents
- [ ] Advanced mobile features

## Last: OAuth2 sign-ins

Left until everything else is done, because each needs an app registration.

- [ ] Test Google sign-in with a real client
- [ ] Test Spotify sign-in with a real client
- [ ] YouTube account
- [ ] Discord user account

---

# Definition of Done for Each Integration

An integration should not be marked complete until:

- [ ] Connection setup works
- [ ] Authentication works
- [ ] Connection can be tested from Settings
- [ ] Main read actions work
- [ ] Main write/control actions work
- [ ] Permissions are enforced
- [ ] Errors are shown clearly
- [ ] Reconnect works
- [ ] Logs are available
- [ ] UI status is shown
- [ ] Voice commands are mapped
- [ ] Text commands are mapped
- [ ] Tool calling works
- [ ] Integration has unit tests
- [ ] Integration has basic end-to-end tests
- [ ] Windows support tested where applicable
- [ ] Linux support tested where applicable
- [ ] Raspberry Pi support tested where applicable
- [ ] Android support tested where applicable
- [ ] Documentation is added
