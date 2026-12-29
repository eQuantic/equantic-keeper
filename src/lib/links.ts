/**
 * Saved links: what counts as an address, and what can be said about one
 * without asking anybody.
 *
 * Everything here is a function of the text alone. No request leaves the
 * device from this file, which is what lets the form suggest a title while
 * link previews are off — the default. Asking the preview service is
 * `link-preview.ts`'s job, and only that file's.
 */
import type { AttachmentRef, VaultItem } from './model';
import { LINK_TYPE_ID } from './model';

const WEB_SCHEMES = new Set(['http:', 'https:']);

/**
 * `github.com:8080/a` and `mailto:someone` have the same shape up to the colon.
 * What tells them apart is a host with a dot (or localhost) followed by a port;
 * anything else before a colon is a scheme, and only two of those are welcome.
 */
const HOST_AND_PORT = /^(?:localhost|[^\s:/?#]+\.[^\s:/?#]+):\d{1,5}(?:[/?#]|$)/i;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * The address as it will be kept, or null when it is not a web address.
 *
 * The text is kept as it was typed rather than as `URL` prints it: people
 * recognise their own link, and `https://example.com` growing a slash is a
 * change nobody asked for.
 */
export function webAddress(input: string): string | null {
  const typed = input.trim();
  if (!typed) return null;
  const address = HAS_SCHEME.test(typed) && !HOST_AND_PORT.test(typed) ? typed : `https://${typed}`;
  const url = parse(address);
  return url && WEB_SCHEMES.has(url.protocol) && url.hostname ? address : null;
}

function parse(address: string): URL | null {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

/** `www.` says nothing about a site — except in `www.pt`, where it is the site. */
function withoutWww(host: string): string {
  const bare = host.replace(/^www\./, '');
  return bare.includes('.') ? bare : host;
}

/** The host as the card and the list show it: `publico.pt`. Empty when there is none. */
export function linkDomain(input: string): string {
  const address = webAddress(input);
  const url = address ? parse(address) : null;
  return url ? withoutWww(url.host) : '';
}

/** The letter on the tile of a link that has no cover. */
export function domainInitial(domain: string): string {
  return /[\p{L}\p{N}]/u.exec(domain)?.[0]?.toLocaleUpperCase('pt-BR') ?? '#';
}

const TITLE_LIMIT = 80;

/**
 * Line breaks and the marks that flip text direction: legal in a path once it
 * is decoded, and able to make a title read as something the address is not.
 */
const UNPRINTABLE = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu;

function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    // A stray `%` is legal in an address and means nothing decoded.
    return path;
  }
}

/** A title made of the address alone: host and path, without query or fragment. */
export function suggestTitle(input: string): string {
  const address = webAddress(input);
  const url = address ? parse(address) : null;
  if (!url) return '';
  const path = decoded(url.pathname).replace(UNPRINTABLE, '').replace(/\/+$/, '');
  return [...`${withoutWww(url.host)}${path}`].slice(0, TITLE_LIMIT).join('');
}

/** The address with its path readable, so search finds it as people write it. */
export function readableAddress(input: string): string {
  return decoded(input);
}

/* ------------------------------------------------------------------------- *
 * What the form filled in on its own
 * ------------------------------------------------------------------------- */

/** The parts of a link the app may fill in. */
export interface LinkText {
  title: string;
  description: string;
  site: string;
}

/**
 * The values the app itself put there and the person has not touched since.
 * A field missing from it is the person's, and nothing here may change it.
 */
export type LinkSuggestions = Partial<LinkText>;

export interface LinkDraft {
  text: LinkText;
  suggested: LinkSuggestions;
}

/** Can the app write on this field? Only over nothing, or over its own words. */
export function isOpen(draft: LinkDraft, field: keyof LinkText): boolean {
  const value = draft.text[field];
  return !value.trim() || value === draft.suggested[field];
}

/**
 * A saved link opened again. Its title still counts as a suggestion when it is
 * the one its address suggests: nobody has written a better one yet.
 */
export function openDraft(text: LinkText, address: string): LinkDraft {
  const title = suggestTitle(address);
  return { text, suggested: title && text.title === title ? { title } : {} };
}

/**
 * The address changed. Whatever the app had filled in was about the page
 * before this one, so it goes, and the title starts over from the new address.
 */
export function enterAddress(draft: LinkDraft, address: string): LinkDraft {
  const title = suggestTitle(address);
  const text = { ...draft.text };
  const suggested: LinkSuggestions = {};
  if (isOpen(draft, 'description')) text.description = '';
  if (isOpen(draft, 'site')) text.site = '';
  if (isOpen(draft, 'title')) {
    text.title = title;
    if (title) suggested.title = title;
  }
  return { text, suggested };
}

/** The person typed: the field is theirs from here on. */
export function typeInto(draft: LinkDraft, field: keyof LinkText, value: string): LinkDraft {
  const { [field]: _theirs, ...suggested } = draft.suggested;
  return { text: { ...draft.text, [field]: value }, suggested };
}

/* ------------------------------------------------------------------------- *
 * The cover
 * ------------------------------------------------------------------------- */

/**
 * The field that names a link's cover, by the attachment's id. The type does
 * not declare it, so no form shows it, and a string in `fields` is something
 * every version of the vault already carries.
 */
export const COVER_FIELD = 'cover';

export function coverOf(item: Pick<VaultItem, 'type' | 'fields' | 'attachments'>): AttachmentRef | undefined {
  const id = item.type === LINK_TYPE_ID ? item.fields[COVER_FIELD] : undefined;
  return id ? item.attachments.find((ref) => ref.id === id) : undefined;
}

/** The attachments a person put there: all of them, but for a link's cover. */
export function ownAttachments(item: Pick<VaultItem, 'type' | 'fields' | 'attachments'>): AttachmentRef[] {
  const cover = coverOf(item);
  return cover ? item.attachments.filter((ref) => ref !== cover) : item.attachments;
}
