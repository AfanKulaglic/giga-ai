/**
 * Ceka da se korisnik prijavi na GigaHub u Chrome profilu (CDP 9222), pa tek
 * onda pokrece punu sinhronizaciju tezina, dimenzija, stanja i specifikacija.
 * Ne dira nista dok prijava ne postoji — nikad ne pise pogresne podatke.
 */
const puppeteer = require('puppeteer-core');
const { spawn } = require('node:child_process');

const CHECK_INTERVAL_MS = 20_000;
const MAX_WAIT_MS = 90 * 60 * 1000;
const started = Date.now();

async function loggedIn() {
  let browser;
  try {
    browser = await puppeteer.connect({ browserURL: 'http://localhost:9222', defaultViewport: null });
    const page = await browser.newPage();
    await page.goto('https://gigahub.ba/article/63713/a', { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await new Promise((r) => setTimeout(r, 1200));
    const url = page.url();
    const hasWeight = await page.evaluate(() => /Tezina|Težina/i.test(document.body.innerText));
    await page.close();
    return !/login/i.test(url) && hasWeight;
  } catch {
    return false;
  } finally {
    await browser?.disconnect().catch(() => {});
  }
}

(async () => {
  console.log('Cekam prijavu na GigaHub...');
  while (Date.now() - started < MAX_WAIT_MS) {
    if (await loggedIn()) {
      console.log('Prijava postoji — pokrecem punu sinhronizaciju.');
      const child = spawn('npx', ['tsx', 'scripts/gigahub-sync.ts'], {
        stdio: 'inherit',
        shell: true,
        env: { ...process.env, GIGAHUB_GAP_MS: '250', GIGAHUB_CONCURRENCY: '3' },
      });
      child.on('exit', (code) => {
        console.log('Sinhronizacija zavrsena, kod:', code);
        process.exit(0);
      });
      return;
    }
    await new Promise((r) => setTimeout(r, CHECK_INTERVAL_MS));
  }
  console.log('Prijava nije napravljena u 90 minuta — sinhronizacija nije pokrenuta.');
})();
