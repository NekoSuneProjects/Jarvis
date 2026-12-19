import fs from "node:fs/promises";
import path from "node:path";
import { workspacePath } from "../utils/workspace-path.js";

export interface OmniRouteConnection {
  /** https://omni.example.com, …/v1, or any …/v1/<endpoint> URL. */
  url: string;
  apiKey: () => string;
}

/** The server root, whichever form of the URL was configured. */
export function omniRouteRoot(url: string): string {
  return url.replace(/\/+$/, "").replace(/(\/api)?\/v1(\/.*)?$/, "");
}

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/flac": "flac",
  "audio/aac": "aac",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

export interface SavedFile {
  path: string;
  bytes: number;
  revisedPrompt?: string;
}

/**
 * OmniRoute's OpenAI-compatible API beyond chat: models, embeddings, images,
 * audio, music, video, rerank, moderation, and raw access for the rest.
 * Media it returns is saved under JARVIS_FILES_ROOT/omniroute/.
 */
export class OmniRouteClient {
  constructor(private readonly connection: OmniRouteConnection) {}

  get configured(): boolean {
    return Boolean(this.connection.url && this.connection.apiKey());
  }

  private url(endpoint: string): string {
    if (!this.connection.url)
      throw new Error("OMNIROUTE_URL is not configured");
    return `${omniRouteRoot(this.connection.url)}${endpoint}`;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const key = this.connection.apiKey();
    if (!key) throw new Error("OMNIROUTE_API_KEY is not configured");
    return { authorization: `Bearer ${key}`, ...extra };
  }

