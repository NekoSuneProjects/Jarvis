#!/usr/bin/env python3
"""
NekoSune Jarvis lightweight voice satellite.

CPU-oriented pipeline:
  microphone -> sherpa-onnx keyword spotter -> Silero VAD -> SenseVoice -> Jarvis Core -> speaker

It also speaks alarms, timers, reminders and announcements sent by the Core.

Models are not bundled. Pass local model paths on the command line.
"""

from __future__ import annotations

import argparse
import io
import json
import os
import queue
import socket
import sys
import threading
import time
from pathlib import Path

import numpy as np
import requests
import sherpa_onnx
import sounddevice as sd
import soundfile as sf
import websocket

SAMPLE_RATE = 16000
SAMPLES_PER_READ = int(0.1 * SAMPLE_RATE)


def existing_file(value: str) -> str:
    path = Path(value)
    if not path.is_file():
        raise argparse.ArgumentTypeError(f"File does not exist: {value}")
    return str(path)


def args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--core-url", default="http://127.0.0.1:3000")
    parser.add_argument(
        "--api-token",
        default=os.environ.get("JARVIS_API_TOKEN", ""),
        help="Core API token. Prefer the JARVIS_API_TOKEN environment variable.",
    )
    parser.add_argument(
        "--name",
        default=socket.gethostname(),
        help="Name used to address this satellite, such as bedroom",
    )
    parser.add_argument("--device", type=int, default=None, help="Microphone index")
    parser.add_argument("--output-device", type=int, default=None, help="Speaker index")
    parser.add_argument("--mute", action="store_true", help="Never play audio")
    parser.add_argument("--num-threads", type=int, default=2)

    parser.add_argument("--kws-tokens", type=existing_file, required=True)
    parser.add_argument("--kws-encoder", type=existing_file, required=True)
    parser.add_argument("--kws-decoder", type=existing_file, required=True)
    parser.add_argument("--kws-joiner", type=existing_file, required=True)
    parser.add_argument("--keywords-file", type=existing_file, required=True)
    parser.add_argument("--keywords-score", type=float, default=1.0)
    parser.add_argument("--keywords-threshold", type=float, default=0.25)

    parser.add_argument("--vad-model", type=existing_file, required=True)
    parser.add_argument("--asr-model", type=existing_file, required=True)
    parser.add_argument("--asr-tokens", type=existing_file, required=True)
    parser.add_argument("--language", default="en")
    return parser.parse_args()


def auth_headers(cfg: argparse.Namespace) -> dict[str, str]:
    return {"authorization": f"Bearer {cfg.api_token}"} if cfg.api_token else {}


def post(cfg: argparse.Namespace, path: str, body: dict) -> dict | None:
    url = cfg.core_url.rstrip("/") + path
    body = {"deviceId": cfg.name, **body}
    try:
        response = requests.post(url, json=body, headers=auth_headers(cfg), timeout=90)
        response.raise_for_status()
        if not response.content:
            return None
        return response.json()
    except Exception as exc:
        print(json.dumps({"type": "core.error", "error": str(exc)}), flush=True)
        return None


def fetch_speech(cfg: argparse.Namespace, text: str) -> tuple[np.ndarray, int]:
    response = requests.post(
        cfg.core_url.rstrip("/") + "/api/v1/voice/speak",
        json={"text": text},
        headers=auth_headers(cfg),
        timeout=90,
    )
    response.raise_for_status()
    return sf.read(io.BytesIO(response.content), dtype="float32")


def chime_tone(rate: int = 24000) -> np.ndarray:
    """Two short rising notes that fade out, to avoid clicks."""
    t = np.arange(int(rate * 0.25)) / rate
    fade = np.exp(-t * 10)
    notes = [0.25 * np.sin(2 * np.pi * hz * t) * fade for hz in (660, 880)]
    return np.concatenate(notes).astype(np.float32)


def play(cfg: argparse.Namespace, samples: np.ndarray, rate: int) -> None:
    sd.play(samples, rate, device=cfg.output_device)
    sd.wait()


def speak(
    cfg: argparse.Namespace, text: str, chime: bool = False, repeat: int = 1
) -> None:
    """Speak through the Core's text-to-speech. Failures never stop the satellite."""
    if cfg.mute or not text.strip():
        return

    speech = None
    try:
        speech = fetch_speech(cfg, text)
    except Exception as exc:
        print(json.dumps({"type": "speech.error", "error": str(exc)}), flush=True)

    post(cfg, "/api/v1/satellite/state", {"state": "speaking"})
    try:
        for _ in range(max(1, min(repeat, 5))):
            # The chime still sounds when speech is unavailable, so alarms are heard.
            if chime:
                play(cfg, chime_tone(), 24000)
            if speech:
                play(cfg, *speech)
    except Exception as exc:
        print(json.dumps({"type": "speaker.error", "error": str(exc)}), flush=True)
    finally:
        post(cfg, "/api/v1/satellite/state", {"state": "idle"})


def read_announcement(cfg: argparse.Namespace, raw: str) -> dict | None:
    """Return the announcement in a Core event if it is meant for this satellite."""
    event = json.loads(raw)
    if event.get("type") != "voice.announce":
        return None
    payload = event.get("payload") or {}
    device = payload.get("device")
    if device and device.strip().casefold() != cfg.name.strip().casefold():
        return None
    return payload


