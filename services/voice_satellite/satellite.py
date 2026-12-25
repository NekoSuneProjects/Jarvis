#!/usr/bin/env python3
"""
NekoSune Jarvis lightweight voice satellite.

CPU-oriented pipeline:
  microphone -> sherpa-onnx keyword spotter -> Silero VAD -> SenseVoice/Whisper -> Jarvis Core -> speaker

Say the wake word ("hey jarvis" by default), hear a short beep, then speak. The
Core's reply is spoken back. If the reply is a question, the satellite keeps
listening for the answer without the wake word.

It also rings for alarms and timers (until stopped), speaks reminders and
announcements, and plays music and radio the Core sends to it (with mpv or ffplay).

First run:  python satellite.py --download-models
Check models without a microphone:  python satellite.py --test-file hello.wav
"""

from __future__ import annotations

import argparse
import io
import json
import os
import queue
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

import numpy as np
import requests
import soundfile as sf

import models as model_store

SAMPLE_RATE = 16000
SAMPLES_PER_READ = int(0.1 * SAMPLE_RATE)
HERE = Path(__file__).resolve().parent

STOP_PHRASES = {"stop", "cancel", "never mind", "nevermind", "nothing", "quiet", "be quiet", "shut up", "stop it", "dismiss", "off"}
YES_PHRASES = {"yes", "yeah", "yep", "yup", "sure", "ok", "okay", "do it", "go ahead", "allow", "approve", "approved", "confirm", "yes please"}
NO_PHRASES = {"no", "nope", "don't", "do not", "deny", "denied", "no thanks", "cancel", "stop", "never mind"}


def log_event(kind: str, **fields) -> None:
    print(json.dumps({"type": kind, **fields}), flush=True)


def normalise(text: str) -> str:
    """Lower case, no punctuation, single spaces: for matching short replies like "yes"."""
    return " ".join(re.sub(r"[^\w\s']", " ", text.lower()).split())


def existing_file(value: str) -> str:
    path = Path(value)
    if not path.is_file():
        raise argparse.ArgumentTypeError(f"File does not exist: {value}")
    return str(path)


def args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Jarvis voice satellite")
    parser.add_argument("--core-url", default=os.environ.get("JARVIS_CORE_URL", "http://127.0.0.1:3000"))
    parser.add_argument(
        "--api-token",
        default=os.environ.get("JARVIS_API_TOKEN", ""),
        help="Core API token. Prefer the JARVIS_API_TOKEN environment variable.",
    )
    parser.add_argument("--name", default=socket.gethostname(), help="Name used to address this satellite, such as bedroom")
    parser.add_argument("--device", type=int, default=None, help="Microphone index (python -m sounddevice lists them)")
    parser.add_argument("--output-device", type=int, default=None, help="Speaker index")
    parser.add_argument("--mute", action="store_true", help="Never play audio")
    parser.add_argument("--player", default="auto", help="Music and radio player: auto, mpv, ffplay or a path to one of them")
    parser.add_argument("--num-threads", type=int, default=2)
    parser.add_argument(
        "--provider",
        default="auto",
        help="Where speech recognition runs: auto (an NVIDIA GPU when it works, else the CPU), cpu, cuda or coreml",
    )

    models = parser.add_argument_group("models")
    models.add_argument("--models-dir", default=str(HERE / "models"), help="Where models are kept")
    models.add_argument("--download-models", action="store_true", help="Download any missing models, then start")
    models.add_argument("--download-only", action="store_true", help="Download any missing models, then stop")
    models.add_argument("--list-models", action="store_true", help="Show the models and whether they are downloaded")
    models.add_argument("--asr", choices=model_store.ASR_MODELS, default=model_store.DEFAULT_ASR, help="Speech recognition model")
    models.add_argument("--language", default="en", help="Spoken language, for SenseVoice (auto, en, zh, ja, ko, yue)")
    # Explicit paths override the models folder.
    for name in ("kws-tokens", "kws-encoder", "kws-decoder", "kws-joiner", "kws-bpe", "keywords-file", "vad-model", "asr-model", "asr-tokens"):
        models.add_argument(f"--{name}", type=existing_file, default=None)

    wake = parser.add_argument_group("wake word")
    wake.add_argument(
        "--wake-word",
        action="append",
        default=None,
        help='Wake phrase; repeat for more than one. Default: "hey jarvis" and "jarvis"',
    )
    wake.add_argument("--keywords-score", type=float, default=1.5, help="Higher makes the wake word easier to trigger")
    wake.add_argument("--keywords-threshold", type=float, default=0.2, help="Lower makes the wake word easier to trigger")
    wake.add_argument("--no-wake-sound", action="store_true", help="No beep when the wake word is heard")

    talk = parser.add_argument_group("conversation")
    talk.add_argument("--command-timeout", type=float, default=8, help="Seconds to wait for a command after the wake word")
    talk.add_argument(
        "--follow-up",
        type=float,
        default=0,
        help="Keep listening this many seconds after every reply, without the wake word (0 = only after questions)",
    )
    talk.add_argument("--no-follow-up-questions", action="store_true", help="Do not listen for an answer when Jarvis asks a question")
    talk.add_argument(
        "--voice-approvals",
        action="store_true",
        help='Let a spoken "yes" approve actions that need permission. Anyone in the room can then approve them.',
    )

    alarms = parser.add_argument_group("alarms")
    alarms.add_argument("--sounds-dir", default=str(HERE / "sounds"), help="Folder of alarm sounds (wav, flac or ogg)")
    alarms.add_argument("--ring-seconds", type=float, default=60, help="How long alarms and timers ring unless stopped")

    voice = parser.add_argument_group("offline voice")
    voice.add_argument(
        "--local-tts",
        choices=["off", "fallback", "always"],
        default="fallback",
        help="Speak with an offline sherpa-onnx voice: when the Core cannot (fallback, the default, if the voice is downloaded) or always",
    )
    voice.add_argument("--tts-voice", choices=model_store.TTS_MODELS, default=model_store.DEFAULT_TTS, help="Offline voice to use")
    voice.add_argument("--tts-speed", type=float, default=1.0, help="Offline voice speed (1.0 is normal)")

    parser.add_argument("--test-file", type=existing_file, default=None, help="Run the wake word and speech models on a WAV file, then stop")
    return parser.parse_args(argv)


