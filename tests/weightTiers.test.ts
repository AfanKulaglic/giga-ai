import { describe, expect, it } from 'vitest';
import { defaultSettings } from '@/lib/config/defaults';
import { calculateOrder } from '@/lib/domain/calculator';
import {
  GIGA_WEIGHT_TIERS,
  gigaWeightTiers,
  tierForWeight,
  weightTiersMatchGiga,
  withGigaWeightTiers,
} from '@/lib/domain/weightTiers';
import type { CalculatorConfig, WeightTier } from '@/lib/domain/types';

const TABLE = [
  [10, 10],
  [20, 12],
  [30, 15],
  [40, 25],
  [50, 30],
  [60, 40],
  [70, 42],
  [80, 45],
  [90, 55],
  [100, 60],
] as const;

describe('zvanična tabela dostave (R32)', () => {
  it('ima tačno 10 tarifa sa tačnim iznosima', () => {
    expect(GIGA_WEIGHT_TIERS.length).toBe(10);
    expect(GIGA_WEIGHT_TIERS.map((tier) => [tier.upToKg, tier.amount])).toEqual(TABLE.map(([kg, km]) => [kg, km]));
  });

  it('podrazumijevane postavke koriste upravo tu tabelu', () => {
    expect(weightTiersMatchGiga(defaultSettings().calculator.weightTiers)).toBe(true);
  });

  it('granice težine daju tačan iznos', () => {
    const cases: [number, number][] = [
      [0.5, 10],
      [10, 10],
      [10.1, 12],
      [20, 12],
      [25, 15],
      [30, 15],
      [35, 25],
      [40, 25],
      [45, 30],
      [50, 30],
      [55, 40],
      [60, 40],
      [65, 42],
      [70, 42],
      [75, 45],
      [80, 45],
      [85, 55],
      [90, 55],
      [95, 60],
      [100, 60],
      [130, 60],
    ];
    for (const [weight, amount] of cases) {
      expect(tierForWeight(weight).amount, `${weight} kg`).toBe(amount);
    }
  });

  it('pogrešna tabela u bazi se sama popravi', () => {
    const broken: WeightTier[] = [
      { id: 'wt_10', upToKg: 10, amount: 10, enabled: true, note: null },
      { id: 'wt_20', upToKg: 20, amount: 15, enabled: true, note: null },
      { id: 'wt_30', upToKg: 30, amount: 20, enabled: true, note: null },
    ];
    const config: CalculatorConfig = { ...defaultSettings().calculator, weightTiers: broken };
    expect(weightTiersMatchGiga(config.weightTiers)).toBe(false);
    const fixed = withGigaWeightTiers(config);
    expect(weightTiersMatchGiga(fixed.weightTiers)).toBe(true);
    expect(fixed.weightTiers.find((tier) => tier.upToKg === 20)?.amount).toBe(12);
  });

  it('isključena tarifa se ponovo uključi', () => {
    const disabled = gigaWeightTiers().map((tier) => (tier.upToKg === 40 ? { ...tier, enabled: false } : tier));
    const fixed = withGigaWeightTiers({ ...defaultSettings().calculator, weightTiers: disabled });
    expect(fixed.weightTiers.every((tier) => tier.enabled)).toBe(true);
  });

  it('kalkulator naplaćuje po tabeli (5 kg + 20 kg = 25 kg → 15 KM)', () => {
    const config = defaultSettings().calculator;
    const result = calculateOrder(
      {
        items: [
          { productId: 'a', name: 'LAKO', unitPrice: 20, quantity: 1, weightKg: 5 },
          { productId: 'b', name: 'TESKO', unitPrice: 30, quantity: 1, weightKg: 20 },
        ],
        config,
      },
    );
    expect(result.delivery.amount).toBe(15);
  });
});
