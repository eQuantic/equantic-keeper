/**
 * Smoke checks for links, in browser contexts and vaults of their own, so that
 * every request a page makes can be recorded without the rest of the suite's.
 *
 * Two builds take part. `dist`, as `npm run build` leaves it, knows of no
 * preview service. The other one, built here, does: that is the build where
 * "with previews off, no address leaves the device" is worth checking, because
 * it is the one that could send it. The service itself is a stub; its own tests
 * are in workers/link-preview.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SERVICE = 'https://keeper-link-preview.equantic.workers.dev';
const DIALOG = '[role="dialog"]';
const DETAIL = 'aside:has(h2)';

/** The build that knows where the service is. The address is public, and stubbed below. */
export async function buildWithPreviews() {
  const outDir = mkdtempSync(join(tmpdir(), 'keeper-previews-'));
  await new Promise((resolve, reject) => {
    const child = spawn('npx', ['vite', 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'], {
      stdio: ['ignore', 'ignore', 'inherit'],
      env: { ...process.env, VITE_LINK_PREVIEW_URL: SERVICE },
    });
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`the build with previews failed (${code})`)),
    );
  });
  return outDir;
}

/** The text a policy gives one directive, as a list of sources. */
const sources = (policy, directive) =>
  (policy.split(';').find((part) => part.trim().startsWith(`${directive} `)) ?? '').trim().split(/\s+/).slice(1);