# ---------------------------------------------------------------- models


def resolve_models(cfg: argparse.Namespace) -> None:
    """Fills in model paths from the models folder, downloading missing ones if asked."""
    folder = Path(cfg.models_dir)
    download = cfg.download_models or cfg.download_only
    needed = ["kws-en", "silero-vad", cfg.asr]
    # The offline voice is optional: only fetched when asked, or always used if --local-tts always.
    if cfg.local_tts == "always" or (cfg.local_tts == "fallback" and download):
        needed.append(cfg.tts_voice)
    missing = [key for key in needed if not model_store.installed(folder, key)]
    explicit = {
        "kws-en": cfg.kws_encoder and cfg.kws_tokens and (cfg.keywords_file or cfg.kws_bpe),
        "silero-vad": cfg.vad_model,
        cfg.asr: cfg.asr_model and cfg.asr_tokens,
    }
    missing = [key for key in missing if not explicit.get(key)]
    if cfg.local_tts == "fallback" and not download and not model_store.installed(folder, cfg.tts_voice):
        cfg.local_tts = "off"
    if missing and not download:
        raise SystemExit(
            f"Missing models: {', '.join(missing)}. Run with --download-models to fetch them into {folder}, "
            "or pass their paths."
        )
    for key in missing:
        model_store.ensure(folder, key)
    if cfg.download_only:
        return

    if not (cfg.kws_encoder and cfg.kws_tokens):
        kws = model_store.kws_files(folder / model_store.MODELS["kws-en"].target)
        cfg.kws_tokens = cfg.kws_tokens or kws["tokens"]
        cfg.kws_encoder = cfg.kws_encoder or kws["encoder"]
        cfg.kws_decoder = cfg.kws_decoder or kws["decoder"]
        cfg.kws_joiner = cfg.kws_joiner or kws["joiner"]
        cfg.kws_bpe = cfg.kws_bpe or kws["bpe"]
    if not cfg.vad_model:
        cfg.vad_model = str(folder / model_store.MODELS["silero-vad"].target)
    cfg.tts_files = (
        model_store.tts_files(folder / model_store.MODELS[cfg.tts_voice].target) if cfg.local_tts != "off" else None
    )
    if not (cfg.asr_model and cfg.asr_tokens):
        cfg.asr_files = model_store.asr_files(cfg.asr, folder / model_store.MODELS[cfg.asr].target)
    else:
        cfg.asr_files = {"model": cfg.asr_model, "tokens": cfg.asr_tokens}

    # The wake words are written fresh each start, so changing --wake-word just works.
    cfg.wake_words = cfg.wake_word or model_store.DEFAULT_WAKE_WORDS
    if not cfg.keywords_file:
        if not cfg.kws_bpe:
            raise SystemExit("Give --keywords-file, or --kws-bpe so wake words can be written")
        cfg.keywords_file = str(
            model_store.write_keywords(cfg.wake_words, cfg.kws_tokens, cfg.kws_bpe, folder / f"keywords-{cfg.name}.txt")
        )


def create_keyword_spotter(cfg: argparse.Namespace):
    import sherpa_onnx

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
        provider=small_model_provider(cfg),
    )


def create_vad(cfg: argparse.Namespace):
    import sherpa_onnx

    vad_config = sherpa_onnx.VadModelConfig()
    vad_config.silero_vad.model = cfg.vad_model
    vad_config.silero_vad.threshold = 0.5
    vad_config.silero_vad.min_silence_duration = 0.5
    vad_config.silero_vad.min_speech_duration = 0.2
    vad_config.silero_vad.max_speech_duration = 20
    vad_config.sample_rate = SAMPLE_RATE
    vad_config.provider = small_model_provider(cfg)
    return sherpa_onnx.VoiceActivityDetector(vad_config, buffer_size_in_seconds=30)


def nvidia_gpu() -> tuple[str, float] | None:
    """The first NVIDIA GPU's name and compute capability, or None."""
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,compute_cap", "--format=csv,noheader"],
            capture_output=True, text=True, timeout=10,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).stdout.strip().splitlines()
        name, cap = [part.strip() for part in out[0].rsplit(",", 1)]
        return name, float(cap)
    except Exception:  # noqa: BLE001 - no driver, no GPU or an old driver
        return None


