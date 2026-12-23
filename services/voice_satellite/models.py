"""
Downloads and finds the sherpa-onnx models the satellite needs, and writes the
wake-word file from plain phrases such as "hey jarvis".

Models come from the sherpa-onnx GitHub releases and are kept in a models folder
(by default next to this file). Nothing is downloaded unless asked.
"""

from __future__ import annotations

import shutil
import sys
import tarfile
from dataclasses import dataclass
from pathlib import Path

import requests

RELEASES = "https://github.com/k2-fsa/sherpa-onnx/releases/download"


@dataclass(frozen=True)
class ModelSpec:
    key: str
    kind: str  # kws, vad, asr or tts
    url: str
    description: str
    # Archives unpack into this folder; single files are saved under this name.
    target: str
    # Approximate download size, checked against the free space first.
    download_mb: int = 0
    # Files in the archive that are never used (full-precision copies of int8
    # models, sample audio), left out when unpacking to save disk space.
    skip: tuple[str, ...] = ()



# Whisper sizes: (key, release name, description, download MB). ".en" models are English only.
WHISPER = [
    ("tiny-en", "tiny.en", "tiny, English: smallest and fastest, for a Raspberry Pi; least accurate", 112),
    ("base-en", "base.en", "base, English: small and fast, a little better than tiny", 198),
    ("small-en", "small.en", "small, English: good accuracy, still quick on most PCs", 606),
    ("medium-en", "medium.en", "medium, English: very accurate, slow without a fast CPU", 1817),
    ("large-v2", "large-v2", "large v2, many languages: very accurate, slow on a CPU", 1081),
    ("large-v3", "large-v3", "large v3, many languages: the most accurate Whisper, slow on a CPU", 1018),
    ("turbo", "turbo", "large v3 turbo, many languages: nearly large-v3 accuracy, much faster", 537),
]

MODELS: dict[str, ModelSpec] = {
    spec.key: spec
    for spec in [
        ModelSpec(
            "kws-en",
            "kws",
            f"{RELEASES}/kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2",
            "English wake-word spotter (3.3M parameters, any phrase)",
            "sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01",
        ),
        ModelSpec(
            "silero-vad",
            "vad",
            f"{RELEASES}/asr-models/silero_vad.onnx",
            "Silero voice activity detector",
            "silero_vad.onnx",
        ),
        ModelSpec(
            "sensevoice",
            "asr",
            f"{RELEASES}/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17.tar.bz2",
            "SenseVoice speech recognition: English, Chinese, Japanese, Korean, Cantonese (1 GB download, 240 MB installed)",
            "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17",
            1000,
            ("model.onnx", "test_wavs"),
        ),
        ModelSpec(
            "parakeet-en",
            "asr",
            f"{RELEASES}/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2",
            "NVIDIA Parakeet TDT 0.6B v2, English only: the most accurate, best with names and songs (480 MB download, 640 MB installed)",
            "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8",
            1200,
            ("test_wavs",),
        ),
        *[
            ModelSpec(
                f"whisper-{key}",
                "asr",
                f"{RELEASES}/asr-models/sherpa-onnx-whisper-{name}.tar.bz2",
                f"OpenAI Whisper {label} ({size} MB download)",
                f"sherpa-onnx-whisper-{name}",
                size,
                # Only the int8 copies are used: leave the full-precision ones packed.
                (f"{name}-encoder.onnx", f"{name}-decoder.onnx", "test_wavs"),
            )
            for key, name, label, size in WHISPER
        ],
        *[
            ModelSpec(
                f"tts-{voice}",
                "tts",
                f"{RELEASES}/tts-models/vits-piper-{voice}.tar.bz2",
                f"Offline voice: {label} (about 65 MB)",
                f"vits-piper-{voice}",
                65,
            )
            for voice, label in [
                ("en_GB-alan-medium", "UK English, male"),
                ("en_GB-southern_english_female-medium", "UK English, female"),
                ("en_GB-northern_english_male-medium", "UK English, northern, male"),
                ("en_GB-jenny_dioco-medium", "UK English, female"),
                ("en_US-amy-low", "US English, female, small"),
            ]
        ],
    ]
}

