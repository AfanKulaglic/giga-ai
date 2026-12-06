'use client';

/**
 * Obračun na stranici Proizvodi: agent označi više proizvoda, za svaki unese
 * popust i količinu, a dok prikazuje cijenu sa popustom, težinu i dostavu.
 * Podaci stoje u localStorage da se ne izgube pri osvježavanju stranice.
 */

export interface QuoteItem {
  productId: string;
  name: string;
  sku: string | null;
  /** Cijena jednog komada iz kataloga. */
  unitPrice: number;
  currency: string;
  quantity: number;
  /** Popust koji je agent unio, u procentima (0–90). */
  discountPercent: number;
  /** Težina jednog komada; null kada nije unesena. */
  weightKg?: number | null;
  /** Slika proizvoda za dok. */
  imageUrl?: string | null;
}

const STORAGE_KEY = 'giga.products.quote.v1';

export function unitAfterDiscount(item: QuoteItem): number {
  const percent = Math.min(90, Math.max(0, item.discountPercent));
  return Math.round(item.unitPrice * (1 - percent / 100) * 100) / 100;
}

export function lineTotal(item: QuoteItem): number {
  return Math.round(unitAfterDiscount(item) * Math.max(0, item.quantity) * 100) / 100;
}

/** Težina stavke: težina komada × količina (podrazumijevana ako nema prave). */
export function lineWeightKg(item: QuoteItem, fallbackKg?: number | null): number {
  const own = typeof item.weightKg === 'number' && item.weightKg > 0 ? item.weightKg : null;
  const weight = own ?? (typeof fallbackKg === 'number' && fallbackKg > 0 ? fallbackKg : 0);
  return Math.round(weight * Math.max(0, item.quantity) * 100) / 100;
}

export function quoteWeightKg(items: QuoteItem[], fallbackKg?: number | null): number {
  return Math.round(items.reduce((sum, item) => sum + lineWeightKg(item, fallbackKg), 0) * 100) / 100;
}

export function quoteTotals(items: QuoteItem[]): {
  pieces: number;
  withoutDiscount: number;
  total: number;
  saved: number;
} {
  let pieces = 0;
  let withoutDiscount = 0;
  let total = 0;
  for (const item of items) {
    pieces += Math.max(0, item.quantity);
    withoutDiscount += item.unitPrice * Math.max(0, item.quantity);
    total += lineTotal(item);
  }
  return {
    pieces,
    withoutDiscount: Math.round(withoutDiscount * 100) / 100,
    total: Math.round(total * 100) / 100,
    saved: Math.round((withoutDiscount - total) * 100) / 100,
  };
}

export function loadQuote(): QuoteItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is QuoteItem => Boolean(item) && typeof (item as QuoteItem).productId === 'string')
      .map((item) => ({
        productId: item.productId,
        name: String(item.name ?? ''),
        sku: item.sku ?? null,
        unitPrice: Number(item.unitPrice) || 0,
        currency: String(item.currency ?? 'BAM'),
        quantity: Math.max(1, Math.floor(Number(item.quantity) || 1)),
        discountPercent: Math.min(90, Math.max(0, Number(item.discountPercent) || 0)),
        weightKg: typeof item.weightKg === 'number' && item.weightKg > 0 ? item.weightKg : null,
        imageUrl: item.imageUrl ?? null,
      }));
  } catch {
    return [];
  }
}

export function saveQuote(items: QuoteItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    /* localStorage može biti blokiran — obračun tada živi samo u memoriji */
  }
}

/** Tekst za kopiranje (agent ga zalijepi kupcu). */
export function quoteText(
  items: QuoteItem[],
  currency: string,
  format: (value: number, cur: string) => string,
  delivery?: { amount: number; total: number; weightKg: number; fallbackKg?: number | null } | null,
): string {
  const totals = quoteTotals(items);
  const rows = items.flatMap((item) => {
    const discount = item.discountPercent > 0 ? ` (−${item.discountPercent}%)` : '';
    const weight = lineWeightKg(item, delivery?.fallbackKg ?? null);
    return [
      `• ${item.name} — ${item.quantity} × ${format(unitAfterDiscount(item), item.currency)}${discount} = ${format(lineTotal(item), item.currency)}`,
      weight > 0 ? `   težina: ${weight.toFixed(3).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',')} kg` : '',
    ];
  });
  return [
    ...rows.filter(Boolean),
    '',
    `Ukupno (${totals.pieces} kom): ${format(totals.total, currency)}`,
    totals.saved > 0 ? `Ušteda: ${format(totals.saved, currency)}` : '',
    delivery && delivery.weightKg > 0
      ? `Ukupna težina: ${delivery.weightKg.toFixed(3).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',')} kg → dostava ${format(delivery.amount, currency)}`
      : '',
    delivery && delivery.weightKg > 0
      ? `UKUPNO SA DOSTAVOM: ${format(delivery.total, currency)}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}