def load_cuda_libraries() -> None:
    """Lets CTranslate2 find the CUDA and cuDNN libraries that pip put in site-packages/nvidia."""
    import site

    for root in [*site.getsitepackages(), site.getusersitepackages()]:
        for folder in sorted(Path(root, "nvidia").glob("*/bin")) + sorted(Path(root, "nvidia").glob("*/lib")):
            if hasattr(os, "add_dll_directory") and folder.name == "bin":
                os.add_dll_directory(str(folder))
            os.environ["PATH"] = str(folder) + os.pathsep + os.environ.get("PATH", "")


def faster_whisper_installed() -> bool:
    try:
        from importlib.util import find_spec

        return find_spec("faster_whisper") is not None and find_spec("ctranslate2") is not None
    except Exception:  # noqa: BLE001
        return False


def choose_provider(cfg: argparse.Namespace) -> None:
    """Decides where speech recognition runs. cfg.asr_provider is cuda only for a Whisper model, an NVIDIA GPU and faster-whisper."""
    asked = cfg.provider.lower()
    cfg.gpu_note = ""
    if asked not in ("auto", "cuda"):
        cfg.asr_provider = asked
        return
    cfg.asr_provider = "cpu"
    if cfg.asr not in model_store.WHISPER_KEYS:
        cfg.gpu_note = f"{cfg.asr} runs on the CPU; the GPU is used for the Whisper models"
        return
    gpu = nvidia_gpu()
    if not gpu:
        cfg.gpu_note = "No NVIDIA GPU found; speech recognition runs on the CPU"
    elif gpu[1] < 3.5:
        cfg.gpu_note = f"{gpu[0]} is too old for CUDA (compute {gpu[1]}); speech recognition runs on the CPU"
    elif not faster_whisper_installed():
        cfg.gpu_note = f"{gpu[0]} found, but the GPU speech engine is not installed yet; speech recognition runs on the CPU"
    else:
        load_cuda_libraries()
        cfg.asr_provider = "cuda"
        cfg.gpu_note = gpu[0]


def asr_provider(cfg: argparse.Namespace) -> str:
    return getattr(cfg, "asr_provider", None) or ("cpu" if cfg.provider == "auto" else cfg.provider)


def small_model_provider(cfg: argparse.Namespace) -> str:
    # The wake word and voice detector are tiny and stay on the CPU.
    return "cpu" if cfg.provider in ("auto", "cuda") else cfg.provider


# faster-whisper names for the Whisper models; the rest use the name as it is.
FASTER_WHISPER_NAMES = {"turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo"}


class GpuWhisper:
    """Whisper on an NVIDIA GPU with faster-whisper (CTranslate2), which still supports older cards such as the GTX 900 series."""

    def __init__(self, cfg: argparse.Namespace):
        import ctranslate2
        from faster_whisper import WhisperModel

        name = next(n for key, n, *_ in model_store.WHISPER if f"whisper-{key}" == cfg.asr)
        types = ctranslate2.get_supported_compute_types("cuda")
        # float16 on cards that have it; older cards (compute below 5.3) only run float32.
        self.compute_type = next(t for t in ("float16", "int8_float16", "float32") if t in types)
        folder = Path(cfg.models_dir) / "faster-whisper"
        print(f"Loading Whisper {name} for the GPU (the first time downloads it to {folder})", flush=True)
        self.model = WhisperModel(FASTER_WHISPER_NAMES.get(name, name), device="cuda", compute_type=self.compute_type, download_root=str(folder))
        self.language = "en" if name.endswith(".en") else (None if cfg.language == "auto" else cfg.language)

    def transcribe(self, samples: np.ndarray) -> str:
        segments, _ = self.model.transcribe(samples, language=self.language, beam_size=5, vad_filter=False, condition_on_previous_text=False)
        return " ".join(segment.text.strip() for segment in segments).strip()


def create_recognizer(cfg: argparse.Namespace):
    """Whisper on the GPU when it works there, otherwise the usual recogniser on the CPU."""
    if not hasattr(cfg, "asr_provider"):
        choose_provider(cfg)
    if cfg.asr_provider == "cuda":
        try:
            recognizer = GpuWhisper(cfg)
            # CTranslate2 raises when the GPU cannot run the model (no kernels for the card, out of memory).
            started = time.time()
            recognizer.transcribe(np.zeros(SAMPLE_RATE, dtype=np.float32))
            print(f"Speech recognition on the GPU: {cfg.gpu_note}, {recognizer.compute_type}, ready in {time.time() - started:.1f} s", flush=True)
            return recognizer
        except Exception as error:  # noqa: BLE001 - any GPU failure means the CPU
            print(f"The GPU could not run speech recognition ({str(error)[:200]}); using the CPU", flush=True)
            cfg.asr_provider = "cpu"
            cfg.gpu_note = f"GPU failed: {str(error)[:120]}"
    elif cfg.gpu_note:
        print(cfg.gpu_note, flush=True)
    return build_recognizer(cfg)


