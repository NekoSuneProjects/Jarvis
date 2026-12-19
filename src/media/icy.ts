/**
 * Reads "now playing" information from an internet radio stream.
 *
 * Shoutcast/Icecast servers send the station name in icy-* headers and, when
 * asked with "Icy-MetaData: 1", put a metadata block (StreamTitle='...';)
 * after every icy-metaint bytes of audio.
 */
export interface StreamInfo {
  title?: string;
  station?: string;
  genre?: string;
  bitrate?: string;
}

export function parseIcyMetadata(block: string): string | undefined {
  const match = block.match(/StreamTitle='(.*?)';/s);
  const title = match?.[1]?.trim();
  return title ? title : undefined;
}

export async function readStreamInfo(
  url: string,
  options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<StreamInfo> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 8000);
  try {
    const response = await (options.fetchImpl ?? fetch)(url, {
      headers: { "Icy-MetaData": "1", "user-agent": "NekoSuneJarvis/0.1" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Stream HTTP ${response.status}`);
    const info: StreamInfo = {
      station: response.headers.get("icy-name")?.trim() || undefined,
      genre: response.headers.get("icy-genre")?.trim() || undefined,
      bitrate: response.headers.get("icy-br")?.trim() || undefined,
    };
    const interval = Number(response.headers.get("icy-metaint"));
    if (!interval || !response.body) return info;

    // Read just far enough to reach the first metadata block.
    const reader = response.body.getReader();
    let buffered = new Uint8Array(0);
    try {
      while (true) {
        if (buffered.length > interval) {
          const length = buffered[interval] * 16;
          if (length === 0) return info;
          if (buffered.length >= interval + 1 + length) {
            const block = new TextDecoder().decode(
              buffered.subarray(interval + 1, interval + 1 + length),
            );
            return { ...info, title: parseIcyMetadata(block) };
          }
        }
        const { done, value } = await reader.read();
        if (done) return info;
        const next = new Uint8Array(buffered.length + value.length);
        next.set(buffered);
        next.set(value, buffered.length);
        buffered = next;
        if (buffered.length > interval + 1 + 255 * 16 + 1) return info;
      }
    } finally {
      reader.cancel().catch(() => {});
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
