'use client';

import * as React from 'react';
import { Calculator, ChevronDown, Copy, Package, Pencil, Trash2, Truck, X } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { formatMoney } from '@/lib/domain/money';
import { deliveryForWeight } from '@/lib/domain/weightDelivery';
import type { CalculatorConfig } from '@/lib/domain/types';
import { useToast } from '@/components/ui/toast';
import {
  lineTotal,
  lineWeightKg,
  quoteText,
  quoteTotals,
  quoteWeightKg,
  unitAfterDiscount,
  type QuoteItem,
} from '@/lib/client/quoteSelection';

/**
 * Obračun kao „chat” u donjem desnom uglu: svaka stavka sa slikom, težinom,
 * cijenom poslije popusta i iznosom — a na kraju ukupna težina, dostava i zbir.
 */
export function QuoteDock({
  items,
  calculator,
  onRemove,
  onEdit,
  onClear,
  onOpenProduct,
}: {
  items: QuoteItem[];
  calculator?: CalculatorConfig | null;
  onRemove: (productId: string) => void;
  onEdit: (item: QuoteItem) => void;
  onClear: () => void;
  /** Klik na stavku otvara isti modal sa detaljima kao na stranici Proizvodi. */
  onOpenProduct?: (productId: string) => void;
}) {
  const [open, setOpen] = React.useState(true);
  const { toast } = useToast();

  React.useEffect(() => {
    if (items.length) setOpen(true);
  }, [items.length]);

  if (!items.length) return null;

  const totals = quoteTotals(items);
  const currency = items[0]?.currency ?? 'BAM';
  const fallbackKg = calculator?.fallbackWeightKg ?? null;
  const totalWeightKg = quoteWeightKg(items, fallbackKg);
  // Dostava se računa iz UKUPNE težine cijelog obračuna (R30/R32/R34).
  const delivery = calculator && totalWeightKg > 0 ? deliveryForWeight(totalWeightKg, calculator) : null;
  const deliveryAmount = delivery?.amount ?? 0;
  const grandTotal = Math.round((totals.total + deliveryAmount) * 100) / 100;
  // bs-BA decimalni zarez; bez grupisanja hiljada da se ne zamijeni sa decimalom.
  const kg = (value: number) => value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',');

  const copyNumber = async (value: number) => {
    try {
      await navigator.clipboard.writeText(value.toFixed(2));
      toast({ title: 'Kopirano', description: value.toFixed(2) });
    } catch {
      toast({ title: 'Kopiranje nije uspjelo', tone: 'error' });
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        quoteText(items, currency, (value, cur) => formatMoney(value, cur), {
          amount: deliveryAmount,
          total: grandTotal,
          weightKg: totalWeightKg,
          fallbackKg,
        }),
      );
      toast({ title: 'Obračun kopiran', description: 'Možete ga zalijepiti kupcu.' });
    } catch {
      toast({ title: 'Kopiranje nije uspjelo', tone: 'error' });
    }
  };

  return (
    <div className="fixed bottom-3 right-3 z-40 w-[336px] overflow-hidden rounded-xl border bg-surface shadow-2xl">
      <div className="flex items-center gap-1.5 border-b bg-muted/50 px-2.5 py-2">
        <Calculator className="h-3.5 w-3.5 text-primary" />
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <span className="truncate text-[12px] font-semibold">Obračun</span>
          <span className="rounded-full bg-primary/15 px-1.5 text-[10.5px] font-medium text-primary">
            {items.length} · {totals.pieces} kom
          </span>
          <ChevronDown className={`ml-auto h-3 w-3 text-muted-foreground transition-transform ${open ? '' : 'rotate-180'}`} />
        </button>
        <button type="button" onClick={onClear} title="Očisti obračun" className="text-muted-foreground hover:text-foreground">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
        <button type="button" onClick={() => setOpen(false)} title="Sakrij" className="text-muted-foreground hover:text-foreground">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {open ? (
        <>
          <ul className="max-h-[44vh] divide-y overflow-y-auto">
            {items.map((item) => {
              const weight = lineWeightKg(item, fallbackKg);
              const unitWeight =
                typeof item.weightKg === 'number' && item.weightKg > 0
                  ? item.weightKg
                  : typeof fallbackKg === 'number' && fallbackKg > 0
                    ? fallbackKg
                    : 0;
              return (
                <li
                  key={item.productId}
                  className="group flex cursor-pointer items-start gap-2 px-2.5 py-2 transition-colors hover:bg-muted/40"
                  onClick={() => onOpenProduct?.(item.productId)}
                  title="Otvori detalje proizvoda"
                >
                  {/* Slika proizvoda — agent odmah vidi o čemu je riječ. */}
                  <div className="relative grid h-[74px] w-[74px] shrink-0 place-items-center overflow-hidden rounded-lg border bg-surface">
                    <Package className="h-5 w-5 text-muted-foreground" aria-hidden />
                    {item.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={item.imageUrl}
                        alt=""
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="absolute inset-0 h-full w-full object-contain p-0.5"
                        onError={(event) => {
                          event.currentTarget.style.display = 'none';
                        }}
                      />
                    ) : null}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-1">
                      <p className="line-clamp-2 flex-1 text-[12px] font-medium leading-[1.3]">{item.name}</p>
                      <span className="flex shrink-0 gap-1 opacity-60 transition-opacity group-hover:opacity-100">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            onEdit(item);
                          }}
                          title="Izmijeni popust ili količinu"
                        >
                          <Pencil className="h-3 w-3 text-muted-foreground hover:text-foreground" />
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            onRemove(item.productId);
                          }}
                          title="Ukloni iz obračuna"
                        >
                          <X className="h-3 w-3 text-muted-foreground hover:text-foreground" />
                        </button>
                      </span>
                    </div>
                    <div className="mt-1 flex items-baseline justify-between gap-2 text-[11px] text-muted-foreground">
                      <span className="tabular-nums">
                        {item.quantity} kom = {formatMoney(lineTotal(item), item.currency)}
                      </span>
                      <span className="flex shrink-0 items-center gap-1 font-bold">
                        {/* Klik na cijenu kopira samo broj sa dvije decimale (npr. 52.12). */}
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            void copyNumber(unitAfterDiscount(item));
                          }}
                          title="Kopiraj cijenu po komadu"
                          className="text-[12.5px] font-bold tabular-nums transition-colors hover:text-primary"
                        >
                          {formatMoney(unitAfterDiscount(item), item.currency)}
                        </button>
                        {item.discountPercent > 0 ? (
                          <span className="rounded bg-[hsl(var(--success)/0.15)] px-1 text-[10px] font-bold text-[hsl(var(--success))]">
                            −{item.discountPercent}%
                          </span>
                        ) : null}
                        <span className="text-[11px] tabular-nums">× {item.quantity}</span>
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span className="text-[10.5px] text-muted-foreground tabular-nums">
                        {weight <= 0 ? (
                          'težina nije unesena'
                        ) : item.quantity > 1 ? (
                          <>
                            težina {kg(unitWeight)} kg × {item.quantity} —{' '}
                            <strong className="font-semibold text-foreground">{kg(weight)} kg</strong>
                          </>
                        ) : (
                          <>
                            težina{' '}
                            <strong className="font-semibold text-foreground">{kg(weight)} kg</strong>
                          </>
                        )}
                      </span>
                      {/* Žuto dugme: vodi na GigaHub artikal (kao u modalu detalja). */}
                      <a
                        href={item.sku ? `https://gigahub.ba/article/${item.sku}/a` : 'https://gigahub.ba/admin/articles'}
                        target="_blank"
                        rel="noreferrer"
                        title={item.sku ? `Nova pošiljka — otvara artikal ${item.sku} u skladištu` : 'Nova pošiljka — otvara skladište'}
                        onClick={(event) => event.stopPropagation()}
                        className="inline-flex h-5 shrink-0 items-center gap-1 rounded border border-amber-400 bg-amber-400 px-1.5 text-[10px] font-semibold text-blue-900 transition-colors hover:bg-amber-300"
                      >
                        <Truck className="h-2.5 w-2.5 text-blue-700" /> Nova pošiljka
                      </a>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="space-y-1 border-t px-2.5 py-2 text-[12px]">
            {totals.saved > 0 ? (
              <>
                <div className="flex justify-between text-[11px] text-muted-foreground">
                  <span>Bez popusta</span>
                  <span className="tabular-nums">{formatMoney(totals.withoutDiscount, currency)}</span>
                </div>
                <div className="flex justify-between text-[11px] text-[hsl(var(--success))]">
                  <span>Ušteda</span>
                  <span className="tabular-nums">−{formatMoney(totals.saved, currency)}</span>
                </div>
              </>
            ) : null}

            <div className="flex justify-between text-[11px] text-muted-foreground">
              <span>Ukupna težina</span>
              <span className="tabular-nums">{totalWeightKg > 0 ? `${kg(totalWeightKg)} kg` : 'nije unesena'}</span>
            </div>
            <div className="flex justify-between text-[11px] text-muted-foreground">
              <span>
                Dostava
                {delivery && delivery.upToKg ? ` (do ${kg(delivery.upToKg)} kg)` : ''}
              </span>
              {delivery ? (
                <button
                  type="button"
                  onClick={() => void copyNumber(delivery.amount)}
                  title="Kopiraj cijenu dostave"
                  className="text-[12px] font-semibold tabular-nums text-foreground transition-colors hover:text-primary"
                >
                  {formatMoney(delivery.amount, delivery.currency)}
                </button>
              ) : (
                <span className="text-[12px] font-semibold tabular-nums text-foreground">________ KM</span>
              )}
            </div>

            <div className="flex items-baseline justify-between border-t pt-1">
              <span className="text-[12.5px] font-semibold">Ukupno</span>
              <span className="text-[15px] font-semibold tabular-nums">{formatMoney(grandTotal, currency)}</span>
            </div>
            <Button variant="secondary" size="sm" className="mt-1 h-7 w-full text-[11.5px]" onClick={() => void copy()}>
              <Copy className="h-3 w-3" /> Kopiraj obračun
            </Button>
          </div>
        </>
      ) : (
        <div className="flex items-center justify-between px-2.5 py-1.5 text-[11.5px]">
          <span className="text-muted-foreground">Ukupno</span>
          <span className="font-semibold tabular-nums">{formatMoney(grandTotal, currency)}</span>
        </div>
      )}
    </div>
  );
}