def build_recognizer(cfg: argparse.Namespace):
    import sherpa_onnx

    files = cfg.asr_files
    if "joiner" in files:
        # NVIDIA Parakeet (NeMo transducer): accurate English, punctuation and capitals included.
        return sherpa_onnx.OfflineRecognizer.from_transducer(
            encoder=files["encoder"],
            decoder=files["decoder"],
            joiner=files["joiner"],
            tokens=files["tokens"],
            num_threads=cfg.num_threads,
            model_type="nemo_transducer",
            decoding_method="greedy_search",
            provider=asr_provider(cfg),
        )
    if "encoder" in files:
        return sherpa_onnx.OfflineRecognizer.from_whisper(
            encoder=files["encoder"],
            decoder=files["decoder"],
            tokens=files["tokens"],
            num_threads=cfg.num_threads,
            # English-only (.en) models need "en"; the others take the chosen language ("" detects it).
            language="en" if cfg.asr.endswith("-en") else ("" if cfg.language == "auto" else cfg.language),
            task="transcribe",
            provider=asr_provider(cfg),
        )
    return sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model=files["model"],
        tokens=files["tokens"],
        num_threads=cfg.num_threads,
        provider=asr_provider(cfg),
        language=cfg.language,
        use_itn=True,
        debug=False,
    )


def transcribe(recognizer, samples: np.ndarray) -> str:
    if isinstance(recognizer, GpuWhisper):
        return recognizer.transcribe(samples)
    stream = recognizer.create_stream()
    stream.accept_waveform(SAMPLE_RATE, samples)
    recognizer.decode_stream(stream)
    return stream.result.text.strip()


def resample(samples: np.ndarray, rate: int) -> np.ndarray:
    if samples.ndim > 1:
        samples = samples.mean(axis=1)
    if rate == SAMPLE_RATE:
        return samples.astype(np.float32)
    count = int(len(samples) * SAMPLE_RATE / rate)
    positions = np.linspace(0, len(samples) - 1, count)
    return np.interp(positions, np.arange(len(samples)), samples).astype(np.float32)


def test_file(cfg: argparse.Namespace) -> int:
    """Runs the wake word spotter and speech recognition over a recording, for checking a setup."""
    samples, rate = sf.read(cfg.test_file, dtype="float32")
    samples = resample(samples, rate)
    kws = create_keyword_spotter(cfg)
    stream = kws.create_stream()
    found = []
    for start in range(0, len(samples), SAMPLES_PER_READ):
        stream.accept_waveform(SAMPLE_RATE, samples[start : start + SAMPLES_PER_READ])
        while kws.is_ready(stream):
            kws.decode_stream(stream)
        keyword = kws.get_result(stream)
        if keyword:
            found.append({"keyword": keyword, "at": round(start / SAMPLE_RATE, 1)})
            kws.reset_stream(stream)
    # A little silence at the end lets the spotter and VAD finish.
    tail = np.zeros(SAMPLE_RATE, dtype=np.float32)
    stream.accept_waveform(SAMPLE_RATE, tail)
    while kws.is_ready(stream):
        kws.decode_stream(stream)
    if kws.get_result(stream):
        found.append({"keyword": kws.get_result(stream), "at": round(len(samples) / SAMPLE_RATE, 1)})

    vad = create_vad(cfg)
    recognizer = create_recognizer(cfg)
    padded = np.concatenate([samples, tail])
    segments = []
    for start in range(0, len(padded), 512):
        vad.accept_waveform(padded[start : start + 512])
        while not vad.empty():
            segment = vad.front
            segments.append(
                {"at": round(segment.start / SAMPLE_RATE, 1), "text": transcribe(recognizer, np.asarray(segment.samples, dtype=np.float32))}
            )
            vad.pop()
    vad.flush()
    while not vad.empty():
        segment = vad.front
        segments.append({"at": round(segment.start / SAMPLE_RATE, 1), "text": transcribe(recognizer, np.asarray(segment.samples, dtype=np.float32))})
        vad.pop()
    print(json.dumps({"wakeWords": cfg.wake_words, "heard": found, "speech": segments}, indent=2))
    return 0 if found or segments else 1


# ---------------------------------------------------------------- Core


def auth_headers(cfg: argparse.Namespace) -> dict[str, str]:
    return {"authorization": f"Bearer {cfg.api_token}"} if cfg.api_token else {}


def post(cfg: argparse.Namespace, path: str, body: dict, timeout: float = 90) -> dict | None:
    url = cfg.core_url.rstrip("/") + path
    body = {"deviceId": cfg.name, **body}
    try:
        response = requests.post(url, json=body, headers=auth_headers(cfg), timeout=timeout)
        response.raise_for_status()
        if not response.content:
            return None
        return response.json()
    except Exception as exc:
        log_event("core.error", path=path, error=str(exc))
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


# ---------------------------------------------------------------- sound


def chime_tone(rate: int = 24000) -> np.ndarray:
    """Two short rising notes that fade out, to avoid clicks."""
    t = np.arange(int(rate * 0.25)) / rate
    fade = np.exp(-t * 10)
    notes = [0.25 * np.sin(2 * np.pi * hz * t) * fade for hz in (660, 880)]
    return np.concatenate(notes).astype(np.float32)


def wake_tone(rate: int = 24000, rising: bool = True) -> np.ndarray:
    """A short soft blip: rising when listening starts, falling when it gives up."""
    t = np.arange(int(rate * 0.12)) / rate
    start, end = (520, 780) if rising else (700, 440)
    frequency = np.linspace(start, end, len(t))
    envelope = np.sin(np.pi * t / t[-1]) ** 2
    return (0.18 * np.sin(2 * np.pi * np.cumsum(frequency) / rate) * envelope).astype(np.float32)


