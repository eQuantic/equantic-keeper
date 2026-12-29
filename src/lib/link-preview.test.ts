import { afterEach, describe, expect, it, vi } from 'vitest';
import { enterAddress, typeInto, type LinkDraft } from './links';
import {
  addressToSend,
  applyPreview,
  coverSize,
  linkPreviewService,
  readPreview,
  requestPreview,
} from './link-preview';

const blank: LinkDraft = { text: { title: '', description: '', site: '' }, suggested: {} };
const SERVICE = 'https://preview.example';

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('reading the answer', () => {
  it('takes the four fields and nothing else', async () => {
    const preview = await readPreview(
      answer({
        title: 'Example',
        description: 'An example page',
        siteName: 'Example Inc',
        image: { type: 'image/png', data: 'AAAA' },
        html: '<script>alert(1)</script>',
      }),
    );
    expect(preview).toEqual({
      title: 'Example',
      description: 'An example page',
      siteName: 'Example Inc',
      image: { type: 'image/png', data: 'AAAA' },
    });
  });

  it('leaves out what the page did not have, or had empty', async () => {
    expect(await readPreview(answer({ title: 'X', description: '   ' }))).toEqual({ title: 'X' });
  });

  it('flattens line breaks and cuts text the page made endless', async () => {
    const preview = await readPreview(answer({ title: 'a\n  b', description: 'x'.repeat(50_000) }));
    expect(preview.title).toBe('a b');
    expect(preview.description).toHaveLength(1000);
  });

  it('ignores values of the wrong shape, and images it would not decode', async () => {
    expect(await readPreview(answer({ title: 7, siteName: null, image: 'x' }))).toEqual({});
    expect(await readPreview(answer({ image: { type: 'image/svg+xml', data: 'AAAA' } }))).toEqual({});
    expect(await readPreview(answer([]))).toEqual({});
    expect(await readPreview(answer(null))).toEqual({});
  });

  it('reads every refusal as nothing to say', async () => {
    for (const [status, error] of [
      [400, 'invalid_url'],
      [403, 'forbidden_origin'],
      [415, 'not_html'],
      [422, 'blocked_destination'],
      [429, 'rate_limited'],
      [502, 'fetch_failed'],
    ] as const) {
      expect(await readPreview(answer({ error }, status))).toEqual({});
    }
  });

  it("reads Cloudflare's own page for a spent day as nothing to say", async () => {
    expect(await readPreview(new Response('error code: 1027', { status: 429 }))).toEqual({});
    expect(await readPreview(new Response('<html>Error 1027</html>', { status: 200 }))).toEqual({});
  });
});

describe('asking', () => {
  const signal = () => new AbortController().signal;

  it('sends the address in the body of one POST, and nothing else', async () => {
    vi.stubEnv('VITE_LINK_PREVIEW_URL', `${SERVICE}/`);
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => answer({ title: 'Example' }));
    vi.stubGlobal('fetch', fetch);

    expect(await requestPreview('https://example.com/a', signal())).toEqual({ title: 'Example' });

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`${SERVICE}/preview`);
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer' });
    expect(JSON.parse(init.body as string)).toEqual({ url: 'https://example.com/a' });
  });

  it('keeps the fragment, the user name and the password on the device', () => {
    expect(addressToSend('https://keeper.equantic.tech/#convite=chave-do-cofre')).toBe(
      'https://keeper.equantic.tech/',
    );
    expect(addressToSend('https://ana:s3nha@example.com/a?b=c#d')).toBe('https://example.com/a?b=c');
  });

  it('has no preview when offline or cancelled, and does not throw', async () => {
    vi.stubEnv('VITE_LINK_PREVIEW_URL', SERVICE);
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await requestPreview('https://example.com/a', signal())).toBeNull();
  });

  it('asks nobody in a build with no service', async () => {
    vi.stubEnv('VITE_LINK_PREVIEW_URL', '');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(linkPreviewService()).toBe('');
    expect(await requestPreview('https://example.com/a', signal())).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('filling the form', () => {
  const preview = { title: 'Example', description: 'An example page', siteName: 'Example Inc' };

  it('fills what is empty, and the title the address suggested', () => {
    const entered = enterAddress(blank, 'https://example.com/a');
    expect(applyPreview(entered, preview).text).toEqual({
      title: 'Example',
      description: 'An example page',
      site: 'Example Inc',
    });
  });

  it('keeps a typed title', () => {
    const typed = typeInto(blank, 'title', 'Read later');
    const { text } = applyPreview(enterAddress(typed, 'https://example.com/a'), preview);
    expect(text.title).toBe('Read later');
    expect(text.description).toBe('An example page');
  });

  it('keeps what was typed while the answer was on its way', () => {
    const entered = enterAddress(blank, 'https://example.com/a');
    const typing = typeInto(entered, 'description', 'Para ler no');
    expect(applyPreview(typing, preview).text.description).toBe('Para ler no');
  });

  it('keeps the suggested title when the page has none', () => {
    const entered = enterAddress(blank, 'https://example.com/a');
    expect(applyPreview(entered, {}).text.title).toBe('example.com/a');
  });

  it('takes back what one page said when the address becomes another', () => {
    const first = applyPreview(enterAddress(blank, 'https://example.com/a'), preview);
    expect(enterAddress(first, 'https://example.org/b').text).toEqual({
      title: 'example.org/b',
      description: '',
      site: '',
    });
  });

  it('leaves alone a preview the person then edited', () => {
    const first = applyPreview(enterAddress(blank, 'https://example.com/a'), preview);
    const edited = typeInto(first, 'title', 'Example, para ler');
    expect(enterAddress(edited, 'https://example.org/b').text.title).toBe('Example, para ler');
  });
});

describe('coverSize', () => {
  it('fits the longer side in 640 and keeps the proportion', () => {
    expect(coverSize(1200, 630)).toEqual({ width: 640, height: 336 });
    expect(coverSize(1000, 2000)).toEqual({ width: 320, height: 640 });
  });

  it('never enlarges, and never loses a side', () => {
    expect(coverSize(200, 100)).toEqual({ width: 200, height: 100 });
    expect(coverSize(5000, 2)).toEqual({ width: 640, height: 1 });
  });
});
