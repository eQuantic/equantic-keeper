/**
 * The service as Keeper meets it: real requests into the worker, inside the
 * runtime that serves production, against a web that is a table of answers.
 * Scenarios are the ones of `keeper/link-previews` in eQuantic/equantic-specs.
 */
import { env, exports } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAGE_LIMIT } from '../src/page';
import config from '../wrangler.toml?raw';

const KEEPER = 'https://keeper.equantic.tech';
const SERVICE = 'https://keeper-link-preview.equantic.workers.dev/preview';

type Answer = (init: RequestInit) => Response | Promise<Response>;

/** The only addresses there are. Anything else fails, as an unknown name does. */
let web: Record<string, Answer>;
/** Every request the service sent out. */
let sent: { url: string; init: RequestInit }[];
/** A client each, so that one test's requests never use up another's. */
let client: string;
let clients = 0;

beforeEach(() => {
  web = {};
  sent = [];
  clients += 1;
  client = `203.0.113.${clients}`;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    const answer = web[url];
    if (!answer) throw new TypeError('no such host');
    return answer(init);
  });
});
afterEach(() => vi.unstubAllGlobals());

const ask = (url: unknown, headers: Record<string, string> = {}) =>
  exports.default.fetch(
    new Request(SERVICE, {
      method: 'POST',
      headers: { Origin: KEEPER, 'Content-Type': 'application/json', 'CF-Connecting-IP': client, ...headers },
      body: JSON.stringify({ url }),
    }),
  );

const html =
  (markup: string, type = 'text/html; charset=utf-8'): Answer =>
  () =>
    new Response(markup, { headers: { 'Content-Type': type } });
const head = (markup: string) => html(`<!doctype html><html><head>${markup}</head><body>x</body></html>`);
const redirect =
  (location: string, status = 302): Answer =>
  () =>
    new Response(null, { status, headers: { Location: location } });
const file =
  (bytes: number, type: string, headers: Record<string, string> = {}): Answer =>
  () =>
    new Response(new Uint8Array(bytes).fill(7), { headers: { 'Content-Type': type, ...headers } });

async function refusal(response: Response) {
  return [response.status, await response.json()];
}

const PAGE = 'https://example.com/a';

