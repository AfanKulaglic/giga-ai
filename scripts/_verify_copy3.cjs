const puppeteer = require('puppeteer-core');
(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: 'new', args: ['--no-sandbox', '--disable-gpu'],
    defaultViewport: { width: 1440, height: 950 },
  });
  const context = browser.defaultBrowserContext();
  await context.overridePermissions('http://localhost:3000', ['clipboard-read', 'clipboard-write']);
  const page = await browser.newPage();
  const login = await fetch('http://localhost:3000/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: '0904' }) });
  const cookie = (login.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('giga_auth=')).split(';')[0];
  await page.setCookie({ name: 'giga_auth', value: cookie.split('=').slice(1).join('='), domain: 'localhost', path: '/' });
  await page.goto('http://localhost:3000/products?q=pulsar', { waitUntil: 'networkidle2', timeout: 120000 });
  await page.waitForSelector('ul li button', { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 2000));
  await page.evaluate(() => document.querySelector('ul li button')?.click());
  await page.waitForSelector('[role=dialog]', { timeout: 40000 });
  await new Promise((r) => setTimeout(r, 6000));

  const flags = await page.evaluate(() => {
    const d = document.querySelector('[role=dialog]');
    const t = d.textContent ?? '';
    return {
      novaPosiljka: /Nova pošiljka/.test(t),
      skladiste: /Skladište/.test(t),
      kopirajDimenzije: /Kopiraj dimenzije/.test(t),
      dimenzije: /Dimenzije artikla/.test(t),
    };
  });
  console.log('flagovi:', JSON.stringify(flags));

  const btn = await page.evaluateHandle(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => /Kopiraj dimenzije/.test(b.textContent ?? '')));
  if (btn.asElement()) {
    await btn.asElement().click();
    await new Promise((r) => setTimeout(r, 900));
    const copied = await page.evaluate(() => navigator.clipboard.readText().catch(() => 'nema pristupa'));
    console.log('kopirano:', JSON.stringify(copied));
  } else {
    console.log('dugme za dimenzije nije nadjeno (dimenzije nisu unesene?)');
  }

  const ship = await page.evaluateHandle(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => /Nova pošiljka/.test(b.textContent ?? '')));
  await ship.asElement().click();
  await new Promise((r) => setTimeout(r, 4000));
  console.log('URL:', page.url());
  console.log('polje za unos:', await page.evaluate(() => Boolean(document.querySelector('textarea'))));
  await browser.close();
})();
