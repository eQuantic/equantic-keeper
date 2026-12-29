/**
 * When the link-preview service is asked, and when it is not: on paste, or
 * after a pause in the typing, once per address, and never about an address
 * that has already been changed. Closing the form — or the vault locking, which
 * closes it — cancels whatever is on its way.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { addressToSend, coverFile, requestPreview, type LinkPreview } from '../lib/link-preview';

const TYPING_PAUSE_MS = 600;

export interface PreviewAnswer {
  preview: LinkPreview;
  /** The page's image, already shrunk. Encrypted only if the link is saved. */
  cover: File | null;
}

export function useLinkPreview({
  enabled,
  onAnswer,
}: {
  enabled: boolean;
  onAnswer: (address: string, answer: PreviewAnswer) => void;
}) {
  /** By the address as it was sent: two that differ only in a fragment are one question. */
  const answers = useRef(new Map<string, PreviewAnswer>());
  const timer = useRef<number | undefined>(undefined);
  const request = useRef<AbortController | null>(null);
  const [asking, setAsking] = useState(false);
  const deliver = useRef(onAnswer);
  deliver.current = onAnswer;

  const cancel = useCallback(() => {
    window.clearTimeout(timer.current);
    request.current?.abort();
    request.current = null;
    setAsking(false);
  }, []);
  useEffect(() => cancel, [cancel]);

  const ask = useCallback(async (address: string) => {
    const controller = new AbortController();
    request.current = controller;
    setAsking(true);
    const preview = await requestPreview(address, controller.signal);
    const cover = preview?.image ? await coverFile(preview.image) : null;
    if (controller.signal.aborted) return;
    request.current = null;
    setAsking(false);
    // Nobody answered: entering the same address again may still work.
    if (!preview) return;
    const answer = { preview, cover };
    answers.current.set(addressToSend(address), answer);
    deliver.current(address, answer);
  }, []);

  /** The address field changed. `null` is an address that is not one yet. */
  const enter = useCallback(
    (address: string | null, pasted: boolean) => {
      cancel();
      if (!enabled || !address) return;
      const known = answers.current.get(addressToSend(address));
      if (known) deliver.current(address, known);
      else if (pasted) void ask(address);
      else timer.current = window.setTimeout(() => void ask(address), TYPING_PAUSE_MS);
    },
    [ask, cancel, enabled],
  );

  return { asking, enter };
}