def load_sound(cfg: argparse.Namespace, name: str | None) -> tuple[np.ndarray, int] | None:
    """An alarm sound from --sounds-dir by name (with or without its extension)."""
    if not name:
        return None
    folder = Path(cfg.sounds_dir)
    candidate = Path(name).name  # never outside the sounds folder
    options = [folder / candidate] + [folder / f"{candidate}{ext}" for ext in (".wav", ".flac", ".ogg", ".mp3")]
    for path in options:
        if path.is_file():
            try:
                return sf.read(str(path), dtype="float32")
            except Exception as exc:
                log_event("sound.error", sound=name, error=str(exc))
    return None


class LocalVoice:
    """An offline sherpa-onnx voice, loaded the first time it is needed."""

    def __init__(self, cfg: argparse.Namespace) -> None:
        self.cfg = cfg
        self.tts = None
        self.lock = threading.Lock()

    def speak(self, text: str) -> tuple[np.ndarray, int]:
        # sherpa-onnx 2 no longer turns text into phonemes for Piper voices, so the
        # piper-tts package (which brings its own phonemizer) speaks the same voice files.
        try:
            from piper_tts import PiperVoice
        except ImportError:
            from piper import PiperVoice

        with self.lock:
            if self.tts is None:
                self.tts = PiperVoice.load(self.cfg.tts_files["model"])
            chunks = list(self.tts.synthesize(text))
        if not chunks:
            return np.zeros(0, dtype=np.float32), 22050
        audio = np.concatenate([chunk.audio_float_array for chunk in chunks]).astype(np.float32)
        return audio, chunks[0].sample_rate


def synthesize(cfg: argparse.Namespace, text: str) -> tuple[np.ndarray, int] | None:
    """Speech for text: from the Core, else (or always, if asked) from the offline voice."""
    local = getattr(cfg, "local_voice", None)
    if local and cfg.local_tts == "always":
        return local.speak(text)
    try:
        return fetch_speech(cfg, text)
    except Exception as exc:
        log_event("speech.error", error=str(exc), fallback=bool(local))
        if local:
            return local.speak(text)
        return None


class Speaker:
    """One place that plays audio, so ringing can be stopped from another thread."""

    def __init__(self, cfg: argparse.Namespace) -> None:
        self.cfg = cfg
        self.lock = threading.Lock()

    def play(self, samples: np.ndarray, rate: int, stop: threading.Event | None = None) -> None:
        if self.cfg.mute or (stop and stop.is_set()):
            return
        import sounddevice as sd

        with self.lock:
            sd.play(samples, rate, device=self.cfg.output_device)
        # Wait in small steps so a stop request is noticed quickly.
        duration = len(samples) / rate
        end = time.time() + duration + 0.2
        while time.time() < end:
            if stop and stop.is_set():
                sd.stop()
                return
            time.sleep(0.05)
        sd.wait()

    def interrupt(self) -> None:
        import sounddevice as sd

        sd.stop()


def speak(cfg: argparse.Namespace, speaker: Speaker, text: str, chime: bool = False, repeat: int = 1, during: str = "speaking", after: str = "idle") -> None:
    """
    Speak through the Core's text-to-speech. Failures never stop the satellite.
    during/after are the states shown in the app: "Still thinking." keeps showing thinking.
    """
    if cfg.mute or not text.strip():
        return

    speech = None
    try:
        speech = synthesize(cfg, text)
    except Exception as exc:
        log_event("speech.error", error=str(exc))

    post(cfg, "/api/v1/satellite/state", {"state": during})
    try:
        for _ in range(max(1, min(repeat, 5))):
            # The chime still sounds when speech is unavailable, so alarms are heard.
            if chime:
                speaker.play(chime_tone(), 24000)
            if speech:
                speaker.play(*speech)
    except Exception as exc:
        log_event("speaker.error", error=str(exc))
    finally:
        post(cfg, "/api/v1/satellite/state", {"state": after})


class Ringer:
    """
    Rings an alarm or timer in the background (its sound, then the spoken text, again
    and again) until it is stopped, dismissed in the Core, or --ring-seconds pass.
    The microphone keeps listening, so "hey jarvis, stop" works while it rings.
    """

    def __init__(self, cfg: argparse.Namespace, speaker: Speaker) -> None:
        self.cfg = cfg
        self.speaker = speaker
        self.stop_event = threading.Event()
        self.thread: threading.Thread | None = None
        self.kind: str | None = None
        self.last_rang = 0.0

    @property
    def ringing(self) -> bool:
        return bool(self.thread and self.thread.is_alive())

    def ring(self, item: dict) -> None:
        self.stop()
        self.stop_event = threading.Event()
        self.kind = str(item.get("kind") or "alarm")
        self.last_rang = time.time()
        self.thread = threading.Thread(target=self._loop, args=(item, self.stop_event), daemon=True)
        self.thread.start()

    def _loop(self, item: dict, stop: threading.Event) -> None:
        text = str(item.get("text") or "")
        speech = None
        if text and not self.cfg.mute:
            try:
                speech = fetch_speech(self.cfg, text)
            except Exception as exc:
                log_event("speech.error", error=str(exc))
        sound = load_sound(self.cfg, item.get("sound")) or (chime_tone(), 24000)
        end = time.time() + self.cfg.ring_seconds
        post(self.cfg, "/api/v1/satellite/state", {"state": "speaking"})
        log_event("ring.start", kind=self.kind, text=text)
        try:
            while not stop.is_set() and time.time() < end:
                self.speaker.play(*sound, stop=stop)
                if speech and not stop.is_set():
                    self.speaker.play(*speech, stop=stop)
                stop.wait(1.0)
        except Exception as exc:
            log_event("speaker.error", error=str(exc))
        finally:
            log_event("ring.stop", kind=self.kind)
            post(self.cfg, "/api/v1/satellite/state", {"state": "idle"})

    def stop(self) -> bool:
        if not self.ringing:
            return False
        self.stop_event.set()
        self.speaker.interrupt()
        if self.thread:
            self.thread.join(timeout=2)
        return True


