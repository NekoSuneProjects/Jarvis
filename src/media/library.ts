import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { parseFile, selectCover } from "music-metadata";
import type { JarvisDatabase } from "../storage/database.js";

const AUDIO_EXTENSIONS = new Set([
  ".mp3",
  ".flac",
  ".m4a",
  ".aac",
  ".wav",
  ".ogg",
  ".opus",
  ".wma",
]);
const MAX_TRACKS = 50000;

export interface Track {
  id: string;
  path: string;
  title: string;
  artist: string | null;
  album: string | null;
  albumArtist: string | null;
  genre: string | null;
  year: number | null;
  trackNo: number | null;
  discNo: number | null;
  duration: number | null;
  hasArt: boolean;
}

export interface ScanResult {
  total: number;
  added: number;
  updated: number;
  removed: number;
  ms: number;
}

const trackId = (file: string) =>
  createHash("sha1").update(path.resolve(file)).digest("hex").slice(0, 16);

function toTrack(row: any): Track {
  return {
    id: row.id,
    path: row.path,
    title: row.title,
    artist: row.artist,
    album: row.album,
    albumArtist: row.album_artist,
    genre: row.genre,
    year: row.year,
    trackNo: row.track_no,
    discNo: row.disc_no,
    duration: row.duration,
    hasArt: Boolean(row.has_art),
  };
}

