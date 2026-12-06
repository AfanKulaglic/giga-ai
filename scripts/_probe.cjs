const base = 'http://localhost:3000';
const cases = [
  'afan kulaglic brace krso 15 vogosca 062574122',
  'Afan Kulaglic, Brace Krso 15, Vogosca, 062574122',
  'Afan Kulaglic Brace Krso 15 Vogosca',
  'Vogosca Afan Kulaglic Brace Krso 15 062574122',
  'Afan Kulaglic Brace Krso bb Vogosca 062574122',
  'Afan Kulaglic Brace Krso 15 062 574 122 Vogosca',
  'Afan Kulaglić Braće Kršo 15 Vogošća 062574122',
  'Ime: Afan Kulaglic Ulica: Brace Krso 15 Grad: Vogosca Tel: 062574122',
  'Afan Kulaglic Brace Krso 15/2 Vogosca 062574122',
  'Afan Kulaglic Brace Krso 15 Vogosca 71320 062574122 dostava 15',
];
(async () => {
  const login = await fetch(base + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: '0904' }),
  });
  const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  for (const text of cases) {
    const res = await fetch(base + '/api/shipment/parse', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ text }),
    });
    const d = await res.json();
    const f = d.fields;
    const ok = f.name && f.phone && f.street && f.city && f.postalCode;
    console.log(`${ok ? 'OK ' : 'X  '}| ${f.name || '—'} | ${f.phone || '—'} | ${f.street || '—'} | ${f.city || '—'} ${f.postalCode || '—'}   <= ${text.slice(0, 46)}`);
  }
})();
