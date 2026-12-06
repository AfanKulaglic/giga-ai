'use client';

import * as React from 'react';
import { Calculator, ChevronDown, Copy, Pencil, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { formatMoney } from '@/lib/domain/money';
import { useToast } from '@/components/ui/toast';
import { lineTotal, quoteText, quoteTotals, unitAfterDiscount, type QuoteItem } from '@/lib/client/quoteSelection';

/**
 * Obračun kao „chat” u donjem lijevom uglu: svaka stavka sa cijenom poslije
 * popusta i ukupnim iznosom, plus zbir cijelog obračuna.
 */
export function QuoteDock({
  items,
  onRemove,
  onEdit,
  onClear,
}: {
  items: QuoteItem[];
  onRemove: (productId: string) => void;
  onEdit: (item: QuoteItem) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = React.useState(true);
  const { toast } = useToast();

  React.useEffect(() => {
    if (items.length) setOpen(true);
  }, [items.length]);

  if (!items.length) return null;

  const totals = quoteTotals(items);
  const currency = items[0]?.currency ?? 'BAM';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(quoteText(items, currency, (value, cur) => formatMoney(value, cur)));
      toast({ title: 'Obračun kopiran', description: 'Možete ga zalijepiti kupcu.' });
    } catch {
      toast({ title: 'Kopiranje nije uspjelo', tone: 'error' });
    }
  };

  return (
    <div className="fixed bottom-3 left-3 z-40 w-[330px] overflow-hidden rounded-xl border bg-surface shadow-2xl">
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
          <ul className="max-h-[46vh] divide-y overflow-y-auto">
            {items.map((item) => (
              <li key={item.productId} className="group px-2.5 py-2">
                <div className="flex items-start gap-1.5">
                  <p className="line-clamp-2 flex-1 text-[11.5px] font-medium leading-[1.25]">{item.name}</p>
                  <span className="flex shrink-0 gap-1 opacity-60 transition-opacity group-hover:opacity-100">
                    <button type="button" onClick={() => onEdit(item)} title="Izmijeni količinu ili popust">
                      <Pencil className="h-3 w-3 text-muted-foreground hover:text-foreground" />
                    </button>
                    <button type="button" onClick={() => onRemove(item.productId)} title="Ukloni iz obračuna">
                      <X className="h-3 w-3 text-muted-foreground hover:text-foreground" />
                    </button>
                  </span>
                </div>
                <div className="mt-0.5 flex items-baseline justify-between gap-2 text-[10.5px] text-muted-foreground">
                  <span className="tabular-nums">
                    {item.quantity} × {formatMoney(unitAfterDiscount(item), item.currency)}
                    {item.discountPercent > 0 ? (
                      <span className="ml-1 text-[hsl(var(--success))]">−{item.discountPercent}%</span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-[12px] font-semibold tabular-nums text-foreground">
                    {formatMoney(lineTotal(item), item.currency)}
                  </span>
                </div>
              </li>
            ))}
          </ul>

          <div className="space-y-1 border-t px-2.5 py-2 text-[12px]">
            {totals.saved > 0 ? (
              <div className="flex justify-between text-[11px] text-muted-foreground">
                <span>Bez popusta</span>
                <span className="tabular-nums">{formatMoney(totals.withoutDiscount, currency)}</span>
              </div>
            ) : null}
            {totals.saved > 0 ? (
              <div className="flex justify-between text-[11px] text-[hsl(var(--success))]">
                <span>Ušteda</span>
                <span className="tabular-nums">−{formatMoney(totals.saved, currency)}</span>
              </div>
            ) : null}
            <div className="flex items-baseline justify-between">
              <span className="text-[12.5px] font-semibold">Ukupno</span>
              <span className="text-[15px] font-semibold tabular-nums">{formatMoney(totals.total, currency)}</span>
            </div>
            <Button variant="secondary" size="sm" className="mt-1 h-7 w-full text-[11.5px]" onClick={() => void copy()}>
              <Copy className="h-3 w-3" /> Kopiraj obračun
            </Button>
          </div>
        </>
      ) : (
        <div className="flex items-center justify-between px-2.5 py-1.5 text-[11.5px]">
          <span className="text-muted-foreground">Ukupno</span>
          <span className="font-semibold tabular-nums">{formatMoney(totals.total, currency)}</span>
        </div>
      )}
    </div>
  );
}
