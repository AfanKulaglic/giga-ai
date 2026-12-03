/**
 * Read-only snimak svih artikala iz GigaHub admin liste ("Svi artikli").
 * Ništa se u GigaHubu ne mijenja — samo se čita stranica po stranicu.
 *
 *   node scripts/_gh_dump.cjs [maxStranica]
 *
 * Izlaz: backups/gigahub-articles.json
 */
const fs = require('node:fs');
const puppeteer = require('puppeteer-core');

const MAX_PAGES = Number(process.argv[2] ?? 130);
const OUT = 'backups/gigahub-articles.json';

(async () => {
  const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9222', defaultViewport: null });
  const page = (await browser.pages())[0] ?? (await browser.newPage());
  const collected = new Map();
  let total = null;

  for (let p = 1; p <= MAX_PAGES; p += 1) {
    await page.goto(`https://gigahub.ba/admin/articles?page=${p}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await new Promise((r) => setTimeout(r, 1600));
    const result = await page.evaluate(() => {
      const text = document.body.innerText.replace(/\s+/g, ' ');
      const prikaz = /Prikazano (\d+)[–-](\d+) od (\d+)/.exec(text);
      const rows = [...document.querySelectorAll('tr')]
        .filter((tr) => tr.querySelector('.article-id'))
        .map((tr) => {
          const cells = [...tr.querySelectorAll('td')].map((td) => (td.innerText ?? '').replace(/\s+/g, ' ').trim());
          const meta = [...tr.querySelectorAll('.article-meta span')].map((s) => (s.textContent ?? '').trim());
          return {
            sku: (tr.querySelector('.article-id')?.textContent ?? '').replace('#', '').trim(),
            category: meta.length > 1 ? meta[meta.length - 1].replace(/^Vrsta\s+\d+\s*·\s*/i, '').trim() : null,
            name: (tr.querySelector('.article-title')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
            location: cells[4] ?? null,
            stock: cells[5] ?? null,
            mpc: cells[7] ?? null,
          };
        });
      return { rows, from: prikaz ? Number(prikaz[1]) : null, total: prikaz ? Number(prikaz[3]) : null };
    });

    if (result.total) total = result.total;
    if (!result.rows.length) break;
    for (const row of result.rows) {
      if (!row.sku) continue;
      collected.set(row.sku, {
        sku: row.sku,
        name: row.name,
        category: row.category,
        stock: Number((/(\d+)/.exec(row.stock ?? '') ?? [])[1] ?? 0),
        mpc: Number((/[\d.]+/.exec(row.mpc ?? '') ?? [''])[0].replace(/\./g, '')) || null,
        location: row.location,
      });
    }
    console.log(`stranica ${p}: ${result.rows.length} redova, ukupno ${collected.size}/${total ?? '?'}`);
    if (result.from === null) break;
    if (total && result.from + result.rows.length > total) break;
  }

  browser.disconnect();
  fs.mkdirSync('backups', { recursive: true });
  const list = [...collected.values()];
  fs.writeFileSync(OUT, JSON.stringify({ total, count: list.length, articles: list }, null, 1));
  console.log(`gotovo: ${list.length} artikala → ${OUT}`);
  const pulsar = list.filter((row) => /PULSAR/i.test(row.name));
  console.log(`PULSAR u GigaHubu (u nazivu): ${pulsar.length}`);
  for (const row of pulsar.slice(0, 12)) console.log(`  #${row.sku} ${row.name} | ${row.mpc} KM | lager ${row.stock}`);
})();
