// Reads a web address that someone on the team pasted in (a calendar link, a newsletter page).
// Addresses inside private networks are refused, redirects are followed by hand so each hop is
// checked, and the amount read is capped.
import dns from "node:dns/promises";
import net from "node:net";

export class RemoteError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = "RemoteError";
  }
}

function insidePrivateNetwork(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const lower = ip.toLowerCase();
  if (lower.startsWith("::ffff:")) return insidePrivateNetwork(lower.slice(7));
  return lower === "::1" || lower === "::" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80");
}

async function assertPublic(url: URL) {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new RemoteError("Only web addresses that start with http or https can be read.");
  // Development and tests read from stand-ins on this machine.
  if (process.env.SCHOLA_ALLOW_LOCAL_FETCH === "1") return;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw new RemoteError("That address points inside a private network and cannot be read.");
  const addresses = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => []);
  if (!addresses.length) throw new RemoteError(`The address “${host}” could not be found. Check it for typing mistakes.`);
  if (addresses.some((item) => insidePrivateNetwork(item.address))) throw new RemoteError("That address points inside a private network and cannot be read.");
}

export interface Fetched {
  /** The address the content finally came from, after redirects. */
  url: string;
  contentType: string;
  body: Buffer;
}

/** Fetches an address, refusing private networks and anything larger than `maxBytes`. */
export async function fetchRemote(address: string, options: { maxBytes: number; accept?: string }): Promise<Fetched> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new RemoteError("That does not look like a web address.");
  }
  for (let hop = 0; hop < 6; hop++) {
    await assertPublic(url);
    let response: Response;
    try {
      response = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(40_000),
        headers: { "User-Agent": "Mozilla/5.0 (compatible; calendar-reader)", Accept: options.accept ?? "*/*" },
      });
    } catch (error) {
      const reason = error instanceof Error && error.name === "TimeoutError" ? "did not answer in time" : "could not be reached";
      throw new RemoteError(`${url.hostname} ${reason}.`);
    }
    if (response.status >= 300 && response.status < 400 && response.headers.get("location")) {
      url = new URL(response.headers.get("location")!, url);
      await response.body?.cancel().catch(() => {});
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 404) throw new RemoteError(`Nothing was found at that address on ${url.hostname} (404).`, 404);
      if (response.status === 401 || response.status === 403) throw new RemoteError(`${url.hostname} did not allow that address to be read (${response.status}). It may need a sign-in.`, response.status);
      throw new RemoteError(`${url.hostname} answered with an error (${response.status}).`, response.status);
    }
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > options.maxBytes) {
      await response.body?.cancel().catch(() => {});
      throw new RemoteError(`That file is too large to read (${Math.round(declared / 1_048_576)} MB).`);
    }
    const chunks: Buffer[] = [];
    let total = 0;
    const reader = response.body?.getReader();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > options.maxBytes) {
          await reader.cancel().catch(() => {});
          throw new RemoteError(`That file is too large to read (over ${Math.round(options.maxBytes / 1_048_576)} MB).`);
        }
        chunks.push(Buffer.from(value));
      }
    }
    return { url: url.toString(), contentType: (response.headers.get("content-type") ?? "").toLowerCase(), body: Buffer.concat(chunks) };
  }
  throw new RemoteError("That address redirects too many times.");
}

/** The readable words of a web page, without menus' markup, scripts or styles. */
export function pageText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h\d|section|article|td|th)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&ndash;|&#8211;/g, "–")
    .replace(/&mdash;|&#8212;/g, "—")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}
