import type { CalculatorConfig, WeightTier } from './types';
import { TIER_HEADSTART_KG } from './weightDelivery';

/**
 * ZVANIČNA tabela dostave GIGA.ba (R32). Ovo je JEDINI izvor istine:
 * koristi ga kalkulator, modal proizvoda, AI odgovor i podrazumijevane postavke.
 *
 *   do 10 kg  — 10 KM     do 60 kg — 40 KM
 *   do 20 kg  — 12 KM     do 70 kg — 42 KM
 *   do 30 kg  — 15 KM     do 80 kg — 45 KM
 *   do 40 kg  — 25 KM     do 90 kg — 55 KM
 *   do 50 kg  — 30 KM     do 100 kg — 60 KM
 */
export const GIGA_WEIGHT_TIERS: readonly WeightTier[] = Object.freeze([
  { id: 'wt_10', upToKg: 10, amount: 10, enabled: true, note: null },
  { id: 'wt_20', upToKg: 20, amount: 12, enabled: true, note: null },
  { id: 'wt_30', upToKg: 30, amount: 15, enabled: true, note: null },
  { id: 'wt_40', upToKg: 40, amount: 25, enabled: true, note: null },
  { id: 'wt_50', upToKg: 50, amount: 30, enabled: true, note: null },
  { id: 'wt_60', upToKg: 60, amount: 40, enabled: true, note: null },
  { id: 'wt_70', upToKg: 70, amount: 42, enabled: true, note: null },
  { id: 'wt_80', upToKg: 80, amount: 45, enabled: true, note: null },
  { id: 'wt_90', upToKg: 90, amount: 55, enabled: true, note: null },
  { id: 'wt_100', upToKg: 100, amount: 60, enabled: true, note: null },
]);

/** Svježa kopija tabele (postavke se ne smiju dijeliti po referenci). */
export function gigaWeightTiers(): WeightTier[] {
  return GIGA_WEIGHT_TIERS.map((tier) => ({ ...tier }));
}

/** Da li su tarife tačno zvanična tabela (isti pragovi, isti iznosi, sve uključene). */
export function weightTiersMatchGiga(tiers: WeightTier[] | undefined | null): boolean {
  if (!tiers || tiers.length !== GIGA_WEIGHT_TIERS.length) return false;
  const sorted = [...tiers].sort((a, b) => a.upToKg - b.upToKg);
  return GIGA_WEIGHT_TIERS.every((expected, index) => {
    const actual = sorted[index];
    if (!actual) return false;
    return actual.upToKg === expected.upToKg && actual.amount === expected.amount && actual.enabled !== false;
  });
}

/**
 * Vraća postavke kalkulatora sa ZVANIČNOM tabelom. Ako je tabela u bazi bila
 * pogrešna (pogrešan broj tarifa, pogrešan iznos, isključena tarifa), ovdje se
 * popravi — pa greška ne može ponovo doći do kupca ni do obračuna.
 */
export function withGigaWeightTiers(calculator: CalculatorConfig): CalculatorConfig {
  if (weightTiersMatchGiga(calculator.weightTiers)) return calculator;
  return { ...calculator, weightTiers: gigaWeightTiers() };
}

/**
 * Prva tarifa u koju težina ulazi. Prelaz je 2 kg prije granice (R44): tarifa
 * „do 10 kg" važi do 7,99 kg, a od 8 kg se plaća sljedeća. Preko 100 kg važi
 * najveća tarifa.
 */
export function tierForWeight(weightKg: number, tiers: readonly WeightTier[] = GIGA_WEIGHT_TIERS): WeightTier {
  const active = tiers
    .filter((tier) => tier.enabled)
    .slice()
    .sort((a, b) => a.upToKg - b.upToKg);
  const usable = active.length ? active : [...GIGA_WEIGHT_TIERS];
  const hit = usable.find((tier) => weightKg < tier.upToKg - TIER_HEADSTART_KG);
  return hit ?? usable[usable.length - 1]!;
}
