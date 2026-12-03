import type { WeightTier } from './types';

export interface QuantityQuoteInput {
  unitPrice: number;
  quantity: number;
  discountPercent: number;
  /** Težina jednog komada; ako nije poznata koristi se podrazumijevana. */
  weightKg: number | null;
  fallbackWeightKg: number | null;
  tiers: readonly WeightTier[];
}

export interface QuantityQuote {
  quantity: number;
  discountPercent: number;
  /** Cijena jednog komada poslije popusta. */
  unitAfterDiscount: number;
  /** Roba bez dostave. */
  itemsTotal: number;
  /** Ukupna težina pošiljke (težina komada × broj komada). */
  totalWeightKg: number;
  usedFallbackWeight: boolean;
  /** Dostava po tabeli za ukupnu težinu; jednom po pošiljci. */
  delivery: number;
  deliveryUpToKg: number | null;
  total: number;
  saved: number;
}

/**
 * Obračun za više komada istog proizvoda: popust na cijenu, a dostava se
 * računa iz UKUPNE težine (težina artikla × broj komada), po zvaničnoj tabeli.
 * Preko 100 kg naplaćuje se najveća tarifa (R32/R34).
 */
export function quoteForQuantity(input: QuantityQuoteInput): QuantityQuote {
  const quantity = Math.max(0, Math.floor(Number.isFinite(input.quantity) ? input.quantity : 0));
  const discountPercent = Math.min(90, Math.max(0, Number.isFinite(input.discountPercent) ? input.discountPercent : 0));
  const unitPrice = Number.isFinite(input.unitPrice) ? input.unitPrice : 0;

  const unitAfterDiscount = Math.round(unitPrice * (1 - discountPercent / 100) * 100) / 100;
  const itemsTotal = Math.round(unitAfterDiscount * quantity * 100) / 100;
  const saved = Math.round((unitPrice - unitAfterDiscount) * quantity * 100) / 100;

  const ownWeight = typeof input.weightKg === 'number' && Number.isFinite(input.weightKg) ? input.weightKg : null;
  const effectiveWeight =
    ownWeight ?? (typeof input.fallbackWeightKg === 'number' && Number.isFinite(input.fallbackWeightKg) ? input.fallbackWeightKg : null);
  const usedFallbackWeight = ownWeight === null && effectiveWeight !== null;
  const totalWeightKg =
    effectiveWeight !== null && quantity > 0 ? Math.round(effectiveWeight * quantity * 1000) / 1000 : 0;

  const tiers = [...input.tiers].filter((tier) => tier.enabled).sort((a, b) => a.upToKg - b.upToKg);
  const tier =
    quantity > 0 && totalWeightKg > 0 && tiers.length
      ? tiers.find((entry) => totalWeightKg <= entry.upToKg) ?? tiers[tiers.length - 1]!
      : null;

  const delivery = tier ? tier.amount : 0;
  return {
    quantity,
    discountPercent,
    unitAfterDiscount,
    itemsTotal,
    totalWeightKg,
    usedFallbackWeight,
    delivery,
    deliveryUpToKg: tier ? tier.upToKg : null,
    total: Math.round((itemsTotal + delivery) * 100) / 100,
    saved,
  };
}
