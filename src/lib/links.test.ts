import { describe, expect, it } from 'vitest';
import {
  coverOf,
  domainInitial,
  enterAddress,
  linkDomain,
  openDraft,
  ownAttachments,
  suggestTitle,
  typeInto,
  webAddress,
  type LinkDraft,
} from './links';
import { createItem, type AttachmentRef } from './model';

const blank: LinkDraft = { text: { title: '', description: '', site: '' }, suggested: {} };

describe('webAddress', () => {
  it('keeps an address without a scheme as https', () => {
    expect(webAddress('github.com/eQuantic')).toBe('https://github.com/eQuantic');
    expect(webAddress('  www.publico.pt/politica ')).toBe('https://www.publico.pt/politica');
  });

  it('keeps an http or https address exactly as it was entered', () => {
    for (const address of [
      'https://github.com/eQuantic/equantic-keeper',
      'http://example.com',
      'https://example.com',
      'https://example.com/a?b=c#d',
    ]) {
      expect(webAddress(address)).toBe(address);
    }
  });

  it('refuses any other scheme', () => {
    for (const address of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      ' javascript:alert(1)',
      'java\nscript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'ftp://example.com/file',
      'mailto:someone@example.com',
      'tel:112',
      'blob:https://example.com/1',
    ]) {
      expect(webAddress(address)).toBeNull();
    }
  });

  it('tells a host with a port from a scheme', () => {
    expect(webAddress('example.com:8080/a')).toBe('https://example.com:8080/a');
    expect(webAddress('localhost:3000')).toBe('https://localhost:3000');
  });

  it('refuses what is not an address at all', () => {
    for (const text of ['', '   ', 'https://', 'http:///', 'duas palavras']) {
      expect(webAddress(text)).toBeNull();
    }
  });
});

describe('linkDomain', () => {
  it('is the host without www', () => {
    expect(linkDomain('https://www.publico.pt/politica')).toBe('publico.pt');
    expect(linkDomain('https://www.youtube.com/watch?v=abc')).toBe('youtube.com');
    expect(linkDomain('https://docs.github.com/en')).toBe('docs.github.com');
  });

  it('does not strip a domain down to its ending', () => {
    expect(linkDomain('https://www.pt/')).toBe('www.pt');
  });

  it('never shows a user name written before the host', () => {
    // The oldest trick there is: it reads as google.com and opens evil.example.
    expect(linkDomain('https://google.com@evil.example/')).toBe('evil.example');
  });

  it('is empty when there is no web address', () => {
    expect(linkDomain('javascript:alert(1)')).toBe('');
    expect(linkDomain('')).toBe('');
  });

  it('gives the tile its letter', () => {
    expect(domainInitial('publico.pt')).toBe('P');
    expect(domainInitial('[::1]')).toBe('1');
    expect(domainInitial('')).toBe('#');
  });
});

describe('suggestTitle', () => {
  it('is the host and the path, without www or a trailing slash', () => {
    expect(suggestTitle('https://www.github.com/eQuantic/equantic-keeper/')).toBe(
      'github.com/eQuantic/equantic-keeper',
    );
    expect(suggestTitle('https://example.com/a')).toBe('example.com/a');
    expect(suggestTitle('https://example.com/')).toBe('example.com');
  });

  it('leaves the query and the fragment out', () => {
    expect(suggestTitle('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('youtube.com/watch');
    expect(suggestTitle('https://example.com/a#segredo')).toBe('example.com/a');
  });

  it('never repeats a user name or a password written in the address', () => {
    expect(suggestTitle('https://ana:s3nha@example.com/a')).toBe('example.com/a');
  });

  it('decodes the path, and survives one that cannot be decoded', () => {
    expect(suggestTitle('https://example.com/resid%C3%AAncia')).toBe('example.com/residência');
    expect(suggestTitle('https://example.com/100%')).toBe('example.com/100%');
  });

  it('drops line breaks and direction marks a decoded path may carry', () => {
    expect(suggestTitle('https://example.com/a%0Ab%E2%80%AEc')).toBe('example.com/abc');
  });

  it('is cut at 80 characters, without splitting one in half', () => {
    expect(suggestTitle(`https://example.com/${'a'.repeat(200)}`)).toHaveLength(80);
    // 67 letters after `example.com/` leave the cut in the middle of a run of
    // emoji, each two units wide: counting units would leave half of one.
    const title = suggestTitle(`https://example.com/${'a'.repeat(67)}${'😀'.repeat(5)}`);
    expect([...title]).toHaveLength(80);
    expect(title.endsWith('😀')).toBe(true);
  });

  it('is empty for what is not a web address', () => {
    expect(suggestTitle('javascript:alert(1)')).toBe('');
  });
});

describe('the title and the person', () => {
  it('suggests a title for an address entered into an empty link', () => {
    expect(enterAddress(blank, 'https://www.github.com/eQuantic/equantic-keeper/').text.title).toBe(
      'github.com/eQuantic/equantic-keeper',
    );
  });

  it('never replaces a typed title', () => {
    const typed = typeInto(blank, 'title', 'Read later');
    expect(enterAddress(typed, 'https://example.com/a').text.title).toBe('Read later');
  });

  it('follows the address while the title is still the suggestion', () => {
    const first = enterAddress(blank, 'https://example.com/a');
    expect(enterAddress(first, 'https://example.com/b').text.title).toBe('example.com/b');
  });

  it('takes a title retyped by hand as typed, even when it is the same words', () => {
    const suggested = enterAddress(blank, 'https://example.com/a');
    const retyped = typeInto(suggested, 'title', 'example.com/a');
    expect(enterAddress(retyped, 'https://example.com/b').text.title).toBe('example.com/a');
  });

  it('takes its suggestion back when the address stops being one', () => {
    const suggested = enterAddress(blank, 'https://example.com/a');
    expect(enterAddress(suggested, 'javascript:alert(1)').text.title).toBe('');
  });

  it('knows a saved suggestion for a suggestion when the link is opened again', () => {
    const text = { title: 'example.com/a', description: '', site: '' };
    const reopened = openDraft(text, 'https://example.com/a');
    expect(enterAddress(reopened, 'https://example.com/b').text.title).toBe('example.com/b');

    const named = openDraft({ ...text, title: 'O meu artigo' }, 'https://example.com/a');
    expect(enterAddress(named, 'https://example.com/b').text.title).toBe('O meu artigo');
  });
});

describe('the cover', () => {
  const ref = (id: string): AttachmentRef => ({
    id,
    name: `${id}.jpg`,
    mimeType: 'image/jpeg',
    size: 1,
    wrapped: { iv: '', key: '' },
    iv: '',
    driveFileId: '',
    addedAt: '',
  });
  const link = {
    ...createItem('link'),
    fields: { url: 'https://example.com', cover: 'capa' },
    attachments: [ref('recibo'), ref('capa')],
  };

  it('is the attachment the link names, and is left out of the others', () => {
    expect(coverOf(link)?.id).toBe('capa');
    expect(ownAttachments(link).map((entry) => entry.id)).toEqual(['recibo']);
  });

  it('is nothing when the link names none, or one that is gone', () => {
    expect(coverOf({ ...link, fields: {} })).toBeUndefined();
    expect(coverOf({ ...link, attachments: [ref('recibo')] })).toBeUndefined();
  });

  it('means nothing in another type, where the image is an ordinary attachment', () => {
    const moved = { ...link, type: 'login' };
    expect(coverOf(moved)).toBeUndefined();
    expect(ownAttachments(moved)).toHaveLength(2);
  });
});
