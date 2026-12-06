const puppeteer = require('puppeteer-core');
(async () => {
  const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9222', defaultViewport: null });
  const page = (await browser.pages())[0] ?? (await browser.newPage());
  await page.goto('https://gigahub.ba/admin/orders', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await new Promise((r) => setTimeout(r, 3500));
  const buttons = await page.evaluate(() =>
    [...document.querySelectorAll('a, button')]
      .map((el) => ({
        tag: el.tagName.toLowerCase(),
        href: el.getAttribute('href') ?? '',
        text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 30),
      }))
      .filter((b) => /nov|kreir|dodaj|pošiljk|posiljk|ručn|rucn/i.test(b.text + ' ' + b.href)),
  );
  console.log(JSON.stringify(buttons.slice(0, 20), null, 0));
  browser.disconnect();
})();
