# Voice Satellite

The microphone and speaker side of NekoSune Jarvis. Say **"hey jarvis"**, hear a short blip, then ask something. Jarvis answers out loud.

It runs on the CPU (no GPU needed) with [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx):

- a keyword spotter for the wake word, which can be any English phrase
- Silero VAD, to hear when you stop talking
- SenseVoice (or Whisper tiny for small computers) for speech recognition

Replies are spoken with the Core's text-to-speech. The satellite also rings for alarms and timers, speaks reminders and announcements, and plays music and radio the Core sends to it.

## Install and first run

```bash
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python satellite.py --download-models
```

`--download-models` fetches what is missing (about 260 MB) into `models/` next to `satellite.py`, then starts. After that, `python satellite.py` is enough. To download without starting, use `--download-only`; `--list-models` shows what is installed.

The Core must be running (`npm run dev`) and needs a voice, one of:

- **Piper (offline):** set `PIPER_MODEL`, and `PIPER_BIN` if it is not on the PATH.
- **A custom TTS server:** set `CUSTOM_TTS_URL` (see the main README).
- **Edge TTS (online):** `pip install edge-tts` on the computer running the Core. Spoken text is sent to Microsoft.

## Check your setup without a microphone

Record yourself (or anything) saying the wake word and a question, then:

```bash
python satellite.py --test-file hello.wav
```

It prints the wake words it heard and what it understood. Nothing is sent to the Core.

## Talking to it

| You say | What happens |
|---|---|
| "Hey Jarvis" ... "what's the weather?" | A rising blip, then the answer is spoken. You have 8 seconds to start (`--command-timeout`). |
| Jarvis asks a question back | It keeps listening for 6 seconds, so just answer. `--follow-up 10` keeps listening after every reply; `--no-follow-up-questions` turns it off. |
| "Hey Jarvis" ... "stop" (or "cancel", "never mind") | Stops a ringing alarm or timer (and dismisses the alarm), or stops the music. Not sent to the AI. |
| "Hey Jarvis" ... "snooze" while an alarm rings | The wake word quiets the alarm; the AI snoozes it. |
| "Yes" or "no" after "Should I go ahead?" | Only with `--voice-approvals`: approves or denies an action that needs permission. Off by default, because anyone in the room could approve. |

## Wake word

The default wake words are "hey jarvis" and "jarvis". Choose your own phrases:

```bash
python satellite.py --wake-word "hey neko" --wake-word "computer"
```

The spotter's keywords file is written from these each time it starts. If it triggers too rarely, raise `--keywords-score` (default 1.5) or lower `--keywords-threshold` (default 0.2); do the opposite if it triggers by itself. `--no-wake-sound` turns off the blip.

## Alarms and timers

Alarms and timers ring until you stop them, they are dismissed in the app, or `--ring-seconds` (default 60) pass. An alarm created with a sound such as `birds` plays `sounds/birds.wav` (wav, flac or ogg; change the folder with `--sounds-dir`). Without one, it chimes.

## Options

- `--name bedroom`: the name used to announce to this satellite. Defaults to the computer's name.
- `--device` and `--output-device`: microphone and speaker. List them with `python -m sounddevice`.
- `--asr`: the speech model. `parakeet-en` (default) is NVIDIA Parakeet TDT 0.6B v2, the most accurate for English. `sensevoice` also understands Chinese, Japanese, Korean and Cantonese (set `--language auto`). Whisper: `whisper-tiny-en`, `whisper-base-en`, `whisper-small-en`, `whisper-medium-en` (English only), `whisper-large-v2`, `whisper-large-v3` and `whisper-turbo` (many languages; `--language` picks one, `auto` detects it). `whisper-tiny-en` suits a Raspberry Pi.
- `--num-threads 1`: fewer CPU threads (default 2).
- `--provider cuda`: use a GPU, if your onnxruntime has it. The default is `cpu`.
- `--mute`: never play audio.
- `--player`: `auto` (mpv, then ffplay), `mpv`, `ffplay`, or a path to one of them, for music.
- `--core-url`: where the Core is (default `http://127.0.0.1:3000`, or `JARVIS_CORE_URL`).
- Model paths such as `--kws-encoder`, `--keywords-file`, `--vad-model`, `--asr-model` and `--asr-tokens` override the `models/` folder.

Announce from anywhere (leave out `device` for every satellite):

```bash
curl -X POST http://127.0.0.1:3000/api/v1/announce \
  -H "content-type: application/json" \
  -d '{"text":"Dinner is ready","device":"bedroom"}'
```

## API token

If the Core has `JARVIS_API_TOKEN` set, set the same variable before starting the satellite.

## Tests

```bash
python -m unittest test_satellite.py
```

A Raspberry Pi deployment should use `--asr whisper-tiny-en --num-threads 1`, or SenseVoice with 2 threads on a Pi 4 or 5.
