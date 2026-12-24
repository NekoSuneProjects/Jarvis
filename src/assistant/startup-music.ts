// Start-up music from a link: a Nextcloud (or ownCloud) share link, a Dropbox link, or any
// direct link to an audio file. The Core downloads it once into data/sounds and plays that
// copy at every start, so a slow or offline cloud does not hold up the greeting.
import fs from "node:fs/promises";
import { constants, existsSync } from "node:fs";
import path from "node:path";

const TYPES: Record<string, string> = {
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/wave": ".wav",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/aac": ".m4a",
  "audio/flac": ".flac",
  "audio/x-flac": ".flac"
};
const EXTENSIONS = [".mp3", ".wav", ".ogg", ".m4a", ".flac"];
const MAX_BYTES = 60 * 1024 * 1024;

/** Keep the bundled intro across upgrades without replacing a personal intro in any format. */
export async function installBundledIntro(source: string, folder: string): Promise<void> {
  const names = EXTENSIONS.map(ext => `startup${ext}`);
  if (names.some(name => existsSync(path.join(folder, name)))) return;
  const name = names.find(name => existsSync(path.join(source, name)));
  if (!name) return;
  await fs.mkdir(folder, { recursive: true });
  await fs.copyFile(path.join(source, name), path.join(folder, name), constants.COPYFILE_EXCL);
}

export const isLink = (value: string) => /^https?:\/\//i.test(value.trim());

/** The address that gives the file itself rather than a web page about it. */
export function directDownloadUrl(link: string): string {
  const url = new URL(link.trim());
  // Nextcloud and ownCloud: https://cloud.example.com/s/AbCd123 (or /index.php/s/...) -> .../download
  const share = url.pathname.match(/^(.*\/s\/[A-Za-z0-9]+)\/?$/);
  if (share) {
    url.pathname = `${share[1]}/download`;
    return url.toString();
  }
  // Dropbox: ?dl=0 shows a page, ?dl=1 sends the file.
  if (/(^|\.)dropbox\.com$/i.test(url.hostname)) {
    url.searchParams.set("dl", "1");
    return url.toString();
  }
  return url.toString();
}

/** The file extension for a download, from its type, its file name, or the link. */
export function audioExtension(contentType: string | null, disposition: string | null, link: string): string | null {
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (TYPES[type]) return TYPES[type];
  const named = disposition?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)?.[1];
  for (const candidate of [named ? decodeURIComponent(named) : "", new URL(link).pathname]) {
    const ext = path.extname(candidate).toLowerCase();
    if (EXTENSIONS.includes(ext)) return ext;
  }
  return null;
}

/**
 * Downloads the music behind a link into `folder` as startup-link.<ext>, replacing an older
 * copy, and returns its path. Refuses web pages, non-audio files and files over 60 MB.
 */
export async function downloadStartupMusic(link: string, folder: string, userAgent: string): Promise<string> {
  const url = directDownloadUrl(link);
  const response = await fetch(url, {
    redirect: "follow",
    headers: { "user-agent": userAgent },
    signal: AbortSignal.timeout(120_000)
  });
  if (!response.ok || !response.body) throw new Error(`The link answered HTTP ${response.status}. Check it is shared and not password protected.`);
  const type = response.headers.get("content-type");
  if (type?.startsWith("text/html")) throw new Error("The link opens a web page, not a music file. Use a share link to the file itself.");
  const ext = audioExtension(type, response.headers.get("content-disposition"), url);
  if (!ext) throw new Error("The link is not an MP3, WAV, OGG, M4A or FLAC file.");
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > MAX_BYTES) throw new Error("The music file is over 60 MB.");
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length > MAX_BYTES) throw new Error("The music file is over 60 MB.");
  await fs.mkdir(folder, { recursive: true });
  for (const old of EXTENSIONS) await fs.rm(path.join(folder, `startup-link${old}`), { force: true });
  const target = path.join(folder, `startup-link${ext}`);
  await fs.writeFile(target, data);
  return target;
}
