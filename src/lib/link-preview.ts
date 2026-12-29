/**
 * Asking eQuantic's link-preview service what a page says about itself.
 *
 * This is the one file in the app that sends anything of the vault anywhere:
 * the address of a link, and nothing else, and only while the person has link
 * previews turned on (docs/adr/0001-opt-in-link-previews.md). The caller holds
 * that switch; nothing here runs on its own.
 *
 * Every failure ends the same way, with no preview. The title suggested from
 * the address is already in the form, so there is nothing to report and nobody
 * to interrupt.
 */
import { isOpen, type LinkDraft, type LinkText } from './links';

/**
 * Where the service answers, baked in at build time. Empty in a build with no
 * service, and then the setting does not appear: a switch that does nothing
 * would be a worse promise than none.
 */
export function linkPreviewService(): string {
  return (import.meta.env.VITE_LINK_PREVIEW_URL ?? '').trim().replace(/\/+$/, '');
}

/** Image types the service passes on, and the only ones decoded here. */
const COVER_TYPES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

/** The longest text worth keeping: the page decides these, not the person. */
const LIMITS = { title: 300, description: 1000, siteName: 120 };

export interface PreviewImage {
  type: string;
  /** base64 */
  data: string;
}

export interface LinkPreview {
  title?: string;
  description?: string;
  siteName?: string;
  image?: PreviewImage;
}

/**
 * The address as it leaves the device: without the fragment, and without a
 * user name or password written in it. Reading a public page needs neither, a
 * password is a password, and a fragment is exactly where links carry their
 * keys — Keeper's own invites among them.
 */
export function addressToSend(address: string): string {
  const url = new URL(address);
  url.hash = '';
  url.username = '';
  url.password = '';
  return url.href;
}

function text(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const clean = [...value.replace(/\s+/g, ' ').trim()].slice(0, limit).join('').trim();
  return clean || undefined;
}

function image(value: unknown): PreviewImage | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { type, data } = value as Partial<PreviewImage>;
  return typeof type === 'string' && COVER_TYPES.has(type) && typeof data === 'string' && data
    ? { type, data }
    : undefined;
}

/**
 * What the service said. A refusal is an answer too, with nothing in it — the
 * page is not one it reads, and asking again would not change that. What is
 * not the service's own JSON (Cloudflare's page for a spent day, say) says
 * nothing either.
 */
export async function readPreview(response: Response): Promise<LinkPreview> {
  if (!response.ok) return {};
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== 'object') return {};
  const raw = body as Record<string, unknown>;
  const title = text(raw.title, LIMITS.title);
  const description = text(raw.description, LIMITS.description);
  const siteName = text(raw.siteName, LIMITS.siteName);
  const cover = image(raw.image);
  return {
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    ...(siteName ? { siteName } : {}),
    ...(cover ? { image: cover } : {}),
  };
}

/** One question about one address. Null when nobody answered: offline, cancelled. */
export async function requestPreview(address: string, signal: AbortSignal): Promise<LinkPreview | null> {
  const service = linkPreviewService();
  if (!service) return null;
  try {
    const response = await fetch(`${service}/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: addressToSend(address) }),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal,
    });
    return await readPreview(response);
  } catch {
    return null;
  }
}

/** Fills in what is empty, or still the app's own suggestion. Typed text stays. */
export function applyPreview(draft: LinkDraft, preview: LinkPreview): LinkDraft {
  const next: LinkDraft = { text: { ...draft.text }, suggested: { ...draft.suggested } };
  const fill = (field: keyof LinkText, value: string | undefined) => {
    if (!value || !isOpen(draft, field)) return;
    next.text[field] = value;
    next.suggested[field] = value;
  };
  fill('title', preview.title);
  fill('description', preview.description);
  fill('site', preview.siteName);
  return next;
}

/* ------------------------------------------------------------------------- *
 * The cover
 * ------------------------------------------------------------------------- */

export const COVER_SIDE = 640;

/** The size a cover is kept at: at most 640 on the longer side, never enlarged. */
export function coverSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, COVER_SIDE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * The service's bytes, shrunk and re-encoded here into the file the attachment
 * pipeline will encrypt. Drawing it also leaves behind whatever the original
 * carried besides the picture. Null when the browser cannot decode it.
 */
export async function coverFile({ type, data }: PreviewImage): Promise<File | null> {
  try {
    const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type }));
    try {
      const { width, height } = coverSize(bitmap.width, bitmap.height);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return null;
      // JPEG has no transparency: without this a transparent logo turns black.
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, width, height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, width, height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
      return blob ? new File([blob], 'capa.jpg', { type: 'image/jpeg' }) : null;
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}