class MediaPlayer:
    """Plays music and radio the Core sends here, and says when a track ends."""

    def __init__(self, cfg: argparse.Namespace) -> None:
        self.cfg = cfg
        self.lock = threading.Lock()
        self.process: subprocess.Popen | None = None
        self.generation = 0

    @property
    def playing(self) -> bool:
        return bool(self.process and self.process.poll() is None)

    def binary(self) -> str | None:
        if self.cfg.player != "auto":
            return self.cfg.player
        return shutil.which("mpv") or shutil.which("ffplay")

    def command(self, payload: dict) -> None:
        action = payload.get("action")
        if action == "play":
            self.play(payload)
        elif action == "stop":
            self.stop()

    def arguments(self, binary: str, url: str, payload: dict) -> list[str]:
        volume = str(int(payload.get("volume") or 70))
        start = float(payload.get("startAt") or 0)
        # Local files are streamed from the Core, which wants the API token.
        token = self.cfg.api_token if url.startswith(self.cfg.core_url.rstrip("/")) else ""
        if Path(binary).name.lower().startswith("ffplay"):
            args = [binary, "-nodisp", "-autoexit", "-loglevel", "error", "-volume", volume]
            if start > 0:
                args += ["-ss", f"{start:.1f}"]
            if token:
                args += ["-headers", f"Authorization: Bearer {token}\r\n"]
            return args + ["-i", url]
        args = [binary, "--no-video", "--really-quiet", f"--volume={volume}"]
        if start > 0:
            args.append(f"--start={start:.1f}")
        if token:
            args.append(f"--http-header-fields=Authorization: Bearer {token}")
        return args + ["--", url]

    def play(self, payload: dict) -> None:
        self.stop()
        url = str(payload.get("url") or "")
        if url.startswith("/"):
            url = self.cfg.core_url.rstrip("/") + url
        binary = self.binary()
        if self.cfg.mute or not binary or not url.startswith(("http://", "https://")):
            reason = "muted" if self.cfg.mute else "no player (install mpv or ffplay)" if not binary else "bad URL"
            post(self.cfg, "/api/v1/satellite/media", {"event": "error", "error": reason})
            return
        with self.lock:
            self.generation += 1
            generation = self.generation
            self.process = subprocess.Popen(
                self.arguments(binary, url, payload),
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
            )
            process = self.process
        log_event("media.play", title=payload.get("title"))
        threading.Thread(target=self.wait, args=(process, generation), daemon=True).start()

    def wait(self, process: subprocess.Popen, generation: int) -> None:
        code = process.wait()
        error = (process.stderr.read() if process.stderr else b"").decode(errors="replace")[-300:]
        with self.lock:
            if generation != self.generation:
                return  # stopped or replaced on purpose
            self.process = None
        event = {"event": "ended"} if code == 0 else {"event": "error", "error": error.strip() or f"exit {code}"}
        post(self.cfg, "/api/v1/satellite/media", event)

    def stop(self) -> None:
        with self.lock:
            self.generation += 1
            process, self.process = self.process, None
        if process and process.poll() is None:
            process.terminate()


# ---------------------------------------------------------------- Core events


def for_this_satellite(cfg: argparse.Namespace, device) -> bool:
    return not device or str(device).strip().casefold() == cfg.name.strip().casefold()


def read_media_command(cfg: argparse.Namespace, raw: str) -> dict | None:
    """Return a media command in a Core event if it is meant for this satellite."""
    event = json.loads(raw)
    if event.get("type") != "media.output":
        return None
    payload = event.get("payload") or {}
    device = str(payload.get("device") or "")
    return payload if device.strip().casefold() == cfg.name.strip().casefold() else None


def read_announcement(cfg: argparse.Namespace, raw: str) -> dict | None:
    """Return the announcement in a Core event if it is meant for this satellite."""
    event = json.loads(raw)
    if event.get("type") != "voice.announce":
        return None
    payload = event.get("payload") or {}
    return payload if for_this_satellite(cfg, payload.get("device")) else None


