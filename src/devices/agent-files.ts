import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { JarvisDatabase } from "../storage/database.js";

export interface AgentFile {
  id: string;
  deviceId: string;
  direction: "from-device" | "to-device";
  name: string;
  size: number;
  purpose: string;
  createdAt: string;
}

const safeName = (name: string) => path.basename(name).replace(/[^\w.\- ()]/g, "_").slice(0, 120) || "file";

/** Files moving between the core and remote agents: screenshots and transfers either way. */
export class AgentFiles {
  readonly dir: string;

  constructor(private readonly database: JarvisDatabase, dataDir: string, private readonly maxBytes = 50 * 1024 * 1024) {
    this.dir = path.resolve(dataDir, "agent-files");
  }

  private row(raw: any): AgentFile & { path: string } {
    return {
      id: raw.id,
      deviceId: raw.device_id,
      direction: raw.direction,
      name: raw.name,
      size: raw.size,
      purpose: raw.purpose,
      createdAt: raw.created_at,
      path: raw.path
    };
  }

  /** Stores a file a device uploaded, refusing anything over the size limit. */
  async receive(deviceId: string, name: string, purpose: string, body: Readable): Promise<AgentFile> {
    const id = randomUUID();
    const folder = path.join(this.dir, deviceId);
    await fs.mkdir(folder, { recursive: true });
    const file = path.join(folder, `${id}-${safeName(name)}`);
    let size = 0;
    const limit = this.maxBytes;
    const counter = new Transform({
      transform(chunk, _encoding, callback) {
        size += chunk.length;
        callback(size > limit ? new Error(`Files over ${Math.round(limit / 1048576)} MB are refused`) : null, chunk);
      }
    });
    try {
      await pipeline(body, counter, createWriteStream(file));
    } catch (error) {
      await fs.rm(file, { force: true });
      throw error;
    }
    this.insert(id, deviceId, "from-device", safeName(name), size, purpose, file);
    return this.public(this.get(id)!);
  }

  /** Copies a core file into the outbox for a device to download. */
  async send(deviceId: string, source: string): Promise<AgentFile> {
    const stat = await fs.stat(source);
    if (!stat.isFile()) throw new Error("Only files can be sent");
    if (stat.size > this.maxBytes) throw new Error(`Files over ${Math.round(this.maxBytes / 1048576)} MB cannot be sent`);
    const id = randomUUID();
    const folder = path.join(this.dir, deviceId, "outbox");
    await fs.mkdir(folder, { recursive: true });
    const file = path.join(folder, `${id}-${safeName(source)}`);
    await fs.copyFile(source, file);
    this.insert(id, deviceId, "to-device", safeName(source), stat.size, "file", file);
    return this.public(this.get(id)!);
  }

  private insert(id: string, deviceId: string, direction: string, name: string, size: number, purpose: string, file: string) {
    this.database.db
      .prepare("INSERT INTO agent_files (id,device_id,direction,name,size,purpose,path,created_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(id, deviceId, direction, name, size, purpose.slice(0, 40), file, new Date().toISOString());
  }

  get(id: string) {
    const raw = this.database.db.prepare("SELECT * FROM agent_files WHERE id=?").get(id);
    return raw ? this.row(raw) : undefined;
  }

  public({ path: _path, ...file }: AgentFile & { path: string }): AgentFile {
    return file;
  }

  list(deviceId?: string): AgentFile[] {
    const rows = (deviceId
      ? this.database.db.prepare("SELECT * FROM agent_files WHERE device_id=? ORDER BY created_at DESC").all(deviceId)
      : this.database.db.prepare("SELECT * FROM agent_files ORDER BY created_at DESC LIMIT 200").all()) as any[];
    return rows.map((raw) => this.public(this.row(raw)));
  }

  async remove(id: string) {
    const file = this.get(id);
    if (!file) return false;
    await fs.rm(file.path, { force: true });
    return this.database.db.prepare("DELETE FROM agent_files WHERE id=?").run(id).changes > 0;
  }

  /** Copies a received file into the workspace. */
  async saveTo(id: string, target: string) {
    const file = this.get(id);
    if (!file) throw new Error("File not found");
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(file.path, target);
    return { ok: true, path: target, name: file.name, size: file.size };
  }
}