WHISPER_KEYS = [f"whisper-{key}" for key, *_ in WHISPER]
ASR_MODELS = [key for key, spec in MODELS.items() if spec.kind == "asr"]
DEFAULT_ASR = "parakeet-en"
TTS_MODELS = [key for key, spec in MODELS.items() if spec.kind == "tts"]
DEFAULT_TTS = "tts-en_GB-alan-medium"
DEFAULT_WAKE_WORDS = ["hey jarvis", "jarvis"]


def log(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def download(url: str, destination: Path) -> None:
    """Downloads to a .part file first, so a broken download is never mistaken for a model."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    partial = destination.with_name(destination.name + ".part")
    with requests.get(url, stream=True, timeout=60) as response:
        response.raise_for_status()
        total = int(response.headers.get("content-length") or 0)
        done = 0
        last = -1
        with open(partial, "wb") as handle:
            for chunk in response.iter_content(chunk_size=1 << 20):
                handle.write(chunk)
                done += len(chunk)
                percent = done * 100 // total if total else -1
                if percent != last and percent % 10 == 0:
                    last = percent
                    log(f"  {destination.name}: {percent}%")
    partial.replace(destination)


def skipped(name: str, skip: tuple[str, ...]) -> bool:
    """True when any part of the member's path is one of the names to leave out."""
    return any(part in skip for part in Path(name).parts[1:])


def extract(archive: Path, folder: Path, skip: tuple[str, ...] = ()) -> None:
    with tarfile.open(archive, "r:*") as tar:
        root = folder.resolve()
        members = [member for member in tar.getmembers() if not skipped(member.name, skip)]
        for member in members:
            target = (folder / member.name).resolve()
            if root not in target.parents and target != root:
                raise RuntimeError(f"Unsafe path in {archive.name}: {member.name}")
            if member.issym() or member.islnk():
                raise RuntimeError(f"Links are not allowed in {archive.name}: {member.name}")
        if hasattr(tarfile, "data_filter"):
            tar.extractall(folder, members=members, filter="data")
        else:
            tar.extractall(folder, members=members)


def check_space(models_dir: Path, spec: ModelSpec, archive_present: bool = False) -> None:
    """Stops with a clear message, rather than filling the disk, when a model will not fit."""
    if not spec.download_mb:
        return
    models_dir.mkdir(parents=True, exist_ok=True)
    free_mb = shutil.disk_usage(models_dir).free // (1 << 20)
    # The archive, plus room to unpack the files that are kept.
    need_mb = (0 if archive_present else spec.download_mb) + min(spec.download_mb, 300) + 50
    if free_mb < need_mb:
        raise SystemExit(
            f"Not enough disk space for {spec.description}: about {need_mb} MB is needed and "
            f"{free_mb} MB is free in {models_dir}. Free some space, give --models-dir on another "
            f"drive (VOICE_SATELLITE_MODELS_DIR for the Core's satellite), or use --asr whisper-tiny-en."
        )


def installed(models_dir: Path, key: str) -> bool:
    return (models_dir / MODELS[key].target).exists()


def ensure(models_dir: Path, key: str) -> Path:
    """The model's file or folder, downloading it first if it is missing."""
    spec = MODELS[key]
    target = models_dir / spec.target
    if target.exists():
        return target
    log(f"Downloading {spec.description}")
    if spec.url.endswith(".tar.bz2"):
        archive = models_dir / Path(spec.url).name
        check_space(models_dir, spec, archive.exists())
        if not archive.exists():
            download(spec.url, archive)
        # Unpack beside the models, then move into place, so a stopped unpack never
        # leaves a half-filled folder that looks installed.
        staging = models_dir / f".unpacking-{key}"
        shutil.rmtree(staging, ignore_errors=True)
        log(f"  unpacking {archive.name}")
        extract(archive, staging, spec.skip)
        unpacked = staging / spec.target
        if not unpacked.exists():
            shutil.rmtree(staging, ignore_errors=True)
            raise RuntimeError(f"{archive.name} did not contain {spec.target}")
        try:
            unpacked.replace(target)
        except OSError:
            # Another copy (the Core's satellite and a manual run) finished first, or a virus
            # scan held the folder: fine when the model is now in place.
            if not target.exists():
                raise
        shutil.rmtree(staging, ignore_errors=True)
        archive.unlink(missing_ok=True)
    else:
        check_space(models_dir, spec)
        download(spec.url, target)
    return target


def pick(folder: Path, pattern: str, prefer_int8: bool = True) -> str:
    """One file in folder matching pattern, preferring int8 (faster on CPU) when asked."""
    matches = sorted(folder.glob(pattern))
    if not matches:
        raise FileNotFoundError(f"No {pattern} in {folder}")
    int8 = [path for path in matches if ".int8." in path.name]
    plain = [path for path in matches if ".int8." not in path.name]
    ordered = (int8 + plain) if prefer_int8 else (plain + int8)
    return str(ordered[0])


def kws_files(folder: Path) -> dict[str, str]:
    # The non-int8 spotter is already tiny and is noticeably more accurate.
    return {
        "tokens": str(folder / "tokens.txt"),
        "encoder": pick(folder, "encoder-*.onnx", prefer_int8=False),
        "decoder": pick(folder, "decoder-*.onnx", prefer_int8=False),
        "joiner": pick(folder, "joiner-*.onnx", prefer_int8=False),
        "bpe": str(folder / "bpe.model"),
    }


def asr_files(key: str, folder: Path) -> dict[str, str]:
    if key == "sensevoice":
        return {"model": pick(folder, "model*.onnx"), "tokens": str(folder / "tokens.txt")}
    if key == "parakeet-en":
        return {
            "encoder": pick(folder, "encoder*.onnx"),
            "decoder": pick(folder, "decoder*.onnx"),
            "joiner": pick(folder, "joiner*.onnx"),
            "tokens": str(folder / "tokens.txt"),
        }
    if key in WHISPER_KEYS:
        return {
            "encoder": pick(folder, "*encoder*.onnx"),
            "decoder": pick(folder, "*decoder*.onnx"),
            "tokens": pick(folder, "*tokens.txt"),
        }
    raise ValueError(f"Unknown speech model {key}")


def tts_files(folder: Path) -> dict[str, str]:
    """The files of a sherpa-onnx VITS (Piper) voice."""
    models = [path for path in sorted(folder.glob("*.onnx"))]
    if not models:
        raise FileNotFoundError(f"No .onnx voice in {folder}")
    return {
        "model": str(models[0]),
        "tokens": str(folder / "tokens.txt"),
        "data_dir": str(folder / "espeak-ng-data") if (folder / "espeak-ng-data").exists() else "",
    }


def keyword_label(phrase: str) -> str:
    return "_".join(phrase.upper().split())


def write_keywords(
    phrases: list[str], tokens: str, bpe_model: str, destination: Path, boost: float | None = None, threshold: float | None = None
) -> Path:
    """
    Turns phrases into the spotter's keywords file: one line of BPE tokens per phrase,
    labelled with @HEY_JARVIS so the spotter reports which one it heard.
    """
    # sentencepiece directly: sherpa_onnx.text2token would also need pypinyin.
    import sentencepiece

    cleaned = [" ".join(phrase.upper().split()) for phrase in phrases if phrase.strip()]
    if not cleaned:
        raise ValueError("Give at least one wake word")
    processor = sentencepiece.SentencePieceProcessor(model_file=bpe_model)
    known = {line.split()[0] for line in Path(tokens).read_text(encoding="utf-8").splitlines() if line.strip()}
    encoded = []
    for phrase in cleaned:
        pieces = processor.encode(phrase, out_type=str)
        unknown = [piece for piece in pieces if piece not in known]
        if unknown:
            raise ValueError(f'The wake word "{phrase}" has pieces the model does not know: {unknown}')
        encoded.append(pieces)
    lines = []
    for phrase, pieces in zip(cleaned, encoded):
        line = " ".join(str(piece) for piece in pieces)
        if boost is not None:
            line += f" :{boost}"
        if threshold is not None:
            line += f" #{threshold}"
        lines.append(f"{line} @{keyword_label(phrase)}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return destination


def describe(models_dir: Path) -> str:
    rows = []
    for key, spec in MODELS.items():
        state = "installed" if installed(models_dir, key) else "not downloaded"
        rows.append(f"  {key:<16} {spec.kind:<4} {state:<15} {spec.description}")
    return "\n".join(rows)
