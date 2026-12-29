/**
 * What a page says about itself: its Open Graph tags, then its Twitter card,
 * then its plain title and description.
 *
 * The page goes through the runtime's own streaming parser and is let go at the
 * end of its head, which is where all of this lives. That is a matter of budget
 * as much as of privacy: a request has 10 ms of CPU here.
 */
import { decodeHTML, decodeHTMLAttribute } from 'entities/decode';

/**
 * The most of a page that is read. Pages keep these tags near the top, with
 * YouTube the notable exception: about 830 KB of script come before its title.
 */
export const PAGE_LIMIT = 1024 * 1024;

/**
 * How much of it is handed over at a time. The bytes themselves are never
 * looked at here, only counted, and every trip through JavaScript costs.
 */
const STEP = 64 * 1024;

/** Longer than any honest value. The rest is not worth sending. */
const LIMITS = { title: 300, description: 1000, siteName: 120, image: 2048 };

export interface PageMetadata {
  title?: string;
  description?: string;
  siteName?: string;
  /** The cover's address, as the page wrote it. */
  image?: string;
}

/** For each field, the tags that may hold it, the most telling first. */
const SOURCES: Record<keyof PageMetadata, readonly string[]> = {
  title: ['og:title', 'twitter:title', '<title>'],
  description: ['og:description', 'twitter:description', 'description'],
  siteName: ['og:site_name'],
  image: ['og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image', 'twitter:image:src'],
};

const CHARSET = /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i;

/**
 * The parser reads the page in the charset its Content-Type names, and assumes
 * UTF-8 otherwise. Older sites often say theirs only in the markup, within its
 * first kilobyte, so that is where this looks.
 */
async function withCharset(
  body: ReadableStream<Uint8Array>,
  contentType: string,
): Promise<{ body: ReadableStream<Uint8Array>; contentType: string }> {
  if (/charset=/i.test(contentType)) return { body, contentType };
  const reader = body.getReader();
  const first = await reader.read();
  const start = first.value ?? new Uint8Array();
  const named = CHARSET.exec(new TextDecoder('latin1').decode(start.subarray(0, 1024)))?.[1];
  const rest = new ReadableStream<Uint8Array>({
    start(controller) {
      if (first.done) controller.close();
      else controller.enqueue(start);
    },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return { body: rest, contentType: named ? `text/html; charset=${named}` : 'text/html' };
}

function clean(value: string, limit: number): string {
  return [...value.replace(/\s+/g, ' ').trim()].slice(0, limit).join('').trim();
}

export async function readMetadata(page: Response): Promise<PageMetadata> {
  if (!page.body) return {};
  const found = new Map<string, string>();
  /** The first value wins, as it does for whoever else reads these tags. */
  const keep = (key: string, value: string) => {
    if (value.trim() && !found.has(key)) found.set(key, value);
  };

  /** Set at the end of the head. A step may run past it, and what it finds there is not metadata. */
  let ended = false;
  let titles = 0;
  let title = '';
  const rewriter = new HTMLRewriter()
    .on('head', {
      element(element) {
        element.onEndTag(() => {
          ended = true;
        });
      },
    })
    // A page may leave </head> out. The body says the same thing.
    .on('body', {
      element() {
        ended = true;
      },
    })
    .on('title', {
      element() {
        titles += 1;
      },
      text(chunk) {
        if (!ended && titles === 1 && title.length < LIMITS.title * 10) title += chunk.text;
      },
    })
    .on('meta', {
      element(element) {
        const content = ended ? null : element.getAttribute('content');
        if (!content) return;
        for (const attribute of ['property', 'name']) {
          const key = element.getAttribute(attribute)?.trim().toLowerCase();
          if (key) keep(key, decodeHTMLAttribute(content));
        }
      },
    });

  const { body, contentType } = await withCharset(page.body, page.headers.get('Content-Type') ?? 'text/html');
  const parsed = rewriter.transform(new Response(body, { headers: { 'Content-Type': contentType } }));
  // The parser passes on what it reads, so counting what comes out of it is
  // counting what was read of the page.
  const reader = (parsed.body as ReadableStream<Uint8Array>).getReader({ mode: 'byob' });
  let buffer = new Uint8Array(STEP);
  for (let left = PAGE_LIMIT; left > 0 && !ended; ) {
    const { done, value } = await reader.readAtLeast(Math.min(left, STEP), buffer);
    if (done || !value) break;
    left -= value.byteLength;
    buffer = new Uint8Array(value.buffer as ArrayBuffer);
  }
  await reader.cancel();
  keep('<title>', decodeHTML(title));

  const metadata: PageMetadata = {};
  for (const field of Object.keys(SOURCES) as (keyof PageMetadata)[]) {
    const source = SOURCES[field].find((key) => found.has(key));
    const value = source && clean(found.get(source) ?? '', LIMITS[field]);
    if (value) metadata[field] = value;
  }
  return metadata;
}
