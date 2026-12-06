'use client';

import * as React from 'react';
import { Calculator, Check } from 'lucide-react';
import { Button, Input } from '@/components/ui/primitives';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { formatMoney } from '@/lib/domain/money';
import { lineTotal, unitAfterDiscount, type QuoteItem } from '@/lib/client/quoteSelection';

/**
 * Mali prozor za jedan proizvod: popust i količina, sa živim obračunom.
 * Isti podaci kao u brzom obračunu unutar detalja proizvoda.
 */
export function AddToQuoteDialog({
  product,
  existing,
  rules,
  onClose,
  onSave,
}: {
  product: {
    productId: string;
    name: string;
    sku: string | null;
    unitPrice: number;
    currency: string;
    weightKg?: number | null;
    imageUrl?: string | null;
  } | null;
  /** Postojeća stavka za isti proizvod — tada se vrijednosti uređuju. */
  existing?: QuoteItem | null;
  rules: { minQuantity: number; percent: number }[];
  onClose: () => void;
  onSave: (item: QuoteItem) => void;
}) {
  const [quantity, setQuantity] = React.useState('1');
  const [discount, setDiscount] = React.useState('0');

  React.useEffect(() => {
    if (!product) return;
    setQuantity(String(existing?.quantity ?? 1));
    setDiscount(String(existing?.discountPercent ?? 0));
  }, [product, existing]);

  const count = Math.max(1, Math.floor(Number(quantity.replace(',', '.')) || 1));
  const percent = Math.min(90, Math.max(0, Number(discount.replace(',', '.')) || 0));

  const weightKg = typeof product?.weightKg === 'number' && product.weightKg > 0 ? product.weightKg : null;
  const draft: QuoteItem | null = product
    ? {
        productId: product.productId,
        name: product.name,
        sku: product.sku,
        unitPrice: product.unitPrice,
        currency: product.currency,
        quantity: count,
        discountPercent: percent,
        weightKg,
        imageUrl: product.imageUrl ?? null,
      }
    : null;

  // Dozvoljeni popusti dolaze iz Postavki (npr. 5%, 7%, 10%). Sve ostalo je greska.
  const allowedPercents = React.useMemo(
    () => [...new Set(rules.map((rule) => rule.percent).filter((value) => value > 0))].sort((a, b) => a - b),
    [rules],
  );
  const discountInvalid = percent > 0 && allowedPercents.length > 0 && !allowedPercents.includes(percent);

  const presets = [...rules]
    .filter((rule) => rule.percent > 0 && rule.minQuantity > 0)
    .sort((a, b) => a.minQuantity - b.minQuantity)
    .slice(0, 4);

  return (
    <Dialog open={Boolean(product)} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader title="Dodaj u obračun" description={product?.name ?? ''} />
        <DialogBody className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Popust (%)</span>
              <Input
                type="number"
                min={0}
                max={90}
                step="0.5"
                value={discount}
                onChange={(event) => setDiscount(event.target.value)}
                onFocus={(event) => event.currentTarget.select()}
                aria-invalid={discountInvalid}
                className={
                  discountInvalid
                    ? 'h-8 border-red-500 text-[13px] font-semibold text-red-500 focus-visible:ring-red-500'
                    : 'h-8 text-[13px]'
                }
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Količina (komada)</span>
              <Input
                type="number"
                min={1}
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
                onFocus={(event) => event.currentTarget.select()}
                className="h-8 text-[13px]"
              />
            </label>
          </div>

          {discountInvalid ? (
            <p className="-mt-1 text-[11px] font-medium text-red-500">
              Popust {percent}% ne postoji — dozvoljeno je {allowedPercents.map((value) => `${value}%`).join(', ')}.
            </p>
          ) : null}

          {presets.length ? (
            <div className="flex flex-wrap gap-1">
              {presets.map((rule) => (
                <button
                  key={`${rule.minQuantity}-${rule.percent}`}
                  type="button"
                  onClick={() => {
                    setDiscount(String(rule.percent));
                    setQuantity(String(rule.minQuantity));
                  }}
                  className="rounded-full border px-2 py-0.5 text-[10.5px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
                >
                  {rule.minQuantity} kom → {rule.percent}%
                </button>
              ))}
            </div>
          ) : null}

          <div className="space-y-1 rounded-xl border bg-muted/40 p-2.5 text-[12px]">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Cijena bez popusta</span>
              <span className="tabular-nums">
                {product ? formatMoney(product.unitPrice, product.currency) : '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Cijena sa popustom</span>
              <span className="font-medium tabular-nums">
                {draft ? formatMoney(unitAfterDiscount(draft), draft.currency) : '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Težina ({count} kom)</span>
              <span className="tabular-nums">
                {weightKg ? `${(Math.round(weightKg * count * 100) / 100).toLocaleString('bs-BA')} kg` : 'nije unesena'}
              </span>
            </div>
            <div className="flex justify-between border-t pt-1">
              <span className="text-muted-foreground">
                Ukupno ({count} kom)
              </span>
              <span className="text-[13px] font-semibold tabular-nums">
                {draft ? formatMoney(lineTotal(draft), draft.currency) : '—'}
              </span>
            </div>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Otkaži
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              if (!draft) return;
              onSave(draft);
              onClose();
            }}
          >
            <Check className="h-3.5 w-3.5" /> Dodaj u obračun
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
