/**
 * What a link's form does that no other form does: the address suggests the
 * title, a preview may fill in the rest, and both step back as soon as the
 * person writes something of their own (the rules are in lib/links).
 */
import { useRef, useState } from 'react';
import { applyPreview, linkPreviewService } from '../lib/link-preview';
import {
  COVER_FIELD,
  coverOf,
  enterAddress,
  openDraft,
  ownAttachments,
  typeInto,
  webAddress,
  type LinkDraft,
  type LinkText,
} from '../lib/links';
import type { AttachmentRef, VaultItem } from '../lib/model';
import { useKeeper } from '../state/keeper';
import type { CoverSource } from './LinkCard';
import { useLinkPreview } from './use-link-preview';

function textOf(item: VaultItem): LinkText {
  return { title: item.name, description: item.description, site: item.fields.site ?? '' };
}

export function useLinkForm({
  item,
  draft,
  onChange,
}: {
  /** The link being edited, as it is in the vault; null for a new one. */
  item: VaultItem | null;
  draft: VaultItem;
  onChange: (draft: VaultItem) => void;
}) {
  const { payload, guest, actions } = useKeeper();
  const [saved] = useState(() => ({
    address: webAddress(item?.fields.url ?? ''),
    cover: item ? coverOf(item) : undefined,
  }));
  /** An image shows what one address is about, so it is kept with that address. */
  const [fetched, setFetched] = useState<{ address: string; file: File } | null>(null);
  const suggested = useRef(openDraft(textOf(draft), draft.fields.url ?? '').suggested);
  /** An answer arrives between renders, and has to land on what is typed by then. */
  const latest = useRef(draft);
  latest.current = draft;

  const read = (): LinkDraft => ({ text: textOf(latest.current), suggested: suggested.current });
  const write = (next: LinkDraft, url = latest.current.fields.url ?? '') => {
    suggested.current = next.suggested;
    const current = latest.current;
    latest.current = {
      ...current,
      name: next.text.title,
      description: next.text.description,
      fields: { ...current.fields, url, site: next.text.site },
    };
    onChange(latest.current);
  };

  const preview = useLinkPreview({
    // Read as strictly as it is promised: anything but a plain "yes" is a no.
    enabled: payload?.preferences.linkPreviews === true && !guest && linkPreviewService() !== '',
    onAnswer: (address, answer) => {
      write(applyPreview(read(), answer.preview));
      setFetched(answer.cover ? { address, file: answer.cover } : null);
    },
  });

  const address = webAddress(draft.fields.url ?? '');
  const freshCover = address && fetched?.address === address ? fetched.file : undefined;
  const savedCover = address && saved.address === address ? saved.cover : undefined;
  const cover: CoverSource = freshCover ?? savedCover;

  return {
    /** The address as it would be saved, or null when it is not a web address. */
    address,
    asking: preview.asking,
    cover,

    enter: (value: string, pasted: boolean) => {
      const next = webAddress(value);
      // A space at the end, or the scheme written out: the same page still.
      if (next && next === webAddress(latest.current.fields.url ?? '')) return write(read(), value);
      write(enterAddress(read(), value), value);
      preview.enter(next, pasted);
    },

    type: (field: keyof LinkText, value: string) => write(typeInto(read(), field, value)),

    /**
     * The link as it goes into the vault, its cover encrypted, and the cover it
     * no longer has. The old one is the caller's to discard, once the link that
     * stopped naming it is saved.
     */
    finish: async (link: VaultItem): Promise<{ link: VaultItem; dropped: AttachmentRef | undefined }> => {
      const { [COVER_FIELD]: _named, ...fields } = link.fields;
      const before = coverOf(link);
      // A cover that cannot be encrypted or cached costs the picture, not the link.
      const fresh = freshCover
        ? await actions.prepareAttachment(freshCover).catch(() => undefined)
        : undefined;
      const kept = fresh ?? savedCover;
      return {
        link: {
          ...link,
          fields: kept ? { ...fields, [COVER_FIELD]: kept.id } : fields,
          attachments: [...ownAttachments(link), ...(kept ? [kept] : [])],
        },
        dropped: before && before.id !== kept?.id ? before : undefined,
      };
    },
  };
}
