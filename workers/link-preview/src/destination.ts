/**
 * Where the service may go. A server that fetches whatever it is told is a way
 * into places its caller cannot reach, so every address is checked here before
 * it is fetched: the one asked for, and each one a page redirects to.
 */
import { Refusal } from './refusal';

const MAX_ADDRESS = 2048;
const MAX_REDIRECTS = 5;
const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const PRIVATE_SUFFIXES = ['.local', '.localhost', '.internal'];

/** Says plainly who is asking, and where to read what it does. */
const AGENT = 'Mozilla/5.0 (compatible; KeeperLinkPreview/1.0; +https://github.com/eQuantic/equantic-keeper)';

function isWeb(url: URL): boolean {
  return url.protocol === 'https:' || url.protocol === 'http:';
}

/** The address a client sent, or a refusal. */
export function parseAddress(value: unknown): URL {
  if (typeof value !== 'string' || value.length > MAX_ADDRESS) throw new Refusal('invalid_url');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Refusal('invalid_url');
  }
  if (!isWeb(url)) throw new Refusal('invalid_url');
  return url;
}

/**
 * True for a destination that cannot be a public page. `URL` has already done
 * the hard part: `0x7f.1`, `2130706433` and `127.0.0.1` all arrive here as the
 * same dotted address, IPv6 arrives in brackets, and a default port as none.
 */
export function isBlocked(url: URL): boolean {
  if (!isWeb(url) || url.port !== '') return true;
  // `localhost.` is localhost: a final dot only says the name is complete.
  const host = url.hostname.replace(/\.+$/, '');
  return (
    host.startsWith('[') ||
    /^\d+(\.\d+){3}$/.test(host) ||
    !host.includes('.') ||
    PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))
  );
}

/**
 * Fetches a public address, following its redirects by hand so that each hop
 * passes the same check. Nothing of the client goes along: the headers are the
 * service's own, whoever is asking.
 */
export async function fetchPublic(
  start: URL,
  accept: string,
  signal: AbortSignal,
): Promise<{ response: Response; url: URL }> {
  let url = start;
  for (let redirects = 0; ; redirects += 1) {
    if (isBlocked(url)) throw new Refusal('blocked_destination');
    // Neither part belongs to the page, and `fetch` would send the first two on.
    url.username = '';
    url.password = '';
    url.hash = '';

    const response = await fetch(url.href, {
      headers: { Accept: accept, 'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.7', 'User-Agent': AGENT },
      redirect: 'manual',
      cache: 'no-store',
      signal,
    });
    if (!REDIRECTS.has(response.status)) return { response, url };

    await response.body?.cancel();
    const location = response.headers.get('Location');
    if (!location || redirects === MAX_REDIRECTS) throw new Refusal('fetch_failed');
    url = new URL(location, url);
  }
}
