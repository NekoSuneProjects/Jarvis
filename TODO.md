# NekoSune Jarvis — Integration TODO

This checklist tracks the major integrations planned for NekoSune Jarvis.

Use this file alongside `README.md` to implement integrations in manageable stages.

---

# Overall TODO Progress

- **Completed:** 1006 / 1232
- **Remaining:** 226
- **Progress:** **81.66%**
- Calculated from the open items here and the finished ones in `DONE.md`.

---

# Core Integration Framework

- [ ] Add refresh-token support

---

# Voice Integrations

## sherpa-onnx

- [ ] Add TTS
- [ ] Add model download manager
- [ ] Add model selection
- [ ] Add ARM64 support
- [ ] Add Raspberry Pi testing
- [ ] Add Android support
- [ ] Add macOS support
- [ ] Add future iOS support

## Piper

- [ ] Add Raspberry Pi support
- [ ] Add Windows support
- [ ] Add Linux support
- [ ] Add macOS support

# Search / Web Integrations

## SearXNG

- [ ] Add fallback search provider

# Google Integrations

## Gmail

- [ ] Add Google OAuth
- [ ] Read attachments
- [ ] Forward email
- [ ] Important-email detection
- [ ] Email summaries
- [ ] New-email notifications
- [ ] Support multiple Gmail accounts

## Google Calendar

- [ ] Calendar notifications

## Google Drive

- [ ] Multiple Drive account support

---

# Spotify

- [ ] Add Spotify OAuth
- [ ] Handle no-active-device state

---

# YouTube

- [ ] Embedded player
- [ ] Play video
- [ ] Seek
- [ ] Fullscreen
- [ ] Cast to supported device
- [ ] YouTube account OAuth
- [ ] Watch history support
- [ ] Subscription support

---

# YouTube Music

- [ ] Read library
- [ ] Read liked songs
- [ ] Account authentication

---

# SoundCloud

- [ ] Pause
- [ ] Resume
- [ ] Read likes
- [ ] Account authentication where available

---

# Jellyfin

- [ ] Add username/password pairing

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

# Discord

- [ ] Discord OAuth
- [ ] Notification summary
- [ ] Voice-channel presence where supported
- [ ] User OAuth mode

---

# Home Assistant

- [ ] Subscribe to state changes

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

- [ ] Direct coordinator support as future option

---

# Tuya

- [ ] Local Tuya support where possible
- [ ] Cloud Tuya optional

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

- [ ] Accessibility permission guide
- [ ] Manual build documentation
- [ ] Code signing documentation
- [ ] Notarisation documentation
- [ ] Test on Intel Mac
- [ ] Test on Apple Silicon Mac

---

# Android

- [ ] STT
- [ ] TTS
- [ ] Push-to-talk
- [ ] Smart-home control
- [ ] Notification actions where allowed
- [ ] Wake-on-LAN
- [ ] Remote PC control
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

- [ ] Stream output
- [ ] Secure credential storage

---

# Remote Jarvis Agents

- [ ] Mutual authentication

---

# Notifications

- [ ] Future iOS notifications
- [ ] Email notifications
- [ ] GitHub notifications
- [ ] Discord notifications

---

# Reminders

- [ ] Device-state reminder
- [ ] Presence reminder
- [ ] Location reminder
- [ ] Reminder priority

---

# Notes

- [ ] Sync between devices

---

# Multi-Room Audio

- [ ] Playback sync research
- [ ] Local audio streaming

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

# Device Discovery

- [ ] Home Assistant discovery
- [ ] Chromecast discovery

---

# Wake-on-LAN

- [ ] Android sender
- [ ] Optional automatic app launch after wake

---

# File Integrations

## XLSX

- [ ] Charts

## PPTX

- [ ] Edit PPTX

# Home Presence

- [ ] Bluetooth presence
- [ ] Router integration option

---

# Authentication / Security

- [ ] Local user accounts
- [ ] QR pairing
- [ ] Refresh tokens
- [ ] Session expiry
- [ ] Integration revoke
- [ ] OS keychain support
- [ ] Android secure storage
- [ ] macOS Keychain
- [ ] Future iOS Keychain

---

# Recommended Integration Order

## Stage 4

- [ ] Intercom

## Stage 5

- [ ] Matter
- [ ] Tuya
- [ ] Chromecast

## Stage 6

- [ ] macOS testing
- [ ] iOS preparation
- [ ] Siri Shortcuts
- [ ] App Intents
- [ ] Advanced mobile features

---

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

---

# Next 100 Implementation TODOs

This section is a focused queue of 100 concrete implementation tasks for upcoming Jarvis work.

- [ ] 011. Bundle Piper runtime for Windows builds
- [ ] 028. Add GitHub Actions cache for npm dependencies
- [ ] 073. Add first-run microphone test
- [ ] 074. Add first-run speaker test
- [ ] 094. Add tray icon for desktop builds
- [ ] 095. Add tray menu for mute/listening modes
- [ ] 096. Add tray menu for restarting core
- [ ] 097. Add tray menu for opening logs
- [ ] 099. Add update-available notification
- [ ] 100. Add self-update preparation for signed releases
