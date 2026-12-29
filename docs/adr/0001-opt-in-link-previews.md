# 1. Link previews are the one exception to zero knowledge, and they are opt-in

- Status: accepted
- Date: 2026-10-12

## Context

Keeper's invariant is zero knowledge: no server, eQuantic's included, reads a vault or anything in it.
The app is a static site, the vault is encrypted in the browser, and Google or Microsoft store bytes
they cannot open.

People want to save a link and see what it points to: the page's title, description and cover, the way
a messaging app shows a pasted address. The browser cannot read that page for them. Of five sites tried
on 2026-10-12 (GitHub, YouTube, Público, Medium and MDN):

- none sends CORS headers, so a page fetched from the app comes back with its body withheld;
- four refuse to be framed (`X-Frame-Options` or `frame-ancestors`);
- the fifth, framed, answers `contentDocument === null` and a `SecurityError` on every read.

Reading a page therefore takes a server, and a server that reads the page learns its address.

## Decision

Keeper's zero knowledge has one exception: **link previews**. They are off in every vault until the
person turns them on, and while they are on, the address of each link entered, and nothing else from
the vault, goes to eQuantic's link-preview service, which keeps nothing.

What that means in this repository:

- **Opt-in.** `linkPreviews` is false by default and in every vault saved before it existed. The setting
  says what it sends before it is turned on. With it off, no request carries a link's address, and the
  title is suggested on the device.
- **The address alone.** It travels in a POST body, never in a URL. Its fragment, and any user name or
  password written in it, stay on the device: reading a public page needs neither, a password is a
  password, and a fragment is where links keep their secrets, Keeper's own invites included.
- **A service that keeps nothing.** `workers/link-preview/` runs on Cloudflare Workers with
  observability off and no storage bound, calls no `console` method and caches nothing. It answers four
  fields: title, description, site name and cover.
- **Nothing on view.** The cover is shrunk and encrypted on the device, like any attachment. Looking at
  a saved link loads nothing from another site and asks the service for nothing.

## Alternatives

- **No previews.** Keeps the invariant whole and does not deliver what was asked. The title suggested
  from the address is what remains of it, and is what everyone gets by default.
- **A third-party preview API.** Every address a person saves would go to another company, under its
  terms.
- **A hidden iframe, `<object>` or `<embed>`.** The same-origin policy withholds the page, as above.
- **A browser extension or a native app.** Neither is bound by the same-origin policy. A different
  product.
- **Keeping the cover's address and loading it on view.** Every look at the vault would tell each linked
  site that this person is looking, and when.

## Consequences

- The promise "nothing you store passes through us" now has a footnote, and the privacy policy carries
  it. A person who never turns previews on is promised exactly what they were promised before.
- It cannot be undone where it matters: an address already sent cannot be unsent. That is why it is
  asked for, and why it is off.
- The Content-Security-Policy allows connections to the service's origin and to nothing else new. Image
  sources do not change.
- eQuantic runs a server for Keeper for the first time. Turning it off costs previews and nothing else:
  links, titles and covers stay in the vault.
- A second exception needs an ADR of its own. This one covers link previews only.
