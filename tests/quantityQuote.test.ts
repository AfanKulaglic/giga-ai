import { describe, expect, it } from 'vitest';
import { quoteForQuantity } from '@/lib/domain/quantityQuote';
import { gigaWeightTiers } from '@/lib/domain/weightTiers';

const tiers = gigaWeightTiers();
const base = { unitPrice: 69, weightKg: 2, fallbackWeightKg: 1, tiers };

describe('obračun za više komada (popust + dostava po težini)', () => {
  it('5 komada × 2 kg = 10 kg → dostava 12 KM (prelaz 2 kg prije granice)', () => {
    const quote = quoteForQuantity({ ...base, quantity: 5, discountPercent: 10 });
    expect(quote.totalWeightKg).toBe(10);
    expect(quote.delivery).toBe(12);
    expect(quote.deliveryUpToKg).toBe(20);
  });

  it('6 komada × 2 kg = 12 kg → prelazi u tarifu do 20 kg (12 KM)', () => {
    const quote = quoteForQuantity({ ...base, quantity: 6, discountPercent: 0 });
    expect(quote.totalWeightKg).toBe(12);
    expect(quote.delivery).toBe(12);
  });

  it('popust umanjuje cijenu po komadu i ukupno', () => {
    const quote = quoteForQuantity({ ...base, quantity: 10, discountPercent: 10 });
    expect(quote.unitAfterDiscount).toBe(62.1);
    expect(quote.itemsTotal).toBe(621);
    expect(quote.saved).toBe(69);
    expect(quote.delivery).toBe(15); // 10 × 2 kg = 20 kg → tarifa do 30 kg
  });

  it('20 komada × 2 kg = 40 kg → dostava 30 KM', () => {
    const quote = quoteForQuantity({ ...base, quantity: 20, discountPercent: 0 });
    expect(quote.totalWeightKg).toBe(40);
    expect(quote.delivery).toBe(30);
  });

  it('teška pošiljka preko 100 kg plaća najveću tarifu (60 KM)', () => {
    const quote = quoteForQuantity({ ...base, quantity: 60, discountPercent: 0 });
    expect(quote.totalWeightKg).toBe(120);
    expect(quote.delivery).toBe(60);
  });

  it('bez težine koristi se podrazumijevana iz Postavki', () => {
    const quote = quoteForQuantity({ ...base, weightKg: null, quantity: 8, discountPercent: 0 });
    expect(quote.usedFallbackWeight).toBe(true);
    expect(quote.totalWeightKg).toBe(8);
    expect(quote.delivery).toBe(12);
  });

  it('nula komada ne naplaćuje dostavu', () => {
    const quote = quoteForQuantity({ ...base, quantity: 0, discountPercent: 0 });
    expect(quote.delivery).toBe(0);
    expect(quote.total).toBe(0);
  });

  it('ukupno = roba + dostava', () => {
    const quote = quoteForQuantity({ ...base, quantity: 5, discountPercent: 10 });
    expect(quote.total).toBe(Math.round((quote.itemsTotal + quote.delivery) * 100) / 100);
  });
});