describe('who may ask, and how', () => {
  it('refuses a GET, with the address in the query', async () => {
    const response = await exports.default.fetch(`${SERVICE}?url=${encodeURIComponent(PAGE)}`);
    expect(await refusal(response)).toEqual([405, { error: 'method_not_allowed' }]);
    expect(response.headers.get('Allow')).toBe('POST');
    expect(sent).toEqual([]);
  });

  it('refuses another origin, and a client that names none', async () => {
    web[PAGE] = head('<title>X</title>');
    expect(await refusal(await ask(PAGE, { Origin: 'https://elsewhere.example' }))).toEqual([
      403,
      { error: 'forbidden_origin' },
    ]);
    const nameless = await exports.default.fetch(
      new Request(SERVICE, { method: 'POST', body: JSON.stringify({ url: PAGE }) }),
    );
    expect(await refusal(nameless)).toEqual([403, { error: 'forbidden_origin' }]);
    expect(sent).toEqual([]);
  });

  it("answers Keeper's preflight, for that origin only", async () => {
    const preflight = (Origin: string) =>
      exports.default.fetch(
        new Request(SERVICE, {
          method: 'OPTIONS',
          headers: {
            Origin,
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'content-type',
          },
        }),
      );
    const allowed = await preflight(KEEPER);
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe(KEEPER);
    expect(allowed.headers.get('Access-Control-Allow-Methods')).toBe('POST');
    expect(allowed.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type');

    const other = await preflight('https://elsewhere.example');
    expect(other.status).toBe(403);
    expect(other.headers.get('Access-Control-Allow-Origin')).toBe(KEEPER);
  });

  it('has nothing at any other path', async () => {
    const response = await exports.default.fetch('https://keeper-link-preview.equantic.workers.dev/');
    expect(await refusal(response)).toEqual([404, { error: 'not_found' }]);
  });

  it('refuses the thirty-first request in a minute, and still answers someone else', async () => {
    web[PAGE] = head('<title>X</title>');
    for (let request = 1; request <= 30; request += 1) {
      expect((await ask(PAGE)).status, `request ${request}`).toBe(200);
    }
    expect(await refusal(await ask(PAGE))).toEqual([429, { error: 'rate_limited' }]);
    expect((await ask(PAGE, { 'CF-Connecting-IP': '198.51.100.7' })).status).toBe(200);
  });
});

describe('where it goes', () => {
  it('refuses what is not a web address', async () => {
    for (const address of [
      'ftp://example.com/file',
      'javascript:alert(1)',
      'example.com',
      '',
      7,
      null,
      `https://example.com/${'a'.repeat(2048)}`,
    ]) {
      expect(await refusal(await ask(address))).toEqual([400, { error: 'invalid_url' }]);
    }
    expect(sent).toEqual([]);
  });

  it('refuses a body that is not the JSON it takes, or never ends', async () => {
    for (const body of ['{', '[]', 'null', JSON.stringify({ url: PAGE, padding: 'x'.repeat(20_000) })]) {
      const response = await exports.default.fetch(
        new Request(SERVICE, { method: 'POST', headers: { Origin: KEEPER, 'CF-Connecting-IP': client }, body }),
      );
      expect(await refusal(response)).toEqual([400, { error: 'invalid_url' }]);
    }
  });

  it('refuses every destination that cannot be public, however it is written', async () => {
    for (const address of [
      'http://169.254.169.254/latest/meta-data/',
      'http://127.0.0.1/',
      'http://127.0.0.1./',
      'http://2130706433/',
      'http://0x7f.1/',
      'http://0177.0.0.1/',
      'http://８.８.８.８/',
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://localhost/',
      'http://localhost./',
      'http://intranet/',
      'http://printer.local/',
      'http://a.localhost/',
      'http://metadata.google.internal/',
      'http://METADATA.GOOGLE.INTERNAL./',
      'https://example.com:8443/',
      'http://example.com:443/',
    ]) {
      expect(await refusal(await ask(address)), address).toEqual([422, { error: 'blocked_destination' }]);
    }
    expect(sent).toEqual([]);
  });

  it('refuses a public page that redirects inward, without going there', async () => {
    web[PAGE] = redirect('http://127.0.0.1/');
    expect(await refusal(await ask(PAGE))).toEqual([422, { error: 'blocked_destination' }]);
    expect(sent.map((request) => request.url)).toEqual([PAGE]);

    web[PAGE] = redirect('ftp://example.com/');
    expect(await refusal(await ask(PAGE))).toEqual([422, { error: 'blocked_destination' }]);
  });

  it('follows five redirects, relative ones too, and refuses a sixth', async () => {
    for (let hop = 0; hop < 6; hop += 1) web[`https://example.com/${hop}`] = redirect(`/${hop + 1}`);
    web['https://example.com/6'] = head('<title>The end</title>');
    expect(await (await ask('https://example.com/1')).json()).toEqual({ title: 'The end' });
    expect(await refusal(await ask('https://example.com/0'))).toEqual([502, { error: 'fetch_failed' }]);
  });

  it('tells the page nothing about who asked', async () => {
    web[PAGE] = head('<title>X</title>');
    await ask('https://ana:s3nha@example.com/a#chave', {
      Cookie: 'session=1',
      Authorization: 'Bearer abc',
      Referer: `${KEEPER}/`,
      'User-Agent': 'SomebodysBrowser/1.0',
      'Accept-Language': 'mwl',
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe(PAGE);
    expect(sent[0]!.init).toMatchObject({ redirect: 'manual', cache: 'no-store' });
    const headers = new Headers(sent[0]!.init.headers);
    expect([...headers.keys()].sort()).toEqual(['accept', 'accept-language', 'user-agent']);
    expect(headers.get('User-Agent')).toContain('KeeperLinkPreview');
    expect(headers.get('Accept-Language')).not.toContain('mwl');
  });
});

describe('what it reads', () => {
  it('answers with the Open Graph tags', async () => {
    web[PAGE] = head(`
      <title>Not this</title>
      <meta name="description" content="Nor this">
      <meta name="twitter:title" content="Nor this either">
      <meta property="og:title" content="A">
      <meta property="og:description" content="B">
      <meta property="og:site_name" content="C">`);
    const response = await ask(PAGE);
    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(KEEPER);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ title: 'A', description: 'B', siteName: 'C' });
  });

  it('falls back to the Twitter card, then to the plain tags', async () => {
    web[PAGE] = head(`
      <title>Plain</title><meta name="description" content="Plain description">
      <meta name="twitter:title" content="Card">`);
    expect(await (await ask(PAGE)).json()).toEqual({ title: 'Card', description: 'Plain description' });
  });

  it('answers only a title, when that is all there is', async () => {
    web[PAGE] = head('<title>X</title>');
    expect(await (await ask(PAGE)).json()).toEqual({ title: 'X' });
  });

  it('answers nothing at all for a page that says nothing', async () => {
    web[PAGE] = head('<meta property="og:title" content="  ">');
    expect(await (await ask(PAGE)).json()).toEqual({});
  });

  it('decodes entities, and flattens what the page spread over lines', async () => {
    web[PAGE] = head(`
      <title>P&uacute;blico &amp; companhia
         &#8212; hoje</title>
      <meta name="description" content="&quot;Ol&aacute;&quot; &#x1F44B; a &lt;b&gt; b">`);
    expect(await (await ask(PAGE)).json()).toEqual({
      title: 'Público & companhia — hoje',
      description: '"Olá" 👋 a <b> b',
    });
  });

  it('reads an old page in the charset it declares, in the header or in the markup', async () => {
    const latin1 = Uint8Array.from('<head><meta charset="iso-8859-1"><title>Ação</title></head>', (c) =>
      c.charCodeAt(0),
    );
    for (const type of ['text/html', 'text/html; charset=ISO-8859-1']) {
      web[PAGE] = () => new Response(latin1, { headers: { 'Content-Type': type } });
      expect(await (await ask(PAGE)).json(), type).toEqual({ title: 'Ação' });
    }
  });

  it('stops at the end of the head, and does not mind one that never ends', async () => {
    web[PAGE] = html(
      '<head><title>X</title></head><body><svg><title>Icon</title></svg><meta property="og:title" content="Late"></body>',
    );
    expect(await (await ask(PAGE)).json()).toEqual({ title: 'X' });
    web[PAGE] = html('<title>X</title><body><meta property="og:title" content="Late">');
    expect(await (await ask(PAGE)).json()).toEqual({ title: 'X' });
  });

  it('cuts text no card could show', async () => {
    web[PAGE] = head(`<title>${'t'.repeat(9000)}</title><meta name="description" content="${'d'.repeat(9000)}">`);
    const { title, description } = await (await ask(PAGE)).json<{ title: string; description: string }>();
    expect([title.length, description.length]).toEqual([300, 1000]);
  });

  it('reads a title that comes after 830 KB of script, as on YouTube, and no more than its limit', async () => {
    const chunk = new TextEncoder().encode(' '.repeat(64 * 1024));
    let served = 0;
    let cancelled = false;
    const endless = (titleAt: number): Answer => () => {
      served = 0;
      cancelled = false;
      return new Response(
        new ReadableStream<Uint8Array>(
          {
            start: (controller) => controller.enqueue(new TextEncoder().encode('<html><head><script>')),
            pull(controller) {
              if (served >= titleAt && served < titleAt + chunk.length) {
                controller.enqueue(new TextEncoder().encode('</script><title>Late</title><script>'));
              }
              controller.enqueue(chunk);
              served += chunk.length;
            },
            cancel() {
              cancelled = true;
            },
          },
          { highWaterMark: 0 },
        ),
        { headers: { 'Content-Type': 'text/html' } },
      );
    };
    web[PAGE] = endless(830 * 1024);
    expect(await (await ask(PAGE)).json()).toEqual({ title: 'Late' });
    expect(cancelled).toBe(true);

    web[PAGE] = endless(PAGE_LIMIT + 64 * 1024);
    expect(await (await ask(PAGE)).json()).toEqual({});
    expect(cancelled).toBe(true);
    expect(served).toBeLessThanOrEqual(PAGE_LIMIT + 2 * chunk.length);
  });

  it('refuses what is not a page', async () => {
    web[PAGE] = file(100, 'application/pdf');
    expect(await refusal(await ask(PAGE))).toEqual([415, { error: 'not_html' }]);
    web[PAGE] = () => new Response(new Uint8Array(3));
    expect(await refusal(await ask(PAGE))).toEqual([415, { error: 'not_html' }]);
  });

  it('gives up on a page that is not there, or fails', async () => {
    for (const status of [404, 403, 500]) {
      web[PAGE] = () => new Response('<title>Sorry</title>', { status, headers: { 'Content-Type': 'text/html' } });
      expect(await refusal(await ask(PAGE))).toEqual([502, { error: 'fetch_failed' }]);
    }
    expect(await refusal(await ask('https://nowhere.example/'))).toEqual([502, { error: 'fetch_failed' }]);
  });

  it('gives up on a page that does not answer within five seconds', { timeout: 10_000 }, async () => {
    web[PAGE] = ({ signal }) =>
      new Promise<Response>((_, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason as Error));
      });
    const started = Date.now();
    expect(await refusal(await ask(PAGE))).toEqual([502, { error: 'fetch_failed' }]);
    expect(Date.now() - started).toBeLessThan(6500);
  });
});

