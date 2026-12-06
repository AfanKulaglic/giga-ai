import type { CalculatorConfig } from './types';

/**
 * Dostava za jedan proizvod iz tabele težina (R32/R34), bez ikakvog izmišljanja:
 * uzima se prva uključena tarifa u koju težina ulazi, a preko najveće tarife
 * važi najveća tarifa. Kada težina ne postoji, koristi se podrazumijevana iz
 * Postavki (ako je unesena) — inače se vraća null i dostava ostaje prazna.
 */
/**
 * Prelaz na sljedeću tarifu je 2 kg prije granice: tarifa „do 10 kg" važi do
 * 7,99 kg, od 8 kg se plaća sljedeća (12 KM), od 18 kg sljedeća (15 KM),
 * od 28 kg sljedeća (25 KM) itd.
 */
export const TIER_HEADSTART_KG = 2;

/** Tarifa za datu težinu, po pravilu „2 kg prije granice" (R44). */
export function tierForWeightKg<T extends { upToKg: number; amount: number; enabled: boolean }>(
  weightKg: number,
  tiers: readonly T[],
): T | null {
  const active = tiers
    .filter((tier) => tier.enabled)
    .slice()
    .sort((a, b) => a.upToKg - b.upToKg);
  if (!active.length) return null;
  const hit = active.find((tier) => weightKg < tier.upToKg - TIER_HEADSTART_KG);
  return hit ?? active[active.length - 1]!;
}

export interface DeliveryForWeight {
  /** Težina na koju je dostava stvarno obračunata (kg). */
  billableWeightKg: number;
  /** Do koliko kg važi primijenjena tarifa. */
  upToKg: number;
  amount: number;
  currency: string;
  /** True kada je iskorištena podrazumijevana težina jer prava nije unesena. */
  usedFallback: boolean;
}

export function deliveryForWeight(
  weightKg: number | null | undefined,
  calculator: CalculatorConfig,
): DeliveryForWeight | null {
  const own =
    typeof weightKg === 'number' && Number.isFinite(weightKg) && weightKg > 0 ? weightKg : null;
  const fallback =
    typeof calculator.fallbackWeightKg === 'number' && calculator.fallbackWeightKg > 0
      ? calculator.fallbackWeightKg
      : null;
  const billable = own ?? fallback;
  if (billable === null) return null;

  const tier = tierForWeightKg(billable, calculator.weightTiers ?? []);
  if (!tier) return null;
  return {
    billableWeightKg: Math.round(billable * 100) / 100,
    upToKg: tier.upToKg,
    amount: tier.amount,
    currency: calculator.currency || 'BAM',
    usedFallback: own === null,
  };
}