def listen_for_events(cfg: argparse.Namespace, announcements: queue.Queue, media: MediaPlayer, ringer: Ringer) -> None:
    """Follow the Core's event stream, reconnecting whenever it drops."""
    import websocket

    # http -> ws and https -> wss
    url = "ws" + cfg.core_url.rstrip("/")[4:] + "/api/v1/events"

    def on_message(_socket, raw) -> None:
        try:
            if json.loads(raw).get("type") == "alarm.dismissed":
                ringer.stop()
                return
            command = read_media_command(cfg, raw)
            if command:
                media.command(command)
                return
            announcement = read_announcement(cfg, raw)
            if announcement:
                announcements.put(announcement)
        except Exception as exc:
            log_event("events.error", error=str(exc))

    def on_error(_socket, exc) -> None:
        log_event("events.error", error=str(exc))

    while True:
        websocket.WebSocketApp(
            url,
            header=[f"{key}: {value}" for key, value in auth_headers(cfg).items()],
            on_message=on_message,
            on_error=on_error,
        ).run_forever(ping_interval=30, ping_timeout=10)
        time.sleep(5)


# ---------------------------------------------------------------- conversation


class Conversation:
    """What happens to each thing said after the wake word."""

    def __init__(self, cfg: argparse.Namespace, speaker: Speaker, ringer: Ringer, media: MediaPlayer) -> None:
        self.cfg = cfg
        self.speaker = speaker
        self.ringer = ringer
        self.media = media
        # Approvals waiting for a spoken yes or no.
        self.pending: list[dict] = []

    def handle(self, text: str) -> tuple[str, float]:
        """
        Returns what to say and how long to keep listening afterwards without the
        wake word (0 to go back to waiting for it).
        """
        said = normalise(text)

        if self.pending:
            if said in YES_PHRASES:
                return self.decide("once"), 0
            if said in NO_PHRASES:
                return self.decide("deny"), 0
            # Something else: it is a new request; the approval stays in the app.
            self.pending = []

        if said in STOP_PHRASES:
            return self.stop(), 0

        result = post(self.cfg, "/api/v1/satellite/transcript", {"text": text, "respond": True})
        if not result:
            return "Sorry, I couldn't reach Jarvis.", 0
        reply = str(result.get("reply") or "")
        log_event("assistant.reply", text=reply[:500])
        # The Core sends a version made for listening (no markdown, long lists cut down).
        spoken = str(result.get("speech") or reply)

        approvals = result.get("approvals") or []
        if approvals and self.cfg.voice_approvals:
            self.pending = approvals
            tools = ", ".join(sorted({str(item.get("tool")) for item in approvals}))
            prompt = f"{reply} Should I go ahead?" if reply else f"I need your approval to run {tools}. Should I go ahead?"
            return prompt, 8

        listen = self.cfg.follow_up
        asked = bool(result.get("question")) if "question" in result else reply.rstrip().endswith("?")
        if not listen and not self.cfg.no_follow_up_questions and asked:
            listen = 8
        return spoken, listen

    def decide(self, decision: str) -> str:
        approvals, self.pending = self.pending, []
        failures = 0
        for approval in approvals:
            result = post(self.cfg, f"/api/v1/approvals/{approval.get('id')}", {"decision": decision})
            if not result or (decision == "once" and not result.get("ok")):
                failures += 1
        if decision == "deny":
            return "Okay, I won't."
        return "Done." if not failures else "Sorry, that didn't work."

    def stop(self) -> str:
        """A bare "stop": silence an alarm (and dismiss it), or stop the music."""
        if self.ringer.ringing or time.time() - self.ringer.last_rang < 600:
            self.ringer.stop()
            if self.ringer.kind == "alarm":
                post(self.cfg, "/api/v1/alarms/dismiss", {})
            self.ringer.last_rang = 0
            return ""
        if self.media.playing:
            self.media.stop()
            post(self.cfg, "/api/v1/media/stop", {})
            return ""
        return ""


