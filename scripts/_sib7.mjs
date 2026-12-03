import { readFileSync, writeFileSync } from 'node:fs';

const p = 'components/products/product-detail-dialog.tsx';
let s = readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const before = s;

const start = s.indexOf('    const key = modelKey(product.name);');
const endMarker = '  }, [product]);\n';
const end = s.indexOf(endMarker, start) + endMarker.length;
if (start < 0 || end <= start) throw new Error('blok varijanti nije nadjen');

const replacement = String.raw`    // Pravilo vlasnika: sve ide po NAZIVU — ako piše PULSAR, prikazuju se SVI
    // PULSAR proizvodi, bez obzira šta piše dalje u nazivu.
    const family = (product.name.trim().split(/\s+/)[0] ?? '').toLowerCase();
    if (family.length < 3) {
      setSiblings([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const data = await apiFetch<{
          products: (Product & { weightKg?: number | null; dimensionsCm?: SiblingVariant['dimensionsCm']; delivery?: { amount: number } | null })[];
        }>(`/api/products?q=${encodeURIComponent(family)}&limit=50`);
        if (cancelled) return;
        const others = data.products
          .filter((item) => item.id !== product.id)
          // Prva riječ naziva mora biti ista familija (PULSAR = PULSAR, ne "PULSARX").
          .filter((item) => (item.name.trim().split(/\s+/)[0] ?? '').toLowerCase() === family)
          .map((item) => ({
            id: item.id,
            name: item.name,
            sku: item.sku ?? null,
            image: item.images?.[0] ?? null,
            price: item.price ?? null,
            weightKg: item.weightKg ?? null,
            dimensionsCm: item.dimensionsCm ?? null,
            delivery: item.delivery ?? null,
            inStock: item.availability?.status === 'in_stock',
            // Naziv bez familije: ono što razlikuje ovu varijantu od ostalih.
            sizeLabel:
              item.name
                .trim()
                .split(/\s+/)
                .slice(1)
                .join(' ')
                .slice(0, 30) || 'osnovni model',
          }))
          .sort(
            (a, b) =>
              Number(b.inStock) - Number(a.inStock) ||
              a.name.localeCompare(b.name, 'bs') ||
              (a.price ?? 0) - (b.price ?? 0),
          );
        setSiblings(others);
      } catch {
        if (!cancelled) setSiblings([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [product]);

`;

s = s.slice(0, start) + replacement + s.slice(end);
if (s === before) throw new Error('nije primijenjeno');
writeFileSync(p, s.replace(/\n/g, '\r\n'));
console.log('varijante po nazivu (familija = prva rijec)');
