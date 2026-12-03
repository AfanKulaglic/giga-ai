import { readFileSync, writeFileSync } from 'node:fs';
const p = 'components/products/product-detail-dialog.tsx';
let s = readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const before = s;

s = s.replace(
  `    const family = (product.name.trim().split(/\s+/)[0] ?? '').toLowerCase();`,
  `    const family = (String(product.name ?? '').trim().split(/\s+/)[0] ?? '').toLowerCase();`,
);

s = s.replace(
  `        const others = data.products
          .filter((item) => item.id !== product.id)
          // Prva riječ naziva mora biti ista familija (PULSAR = PULSAR).
          .filter((item) => (item.name.trim().split(/\s+/)[0] ?? '').toLowerCase() === family)`,
  `        const seenVariants = new Set<string>();
        const others = data.products
          .filter((item) => Boolean(item) && item.id !== product.id)
          // Prva riječ naziva mora biti ista familija (PULSAR = PULSAR).
          .filter((item) => (String(item.name ?? '').trim().split(/\s+/)[0] ?? '').toLowerCase() === family)
          // Isti naziv + ista cijena = ista varijanta; duplikat se prikazuje jednom.
          .filter((item) => {
            const variantKey = String(item.name ?? '').trim().toLowerCase() + '|' + String(item.price ?? '');
            if (seenVariants.has(variantKey)) return false;
            seenVariants.add(variantKey);
            return true;
          })`,
);

s = s.replace(
  `            sizeLabel:
              item.name.trim().split(/\s+/).slice(1).join(' ').slice(0, 30) || 'osnovni model',`,
  `            sizeLabel:
              String(item.name ?? '').trim().split(/\s+/).slice(1).join(' ').slice(0, 30) || 'osnovni model',`,
);

if (s === before) throw new Error('nije primijenjeno');
writeFileSync(p, s.replace(/\n/g, '\r\n'));
console.log('dedupe + sigurno citanje');
