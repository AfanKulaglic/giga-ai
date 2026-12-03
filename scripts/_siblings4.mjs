import { readFileSync, writeFileSync } from 'node:fs';

const p = 'components/products/product-detail-dialog.tsx';
let s = readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const before = s;

// 1) Naziv varijante = ono sto se razlikuje (boja ili dimenzija), ne "jedna dimenzija".
s = s.replace(
  `        const others = data.products
          .filter((item) => item.id !== product.id && modelKey(item.name) === key)
          .map((item) => ({`,
  `        const baseWords = new Set(product.name.toUpperCase().split(/\\s+/).filter(Boolean));
        const others = data.products
          .filter((item) => item.id !== product.id && modelKey(item.name) === key)
          .map((item) => ({`,
);

s = s.replace(
  `            sizeLabel: extractSize(item.name)?.label ?? null,`,
  `            sizeLabel:
              extractSize(item.name)?.label ??
              (item.name
                .split(/\\s+/)
                .filter((word) => word && !baseWords.has(word.toUpperCase()))
                .join(' ')
                .slice(0, 22) ||
                'ista dimenzija'),`,
);

// 2) Kartice: kratke, citljive linije (cijena / dostava / ukupno / kilaza / dimenzije).
const start = s.indexOf('      {siblings.length ? (');
const endMarker = '      ) : null}\n';
const end = s.indexOf(endMarker, start) + endMarker.length;
if (start < 0 || end <= start) throw new Error('traka varijanti nije nadjena');

const strip = String.raw`      {siblings.length ? (
        <div className="rounded-lg border p-2">
          <SectionTitle>Isti proizvod u drugoj dimenziji ili boji (cijene u KM)</SectionTitle>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6">
            {siblings.map((variant) => {
              const total =
                typeof variant.price === 'number' && variant.delivery ? variant.price + variant.delivery.amount : null;
              const dims =
                variant.dimensionsCm &&
                [variant.dimensionsCm.lengthCm, variant.dimensionsCm.widthCm, variant.dimensionsCm.heightCm]
                  .filter((value): value is number => typeof value === 'number' && value > 0)
                  .join('×');
              return (
                <button
                  key={variant.id}
                  onClick={() => onOpenProduct?.(variant.id)}
                  className="flex items-center gap-1.5 rounded-md border bg-surface/50 p-1.5 text-left transition-colors hover:border-primary/40 hover:bg-primary/[0.05]"
                  title={variant.name}
                >
                  <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded border bg-background">
                    {variant.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={variant.image} alt="" className="h-full w-full object-cover" loading="lazy" />
                    ) : (
                      <ImageOff className="h-3 w-3 text-muted-foreground" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1 leading-[1.25]">
                    <span className="block truncate text-[10.5px] font-semibold">
                      {variant.sizeLabel}
                      {variant.inStock ? '' : ' · nema'}
                    </span>
                    <span className="block truncate text-[9.5px] tabular-nums">
                      {formatMoney(variant.price)}
                      {variant.delivery ? ` + ${formatMoney(variant.delivery.amount)}` : ''}
                    </span>
                    <span className="block truncate text-[9.5px] tabular-nums text-muted-foreground">
                      {total !== null ? `= ${formatMoney(total)}` : 'dostava ?'}
                      {variant.weightKg ? ` · ${variant.weightKg} kg` : ''}
                    </span>
                    {dims ? <span className="block truncate text-[9px] text-muted-foreground">{dims} cm</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
`;

s = s.slice(0, start) + strip + s.slice(end);
if (s === before) throw new Error('nije primijenjeno');
writeFileSync(p, s.replace(/\n/g, '\r\n'));
console.log('kartice varijanti preuredjene');