const like = (value: string) =>
  `%${value.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Local music indexed into SQLite so searching does not re-read every file. */
export class MusicLibrary {
  private scanning?: Promise<ScanResult>;

  constructor(
    private readonly database: JarvisDatabase,
    private readonly root: string,
  ) {}

  get configured(): boolean {
    return Boolean(this.root);
  }

  private requireRoot(): string {
    if (!this.root) throw new Error("LOCAL_MUSIC_DIR is not configured");
    return path.resolve(this.root);
  }

  private async walk(dir: string, out: string[], depth = 0): Promise<void> {
    if (depth > 12 || out.length >= MAX_TRACKS) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const target = path.join(dir, entry.name);
      if (entry.isDirectory()) await this.walk(target, out, depth + 1);
      else if (AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
        out.push(target);
      if (out.length >= MAX_TRACKS) return;
    }
  }

  /** Reads tags from new or changed files and forgets files that are gone. */
  scan(): Promise<ScanResult> {
    this.scanning ??= this.runScan().finally(() => {
      this.scanning = undefined;
    });
    return this.scanning;
  }

  private async runScan(): Promise<ScanResult> {
    const started = Date.now();
    const files: string[] = [];
    await this.walk(this.requireRoot(), files);
    const db = this.database.db;
    const known = new Map(
      (
        db.prepare("SELECT id,mtime_ms,size FROM music_tracks").all() as Array<{
          id: string;
          mtime_ms: number;
          size: number;
        }>
      ).map((row) => [row.id, row]),
    );
    const upsert = db.prepare(
      `INSERT INTO music_tracks
       (id,path,title,artist,album,album_artist,genre,year,track_no,disc_no,duration,has_art,mtime_ms,size,scanned_at)
       VALUES (@id,@path,@title,@artist,@album,@albumArtist,@genre,@year,@trackNo,@discNo,@duration,@hasArt,@mtime,@size,@at)
       ON CONFLICT(id) DO UPDATE SET path=excluded.path,title=excluded.title,artist=excluded.artist,album=excluded.album,
         album_artist=excluded.album_artist,genre=excluded.genre,year=excluded.year,track_no=excluded.track_no,
         disc_no=excluded.disc_no,duration=excluded.duration,has_art=excluded.has_art,mtime_ms=excluded.mtime_ms,
         size=excluded.size,scanned_at=excluded.scanned_at`,
    );
    let added = 0;
    let updated = 0;
    const seen = new Set<string>();
    const at = new Date().toISOString();

    for (const file of files) {
      const id = trackId(file);
      seen.add(id);
      let stat;
      try {
        stat = await fs.stat(file);
      } catch {
        continue;
      }
      const previous = known.get(id);
      if (
        previous &&
        previous.mtime_ms === Math.trunc(stat.mtimeMs) &&
        previous.size === stat.size
      )
        continue;

      const fallbackTitle = path.basename(file, path.extname(file));
      let row = {
        id,
        path: file,
        title: fallbackTitle,
        artist: null as string | null,
        album: null as string | null,
        albumArtist: null as string | null,
        genre: null as string | null,
        year: null as number | null,
        trackNo: null as number | null,
        discNo: null as number | null,
        duration: null as number | null,
        hasArt: 0,
        mtime: Math.trunc(stat.mtimeMs),
        size: stat.size,
        at,
      };
      try {
        const meta = await parseFile(file, { duration: true });
        const common = meta.common;
        row = {
          ...row,
          title: common.title?.trim() || fallbackTitle,
          artist: common.artist ?? null,
          album: common.album ?? null,
          albumArtist: common.albumartist ?? null,
          genre: common.genre?.[0] ?? null,
          year: common.year ?? null,
          trackNo: common.track?.no ?? null,
          discNo: common.disk?.no ?? null,
          duration: meta.format.duration ?? null,
          hasArt: common.picture?.length ? 1 : 0,
        };
      } catch {
        // Unreadable tags: keep the file under its name.
      }
      upsert.run(row);
      if (previous) updated++;
      else added++;
    }

    const remove = db.prepare("DELETE FROM music_tracks WHERE id=?");
    let removed = 0;
    for (const id of known.keys()) {
      if (!seen.has(id)) {
        remove.run(id);
        removed++;
      }
    }
    db.prepare(
      "DELETE FROM music_playlist_items WHERE track_id NOT IN (SELECT id FROM music_tracks)",
    ).run();
    return {
      total: seen.size,
      added,
      updated,
      removed,
      ms: Date.now() - started,
    };
  }

  private async ready(): Promise<void> {
    this.requireRoot();
    const row = this.database.db
      .prepare("SELECT COUNT(*) AS n FROM music_tracks")
      .get() as { n: number };
    if (!row.n) await this.scan();
  }

  async tracks(
    filter: {
      query?: string;
      artist?: string;
      album?: string;
      genre?: string;
      limit?: number;
    } = {},
  ): Promise<Track[]> {
    await this.ready();
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.query) {
      where.push(
        "(title LIKE ? ESCAPE '\\' OR artist LIKE ? ESCAPE '\\' OR album LIKE ? ESCAPE '\\' OR album_artist LIKE ? ESCAPE '\\')",
      );
      params.push(...Array(4).fill(like(filter.query)));
    }
    if (filter.artist) {
      where.push(
        "(artist LIKE ? ESCAPE '\\' OR album_artist LIKE ? ESCAPE '\\')",
      );
      params.push(like(filter.artist), like(filter.artist));
    }
    if (filter.album) {
      where.push("album LIKE ? ESCAPE '\\'");
      params.push(like(filter.album));
    }
    if (filter.genre) {
      where.push("genre LIKE ? ESCAPE '\\'");
      params.push(like(filter.genre));
    }
    const sql = `SELECT * FROM music_tracks ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY COALESCE(album_artist,artist,''), COALESCE(album,''), COALESCE(disc_no,1), COALESCE(track_no,0), title LIMIT ?`;
    return this.database.db
      .prepare(sql)
      .all(...params, filter.limit ?? 50)
      .map(toTrack);
  }

  async artists(query?: string, limit = 100) {
    await this.ready();
    return this.database.db
      .prepare(
        `SELECT COALESCE(album_artist,artist) AS name, COUNT(*) AS tracks, COUNT(DISTINCT album) AS albums
         FROM music_tracks WHERE COALESCE(album_artist,artist) IS NOT NULL
         ${query ? "AND COALESCE(album_artist,artist) LIKE ? ESCAPE '\\'" : ""}
         GROUP BY COALESCE(album_artist,artist) ORDER BY name COLLATE NOCASE LIMIT ?`,
      )
      .all(...(query ? [like(query)] : []), limit);
  }

  async albums(
    filter: { query?: string; artist?: string; limit?: number } = {},
  ) {
    await this.ready();
    const where = ["album IS NOT NULL"];
    const params: unknown[] = [];
    if (filter.query) {
      where.push("album LIKE ? ESCAPE '\\'");
      params.push(like(filter.query));
    }
    if (filter.artist) {
      where.push(
        "(artist LIKE ? ESCAPE '\\' OR album_artist LIKE ? ESCAPE '\\')",
      );
      params.push(like(filter.artist), like(filter.artist));
    }
    const rows = this.database.db
      .prepare(
        `SELECT album AS name, COALESCE(MAX(album_artist),MAX(artist)) AS artist, MAX(year) AS year, COUNT(*) AS tracks,
           (SELECT id FROM music_tracks t2 WHERE t2.album=music_tracks.album AND t2.has_art=1 LIMIT 1) AS artTrackId
         FROM music_tracks WHERE ${where.join(" AND ")}
         GROUP BY album ORDER BY album COLLATE NOCASE LIMIT ?`,
      )
      .all(...params, filter.limit ?? 100) as Array<{
      name: string;
      artist: string | null;
      year: number | null;
      tracks: number;
      artTrackId: string | null;
    }>;
    return rows.map((row) => ({
      ...row,
      artUrl: row.artTrackId ? artUrl(row.artTrackId) : null,
    }));
  }

  track(id: string): Track | undefined {
    const row = this.database.db
      .prepare("SELECT * FROM music_tracks WHERE id=?")
      .get(id);
    return row ? toTrack(row) : undefined;
  }

  /** The embedded cover picture of a track, if it has one. */
  async art(
    id: string,
  ): Promise<{ format: string; data: Uint8Array } | undefined> {
    const track = this.track(id);
    if (!track?.hasArt) return undefined;
    const meta = await parseFile(track.path);
    const cover = selectCover(meta.common.picture);
    return cover ? { format: cover.format, data: cover.data } : undefined;
  }

  // Playlists

  playlists() {
    return this.database.db
      .prepare(
        `SELECT p.id, p.name, p.updated_at AS updatedAt, COUNT(i.track_id) AS tracks
         FROM music_playlists p LEFT JOIN music_playlist_items i ON i.playlist_id=p.id
         GROUP BY p.id ORDER BY p.name COLLATE NOCASE`,
      )
      .all();
  }

  private playlistId(name: string): number {
    const row = this.database.db
      .prepare("SELECT id FROM music_playlists WHERE name=? COLLATE NOCASE")
      .get(name) as { id: number } | undefined;
    if (!row) throw new Error(`No playlist named "${name}"`);
    return row.id;
  }

  createPlaylist(name: string, trackIds: string[] = []) {
    const at = new Date().toISOString();
    const clean = name.trim();
    if (!clean) throw new Error("Playlist name is required");
    try {
      this.database.db
        .prepare(
          "INSERT INTO music_playlists (name,created_at,updated_at) VALUES (?,?,?)",
        )
        .run(clean, at, at);
    } catch {
      throw new Error(`A playlist named "${clean}" already exists`);
    }
    if (trackIds.length) this.addToPlaylist(clean, trackIds);
    return this.playlist(clean);
  }

  addToPlaylist(name: string, trackIds: string[]) {
    const id = this.playlistId(name);
    const db = this.database.db;
    const missing = trackIds.filter((track) => !this.track(track));
    if (missing.length)
      throw new Error(`Unknown track ids: ${missing.join(", ")}`);
    const next = (
      db
        .prepare(
          "SELECT COALESCE(MAX(position),-1)+1 AS n FROM music_playlist_items WHERE playlist_id=?",
        )
        .get(id) as { n: number }
    ).n;
    const insert = db.prepare(
      "INSERT INTO music_playlist_items (playlist_id,position,track_id) VALUES (?,?,?)",
    );
    db.transaction(() => {
      trackIds.forEach((track, index) => insert.run(id, next + index, track));
      db.prepare("UPDATE music_playlists SET updated_at=? WHERE id=?").run(
        new Date().toISOString(),
        id,
      );
    })();
    return this.playlist(name);
  }

  /** Removes the entry at a 1-based position. */
  removeFromPlaylist(name: string, position: number) {
    const id = this.playlistId(name);
    const db = this.database.db;
    const items = db
      .prepare(
        "SELECT track_id FROM music_playlist_items WHERE playlist_id=? ORDER BY position",
      )
      .all(id) as Array<{ track_id: string }>;
    if (position < 1 || position > items.length)
      throw new Error(`Position must be between 1 and ${items.length}`);
    items.splice(position - 1, 1);
    db.transaction(() => {
      db.prepare("DELETE FROM music_playlist_items WHERE playlist_id=?").run(
        id,
      );
      const insert = db.prepare(
        "INSERT INTO music_playlist_items (playlist_id,position,track_id) VALUES (?,?,?)",
      );
      items.forEach((item, index) => insert.run(id, index, item.track_id));
      db.prepare("UPDATE music_playlists SET updated_at=? WHERE id=?").run(
        new Date().toISOString(),
        id,
      );
    })();
    return this.playlist(name);
  }

  deletePlaylist(name: string): boolean {
    const id = this.playlistId(name);
    this.database.db
      .prepare("DELETE FROM music_playlist_items WHERE playlist_id=?")
      .run(id);
    return (
      this.database.db.prepare("DELETE FROM music_playlists WHERE id=?").run(id)
        .changes > 0
    );
  }

  playlist(name: string) {
    const id = this.playlistId(name);
    const row = this.database.db
      .prepare("SELECT name FROM music_playlists WHERE id=?")
      .get(id) as { name: string };
    const tracks = this.database.db
      .prepare(
        `SELECT t.* FROM music_playlist_items i JOIN music_tracks t ON t.id=i.track_id
         WHERE i.playlist_id=? ORDER BY i.position`,
      )
      .all(id)
      .map(toTrack);
    return { name: row.name, tracks };
  }
}

export const artUrl = (trackId: string) =>
  `/api/v1/media/tracks/${trackId}/art`;
export const streamPath = (trackId: string) =>
  `/api/v1/media/tracks/${trackId}/stream`;
