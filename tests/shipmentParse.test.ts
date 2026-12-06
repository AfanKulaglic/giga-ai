import { describe, expect, it } from 'vitest';
import { mergeShipmentAI, parseShipmentText } from '@/lib/domain/shipmentParse';

describe('parser za novu pošiljku', () => {
  it('iz jednog reda izvuče ime, ulicu, grad, telefon i poštanski broj', () => {
    const { fields } = parseShipmentText('Afan Kulaglic Brace Krso 15 Vogosca 062574122');
    expect(fields.name).toBe('Afan Kulaglic');
    expect(fields.street).toContain('15');
    expect(fields.street.toLowerCase()).toContain('brace');
    expect(fields.city.toLowerCase()).toContain('vogo');
    expect(fields.phone).toBe('062574122');
    expect(fields.postalCode).toMatch(/^\d{5}$/);
  });

  it('telefon svodi na lokalni format bez 387 i bez razmaka', () => {
    for (const raw of ['+387 62 574 122', '00387 62 574 122', '062/574-122', '38762574122']) {
      const { fields } = parseShipmentText(`Afan Kulaglic Brace Krso 15 Vogosca ${raw}`);
      expect(fields.phone, raw).toBe('062574122');
    }
  });

  it('grad prepoznaje i kad je u padežu', () => {
    const { fields } = parseShipmentText('Afan Kulaglic Brace Krso 15 u Vogošći 062574122');
    expect(fields.city.toLowerCase()).toContain('vogo');
  });

  it('ulica sa brojem i slovom', () => {
    const { fields } = parseShipmentText('Mujo Mujić Ferhadija 12a Sarajevo 061111222');
    expect(fields.street).toMatch(/12a/i);
    expect(fields.phone).toBe('061111222');
  });

  it('prijavljuje šta nije našao', () => {
    const { missing } = parseShipmentText('062574122');
    expect(missing).toContain('name');
    expect(missing).toContain('street');
    expect(missing).not.toContain('phone');
  });

  it('prihvata i malim slovima napisano ime i ulicu', () => {
    const { fields } = parseShipmentText('afan kulaglic brace krso 15 vogosca 062574122');
    expect(fields.name).toBe('Afan Kulaglic');
    expect(fields.street).toBe('Brace Krso 15');
    expect(fields.city.toLowerCase()).toContain('vogo');
  });

  it('grad napisan na početku ne kvari ime', () => {
    const { fields } = parseShipmentText('Vogosca Afan Kulaglic Brace Krso 15 062574122');
    expect(fields.name).toBe('Afan Kulaglic');
    expect(fields.street).toBe('Brace Krso 15');
  });

  it('natpisi „Ime:", „Ulica:", „Grad:" se ignorišu', () => {
    const { fields } = parseShipmentText('Ime: Afan Kulaglic Ulica: Brace Krso 15 Grad: Vogosca Tel: 062574122');
    expect(fields.name).toBe('Afan Kulaglic');
    expect(fields.street).toBe('Brace Krso 15');
  });

  it('kućni broj 15/2 i bb', () => {
    expect(parseShipmentText('Afan Kulaglic Brace Krso 15/2 Vogosca 062574122').fields.street).toBe('Brace Krso 15/2');
    expect(parseShipmentText('Afan Kulaglic Brace Krso bb Vogosca 062574122').fields.street).toBe('Brace Krso bb');
  });

  it('AI dopunjava samo polja koja fale', () => {
    const base = parseShipmentText('Vogosca 062574122').fields;
    const merged = mergeShipmentAI(base, { name: 'Afan Kulaglić', street: 'Braće Kršo 15', city: 'Vogošća' });
    expect(merged.name).toBe('Afan Kulaglić');
    expect(merged.street).toBe('Braće Kršo 15');
    expect(merged.phone).toBe('062574122');
    expect(merged.postalCode).toMatch(/^\d{5}$/);
  });
});

describe('grad se ne smije izmisliti iz ulice', () => {
  it('„Vuka Karadžića 1 Janja" daje Janju, ne Karadže', () => {
    const { fields } = parseShipmentText('Alen Brkic Vuka Karadžića 1 Janja 069456789');
    expect(fields.city).toBe('Janja');
    expect(fields.postalCode).toBe('76316');
    expect(fields.street).toBe('Vuka Karadžića 1');
    expect(fields.name).toBe('Alen Brkic');
    expect(fields.phone).toBe('069456789');
  });

  it('telefon napisan sa 387 na početku', () => {
    const { fields } = parseShipmentText('Alen Brkic Vuka Karadžića 1 Janja 38769456789');
    expect(fields.phone).toBe('069456789');
    expect(fields.city).toBe('Janja');
    expect(fields.street).toBe('Vuka Karadžića 1');
  });
});