def main() -> int:
    cfg = args()
    folder = Path(cfg.models_dir)
    if cfg.list_models:
        print(model_store.describe(folder))
        return 0
    resolve_models(cfg)
    if cfg.download_only:
        print(model_store.describe(folder))
        return 0
    if cfg.test_file:
        return test_file(cfg)

    import sounddevice as sd

    if cfg.device is not None:
        sd.default.device[0] = cfg.device
    if not len(sd.query_devices()):
        print("No microphone devices found", file=sys.stderr)
        return 2

    kws = create_keyword_spotter(cfg)
    vad = create_vad(cfg)
    recognizer = create_recognizer(cfg)
    kws_stream = kws.create_stream()

    cfg.local_voice = LocalVoice(cfg) if cfg.tts_files else None
    speaker = Speaker(cfg)
    ringer = Ringer(cfg, speaker)
    media = MediaPlayer(cfg)
    conversation = Conversation(cfg, speaker, ringer, media)
    announcements: queue.Queue = queue.Queue()
    threading.Thread(target=listen_for_events, args=(cfg, announcements, media, ringer), daemon=True).start()
    # Tells the Core this satellite exists, so it can be chosen as a speaker.
    post(cfg, "/api/v1/satellite/state", {"state": "idle"})

    state = "wake"
    deadline = 0.0
    busy: dict = {}
    level_sum, level_count, level_peak, level_at = 0.0, 0, 0.0, time.time()

    device_index = cfg.device if cfg.device is not None else sd.default.device[0]
    try:
        device_name = str(sd.query_devices(device_index)["name"])
    except Exception:  # noqa: BLE001 - a name is only for display
        device_name = ""
    log_event(
        "satellite.ready",
        sampleRate=SAMPLE_RATE,
        device=device_index,
        deviceName=device_name,
        name=cfg.name,
        wakeWords=cfg.wake_words,
        asr=cfg.asr,
        mode=asr_provider(cfg),
        gpu=getattr(cfg, "gpu_note", ""),
    )

    with sd.InputStream(channels=1, dtype="float32", samplerate=SAMPLE_RATE, device=cfg.device) as microphone:

        def drain() -> None:
            """Drop what the microphone heard while Jarvis was talking, or it answers itself."""
            nonlocal kws_stream
            waiting = microphone.read_available
            if waiting:
                microphone.read(waiting)
            vad.reset()
            kws_stream = kws.create_stream()

        def say(text: str, chime: bool = False, repeat: int = 1, during: str = "speaking", after: str = "idle") -> None:
            speak(cfg, speaker, text, chime, repeat, during, after)
            drain()

        def listen(seconds: float, sound: bool) -> None:
            nonlocal state, deadline
            if sound and not cfg.no_wake_sound and not cfg.mute:
                speaker.play(wake_tone(), 24000)
            drain()
            state = "command"
            deadline = time.time() + seconds
            post(cfg, "/api/v1/satellite/state", {"state": "listening"})

        while True:
            if state == "wake" and not announcements.empty():
                item = announcements.get()
                if item.get("kind") in ("alarm", "timer"):
                    ringer.ring(item)
                else:
                    say(str(item.get("text", "")), chime=bool(item.get("chime")), repeat=int(item.get("repeat") or 1))

            samples, _ = microphone.read(SAMPLES_PER_READ)
            samples = np.copy(samples.reshape(-1))

            # How loud the microphone is, every 2 seconds, so a silent or wrong microphone shows up in the app.
            level_sum += float(np.square(samples).sum())
            level_count += samples.size
            level_peak = max(level_peak, float(np.abs(samples).max()) if samples.size else 0.0)
            if time.time() - level_at >= 2:
                log_event("level", rms=round((level_sum / max(level_count, 1)) ** 0.5, 5), peak=round(level_peak, 4))
                level_sum, level_count, level_peak, level_at = 0.0, 0, 0.0, time.time()

            if state == "busy":
                kws_stream.accept_waveform(SAMPLE_RATE, samples)
                while kws.is_ready(kws_stream):
                    kws.decode_stream(kws_stream)
                if kws.get_result(kws_stream):
                    # A new "Hey Jarvis" while waiting: drop the slow answer and listen again.
                    kws.reset_stream(kws_stream)
                    busy["cancelled"] = True
                    log_event("wake", keyword="(while thinking)")
                    listen(cfg.command_timeout, sound=True)
                    continue
                if busy["done"]:
                    reply, keep_listening = busy["result"]
                    log_event("assistant.done", seconds=round(time.time() - busy["started"], 1))
                    if reply:
                        say(reply)
                    if keep_listening > 0:
                        listen(keep_listening, sound=True)
                    else:
                        state = "wake"
                        kws_stream = kws.create_stream()
                        post(cfg, "/api/v1/satellite/state", {"state": "idle"})
                elif not busy["nudged"] and time.time() - busy["started"] > 15:
                    busy["nudged"] = True
                    # Still working on it: the app keeps showing "thinking", not "speaking".
                    say("Still thinking.", during="thinking", after="thinking")
                continue

            if state == "wake":
                kws_stream.accept_waveform(SAMPLE_RATE, samples)
                while kws.is_ready(kws_stream):
                    kws.decode_stream(kws_stream)
                keyword = kws.get_result(kws_stream)
                if keyword:
                    kws.reset_stream(kws_stream)
                    # Quiet a ringing alarm so the command can be heard; "stop" then dismisses it.
                    ringer.stop()
                    log_event("wake", keyword=keyword)
                    post(cfg, "/api/v1/satellite/wake", {"keyword": keyword}, timeout=5)
                    listen(cfg.command_timeout, sound=True)
                continue

            vad.accept_waveform(samples)

            if time.time() > deadline and vad.empty() and not vad.is_speech_detected():
                state = "wake"
                conversation.pending = []
                kws_stream = kws.create_stream()
                post(cfg, "/api/v1/satellite/state", {"state": "idle"})
                continue

            while not vad.empty():
                segment = np.asarray(vad.front.samples, dtype=np.float32)
                vad.pop()

                text = transcribe(recognizer, segment)
                if not text:
                    continue
                log_event("transcript", text=text)
                post(cfg, "/api/v1/satellite/state", {"state": "thinking"}, timeout=5)

                # The AI can take a while: ask it in the background and keep listening,
                # so "Hey Jarvis" still works (and cancels the wait) meanwhile.
                job = {"done": False, "result": ("", 0.0), "started": time.time(), "nudged": False}

                def work(job: dict = job, text: str = text) -> None:
                    try:
                        job["result"] = conversation.handle(text)
                    except Exception as exc:  # noqa: BLE001 - the user hears the failure instead
                        log_event("conversation.error", error=str(exc))
                        job["result"] = ("Sorry, something went wrong.", 0.0)
                    job["done"] = True

                threading.Thread(target=work, daemon=True).start()
                busy = job
                state = "busy"
                kws_stream = kws.create_stream()
                break


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        log_event("satellite.stopped")
