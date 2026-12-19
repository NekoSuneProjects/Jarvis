# Voice Satellite

CPU-oriented microphone satellite for NekoSune Jarvis.

It uses sherpa-onnx for:

- Open-vocabulary keyword spotting
- Silero VAD
- SenseVoice speech recognition
- CPU inference

Replies are spoken through the Core's text-to-speech. The satellite also chimes and speaks when an alarm, timer or reminder goes off, and when something is announced.

It can play music and radio too ("play jazz radio in the bedroom"). Install [mpv](https://mpv.io) or ffmpeg's `ffplay` on the satellite for that. Several satellites can play the same thing at once; they start together but are not sample-synced.

No GPU is required.

## Install

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

On Windows:

```powershell
.venv\Scripts\activate
pip install -r requirements.txt
```

You need local sherpa-onnx model files for keyword spotting, Silero VAD, and SenseVoice.

Example:

```bash
python satellite.py \
  --core-url http://127.0.0.1:3000 \
  --kws-tokens models/kws/tokens.txt \
  --kws-encoder models/kws/encoder.onnx \
  --kws-decoder models/kws/decoder.onnx \
  --kws-joiner models/kws/joiner.onnx \
  --keywords-file models/kws/keywords.txt \
  --vad-model models/silero_vad.onnx \
  --asr-model models/sensevoice/model.int8.onnx \
  --asr-tokens models/sensevoice/tokens.txt
```

## Speech

The Core needs one of these:

- **Piper (offline):** set `PIPER_MODEL`, and `PIPER_BIN` if it is not on the PATH.
- **Edge TTS (online):** run `pip install edge-tts` on the computer running the Core. Spoken text is sent to Microsoft.

## Options

- `--name bedroom`: the name used to announce to this satellite. Defaults to the computer's name.
- `--device` and `--output-device`: microphone and speaker. List them with `python -m sounddevice`.
- `--mute`: never play audio.
- `--player`: `auto` (mpv, then ffplay), `mpv`, `ffplay`, or a path to one of them.

Announce from anywhere (leave out `device` for every satellite):

```bash
curl -X POST http://127.0.0.1:3000/api/v1/announce \
  -H "content-type: application/json" \
  -d '{"text":"Dinner is ready","device":"bedroom"}'
```

## API token

If the Core has `JARVIS_API_TOKEN` set, set the same variable before starting the satellite.

A Raspberry Pi deployment should prefer INT8 models and 1-2 CPU threads.