describe('varijante za provjeru ulice', () => {
  it('nudi više podjela ime/ulica za provjeru', () => {
    const { variants } = parseShipmentText('Afan Kulaglic Mustafa Mujezinovic Brace Krso 15 Vogosca 062574122');
    const streets = variants.map((variant) => variant.street.toLowerCase());
    expect(streets.some((street) => street.includes('brace krso 15'))).toBe(true);
  });

  it('nudi ulicu i kad nema kućnog broja', () => {
    const { variants } = parseShipmentText('Afan Kulaglic Brace Krso Vogosca 062574122');
    expect(variants.some((variant) => variant.street.toLowerCase() === 'brace krso')).toBe(true);
  });
});

describe('parser: duplo ime i poštanski broj', () => {
  it('isto ime napisano dva puta uzima se jednom', () => {
    const { fields } = parseShipmentText('Afan Kulaglic Afan Kulaglic Brace Krso 15 Vogosca 062574122');
    expect(fields.name).toBe('Afan Kulaglic');
    expect(fields.street).toBe('Brace Krso 15');
  });

  it('ime ne završi kao ulica', () => {
    const { fields } = parseShipmentText('Afan Kulaglic Brace Krso 15 Vogosca 062574122');
    expect(fields.street.toLowerCase()).not.toContain('afan');
    expect(fields.street).toBe('Brace Krso 15');
  });

  it('poštanski broj u tekstu daje grad iz tabele', () => {
    const { fields } = parseShipmentText('Afan Kulaglic Brace Krso 15 71320 062574122');
    expect(fields.postalCode).toBe('71320');
    expect(fields.city.toLowerCase()).toContain('vogo');
  });
});

describe('raspored ulica pa ime', () => {
  it('„Brace Krso 16 Afan Salihodzic … Vogosca" — ulica je Brace Krso 16', () => {
    const { fields } = parseShipmentText('Brace Krso 16 Afan Salihodzic 067552 144 Vogosca');
    expect(fields.name).toBe('Afan Salihodzic');
    expect(fields.street).toBe('Brace Krso 16');
    expect(fields.city).toBe('Vogošća');
    expect(fields.phone).toBe('067552144');
  });

  it('adresa se ne skraćuje — ostaje pun naziv ulice', () => {
    const { fields } = parseShipmentText('Adema Kovačića 15 Salko Redzic Bos Gradiska 065789456');
    expect(fields.street).toBe('Adema Kovačića 15');
    expect(fields.name).toBe('Salko Redzic');
    expect(fields.phone).toBe('065789456');
    expect(fields.city).toBe('Gradiška');
    expect(fields.postalCode).toBe('78400');
  });

  it('ulica nikad nije samo broj', () => {
    const { fields } = parseShipmentText('Brace Krso 16 Afan Salihodzic Vogosca');
    expect(fields.street).not.toMatch(/^\d+$/);
    expect(fields.street).toContain('Brace');
  });
});

describe('ime i adresa se nikad ne poklapaju (R45)', () => {
  it('„Ul. Salke Bajrića Adnan Hodzic" — ime je Adnan Hodzic, adresa Salke Bajrića', () => {
    const { fields } = parseShipmentText('Ul. Salke Bajrića Adnan Hodzic 065789456 Janja');
    expect(fields.name).toBe('Adnan Hodzic');
    expect(fields.street).toBe('Salke Bajrića');
    expect(fields.city).toBe('Janja');
    expect(fields.postalCode).toBe('76316');
  });

  it('isto kad ime dođe prije oznake ulice', () => {
    const { fields } = parseShipmentText('Adnan Hodzic Ul. Salke Bajrića 065789456 Janja');
    expect(fields.name).toBe('Adnan Hodzic');
    expect(fields.street).toBe('Salke Bajrića');
  });

  it('ime i adresa nikad nisu iste riječi', () => {
    for (const text of [
      'Ul. Salke Bajrića Adnan Hodzic 065789456 Janja',
      'Brace Krso 16 Afan Salihodzic 067552 144 Vogosca',
      'Afan Kulaglic Brace Krso 15 Vogosca 062574122',
    ]) {
      const { fields } = parseShipmentText(text);
      expect(fields.name.toLowerCase()).not.toBe(fields.street.toLowerCase());
    }
  });
});
