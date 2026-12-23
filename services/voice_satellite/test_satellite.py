"""Unit tests for the satellite's logic. Run: python -m unittest test_satellite.py"""

from __future__ import annotations

import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
import soundfile as sf

import models
import satellite


def config(**overrides):
    cfg = satellite.args(["--name", "kitchen"])
    for key, value in overrides.items():
        setattr(cfg, key, value)
    return cfg


class FakeRinger:
    def __init__(self, ringing=False, kind="alarm"):
        self._ringing = ringing
        self.kind = kind
        self.last_rang = time.time() if ringing else 0.0
        self.stopped = False

    @property
    def ringing(self):
        return self._ringing

    def stop(self):
        self.stopped = True
        self._ringing = False
        return True


class FakeMedia:
    def __init__(self, playing=False):
        self.playing = playing
        self.stopped = False

    def stop(self):
        self.stopped = True
        self.playing = False


class ConversationTests(unittest.TestCase):
    def conversation(self, cfg=None, ringer=None, media=None):
        return satellite.Conversation(cfg or config(), None, ringer or FakeRinger(), media or FakeMedia())

    def test_normalise(self):
        self.assertEqual(satellite.normalise("  Yes, please! "), "yes please")
        self.assertEqual(satellite.normalise("Don't."), "don't")

    def test_a_reply_is_spoken_and_questions_get_a_follow_up(self):
        replies = iter([{"reply": "It is 3 pm."}, {"reply": "Which room?"}])
        with mock.patch.object(satellite, "post", side_effect=lambda *a, **k: next(replies)) as post:
            talk = self.conversation()
            self.assertEqual(talk.handle("what time is it"), ("It is 3 pm.", 0))
            self.assertEqual(talk.handle("turn on the light"), ("Which room?", 8))
            self.assertEqual(post.call_args_list[0].args[1], "/api/v1/satellite/transcript")

    def test_follow_up_can_be_always_or_never(self):
        with mock.patch.object(satellite, "post", return_value={"reply": "Sure?"}):
            self.assertEqual(self.conversation(config(follow_up=10)).handle("hi")[1], 10)
            self.assertEqual(self.conversation(config(no_follow_up_questions=True)).handle("hi")[1], 0)

    def test_stop_dismisses_a_ringing_alarm_without_asking_the_core(self):
        ringer = FakeRinger(ringing=True)
        with mock.patch.object(satellite, "post", return_value={"ok": True}) as post:
            self.assertEqual(self.conversation(ringer=ringer).handle("Stop."), ("", 0))
        self.assertTrue(ringer.stopped)
        self.assertEqual([call.args[1] for call in post.call_args_list], ["/api/v1/alarms/dismiss"])

    def test_stop_stops_music_when_nothing_rings(self):
        media = FakeMedia(playing=True)
        with mock.patch.object(satellite, "post", return_value={"ok": True}) as post:
            self.conversation(media=media).handle("stop")
        self.assertTrue(media.stopped)
        self.assertEqual(post.call_args.args[1], "/api/v1/media/stop")

    def test_voice_approval_yes_and_no(self):
        pending = {"reply": "That needs approval.", "approvals": [{"id": "a1", "tool": "home_assistant.turn_on"}]}
        calls = []

        def fake_post(_cfg, path, body, **_):
            calls.append((path, body))
            return pending if path.endswith("transcript") else {"ok": True}

        with mock.patch.object(satellite, "post", side_effect=fake_post):
            talk = self.conversation(config(voice_approvals=True))
            reply, listen = talk.handle("turn on the lamp")
            self.assertIn("Should I go ahead?", reply)
            self.assertEqual(listen, 8)
            self.assertEqual(talk.handle("Yes please."), ("Done.", 0))
            self.assertEqual(calls[-1], ("/api/v1/approvals/a1", {"decision": "once"}))

            talk.handle("turn on the lamp")
            self.assertEqual(talk.handle("no"), ("Okay, I won't.", 0))
            self.assertEqual(calls[-1], ("/api/v1/approvals/a1", {"decision": "deny"}))

    def test_approvals_are_not_spoken_unless_turned_on(self):
        pending = {"reply": "That needs approval in the app.", "approvals": [{"id": "a1", "tool": "x"}]}
        with mock.patch.object(satellite, "post", return_value=pending):
            talk = self.conversation()
            self.assertEqual(talk.handle("turn on the lamp"), ("That needs approval in the app.", 0))
            self.assertEqual(talk.pending, [])

    def test_core_unreachable(self):
        with mock.patch.object(satellite, "post", return_value=None):
            self.assertIn("couldn't reach", self.conversation().handle("hello")[0])


class SoundTests(unittest.TestCase):
    def test_alarm_sounds_load_by_name_and_stay_in_their_folder(self):
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root) / "sounds"
            folder.mkdir()
            sf.write(str(folder / "birds.wav"), np.zeros(800, dtype=np.float32), 8000)
            sf.write(str(Path(root) / "outside.wav"), np.zeros(80, dtype=np.float32), 8000)
            cfg = config(sounds_dir=str(folder))
            samples, rate = satellite.load_sound(cfg, "birds")
            self.assertEqual(rate, 8000)
            self.assertEqual(len(samples), 800)
            self.assertIsNone(satellite.load_sound(cfg, "../outside"))
            self.assertIsNone(satellite.load_sound(cfg, "missing"))
            self.assertIsNone(satellite.load_sound(cfg, None))

    def test_tones_are_short_and_quiet(self):
        self.assertLess(len(satellite.wake_tone()) / 24000, 0.2)
        self.assertLessEqual(float(np.abs(satellite.wake_tone()).max()), 0.2)

    def test_resample(self):
        self.assertEqual(len(satellite.resample(np.zeros(48000, dtype=np.float32), 48000)), 16000)
        self.assertEqual(len(satellite.resample(np.zeros((8000, 2), dtype=np.float32), 8000)), 16000)


class ModelTests(unittest.TestCase):
    def test_missing_models_explain_how_to_get_them(self):
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaises(SystemExit) as stopped:
                satellite.resolve_models(config(models_dir=folder))
            self.assertIn("--download-models", str(stopped.exception))

    def test_keyword_labels(self):
        self.assertEqual(models.keyword_label("hey  jarvis"), "HEY_JARVIS")

    def test_pick_prefers_int8_when_asked(self):
        with tempfile.TemporaryDirectory() as folder:
            for name in ("model.onnx", "model.int8.onnx"):
                (Path(folder) / name).write_text("x")
            self.assertTrue(models.pick(Path(folder), "model*.onnx").endswith("model.int8.onnx"))
            self.assertTrue(models.pick(Path(folder), "model*.onnx", prefer_int8=False).endswith("model.onnx"))

    def test_archives_cannot_write_outside_the_models_folder(self):
        import io
        import tarfile

        with tempfile.TemporaryDirectory() as folder:
            archive = Path(folder) / "evil.tar.bz2"
            with tarfile.open(archive, "w:bz2") as tar:
                info = tarfile.TarInfo("../escape.txt")
                info.size = 4
                tar.addfile(info, io.BytesIO(b"nope"))
            with self.assertRaises(RuntimeError):
                models.extract(archive, Path(folder) / "models")
            self.assertFalse((Path(folder) / "escape.txt").exists())


if __name__ == "__main__":
    unittest.main()