describe('the cover', () => {
  const page = 'https://example.com/blog/post';
  const covered = (address: string) =>
    head(`<title>X</title><meta property="og:image" content="${address}">`);
  const cover = async () => (await (await ask(page)).json<{ image?: { type: string; data: string } }>()).image;

  it('comes as bytes, its address resolved against the page', async () => {
    web[page] = covered('/cover.png');
    web['https://example.com/cover.png'] = file(40_000, 'image/png');
    const image = await cover();
    expect(image?.type).toBe('image/png');
    expect(Uint8Array.fromBase64(image!.data)).toEqual(new Uint8Array(40_000).fill(7));
  });

  it('is resolved against the final address of a page that moved', async () => {
    web[page] = redirect('https://moved.example/new/post');
    web['https://moved.example/new/post'] = covered('cover.png?a=1&amp;b=2');
    web['https://moved.example/new/cover.png?a=1&b=2'] = file(10, 'image/png');
    expect((await cover())?.type).toBe('image/png');
  });

  it('is left out over 1 MB, whether or not the site admits to it', async () => {
    web[page] = covered('/cover.jpg');
    for (const headers of [{}, { 'Content-Length': '1500000' }] as Record<string, string>[]) {
      web['https://example.com/cover.jpg'] = file(1_500_000, 'image/jpeg', headers);
      expect(await (await ask(page)).json()).toEqual({ title: 'X' });
    }
    web['https://example.com/cover.jpg'] = file(1024 * 1024, 'image/jpeg');
    expect((await cover())?.data.length).toBeGreaterThan(1024 * 1024);
  });

  it('is left out when it is not an image the app draws', async () => {
    web[page] = covered('/cover');
    for (const type of ['image/svg+xml', 'image/avif', 'text/html', '']) {
      web['https://example.com/cover'] = file(10, type);
      expect(await cover(), type).toBeUndefined();
    }
    web['https://example.com/cover'] = file(10, 'image/jpg');
    expect((await cover())?.type).toBe('image/jpeg');
  });

  it('is held to the same destinations as the page, and its failure is not the page’s', async () => {
    for (const address of ['http://169.254.169.254/cover.png', 'data:image/png;base64,AAAA', 'http://[bad']) {
      web[page] = covered(address);
      expect(await (await ask(page)).json(), address).toEqual({ title: 'X' });
    }
    expect(new Set(sent.map((request) => request.url))).toEqual(new Set([page]));

    web[page] = covered('https://cdn.example/cover.png');
    web['https://cdn.example/cover.png'] = redirect('http://10.0.0.1/cover.png');
    expect(await (await ask(page)).json()).toEqual({ title: 'X' });
    expect(sent.at(-1)?.url).toBe('https://cdn.example/cover.png');
  });
});

describe('what it keeps', () => {
  it('is nothing: the same address is fetched every time it is asked for', async () => {
    web[PAGE] = head('<title>X</title>');
    await ask(PAGE);
    await ask(PAGE);
    expect(sent.map((request) => request.url)).toEqual([PAGE, PAGE]);
  });

  it('has nowhere to put it: the rate limit is all that is bound, and logs are off', () => {
    // The test runner binds a few things of its own beside the worker's.
    expect(Object.keys(env).filter((name) => !name.startsWith('__VITEST_'))).toEqual(['CLIENT_LIMIT']);
    expect(config).toMatch(/^\[observability\]\nenabled = false$/m);
    expect(config).toMatch(/^\[observability\.logs\]\nenabled = false\ninvocation_logs = false$/m);
  });

  it('writes nothing to the console, even when a page fails', async () => {
    const methods = ['log', 'info', 'warn', 'error', 'debug'] as const;
    const spies = methods.map((method) => vi.spyOn(console, method));
    web[PAGE] = head('<title>X</title>');
    await ask(PAGE);
    await ask('https://nowhere.example/');
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});
