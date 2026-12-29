/**
 * eQuantic Keeper's link-preview service.
 *
 * It takes the address of a page, reads what the page says about itself, and
 * answers with that: title, description, site name and cover. It keeps nothing.
 * There is no storage bound to it, no cache, and no logging, here or in
 * wrangler.toml (docs/adr/0001-opt-in-link-previews.md says why it exists).
 */
import { readWithin } from './body';
import { mediaType, readCover } from './cover';
import { fetchPublic, parseAddress } from './destination';
import { readMetadata } from './page';
import { Refusal } from './refusal';

export interface Env {
  CLIENT_LIMIT: RateLimit;
}

const KEEPER = 'https://keeper.equantic.tech';

/** A page, and then its cover, each get this long, redirects included. */
const PATIENCE_MS = 5000;

/** Room for the longest address there may be, with every character escaped. */
const REQUEST_LIMIT = 16 * 1024;

const PAGE_TYPES: ReadonlySet<string> = new Set(['text/html', 'application/xhtml+xml']);

const HEADERS = {
  'Access-Control-Allow-Origin': KEEPER,
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function preflight(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      ...HEADERS,
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type',
      // Preflights count against the day's requests like any other.
      'Access-Control-Max-Age': '86400',
    },
  });
}

async function requestedAddress(request: Request): Promise<URL> {
  const bytes = await readWithin(request.body, REQUEST_LIMIT);
  if (!bytes) throw new Refusal('invalid_url');
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Refusal('invalid_url');
  }
  return parseAddress(body && typeof body === 'object' ? (body as { url?: unknown }).url : undefined);
}

async function preview(address: URL): Promise<Response> {
  const { response, url } = await fetchPublic(
    address,
    [...PAGE_TYPES].join(','),
    AbortSignal.timeout(PATIENCE_MS),
  );
  if (!response.ok || !PAGE_TYPES.has(mediaType(response))) {
    await response.body?.cancel();
    throw new Refusal(response.ok ? 'not_html' : 'fetch_failed');
  }
  const { image, ...text } = await readMetadata(response);
  const cover = image ? await readCover(image, url, AbortSignal.timeout(PATIENCE_MS)) : undefined;
  return Response.json({ ...text, ...(cover ? { image: cover } : {}) }, { headers: HEADERS });
}

async function handle(request: Request, env: Env): Promise<Response> {
  if (new URL(request.url).pathname !== '/preview') throw new Refusal('not_found');
  const fromKeeper = request.headers.get('Origin') === KEEPER;
  if (request.method === 'OPTIONS' && fromKeeper) return preflight();
  if (request.method !== 'POST' && request.method !== 'OPTIONS') throw new Refusal('method_not_allowed');
  if (!fromKeeper) throw new Refusal('forbidden_origin');

  const client = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (!(await env.CLIENT_LIMIT.limit({ key: client })).success) throw new Refusal('rate_limited');

  return preview(await requestedAddress(request));
}

export default {
  async fetch(request, env): Promise<Response> {
    try {
      return await handle(request, env);
    } catch (error) {
      // Whatever else went wrong went wrong with the page. What it was stays
      // unsaid, here and in any log: the message would carry the address.
      const refusal = error instanceof Refusal ? error : new Refusal('fetch_failed');
      return Response.json(
        { error: refusal.code },
        {
          status: refusal.status,
          headers: { ...HEADERS, ...(refusal.code === 'method_not_allowed' ? { Allow: 'POST' } : {}) },
        },
      );
    }
  },
} satisfies ExportedHandler<Env>;
