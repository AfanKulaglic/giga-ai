import type { CalculatorConfig } from './types';

/**
 * Dostava za jedan proizvod iz tabele težina (R32/R34), bez ikakvog izmišljanja:
 * uzima se prva uključena tarifa u koju težina ulazi, a preko najveće tarife
 * važi najveća tarifa. Kada težina ne postoji, koristi se podrazumijevana iz
 * Postavki (ako je unesena) — inače se vraća null i dostava ostaje prazna.
 */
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

  const tiers = (calculator.weightTiers ?? [])
    .filter((tier) => tier.enabled)
    .slice()
    .sort((a, b) => a.upToKg - b.upToKg);
  if (!tiers.length) return null;

  const tier = tiers.find((entry) => billable <= entry.upToKg) ?? tiers[tiers.length - 1]!;
  return {
    billableWeightKg: Math.round(billable * 100) / 100,
    upToKg: tier.upToKg,
    amount: tier.amount,
    currency: calculator.currency || 'BAM',
    usedFallback: own === null,
  };
}