export async function linkChecks({ base, previewsBase, openVault, openSettings, item, check, shot }) {
  const field = (page, label) => page.locator(`${DIALOG} [aria-label="${label}"]`);
  const value = (page, label) => field(page, label).inputValue();

  const newLink = async (page) => {
    await page.click('button:has-text("Novo")');
    await page.waitForSelector('text=O que você quer guardar?');
    await page.locator(`${DIALOG} button:has-text("Um endereço para voltar depois")`).click({ timeout: 5000 });
    await field(page, 'Endereço').waitFor({ timeout: 5000 });
  };
  /** A real paste, through the clipboard: it is what the form asks about at once. */
  const paste = async (page, text) => {
    await page.evaluate((content) => navigator.clipboard.writeText(content), text);
    await field(page, 'Endereço').focus();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('ControlOrMeta+V');
  };
  const save = async (page, title) => {
    await page.click('footer button:has-text("Salvar")');
    await page.waitForSelector(DIALOG, { state: 'detached', timeout: 5000 });
    await page.waitForSelector(`h2:text-is("${title}")`, { timeout: 5000 });
  };
  const discard = async (page) => {
    page.once('dialog', (dialog) => void dialog.accept());
    await page.click('footer button:has-text("Cancelar")');
    await page.waitForSelector(DIALOG, { state: 'detached', timeout: 5000 });
  };
  const card = (scope) => scope.locator('[data-link-card]');

  /* ---- a build with no service: links on their own ---------------------- */

  const { context, page } = await openVault(base, {
    preferences: { autoLockMinutes: 15, theme: 'dark', concealSecrets: true },
    items: [
      item({ name: 'GitHub PAT', fields: { service: 'GitHub', token: 'ghp_x' } }),
      item({
        name: 'Política',
        type: 'link',
        description: 'O que se passa em São Bento',
        fields: { url: 'https://www.publico.pt/politica' },
      }),
      item({ name: 'Um vídeo', type: 'link', fields: { url: 'https://www.youtube.com/watch?v=abc', site: 'YouTube' } }),
    ],
  });

  await check('links: the sidebar lists Links with their count', async () =>
    /Links\s*2/.test(await page.locator('nav button:has-text("Links")').first().innerText()));
  await page.locator('nav button:has-text("Links")').first().click();
  await page.waitForTimeout(200);
  await check('links: choosing it lists the links and nothing else', async () => {
    const rows = await page.locator('main li').allInnerTexts();
    return rows.length === 2 && rows.every((row) => !row.includes('GitHub PAT'));
  });
  await check('links: a row shows the domain under the title', async () =>
    /^Política\s+publico\.pt/.test(await page.locator('main li:has-text("Política")').innerText()));

  await page.click('main li:has-text("Política")');
  await page.waitForSelector('h2:text-is("Política")');
  await check('links: with no cover or site name, the card has a letter and the domain', async () => {
    const detail = card(page.locator(DETAIL));
    return (
      (await detail.locator('[data-link-tile]').innerText()) === 'P' &&
      (await detail.locator('[data-link-title]').innerText()) === 'Política' &&
      (await detail.locator('[data-link-description]').innerText()) === 'O que se passa em São Bento' &&
      (await detail.locator('[data-link-site]').innerText()) === 'publico.pt'
    );
  });
  await shot(page, '40-link-detail');
  await page.click('main li:has-text("Um vídeo")');
  await page.waitForSelector('h2:text-is("Um vídeo")');
  await check('links: the site name stands for the domain', async () =>
    (await card(page.locator(DETAIL)).locator('[data-link-site]').innerText()) === 'YouTube');
  await page.locator('nav button:has-text("Tudo")').first().click();

  await newLink(page);
  await check('links: the form has the address, the title, the description and the site', async () => {
    for (const label of ['Endereço', 'Título', 'Descrição', 'Nome do site']) {
      if ((await field(page, label).count()) !== 1) return false;
    }
    return page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Endereço');
  });

  await paste(page, 'javascript:alert(1)');
  await check('links: a script address is refused, and the form says why', async () =>
    (await page.locator('footer button:has-text("Salvar")').isDisabled()) &&
    (await page.locator(`${DIALOG} >> text=O endereço precisa ser da web`).count()) === 1 &&
    (await card(page.locator(DIALOG)).count()) === 0);
  await field(page, 'Endereço').press('Enter');
  await check('links: and Enter does not save it either', async () =>
    (await field(page, 'Endereço').count()) === 1);

  await paste(page, 'https://www.github.com/eQuantic/equantic-keeper/');
  await check('links: an address suggests its title', async () =>
    (await value(page, 'Título')) === 'github.com/eQuantic/equantic-keeper');
  await paste(page, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await check('links: the suggestion follows the address, and leaves the query out', async () =>
    (await value(page, 'Título')) === 'youtube.com/watch');
  await field(page, 'Título').fill('Read later');
  await paste(page, 'github.com/eQuantic');
  await check('links: a typed title stays', async () => (await value(page, 'Título')) === 'Read later');
  await check('links: the card is live in the form', async () =>
    (await card(page.locator(DIALOG)).locator('[data-link-title]').innerText()) === 'Read later');
  await shot(page, '41-link-form');

  await save(page, 'Read later');
  await check('links: an address without a scheme is kept as https', async () =>
    (await card(page.locator(DETAIL)).locator('a:has-text("Abrir")').getAttribute('href')) ===
      'https://github.com/eQuantic' &&
    (await page.locator(`${DETAIL} >> text="https://github.com/eQuantic"`).count()) === 1);
  await check('links: the new link counts in the sidebar', async () =>
    /Links\s*3/.test(await page.locator('nav button:has-text("Links")').first().innerText()));

  await page.fill('input[type="search"]', 'github.com');
  await page.waitForTimeout(200);
  await check('links: searching for part of the address lists it, and only it', async () => {
    const rows = await page.locator('main li').allInnerTexts();
    return rows.length === 1 && rows[0].includes('Read later');
  });
  await page.fill('input[type="search"]', '');

  // The page a link opens is asked what it can tell about where it came from.
  await context.route('https://github.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>opened</title>' }),
  );
  const [opened] = await Promise.all([
    context.waitForEvent('page', { timeout: 5000 }),
    card(page.locator(DETAIL)).locator('a:has-text("Abrir")').click(),
  ]);
  await opened.waitForLoadState();
  await check('links: Abrir opens the address in a new tab that knows nothing about Keeper', async () => {
    const seen = await opened.evaluate(() => [location.href, document.referrer, window.opener]);
    return JSON.stringify(seen) === JSON.stringify(['https://github.com/eQuantic', '', null]);
  });
  await check('links: and Keeper stays as it was', async () =>
    page.url().startsWith(base) && (await page.locator('h2:text-is("Read later")').count()) === 1);
  await opened.close();

  await openSettings(page, 'Segurança');
  await check('links: a build with no preview service offers no switch for it', async () =>
    (await page.locator(`${DIALOG} >> text=Ocultar segredos por padrão`).count()) === 1 &&
    (await page.locator(`${DIALOG} >> text=Prévias de links`).count()) === 0);

  await check('links: the policy opens the preview service and no other door', async () => {
    const policy = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute('content');
    const expected = {
      'connect-src': [
        "'self'",
        'https://www.googleapis.com',
        'https://content.googleapis.com',
        'https://accounts.google.com',
        'https://oauth2.googleapis.com',
        'https://login.microsoftonline.com',
        'https://graph.microsoft.com',
        SERVICE,
      ],
      'img-src': ["'self'", 'data:', 'blob:', 'https://*.googleusercontent.com', 'https://ssl.gstatic.com'],
    };
    return Object.entries(expected).every(
      ([directive, list]) => JSON.stringify(sources(policy, directive)) === JSON.stringify(list),
    );
  });
  await context.close();

  const empty = await openVault(base, { items: [item({ name: 'GitHub PAT' })] });
  await check('links: a vault with no link has no Links in the sidebar', async () =>
    (await empty.page.locator('nav button:has-text("Tudo")').count()) > 0 &&
    (await empty.page.locator('nav button:has-text("Links")').count()) === 0);
  await empty.context.close();

  /* ---- a build with the service: previews off, then on ------------------ */

  // No `linkPreviews` in this vault: it is one saved before previews existed.
  const vault = await openVault(previewsBase, {
    preferences: { autoLockMinutes: 15, theme: 'dark', concealSecrets: true },
    items: [item({ name: 'GitHub PAT', fields: { token: 'ghp_NeverLeaves' } })],
  });
  const app = vault.page;
  const requests = [];
  vault.context.on('request', (request) =>
    requests.push({
      method: request.method(),
      url: request.url(),
      body: request.postData() ?? '',
      headers: JSON.stringify(request.headers()),
    }),
  );
  const outside = () => requests.filter((request) => !/^(data|blob):/.test(request.url) && !request.url.startsWith(previewsBase));
  /** Everything a request can say, as one text to look for an address in. */
  const said = () => requests.map((request) => decodeURIComponent(`${request.url} ${request.body} ${request.headers}`.replace(/%(?![0-9a-f]{2})/gi, '%25')));

  let answer = () => ({ status: 200, body: '{}' });
  await vault.context.route(`${SERVICE}/**`, async (route) => {
    const reply = await answer(route.request());
    if (!reply) return route.abort('internetdisconnected');
    return route.fulfill({
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': new URL(previewsBase).origin },
      ...reply,
    });
  });

  await openSettings(app, 'Segurança');
  const toggle = app.getByRole('switch', { name: 'Prévias de links' });
  await check('previews: off in a vault that never chose, and the setting says what it sends', async () => {
    const text = await app.locator(DIALOG).innerText();
    return (
      (await toggle.getAttribute('aria-checked')) === 'false' &&
      text.includes('o endereço de cada link que você inserir é enviado ao serviço de prévias da eQuantic') &&
      text.includes('Nada mais do cofre é enviado, e o serviço não guarda nada')
    );
  });
  await shot(app, '42-previews-setting');
  await app.keyboard.press('Escape');

  const secret = `sonda-${randomUUID()}`;
  await newLink(app);
  await paste(app, `https://example.com/${secret}`);
  await field(app, 'Endereço').press('End');
  await app.keyboard.type('/x');
  // Longer than the pause after which a typed address would be asked about.
  await app.waitForTimeout(1200);
  await save(app, `example.com/${secret}/x`);
  await app.waitForTimeout(500);
  await check('previews off: no request carries the address of a saved link', async () => {
    const leaks = said().filter((text) => text.includes(secret));
    if (leaks.length) console.log(`      (leaked: ${leaks[0].slice(0, 200)})`);
    return leaks.length === 0;
  });

  await openSettings(app, 'Segurança');
  await toggle.click();
  await check('previews: the switch turns on', async () => (await toggle.getAttribute('aria-checked')) === 'true');
  await app.keyboard.press('Escape');

  /** 1200 × 630, the size most pages use, drawn by the browser so that it is a real JPEG. */
  const picture = await app.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 630;
    const context = canvas.getContext('2d');
    const gradient = context.createLinearGradient(0, 0, 1200, 630);
    gradient.addColorStop(0, '#0ea5e9');
    gradient.addColorStop(1, '#f59e0b');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 1200, 630);
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  });
  answer = () => ({
    status: 200,
    body: JSON.stringify({
      title: 'Example',
      description: 'An example page',
      siteName: 'Example Inc',
      image: { type: 'image/jpeg', data: picture },
    }),
  });

  requests.length = 0;
  await newLink(app);
  await paste(app, 'https://example.com/a#never-sent');
  await card(app.locator(DIALOG)).locator('[data-link-cover]').waitFor({ timeout: 5000 });
  await check('previews on: pasting sends one request, with the address and nothing else', async () => {
    const [request, ...others] = outside();
    return (
      others.length === 0 &&
      request.method === 'POST' &&
      request.url === `${SERVICE}/preview` &&
      request.body === '{"url":"https://example.com/a"}'
    );
  });
  await check('previews on: the answer fills the title, the description and the site', async () =>
    (await value(app, 'Título')) === 'Example' &&
    (await value(app, 'Descrição')) === 'An example page' &&
    (await value(app, 'Nome do site')) === 'Example Inc');
  await shot(app, '43-link-form-preview');
  await check('previews on: an answered address is not asked for again', async () => {
    await field(app, 'Endereço').fill('');
    await paste(app, 'https://example.com/a');
    await app.waitForTimeout(900);
    return outside().length === 1 && (await value(app, 'Título')) === 'Example';
  });
  await save(app, 'Example');
  await check('cover: the saved link shows it, at 640 pixels wide', async () => {
    const image = card(app.locator(DETAIL)).locator('[data-link-cover]');
    await image.waitFor({ timeout: 5000 });
    return image.evaluate(async (element) => {
      await element.decode();
      return element.naturalWidth === 640 && element.naturalHeight === 336;
    });
  });
  await check('cover: it is not among the attachments, nor an old field', async () => {
    const text = await app.locator(DETAIL).innerText();
    return !/ANEXO/i.test(text) && !text.includes('capa.jpg') && !text.includes('campo antigo');
  });
  await shot(app, '44-link-cover');
  await check('cover: what is kept on the device is not a readable image', async () =>
    app.evaluate(async () => {
      const db = await new Promise((resolve) => {
        const request = indexedDB.open('keeper-attachments');
        request.onsuccess = () => resolve(request.result);
      });
      const blobs = await new Promise((resolve) => {
        const request = db.transaction('ciphertext').objectStore('ciphertext').getAll();
        request.onsuccess = () => resolve(request.result);
      });
      db.close();
      const jpeg = (buffer) => new Uint8Array(buffer).slice(0, 3).join() === '255,216,255';
      return blobs.length === 1 && blobs.every((buffer) => !jpeg(buffer));
    }));

  await app.locator('main li:has-text("GitHub PAT")').click();
  await app.waitForSelector('h2:text-is("GitHub PAT")');
  requests.length = 0;
  await app.click('main li:has(p:text-is("Example"))');
  await card(app.locator(DETAIL)).locator('[data-link-cover]').waitFor({ timeout: 5000 });
  await app.waitForTimeout(500);
  await check('viewing: a link with a cover opens without a single request', async () => {
    if (outside().length) console.log(`      (asked: ${outside()[0].url})`);
    return outside().length === 0;
  });

  // Another address is another page: its cover, and what was said of it, go.
  await app.click(`${DETAIL} button:has-text("Editar")`);
  answer = () => ({ status: 415, body: '{"error":"not_html"}' });
  await paste(app, 'https://example.org/file.pdf');
  await app.waitForTimeout(400);
  await check('cover: it does not outlive the address it came from', async () =>
    (await card(app.locator(DIALOG)).locator('[data-link-cover]').count()) === 0 &&
    (await card(app.locator(DIALOG)).locator('[data-link-tile]').innerText()) === 'E');
  await save(app, 'Example');
  await check('cover: and its file leaves the device with it', async () =>
    app.evaluate(async () => {
      const db = await new Promise((resolve) => {
        const request = indexedDB.open('keeper-attachments');
        request.onsuccess = () => resolve(request.result);
      });
      const count = await new Promise((resolve) => {
        const request = db.transaction('ciphertext').objectStore('ciphertext').count();
        request.onsuccess = () => resolve(request.result);
      });
      db.close();
      return count === 0;
    }));

  // What the person wrote, before the answer or while it was on its way.
  await newLink(app);
  await field(app, 'Título').fill('Read later');
  let release;
  const held = new Promise((resolve) => (release = resolve));
  answer = async () => {
    await held;
    return { status: 200, body: JSON.stringify({ title: 'Example', description: 'From the page', siteName: 'Example Inc' }) };
  };
  await paste(app, 'https://example.com/slow');
  await app.locator(`${DIALOG} >> text=Buscando a prévia`).waitFor({ timeout: 5000 });
  await field(app, 'Descrição').fill('Mine');
  release();
  await app.waitForFunction(
    () => document.querySelector('[role="dialog"] [aria-label="Nome do site"]')?.value === 'Example Inc',
    undefined,
    { timeout: 5000 },
  );
  await check('previews on: what the person typed stays, before the answer and during it', async () =>
    (await value(app, 'Título')) === 'Read later' && (await value(app, 'Descrição')) === 'Mine');
  await discard(app);

  // Typed by hand: one question, about the address as it ended up.
  await newLink(app);
  requests.length = 0;
  answer = () => ({ status: 200, body: '{"title":"Typed"}' });
  await field(app, 'Endereço').pressSequentially('example.com/typed', { delay: 20 });
  await app.waitForFunction(
    () => document.querySelector('[role="dialog"] [aria-label="Título"]')?.value === 'Typed',
    undefined,
    { timeout: 5000 },
  );
  await check('previews on: a typed address is asked for once, when the typing stops', async () =>
    outside().length === 1 && outside()[0].body === '{"url":"https://example.com/typed"}');
  await discard(app);

  // Failures, each ending in the title the address suggests.
  let dialogs = 0;
  app.on('dialog', () => (dialogs += 1));
  for (const [name, reply] of [
    ['offline', () => null],
    ['with the day’s requests spent', () => ({ status: 429, contentType: 'text/plain', body: 'error code: 1027' })],
    ['refused by the service', () => ({ status: 422, body: '{"error":"blocked_destination"}' })],
  ]) {
    await newLink(app);
    answer = reply;
    const path = randomUUID().slice(0, 8);
    await paste(app, `https://example.com/${path}`);
    await app.waitForTimeout(400);
    const quiet =
      (await value(app, 'Título')) === `example.com/${path}` &&
      (await app.locator(`${DIALOG} >> text=Buscando a prévia`).count()) === 0 &&
      (await app.locator('[role="alert"]').count()) === 0 &&
      dialogs === 0;
    await save(app, `example.com/${path}`);
    await check(`previews on: ${name}, the suggested title stands and the link is saved`, async () => quiet);
  }

  await vault.context.close();
}