def listen_for_announcements(cfg: argparse.Namespace, announcements: queue.Queue) -> None:
    """Follow the Core's event stream, reconnecting whenever it drops."""
    # http -> ws and https -> wss
    url = "ws" + cfg.core_url.rstrip("/")[4:] + "/api/v1/events"

    def on_message(_socket, raw) -> None:
        announcement = read_announcement(cfg, raw)
        if announcement:
            announcements.put(announcement)

    def on_error(_socket, exc) -> None:
        print(json.dumps({"type": "events.error", "error": str(exc)}), flush=True)

    while True:
        websocket.WebSocketApp(
            url,
            header=[f"{key}: {value}" for key, value in auth_headers(cfg).items()],
            on_message=on_message,
            on_error=on_error,
        ).run_forever(ping_interval=30, ping_timeout=10)
        time.sleep(5)


def create_keyword_spotter(cfg: argparse.Namespace):
    return sherpa_onnx.KeywordSpotter(
        tokens=cfg.kws_tokens,
        encoder=cfg.kws_encoder,
        decoder=cfg.kws_decoder,
        joiner=cfg.kws_joiner,
        num_threads=cfg.num_threads,
        max_active_paths=4,
        keywords_file=cfg.keywords_file,
        keywords_score=cfg.keywords_score,
        keywords_threshold=cfg.keywords_threshold,
        num_trailing_blanks=1,
        provider="cpu",
    )


def create_vad(cfg: argparse.Namespace):
    vad_config = sherpa_onnx.VadModelConfig()
    vad_config.silero_vad.model = cfg.vad_model
    vad_config.silero_vad.threshold = 0.5
    vad_config.silero_vad.min_silence_duration = 0.35
    vad_config.silero_vad.min_speech_duration = 0.2
    vad_config.silero_vad.max_speech_duration = 20
    vad_config.sample_rate = SAMPLE_RATE
    return sherpa_onnx.VoiceActivityDetector(
        vad_config,
        buffer_size_in_seconds=30,
    )


def create_recognizer(cfg: argparse.Namespace):
    return sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model=cfg.asr_model,
        tokens=cfg.asr_tokens,
        num_threads=cfg.num_threads,
        provider="cpu",
        language=cfg.language,
        use_itn=True,
        debug=False,
    )


def transcribe(recognizer, samples: np.ndarray) -> str:
    stream = recognizer.create_stream()
    stream.accept_waveform(SAMPLE_RATE, samples)
    recognizer.decode_stream(stream)
    return stream.result.text.strip()


def main() -> int:
    cfg = args()

    if cfg.device is not None:
        sd.default.device[0] = cfg.device

    devices = sd.query_devices()
    if not len(devices):
        print("No microphone devices found", file=sys.stderr)
        return 2

    kws = create_keyword_spotter(cfg)
    vad = create_vad(cfg)
    recognizer = create_recognizer(cfg)
    kws_stream = kws.create_stream()

    announcements: queue.Queue = queue.Queue()
    threading.Thread(
        target=listen_for_announcements, args=(cfg, announcements), daemon=True
    ).start()

    state = "wake"
    last_wake = 0.0

    print(
        json.dumps(
            {
                "type": "satellite.ready",
                "sampleRate": SAMPLE_RATE,
                "device": sd.default.device[0],
                "name": cfg.name,
                "mode": "cpu",
            }
        ),
        flush=True,
    )

    with sd.InputStream(
        channels=1,
        dtype="float32",
        samplerate=SAMPLE_RATE,
        device=cfg.device,
    ) as microphone:

        def say(text: str, chime: bool = False, repeat: int = 1) -> None:
            nonlocal kws_stream
            speak(cfg, text, chime, repeat)
            # Drop what the microphone heard meanwhile, or Jarvis answers itself.
            waiting = microphone.read_available
            if waiting:
                microphone.read(waiting)
            vad.reset()
            kws_stream = kws.create_stream()

        while True:
            if state == "wake" and not announcements.empty():
                item = announcements.get()
                say(
                    str(item.get("text", "")),
                    chime=bool(item.get("chime")),
                    repeat=int(item.get("repeat") or 1),
                )

            samples, _ = microphone.read(SAMPLES_PER_READ)
            samples = np.copy(samples.reshape(-1))

            if state == "wake":
                kws_stream.accept_waveform(SAMPLE_RATE, samples)

                while kws.is_ready(kws_stream):
                    kws.decode_stream(kws_stream)

                keyword = kws.get_result(kws_stream)
                if keyword:
                    kws.reset_stream(kws_stream)
                    last_wake = time.time()
                    state = "command"
                    print(
                        json.dumps({"type": "wake", "keyword": keyword}),
                        flush=True,
                    )
                    post(
                        cfg,
                        "/api/v1/satellite/wake",
                        {"keyword": keyword},
                    )
                continue

            vad.accept_waveform(samples)

            if time.time() - last_wake > 12 and vad.empty():
                state = "wake"
                kws_stream = kws.create_stream()
                post(
                    cfg,
                    "/api/v1/satellite/state",
                    {"state": "idle"},
                )
                continue

            while not vad.empty():
                segment = np.asarray(vad.front.samples, dtype=np.float32)
                vad.pop()

                text = transcribe(recognizer, segment)
                if not text:
                    continue

                print(
                    json.dumps({"type": "transcript", "text": text}),
                    flush=True,
                )

                result = post(
                    cfg,
                    "/api/v1/satellite/transcript",
                    {"text": text, "respond": True},
                )

                if result:
                    print(
                        json.dumps(
                            {
                                "type": "assistant.reply",
                                "text": result.get("reply", ""),
                            }
                        ),
                        flush=True,
                    )

                say(result.get("reply", "") if result else "Sorry, something went wrong.")
                state = "wake"
                break


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        print(json.dumps({"type": "satellite.stopped"}), flush=True)
