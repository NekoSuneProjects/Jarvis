import { z } from "zod";
import type { ObsIntegration } from "../integrations/obs.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

/** OBS Studio: scenes, streaming, recording, replay buffer and muting, by voice or chat. */
export function createObsPlugin(obs: ObsIntegration): JarvisPlugin {
  return {
    id: "obs",
    name: "OBS Studio",
    version: "0.1.0",
    description: "Controls OBS Studio through its built-in WebSocket server: switch scenes, start and stop streaming or recording, save a replay, mute the mic.",
    configured: () => obs.configured,
    tools: [
      defineTool({
        name: "obs.status",
        description: "OBS right now: the current scene and all scenes, whether it is streaming or recording (and for how long), dropped frames, FPS and CPU use.",
        capability: "streaming.read",
        input: z.object({}),
        async execute() {
          return obs.status();
        }
      }),
      defineTool({
        name: "obs.scene",
        description: "Switch OBS to a scene by name; a close match works ('brb' finds 'BRB Screen', 'game' finds 'Gameplay').",
        capability: "streaming.control",
        input: z.object({ scene: z.string().trim().min(1).max(100) }),
        async execute({ scene }) {
          const name = await obs.findScene(scene);
          await obs.call("SetCurrentProgramScene", { sceneName: name });
          return { ok: true, scene: name };
        }
      }),
      defineTool({
        name: "obs.stream",
        description: "Start or stop streaming in OBS. Stopping ends the broadcast: only when the owner asks.",
        capability: "streaming.control",
        input: z.object({ action: z.enum(["start", "stop"]) }),
        async execute({ action }) {
          const { streaming } = await obs.status();
          if ((action === "start") === streaming) return { ok: true, streaming, note: `Already ${streaming ? "streaming" : "stopped"}` };
          await obs.call(action === "start" ? "StartStream" : "StopStream");
          return { ok: true, streaming: action === "start" };
        }
      }),
      defineTool({
        name: "obs.record",
        description: "Start, stop, pause or resume recording in OBS. Stopping returns where the file was saved.",
        capability: "streaming.control",
        input: z.object({ action: z.enum(["start", "stop", "pause", "resume"]) }),
        async execute({ action }) {
          const request = { start: "StartRecord", stop: "StopRecord", pause: "PauseRecord", resume: "ResumeRecord" }[action];
          const result = await obs.call(request);
          return { ok: true, action, ...(result.outputPath ? { file: result.outputPath } : {}) };
        }
      }),
      defineTool({
        name: "obs.replay.save",
        description: "Save the last few minutes from OBS's replay buffer as a clip ('clip that', 'save that'). Starts the replay buffer first if it is off (then only later moments can be saved).",
        capability: "streaming.control",
        input: z.object({}),
        async execute() {
          const status = await obs.call("GetReplayBufferStatus").catch(() => null);
          if (!status) throw new Error("The replay buffer is not set up in OBS (Settings > Output > Replay Buffer)");
          if (!status.outputActive) {
            await obs.call("StartReplayBuffer");
            return { ok: true, note: "The replay buffer was off, so it is on now. Ask again after something happens to save it." };
          }
          await obs.call("SaveReplayBuffer");
          const saved = await obs.call("GetLastReplayBufferReplay").catch(() => ({}) as Record<string, unknown>);
          return { ok: true, file: saved.savedReplayPath };
        }
      }),
      defineTool({
        name: "obs.mute",
        description: "Mute, unmute or toggle an OBS audio source: 'mic', 'desktop', or a source's name.",
        capability: "streaming.control",
        input: z.object({ source: z.string().trim().min(1).max(100).default("mic"), muted: z.boolean().optional().describe("Leave out to toggle") }),
        async execute({ source, muted }) {
          const inputName = await obs.findInput(source);
          if (muted === undefined) {
            const result = await obs.call("ToggleInputMute", { inputName });
            return { ok: true, source: inputName, muted: result.inputMuted };
          }
          await obs.call("SetInputMute", { inputName, inputMuted: muted });
          return { ok: true, source: inputName, muted };
        }
      })
    ]
  };
}