  private async send(
    endpoint: string,
    init: RequestInit,
    timeoutMs = 120000,
  ): Promise<Response> {
    const response = await fetch(this.url(endpoint), {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      const text = await response.text();
      let message = text.slice(0, 300);
      try {
        const body = JSON.parse(text);
        message =
          body?.error?.message ?? body?.error ?? body?.message ?? message;
      } catch {
        // not JSON
      }
      throw new Error(
        `OmniRoute HTTP ${response.status}: ${typeof message === "string" ? message : JSON.stringify(message)}`,
      );
    }
    return response;
  }

  private async json(
    endpoint: string,
    body?: unknown,
    method = "POST",
    timeoutMs?: number,
  ): Promise<any> {
    const response = await this.send(
      endpoint,
      {
        method,
        headers: this.headers(
          body === undefined ? {} : { "content-type": "application/json" },
        ),
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      timeoutMs,
    );
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  private async form(
    endpoint: string,
    fields: Record<string, string | number | undefined>,
    files: Record<string, string>,
  ) {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields))
      if (value !== undefined && value !== "") form.set(name, String(value));
    for (const [name, relative] of Object.entries(files)) {
      const file = workspacePath(relative);
      form.set(name, new Blob([await fs.readFile(file)]), path.basename(file));
    }
    return this.send(
      endpoint,
      { method: "POST", headers: this.headers(), body: form },
      300000,
    );
  }

  // Discovery

  async models(filter?: string) {
    const body = await this.json("/v1/models", undefined, "GET");
    const list: any[] = Array.isArray(body?.data)
      ? body.data
      : Array.isArray(body)
        ? body
        : [];
    const wanted = filter?.toLowerCase();
    return list
      .map((model) => ({
        id: String(model.id),
        ownedBy: model.owned_by ?? null,
        type: model.type ?? model.object_type ?? null,
      }))
      .filter(
        (model) =>
          !wanted ||
          model.id.toLowerCase().includes(wanted) ||
          String(model.type ?? "")
            .toLowerCase()
            .includes(wanted),
      );
  }

  // Text

  async embeddings(model: string, input: string[]) {
    const body = await this.json("/v1/embeddings", { model, input });
    const vectors: number[][] = (body?.data ?? []).map(
      (item: any) => item.embedding,
    );
    return {
      model: body?.model ?? model,
      dimensions: vectors[0]?.length ?? 0,
      vectors,
      usage: body?.usage ?? null,
    };
  }

  async rerank(
    model: string,
    query: string,
    documents: string[],
    topN?: number,
  ) {
    const body = await this.json("/v1/rerank", {
      model,
      query,
      documents,
      top_n: topN,
    });
    const results: any[] = body?.results ?? body?.data ?? [];
    return results
      .map((item) => ({
        index: item.index,
        score: item.relevance_score ?? item.score ?? null,
        document: documents[item.index] ?? item.document?.text ?? null,
      }))
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  }

  async moderate(input: string, model?: string) {
    const body = await this.json("/v1/moderations", { input, model });
    return (body?.results ?? []).map((item: any) => ({
      flagged: Boolean(item.flagged),
      categories: Object.entries(item.categories ?? {})
        .filter(([, value]) => value)
        .map(([name]) => name),
    }));
  }

  // Media

  async generateImage(options: {
    model: string;
    prompt: string;
    size?: string;
    n?: number;
  }) {
    const body = await this.json(
      "/v1/images/generations",
      {
        model: options.model,
        prompt: options.prompt,
        size: options.size,
        n: options.n ?? 1,
        response_format: "b64_json",
      },
      "POST",
      300000,
    );
    return this.saveFromJson(body, "images", "png");
  }

  async editImage(options: {
    model: string;
    prompt: string;
    image: string;
    mask?: string;
    size?: string;
    n?: number;
  }) {
    const files: Record<string, string> = { image: options.image };
    if (options.mask) files.mask = options.mask;
    const response = await this.form(
      "/v1/images/edits",
      {
        model: options.model,
        prompt: options.prompt,
        size: options.size,
        n: options.n ?? 1,
        response_format: "b64_json",
      },
      files,
    );
    return this.saveFromJson(await response.json(), "images", "png");
  }

  async transcribe(options: {
    model: string;
    file: string;
    language?: string;
    prompt?: string;
  }) {
    const response = await this.form(
      "/v1/audio/transcriptions",
      {
        model: options.model,
        language: options.language,
        prompt: options.prompt,
        response_format: "json",
      },
      { file: options.file },
    );
    const text = await response.text();
    try {
      const body = JSON.parse(text);
      return {
        text: body.text ?? "",
        language: body.language ?? options.language ?? null,
        duration: body.duration ?? null,
      };
    } catch {
      return { text, language: options.language ?? null, duration: null };
    }
  }

  async speech(options: {
    model: string;
    input: string;
    voice?: string;
    format?: string;
    speed?: number;
  }) {
    const response = await this.send(
      "/v1/audio/speech",
      {
        method: "POST",
        headers: this.headers({ "content-type": "application/json" }),
        body: JSON.stringify({
          model: options.model,
          input: options.input,
          voice: options.voice ?? "alloy",
          response_format: options.format ?? "mp3",
          speed: options.speed,
        }),
      },
      300000,
    );
    return this.saveResponse(response, "speech", options.format ?? "mp3");
  }

  /** Music and video generation: saved when the answer carries the media, otherwise returned as is (often a job to check later). */
  async generate(kind: "music" | "video", body: Record<string, unknown>) {
    const response = await this.send(
      kind === "music" ? "/v1/music/generations" : "/v1/videos/generations",
      {
        method: "POST",
        headers: this.headers({ "content-type": "application/json" }),
        body: JSON.stringify(body),
      },
      600000,
    );
    return this.saveResponse(response, kind, kind === "music" ? "mp3" : "mp4");
  }

  /** Any other OmniRoute endpoint, such as /v1/batches, /v1/files or /v1/responses. */
  async raw(
    method: "GET" | "POST" | "DELETE",
    endpoint: string,
    body?: unknown,
  ) {
    if (
      !/^\/v1\/[A-Za-z0-9/_.-]*(\?[^#]*)?$/.test(endpoint) ||
      endpoint.includes("..")
    ) {
      throw new Error("The path must start with /v1/, such as /v1/batches");
    }
    const response = await this.send(endpoint, {
      method,
      headers: this.headers(
        body === undefined ? {} : { "content-type": "application/json" },
      ),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const type = response.headers.get("content-type") ?? "";
    if (type.includes("json")) return response.json();
    if (type.startsWith("text/"))
      return { text: (await response.text()).slice(0, 20000) };
    return this.saveResponse(response, "downloads", "bin");
  }

  // Saving media

  private async folder(kind: string): Promise<string> {
    const dir = workspacePath(path.join("omniroute", kind));
    await fs.mkdir(dir, { recursive: true });
    return dir;
  }

  private async write(
    kind: string,
    data: Buffer,
    extension: string,
    index = 0,
  ): Promise<SavedFile> {
    const dir = await this.folder(kind);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(
      dir,
      `${stamp}${index ? `-${index + 1}` : ""}.${extension}`,
    );
    await fs.writeFile(file, data);
    return {
      path: path.relative(workspacePath("."), file).split(path.sep).join("/"),
      bytes: data.length,
    };
  }

  private async saveResponse(
    response: Response,
    kind: string,
    extension: string,
  ) {
    const type = (response.headers.get("content-type") ?? "")
      .split(";")[0]
      .trim();
    if (type.includes("json"))
      return this.saveFromJson(await response.json(), kind, extension);
    const data = Buffer.from(await response.arrayBuffer());
    return {
      files: [await this.write(kind, data, EXTENSIONS[type] ?? extension)],
    };
  }

  private async saveFromJson(body: any, kind: string, extension: string) {
    const entries: any[] = Array.isArray(body?.data)
      ? body.data
      : Array.isArray(body?.output)
        ? body.output
        : body
          ? [body]
          : [];
    const files: SavedFile[] = [];
    for (const [index, entry] of entries.entries()) {
      const base64 =
        entry?.b64_json ??
        entry?.b64 ??
        entry?.base64 ??
        (typeof entry?.audio === "string" ? entry.audio : undefined) ??
        entry?.audio?.data;
      const url =
        entry?.url ?? entry?.audio_url ?? entry?.video_url ?? entry?.image_url;
      let saved: SavedFile | undefined;
      if (typeof base64 === "string" && base64.length > 0) {
        saved = await this.write(
          kind,
          Buffer.from(base64.replace(/^data:[^,]+,/, ""), "base64"),
          extension,
          index,
        );
      } else if (typeof url === "string" && /^https?:\/\//.test(url)) {
        const sameServer = url.startsWith(omniRouteRoot(this.connection.url));
        const download = await fetch(url, {
          headers: sameServer ? this.headers() : {},
          signal: AbortSignal.timeout(300000),
        });
        if (!download.ok)
          throw new Error(
            `Could not download the result (HTTP ${download.status})`,
          );
        const type = (download.headers.get("content-type") ?? "")
          .split(";")[0]
          .trim();
        saved = await this.write(
          kind,
          Buffer.from(await download.arrayBuffer()),
          EXTENSIONS[type] ?? extension,
          index,
        );
      }
      if (saved)
        files.push(
          entry?.revised_prompt
            ? { ...saved, revisedPrompt: entry.revised_prompt }
            : saved,
        );
    }
    // Nothing to save, as with a queued video job: hand back what the server said.
    return files.length ? { files } : { files, response: body };
  }
}
