/**
 * A saved link, drawn: the page's cover, or a tile with the domain's letter,
 * then its title, what it is about and where it is.
 *
 * Nothing here is loaded from the page. The cover is an attachment decrypted on
 * the device, the tile is a letter, and the site hears about the visit only
 * when someone presses Abrir — without being told where they came from.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { domainInitial, linkDomain, webAddress } from '../lib/links';
import { LINK_TYPE_ID, getType, type AttachmentRef } from '../lib/model';
import { useKeeper } from '../state/keeper';
import { Icon } from './icons';

/** A fresh preview's image, still in memory, or the saved link's attachment. */
export type CoverSource = Blob | AttachmentRef | undefined;

type Cover = { state: 'none' } | { state: 'loading' } | { state: 'ready'; url: string };

function useCover(source: CoverSource): Cover {
  const { actions } = useKeeper();
  const { readAttachment } = actions;
  const [cover, setCover] = useState<Cover>({ state: source ? 'loading' : 'none' });

  useEffect(() => {
    if (!source) {
      setCover({ state: 'none' });
      return;
    }
    let url: string | null = null;
    let gone = false;
    setCover({ state: 'loading' });
    void (source instanceof Blob ? Promise.resolve(source) : readAttachment(source))
      .then((blob) => {
        if (gone) return;
        url = URL.createObjectURL(blob);
        setCover({ state: 'ready', url });
      })
      // A cover not on this device yet, with no network to fetch it: the tile
      // says as much as the card needs, and the next look tries again.
      .catch(() => !gone && setCover({ state: 'none' }));
    // The URL keeps the decrypted picture alive, so it goes with the card.
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [readAttachment, source]);

  return cover;
}

/** Three lines, and a way to read the rest when there is more. */
function Description({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);

  useLayoutEffect(() => setOpen(false), [text]);
  useLayoutEffect(() => {
    const node = ref.current;
    if (node && !open) setCut(node.scrollHeight > node.clientHeight + 1);
  }, [open, text]);

  return (
    <>
      <p
        ref={ref}
        data-link-description
        className={`mt-1 text-[13px] leading-snug text-muted [overflow-wrap:anywhere] ${open ? '' : 'line-clamp-3'}`}
      >
        {text}
      </p>
      {cut ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className="tap-target mt-0.5 text-xs text-accent hover:underline"
        >
          {open ? 'Mostrar menos' : 'Mostrar mais'}
        </button>
      ) : null}
    </>
  );
}

export function LinkCard({
  address,
  title,
  description,
  site,
  cover: source,
}: {
  address: string;
  title: string;
  description: string;
  site: string;
  cover: CoverSource;
}) {
  const cover = useCover(source);
  const domain = linkDomain(address);
  // Asked again here, not trusted from the vault: an item can also arrive from
  // an imported file, and this is the last stop before a browser opens it.
  const target = webAddress(address);
  const { accent } = getType(LINK_TYPE_ID);

  return (
    <article data-link-card className="overflow-hidden rounded-2xl border border-line bg-canvas">
      {cover.state === 'none' ? null : (
        <div className="aspect-[1.91/1] w-full border-b border-line bg-raised">
          {cover.state === 'ready' ? (
            <img data-link-cover src={cover.url} alt="" className="h-full w-full object-cover" />
          ) : null}
        </div>
      )}
      <div className="flex items-start gap-3.5 p-4">
        {cover.state === 'none' ? (
          <span
            data-link-tile
            aria-hidden="true"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-xl font-semibold"
            style={{ color: accent, backgroundColor: `color-mix(in srgb, ${accent} 14%, transparent)` }}
          >
            {domainInitial(domain)}
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          <p
            data-link-title
            className="text-[15px] leading-snug font-semibold text-ink [overflow-wrap:anywhere]"
          >
            {title.trim() || 'Sem título'}
          </p>
          {description.trim() ? <Description text={description.trim()} /> : null}
          <div className="mt-3 flex items-center justify-between gap-3">
            <span data-link-site className="min-w-0 truncate text-xs text-faint">
              {site.trim() || domain}
            </span>
            {target ? (
              <a
                href={target}
                target="_blank"
                rel="noopener noreferrer"
                className="tap-target inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-raised px-3 py-1.5 text-xs font-medium text-ink transition hover:border-accent/50"
              >
                Abrir
                <Icon name="external" size={12} />
              </a>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}
