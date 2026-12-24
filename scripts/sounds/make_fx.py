"""
Synthesises the Jarvis interface sound effects (original, made from sine waves here, so
free to ship) into apps/jarvis_ui/assets/sounds/*.wav.

    python scripts/sounds/make_fx.py

Needs numpy. To use your own sound instead of one of these, put a file with the same
name (boot, blip, online, notify, listen, error, click) and an .mp3/.wav/.ogg extension
in the Core's data/sounds folder: the app plays that one instead.
"""
from __future__ import annotations

import wave
from pathlib import Path

import numpy as np

RATE = 44100
OUT = Path(__file__).resolve().parents[2] / "apps" / "jarvis_ui" / "assets" / "sounds"


def t(seconds: float) -> np.ndarray:
    return np.arange(int(RATE * seconds)) / RATE


def tone(freq, seconds: float, harmonics=((1, 1.0),)) -> np.ndarray:
    """A tone whose frequency may change over time (freq: a number or an array)."""
    times = t(seconds)
    f = np.broadcast_to(np.asarray(freq, dtype=float), times.shape)
    phase = 2 * np.pi * np.cumsum(f) / RATE
    return sum(level * np.sin(phase * n) for n, level in harmonics)


def envelope(n: int, attack: float, release: float, curve: float = 3.0) -> np.ndarray:
    env = np.ones(n)
    a = max(1, int(RATE * attack))
    r = max(1, int(RATE * release))
    env[:a] = np.linspace(0, 1, a) ** 2
    env[-r:] *= np.linspace(1, 0, r) ** curve
    return env


def save(name: str, signal: np.ndarray, peak: float = 0.8) -> None:
    signal = signal / (np.max(np.abs(signal)) or 1) * peak
    OUT.mkdir(parents=True, exist_ok=True)
    with wave.open(str(OUT / f"{name}.wav"), "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(RATE)
        file.writeframes((signal * 32767).astype("<i2").tobytes())
    print(f"{name}.wav  {len(signal) / RATE:.2f}s")


def boot() -> np.ndarray:
    """Power-up: a low hum that swells while a filtered sweep rises, ending in a shimmer."""
    seconds = 2.8
    n = len(t(seconds))
    hum = tone(55, seconds, ((1, 1.0), (2, 0.5), (3, 0.2))) * np.linspace(0.2, 1, n)
    sweep_freq = np.geomspace(180, 1400, n)
    sweep = tone(sweep_freq, seconds, ((1, 1.0), (2, 0.25))) * np.linspace(0, 1, n) ** 2 * 0.5
    shimmer = tone(2640, seconds, ((1, 1.0),)) * (np.linspace(0, 1, n) ** 6) * 0.15
    # A slow pulse so it feels alive.
    pulse = 0.85 + 0.15 * np.sin(2 * np.pi * 3 * t(seconds))
    return (hum * 0.6 + sweep + shimmer) * pulse * envelope(n, 0.4, 0.5, 2)


def blip() -> np.ndarray:
    seconds = 0.07
    return tone(1900, seconds, ((1, 1.0), (2, 0.2))) * envelope(len(t(seconds)), 0.002, 0.065, 4)


def online() -> np.ndarray:
    """Two rising bell notes."""
    def bell(freq: float, seconds: float) -> np.ndarray:
        n = len(t(seconds))
        return tone(freq, seconds, ((1, 1.0), (2, 0.35), (3, 0.12), (4.2, 0.08))) * envelope(n, 0.005, seconds - 0.01, 5)

    first = bell(880, 0.5)
    second = bell(1318.5, 0.9)
    out = np.zeros(int(RATE * 1.1))
    out[: len(first)] += first
    start = int(RATE * 0.16)
    out[start : start + len(second)] += second * 0.9
    return out


def notify() -> np.ndarray:
    a = tone(1250, 0.09, ((1, 1.0), (2, 0.2))) * envelope(len(t(0.09)), 0.003, 0.08, 3)
    b = tone(1670, 0.16, ((1, 1.0), (2, 0.2))) * envelope(len(t(0.16)), 0.003, 0.15, 3)
    return np.concatenate([a, np.zeros(int(RATE * 0.03)), b])


def listen() -> np.ndarray:
    seconds = 0.28
    n = len(t(seconds))
    return tone(np.geomspace(620, 1450, n), seconds, ((1, 1.0), (2, 0.15))) * envelope(n, 0.01, 0.12, 3)


def error() -> np.ndarray:
    a = tone(520, 0.14, ((1, 1.0), (3, 0.25))) * envelope(len(t(0.14)), 0.004, 0.12, 2)
    b = tone(370, 0.24, ((1, 1.0), (3, 0.25))) * envelope(len(t(0.24)), 0.004, 0.22, 2)
    return np.concatenate([a, np.zeros(int(RATE * 0.04)), b])


def click() -> np.ndarray:
    seconds = 0.035
    return tone(2600, seconds) * envelope(len(t(seconds)), 0.001, 0.033, 6)


if __name__ == "__main__":
    save("boot", boot(), 0.7)
    save("blip", blip(), 0.5)
    save("online", online(), 0.7)
    save("notify", notify(), 0.6)
    save("listen", listen(), 0.6)
    save("error", error(), 0.6)
    save("click", click(), 0.4)
