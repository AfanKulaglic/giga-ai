import 'server-only';
import { randomUUID } from 'node:crypto';
import { ApiError } from '@/lib/api/errors';
import type { AiCitation, AppSettings, CompanyProcedure, CustomerSession, GeneratedReply, Product } from '@/lib/domain/types';
import { messagesForModel, serializeContext } from '@/lib/domain/sessionContext';
import { appendSignature, renderSignature } from '@/lib/domain/signature';
import { formatMoney } from '@/lib/domain/money';
import type { Store } from '@/lib/store/types';
import { sanitizeReplyText } from '@/lib/domain/text';
import { findTypos } from '@/lib/domain/productSearch';
import { availableColors, extractColor, extractSize, familyBlock, familySizes, isAvailable, modelKey } from '@/lib/domain/productVariants';
import { asksForSuggestion, complementaryGroup, groupSearchTerm, matchesGroup } from '@/lib/domain/complementary';
import { calculateOrder } from '@/lib/domain/calculator';
import { findPostalCodesInText, postalCodesPromptBlock } from '@/lib/domain/postalCodes';
import { parseQuantity } from '@/lib/domain/contextSync';
import { serverEnv } from '@/lib/config/env';
import { chatCompletion } from './client';
import { CORE_RULES, HARD_STOPS, buildReplySystemPrompt, transcriptBlock } from './prompts';
import { REPLY_CHECKLIST } from './rules';
import { applyDeterministicFixes, buildSafeReply, checkCustomerReply, type ReplyGuardContext } from './replyGuard';
import { buildPackageQuote, collapseDuplicatePackageTotals, narrowPackageCandidates, packagePromptBlock, type PackageQuote, type PackageItemInput } from '@/lib/domain/packageQuote';
import { liveCheckNotes, refreshLiveProducts, type LiveCheck } from '@/lib/site/gigaLive';
import {
  isOfferQuestion,
  mentionsSpecificModel,
  offerCandidates,
  offerLines,
  offerPromptBlock,
  type OfferLine,
} from './offer';
import { collectionLinkLine, collectionPromptBlock, matchCollection } from '@/lib/domain/collections';
import { syncSessionFromText } from '@/lib/api/sessionContextSync';

/**
 * R37: svaka poruka za kupca pocinje pozdravom „Poštovani”. Ako ga model nije
 * napisao (ili je poceo sa „Nemamo…”, listom ili cijenom), pozdrav se dodaje.
 */
function ensureGreeting(body: string): string {
  const text = body.trim();
  if (!text) return text;
  // Ponovljeni pozdravi na pocetku se svode na jedan; pozdrav je uvijek prvi.
  const greetings = ['poštovani', 'postovani', 'dobar dan', 'dobro jutro', 'dobro veče', 'dobar večer'];
  const lower = text.toLowerCase();
  let cut = 0;
  let found = true;
  while (found) {
    found = false;
    for (const greeting of greetings) {
      if (!lower.startsWith(greeting, cut)) continue;
      let index = cut + greeting.length;
      while (index < text.length && ' ,!.'.includes(text[index] ?? '')) index += 1;
      while (index < text.length && /[\s]/.test(text[index] ?? '')) index += 1;
      cut = index;
      found = true;
      break;
    }
  }
  // Model nekad ubaci još jedan „Poštovani” u sredinu poruke — ostaje samo prvi.
  const rest = text
    .slice(cut)
    .replace(/\n\s*(?:poštovani|postovani)\s*[,!.]?\s*\n+/gi, '\n')
    .trim();
  return 'Poštovani,\n\n' + rest;
}

/** Dostava iz tabele tezina za jedan proizvod (R32). Kupac vidi samo iznos. */
function weightDelivery(
  product: Product,
  weightKg: number | null | undefined,
  calculator: import('@/lib/domain/types').CalculatorConfig,
): { amount: number; currency: string } | null {
  const fallback =
    typeof calculator.fallbackWeightKg === 'number' && calculator.fallbackWeightKg > 0
      ? calculator.fallbackWeightKg
      : null;
  const weight = typeof weightKg === 'number' && weightKg > 0 ? weightKg : fallback;
  if (weight === null) return null;
  const result = calculateOrder({
    items: [
      {
        productId: product.id,
        name: product.name,
        sku: product.sku,
        unitPrice: product.price,
        quantity: 1,
        weightKg: weight,
        currentCatalogPrice: product.price,
      },
    ],
    config: calculator,
  });
  return result.delivery.status === 'applied' && result.delivery.amount > 0
    ? { amount: result.delivery.amount, currency: result.currency || product.currency }
    : null;
}

function productFactsBlock(
  products: { product: Product; additional: import('@/lib/domain/types').ProductAdditionalData | null }[],
  calculator: import('@/lib/domain/types').CalculatorConfig,
): string {
  if (!products.length) {
    return 'PROIZVODI: nijedan proizvod nije potvrđen u ovoj sesiji. Ne navodi cijene ni specifikacije i ne tvrdi da proizvod imamo.';
  }
  const blocks = products.map(({ product, additional }) => {
    const lines = [
      `- NAZIV: ${product.name}`,
      `  ID: ${product.id}${product.sku ? ` | SKU: ${product.sku}` : ''}`,
      `  CIJENA: ${product.price !== null ? formatMoney(product.price, product.currency) : 'NIJE POZNATA'}`,
      `  DOSTUPNOST: ${isAvailable(product) ? 'NA STANJU — smije se ponuditi' : 'NIJE NA STANJU — NE SMIJE SE PONUDITI, ne navodi cijenu (R26/R31)'} (provjereno ${product.availability.checkedAt ?? 'nepoznato'}, izvor: ${product.availability.source})`,
      `  IZVOR: ${product.url} (ažurirano ${product.scrapedAt ?? 'nepoznato'})`,
    ];
    const specs = Object.entries(product.specifications ?? {}).slice(0, 6);
    if (specs.length) lines.push(`  SPECIFIKACIJE IZ IZVORA: ${specs.map(([k, v]) => `${k}=${v}`).join('; ')}`);
    // Customers ask about material, dimensions and use, which often live only in
    // the source description. It is quoted as-is; nothing is added to it.
    const described = (product.descriptionHtml ?? product.shortDescription ?? '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (described) {
      lines.push(
        `  OPIS IZ IZVORA (citiraj samo ono što ovdje piše): ${described.length > 240 ? `${described.slice(0, 240)}…` : described}`,
      );
    }
    // R24: kupac nikad ne vidi tezinu — samo iznos dostave iz tabele.
    const delivery = weightDelivery(product, additional?.weightKg, calculator);
    if (delivery) {
      lines.push(
        `  DOSTAVA (obračunata po tabeli težine): ${formatMoney(delivery.amount, delivery.currency)} — ` +
          'kupcu napiši SAMO taj iznos. NIKAD ne piši težinu, kilažu ni "kg" (R24).',
      );
    } else {
      lines.push(
        '  DOSTAVA: nema podatka o težini — ovo je INTERNO, kupcu se o tome NE PIŠE NIŠTA. ' +
          'Uz cijenu ovog proizvoda napiši samo „dostava: ________ KM” (praznina koju agent dopuni). ' +
          'Nikad ne nagađaj iznos i nikad ne objašnjavaj kupcu da težina nedostaje (R24).',
      );
    }
    if (!additional?.dimensionsCm) {
      lines.push('  DIMENZIJE: nijesu unesene u sistem — ako kupac traži dimenzije, reci da ih nemamo u sistemu i da ćemo ih provjeriti.');
    }
    if (additional?.dimensionsCm) {
      const d = additional.dimensionsCm;
      const parts = [
        d.lengthCm !== null ? `D=${d.lengthCm}` : null,
        d.widthCm !== null ? `Š=${d.widthCm}` : null,
        d.heightCm !== null ? `V=${d.heightCm}` : null,
      ].filter(Boolean);
      if (parts.length) lines.push(`  DIMENZIJE: ${parts.join(' × ')} cm`);
    }
    if (additional?.fields?.length) {
      const agentFields = additional.fields.filter((field) => field.note !== 'gigahub');
      const gigahubFields = additional.fields.filter((field) => field.note === 'gigahub');
      if (agentFields.length) {
        lines.push(
          `  RUČNO DODANO (provjerio agent): ${agentFields.map((f) => `${f.fieldName}=${f.value}${f.unit ? ` ${f.unit}` : ''}`).join('; ')}`,
        );
      }
      if (gigahubFields.length) {
        lines.push(
          `  IZ GIGAHUBA (specifikacije artikla): ${gigahubFields.map((f) => `${f.fieldName}=${f.value}${f.unit ? ` ${f.unit}` : ''}`).join('; ')}`,
        );
      }
    }
    if (product.missingFields?.length) lines.push(`  NEDOSTAJE U IZVORU: ${product.missingFields.join(', ')}`);
    return lines.join('\n');
  });
  return `PROVJERENI PODACI O PROIZVODIMA (koristi isključivo ovo; ništa ne dodaj iz sjećanja):
${blocks.join('\n')}`;
}

export interface ReplyGenerationResult {
  reply: GeneratedReply;
  warning: string | null;
  /** Šta AI nije imao u podacima — agent to vidi prije slanja. */
  notes: string[];
}

export async function generateCustomerReply(args: {
  userId: string;
  sessionId: string;
  store: Store;
  tone?: 'concise' | 'balanced' | 'detailed';
  instruction?: string | null;
  signal?: AbortSignal;
}): Promise<ReplyGenerationResult> {
  const { userId, sessionId, store } = args;

  const loaded = await store.getSession(userId, sessionId);
  if (!loaded) throw new ApiError(404, 'Sesija nije pronađena.', 'session_not_found');

  // Prije odgovora uskladi sesiju sa zadnjom kupčevom porukom (dimenzija, boja,
  // količina, podaci kupca) — kartice i prompt koriste isto stanje.
  const lastCustomerText = (await store.listMessages(userId, sessionId))
    .filter((m) => m.senderType === 'customer')
    .slice(-1)[0]?.content;
  const session = lastCustomerText
    ? ((await syncSessionFromText({ store, userId, sessionId, text: lastCustomerText })).session ?? loaded)
    : loaded;

  const [settings, procedures, messages, turns] = await Promise.all([
    store.getSettings(userId),
    store.listProcedures(userId),
    store.listMessages(userId, sessionId),
    store.listTurns(userId, sessionId),
  ]);

  if (!messages.some((m) => m.senderType === 'customer' || m.senderType === 'agent')) {
    throw new ApiError(400, 'Sesija nema poruka. Unesite razgovor prije generisanja odgovora.', 'empty_session');
  }

  // Ground the draft in real catalogue facts: products the assistant already
  // touched in this session, plus a direct catalogue lookup of the customer's
  // last message. Without the lookup a draft can answer "nemamo u ponudi"
  // while the catalogue clearly has matching items.
  const lastCustomerMessage = [...messages].reverse().find((m) => m.senderType === 'customer');
  const lookupQuery = [lastCustomerMessage?.content ?? '', session.context.summary].filter(Boolean)
    .join(' ')
    .trim();

  // Pitanje o cijeloj ponudi („koje grebalice imate”) traži širu pretragu od
  // pitanja o jednom proizvodu — inače odgovor preskoči dio asortimana.
  const asksForOffer = isOfferQuestion(lastCustomerMessage?.content ?? '');
  const [contextProducts, lookupHitsRaw] = await Promise.all([
    Promise.all(session.context.products.map((p) => store.getProduct(p.productId))),
    lookupQuery ? store.searchProductsWithAdditional(lookupQuery, asksForOffer ? 40 : 6) : Promise.resolve([]),
  ]);

  const lookupHits = [...lookupHitsRaw];

  // Kupac cesto u istoj poruci imenuje vise modela („Aura 4 ladice i Pulsar
  // 102x40”), a jedna pretraga vrati samo najbolje pogotke za prvi. Zato se
  // svaka imenovana familija trazi posebno; prihvata se samo ako katalog
  // stvarno ima proizvode koji POCINJU tom riječju (da „komada” ne prođe).
  const familyHits: { product: Product; additional: import('@/lib/domain/types').ProductAdditionalData | null }[] = [];
  const words = (lastCustomerMessage?.content ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9čćžšđ ]/gu, ' ')
    .split(/[ ]+/u)
    .filter((word) => word.length >= 4);
  for (const word of [...new Set(words)]) {
    if (lookupHits.some((hit) => hit.product.name.toLowerCase().startsWith(word.slice(0, 5)))) continue;
    const familyKey = word.length >= 5 ? word.slice(0, 5) : word;
    const hits = await store.searchProductsWithAdditional(word, 4);
    for (const hit of hits) {
      if (!hit.product.name.toLowerCase().startsWith(familyKey)) continue;
      familyHits.push(hit);
    }
  }
  lookupHits.push(...familyHits);

  const seen = new Set<string>();
  const knownProducts: { product: Product; additional: import('@/lib/domain/types').ProductAdditionalData | null }[] = [];
  for (const hit of lookupHits) {
    if (seen.has(hit.product.id)) continue;
    seen.add(hit.product.id);
    knownProducts.push(hit);
  }
  for (const product of contextProducts) {
    if (!product || seen.has(product.id)) continue;
    seen.add(product.id);
    knownProducts.push({ product, additional: await store.getProductAdditional(product.id) });
  }
  // Which product is the conversation actually about? The catalogue lookup uses
  // only the last message ("dal je ovo ta cijena?"), so without ranking the
  // first product ever added would win and the topic product would be ignored.
  const customerText = messages
    .filter((m) => m.senderType === 'customer')
    .slice(-3)
    .map((m) => m.content.toLowerCase())
    .join(' ');
  const topicTokens = new Set(
    customerText
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((word) => word.length >= 4),
  );
  // Poređenje ide po korijenu riječi, jer kupac piše „grebalice”, a u katalogu
  // piše „grebalica” — bez toga se relevantni proizvodi ne prepoznaju.
  const stem = (word: string): string => (word.length >= 5 ? word.slice(0, 5) : word);
  const topicStems = new Set([...topicTokens].map(stem));
  const relevance = (name: string): number => {
    const words = name.toLowerCase().split(/\s+/);
    return words.reduce((score, word) => (word.length >= 4 && topicStems.has(stem(word)) ? score + 1 : score), 0);
  };
  const scoredProducts = knownProducts
    .map((entry, index) => ({ entry, index, score: relevance(entry.product.name) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  // Rijeci kao „ormaric”, „komoda”, „polica” ima na hiljade proizvoda, pa same
  // po sebi dovuku tuđe artikle (MEDISPA pitanje -> KODU i PULSAR ormari). Zato
  // prolaze samo proizvodi koji dijele najveci broj rijeci sa pitanjem; ako
  // nijedan ne dijeli bar dvije, filter se ne primjenjuje.
  const bestScore = scoredProducts[0]?.score ?? 0;
  const filteredScores =
    bestScore >= 2 ? scoredProducts.filter((item) => item.score === bestScore) : scoredProducts;
  const rankedProducts = filteredScores.map((item) => item.entry);
  const confirmedProducts = rankedProducts.slice(0, 5);

  // Dodatna prodaja: „predloži neki sto uz ovu stolicu" — predlog dolazi iz
  // kataloga (na stanju, sa cijenom i dostavom), nikad iz mašte modela.
  const suggestionText = [args.instruction ?? '', lastCustomerMessage?.content ?? ''].join(' ');
  const suggestionGroup = asksForSuggestion(suggestionText)
    ? complementaryGroup(confirmedProducts[0]?.product.name ?? '')
    : null;
  const suggestions: { product: Product; additional: import('@/lib/domain/types').ProductAdditionalData | null }[] = [];
  if (suggestionGroup) {
    // Pretraga ide po pojmu grupe („stol"), a prihvata se samo proizvod koji
    // stvarno pripada toj grupi — da uz stolicu ne izađe druga stolica.
    const hits = await store.searchProductsWithAdditional(groupSearchTerm(suggestionGroup), 40);
    const takenIds = new Set(confirmedProducts.map((entry) => entry.product.id));
    const families = new Set<string>();
    for (const hit of hits) {
      if (takenIds.has(hit.product.id)) continue;
      if (!matchesGroup(hit.product.name, suggestionGroup)) continue;
      if (!isAvailable(hit.product) || hit.product.price === null) continue;
      const family = modelKey(hit.product.name);
      if (families.has(family)) continue;
      families.add(family);
      suggestions.push(hit);
      if (suggestions.length >= 3) break;
    }
  }

  // Potpuna ponuda dolazi iz šire pretrage: sve što je na stanju, do 15 stavki.
  // U ponudu ulazi samo ono što je stvarno traženo (kupac pita za grebalice =>
  // grebalice, ne grijalica koja se slučajno našla u pretrazi).
  // Ponuda ide iz ISTIH filtriranih proizvoda — inace bi u odgovor usli
  // artikli koji dijele samo opstu rijec („ormaric”) sa pitanjem.
  const relevantOffer = asksForOffer
    ? filteredScores.filter((item) => item.score > 0).map((item) => item.entry.product)
    : [];
  const offerProducts = asksForOffer
    ? offerCandidates(relevantOffer.length ? relevantOffer : rankedProducts.map((entry) => entry.product), 15)
    : [];
  // Pitanje o cijeloj ponudi → link na kategoriju giga.ba, ne prepisivanje
  // spiska u chat. Kategorija se traži po onome što je kupac napisao, a ako tu
  // nema poklapanja, po nazivu prvog pronađenog proizvoda.
  // Link na kategoriju ide samo za OPŠTE pitanje. Ako kupac traži konkretan
  // model („Aura 4 ladice”, „58x200”), odgovor mora imati cijenu tog proizvoda.
  const offerQuestionText = [lastCustomerMessage?.content ?? '', args.instruction ?? ''].join(' ');
  const specificModel = mentionsSpecificModel(
    offerQuestionText,
    offerProducts.map((product) => product.name),
  );
  const offerCollection =
    asksForOffer && !specificModel
      ? matchCollection(offerQuestionText) ?? matchCollection(offerProducts[0]?.name ?? '')
      : null;
  // Sa linkom se ne traži nabrajanje; bez linka (nema kategorije) traži se.
  const offerList: OfferLine[] = offerCollection ? [] : offerLines(offerProducts);

  // Baza je kopija; cijena i stanje se na giga.ba mijenjaju. Prije nego asistent
  // napiše cijenu ili dostupnost, provjerimo baš proizvode iz ovog razgovora
  // (najviše 5, jedan zahtjev po proizvodu, uz pauzu i TTL zaštitu).
  let liveChecks: LiveCheck[] = [];
  if ((process.env.LIVE_SITE_CHECK ?? 'true').toLowerCase() !== 'false' && confirmedProducts.length) {
    const live = await refreshLiveProducts(
      store,
      confirmedProducts.map((entry) => entry.product),
      { max: 5 },
    );
    liveChecks = live.checks;
    for (const entry of confirmedProducts) {
      const fresh = live.updated.get(entry.product.id);
      if (fresh) entry.product = fresh;
    }
  }

  /**
   * Delivery for one product, always from the real weight and the configured
   * tiers. Never guessed, never taken from the model (R13/R14/R22).
   */
  /**
   * R30: narudzba je jedan paket. Kada kupac uzima vise proizvoda (ili vise
   * komada), kilaze se sabiraju i dostava se racuna JEDNOM - nikad po proizvodu.
   * Sav novac racuna kalkulator, model samo prepisuje brojeve.
   */
  const packageItems: PackageItemInput[] = [];
  const packageSeen = new Set<string>();
  const contextRefs = session.context.products ?? [];
  const textQuantity = parseQuantity(lastCustomerMessage?.content ?? '') ?? 1;
  // Kolicina se cita IZ PORUKE za svaki proizvod posebno: „2 komada Aura i
  // jednu Pulsar” ne smije znaciti dvije Pulsar komode.
  const NUMBER_WORDS: Record<string, number> = {
    jedan: 1, jednu: 1, jedna: 1, jedne: 1, dva: 2, dvije: 2, dve: 2, tri: 3,
    četiri: 4, cetiri: 4, pet: 5, šest: 6, sest: 6, sedam: 7, osam: 8, devet: 9, deset: 10,
  };
  const quantityFor = (name: string, text: string): number | null => {
    const tokens = text.toLowerCase().replace(/[^a-z0-9čćžšđ ]/gu, ' ').split(/[ ]+/u).filter(Boolean);
    const key = (name.toLowerCase().split(' ')[0] ?? '').slice(0, 5);
    const at = tokens.findIndex((token) => token.startsWith(key));
    if (at < 0) return null;
    for (let index = at - 1; index >= Math.max(0, at - 4); index--) {
      const token = tokens[index]!;
      if (/^[0-9]{1,3}$/.test(token)) return Number(token);
      const word = NUMBER_WORDS[token];
      if (word) return word;
    }
    return null;
  };
  const addPackageItem = (entry: { product: Product; additional: { weightKg?: number | null } | null }) => {
    if (packageSeen.has(entry.product.id)) return;
    // R26/R31: proizvod kojeg GigaHub nema na stanju ne ulazi u paket (kolicina <= 1).
    if (!isAvailable(entry.product)) return;
    packageSeen.add(entry.product.id);
    const ref = contextRefs.find((item) => item.productId === entry.product.id);
    packageItems.push({
      productId: entry.product.id,
      name: entry.product.name,
      sku: entry.product.sku,
      unitPrice: entry.product.price ?? ref?.unitPrice ?? null,
      quantity: quantityFor(entry.product.name, lastCustomerMessage?.content ?? '') ?? ref?.quantity ?? textQuantity,
      weightKg: entry.additional?.weightKg ?? null,
    });
  };
  // 1) proizvodi koje je kupac izricito imenovao (familija + dimenzija/ladice iz poruke)
  for (const entry of narrowPackageCandidates(
    confirmedProducts.map((item) => ({ ...item, name: item.product.name })),
    lastCustomerMessage?.content ?? '',
  )) {
    addPackageItem(entry);
  }
  // 2) proizvodi koje sesija vec zna (dodani rucno ili ranije u razgovoru)
  for (const entry of confirmedProducts) {
    if (!contextRefs.some((ref) => ref.productId === entry.product.id)) continue;
    addPackageItem(entry);
  }
  // Isti model i ista dimenzija, a razlicite boje: to je izbor boje, ne paket.
  // Kupac koji trazi „2 komada” ne kupuje obje boje.
  const colorInMessage = extractColor(lastCustomerMessage?.content ?? '');
  const uniqueItems = (() => {
    const groups = new Map<string, typeof packageItems>();
    for (const item of packageItems) {
      const key = `${modelKey(item.name)}|${extractSize(item.name)?.sizeKey ?? '-'}`;
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    const out: typeof packageItems = [];
    for (const group of groups.values()) {
      if (group.length === 1) {
        out.push(group[0]!);
        continue;
      }
      const chosen = colorInMessage ? group.filter((item) => extractColor(item.name) === colorInMessage) : [];
      out.push(...(chosen.length ? chosen : [group[0]!]));
    }
    return out;
  })();
  // R30 vazi samo kada kupac STVARNO trazi vise stvari. Ako je samo pitao za
  // cijene i dimenzije, ne smije se pojaviti „Proizvodi ukupno” — to izgleda
  // kao da je narucio sve sto je u razgovoru spomenuto.
  const messageText = (lastCustomerMessage?.content ?? '').toLowerCase();
  const mentionsQuantity = /\b\d+\s*(kom|komad|komada|kom\.)|\boba\b|\bobje\b|\bdvije\b|\bdva\b/i.test(
    messageText,
  );
  const familyWords = new Set(
    uniqueItems
      .map((item) => (item.name.split(/\s+/u)[0] ?? '').toLowerCase())
      .filter((word) => word.length >= 3),
  );
  const namedFamilies = [...familyWords].filter((word) => messageText.includes(word));
  const orderConfirmedAlready = session.context.orderIntent?.value === 'confirmed';
  const wantsSeveral = mentionsQuantity || orderConfirmedAlready || namedFamilies.length >= 2;
  const packageQuote: PackageQuote | null = wantsSeveral
    ? buildPackageQuote(uniqueItems, settings.calculator)
    : null;

  const deliveryFor = (
    product: Product,
    price: number | null,
    weightKg: number | null,
    currency: string,
  ): { amount: number; currency: string } | null => {
    const fallback =
      typeof settings.calculator.fallbackWeightKg === 'number' && settings.calculator.fallbackWeightKg > 0;
    if ((weightKg === null || weightKg <= 0) && !fallback) return null;
    const calc = calculateOrder({
      items: [
        {
          productId: product.id,
          name: product.name,
          sku: product.sku,
          unitPrice: price,
          quantity: 1,
          weightKg,
          currentCatalogPrice: price,
        },
      ],
      config: settings.calculator,
    });
    return typeof calc.delivery.amount === 'number' && calc.delivery.amount > 0
      ? { amount: calc.delivery.amount, currency: calc.currency || currency }
      : null;
  };

  // R21: isti model postoji u više dimenzija i boja (svaka kombinacija je
  // poseban proizvod). Kupac mora dobiti SVE opcije, ne samo prvu pronađenu.
  const dimensionGroups: {
    productId: string;
    options: {
      sizeKey: string;
      label: string;
      available: boolean;
      price: number | null;
      currency: string;
      delivery: { amount: number; currency: string } | null;
      weightKg: number | null;
    }[];
  }[] = [];
  const dimensionBlocks: string[] = [];
  const colorOptions: { label: string }[] = [];
  // A customer who already wrote "102 x 40" picked a size — never ask again.
  const customerNamedSize = /\b\d{2,3}\s*[x×]\s*\d{2,3}\b/i.test(customerText);
  // The topic product is the first ranked one that really has several options;
  // without this, a set of unrelated products would hide the real question.
  for (const { product } of customerNamedSize ? [] : confirmedProducts.slice(0, 3)) {
    if (!extractSize(product.name)) continue;
    if (dimensionGroups.length) break;
    const catalogue = await store.searchProducts(modelKey(product.name), 20);
    const sizes = familySizes(product, catalogue);
    if (sizes.length < 2) continue;

    const options = [];
    // R26: samo dimenzije koje se stvarno mogu kupiti ulaze u ponudu.
    for (const size of sizes.filter((item) => item.variants.some((variant) => variant.available))) {
      const best = size.variants.find((variant) => variant.available) ?? size.variants[0]!;
      const weightKg = (await store.getProductAdditional(best.productId))?.weightKg ?? null;
      options.push({
        productId: best.productId,
        sizeKey: size.sizeKey,
        label: size.label,
        available: best.available,
        price: best.price,
        currency: best.currency,
        weightKg,
        delivery: deliveryFor({ ...product, id: best.productId }, best.price, weightKg, best.currency),
        // Samo boje koje se stvarno mogu kupiti — bez dupliranja (R26).
        colors: [
          ...new Set(
            size.variants.filter((variant) => variant.available).map((variant) => variant.color || 'bez oznake boje'),
          ),
        ].join(', '),
      });
    }
    for (const color of availableColors(sizes)) colorOptions.push({ label: color });
    dimensionGroups.push({ productId: product.id, options });
    dimensionBlocks.push(familyBlock(sizes.filter((item) => item.variants.some((variant) => variant.available))));
  }

  // Dostava ide uz SVAKU cijenu. Kada težina nije unesena, iznos se ne izmišlja:
  // u poruci ostaje praznina „dostava: ________ KM” koju agent dopuni.
  const deliveryBlocks: string[] = [];
  // R30: kod više proizvoda dostava se NE piše po proizvodu — samo za cijeli paket.

  for (const group of packageQuote ? [] : dimensionGroups) {
    const rows = group.options.map(
      (option) =>
        `    - ${option.label}${option.available === false ? ' (trenutno nije na stanju)' : ''}: cijena ${
          option.price !== null ? formatMoney(option.price, option.currency) : 'nije poznata'
        }, ${option.delivery ? `dostava ${formatMoney(option.delivery.amount, option.delivery.currency)}` : 'dostava: ________ KM (težina nije unesena)'}`,
    );
    deliveryBlocks.push(
      ['  CIJENA I DOSTAVA PO DIMENZIJI (napiši oba podatka u svakom redu):', ...rows].join('\n'),
    );
  }

  // R23: potvrđena narudžba mora dobiti zahvalu i poštarinu.
  const orderConfirmed = session.context.orderIntent?.value === 'confirmed';
  const orderConfirmedBlock = orderConfirmed
    ? 'KUPAC JE POTVRDIO NARUDŽBU: zahvali mu na narudžbi i napiši cijenu poštarine. ' +
      'Ako težina nije unesena, napiši tačno „Poštarina: ________ KM” — nikad ne izmišljaj iznos.'
    : '';

  // A mistyped product name must still lead to the real product. The shopper is
  // never corrected for the typo; the assistant simply offers what was meant.
  // R26: proizvod koji nije na stanju ne smije se naći u ponudi; ako ga kupac
  // baš traži, model dobija jasnu napomenu da ga ne nudi kao dostupnog.
  const notAvailable = confirmedProducts.filter(({ product }) => product.availability.status !== 'in_stock');
  const notAvailableBlock = notAvailable.length
    ? `NIJE NA STANJU (ne nuditi, ne navoditi cijenu, ne pisati da imamo): ${notAvailable
        .map(({ product }) => product.name)
        .join('; ')}. Ako kupac pita za nešto od ovoga, reci da trenutno nije dostupno i ponudi ono što jeste (R26).`
    : '';

  // R28: popust na količinu istog proizvoda — tačni pragovi iz Postavki.
  const qtyRules = (settings.calculator.discountRules ?? []).filter(
    (rule) => rule.enabled && rule.type === 'quantity' && (rule.percent ?? 0) > 0 && (rule.minQuantity ?? 0) > 1,
  );
  const quantityBlock = qtyRules.length
    ? `POPUST NA KOLIČINU (samo isti proizvod — ista boja i iste dimenzije, nikad različiti): ${qtyRules
        .map((rule) => `${rule.minQuantity} kom → ${rule.percent}%`)
        .join('; ')}. Primer: 2 iste stolice iste boje = 5%, ali 2 različite stolice ili 2 boje = bez popusta. Ako je u narudžbi više različitih proizvoda a jedan je naručen više puta, popust važi samo za taj proizvod. Uvijek se primjenjuje najviši dostignuti prag; procente nikad ne mijenjaj ni ne izmišljaj (R28). R33: kada kupac traži dva ili više proizvoda, popust se MORA spomenuti u istoj poruci — nikad se ne čeka da kupac pita.`
    : 'POPUST NA KOLIČINU: nije podešen. Ne nudi nikakav popust na količinu (R28).';

  const typoPairs = findTypos(lastCustomerMessage?.content ?? '', confirmedProducts.map(({ product }) => product));
  const typoBlock = typoPairs.length
    ? `KUPAC JE VJEROVATNO MISLIO NA: ${typoPairs
        .map((pair) => `napisano „${pair.wrote}" = u katalogu „${pair.catalog}"`)
        .join('; ')}. Nemoj ispravljati kupca ni spominjati grešku — samo ponudi odgovarajući proizvod iz podataka.`
    : '';

  const tone = args.tone ?? settings.ai.responseStyle;
  const system = buildReplySystemPrompt({ procedures, settings, style: tone });
  // Repair and retry passes only need the safety rules, not the whole brief:
  // a second full prompt would double the cost of every corrected reply.
  const compactSystem = [CORE_RULES, REPLY_CHECKLIST, HARD_STOPS].join('\n');

  const transcript = transcriptBlock(messagesForModel(messages, session.context, serverEnv.ai.contextMessages));
  const contextText = serializeContext(session.context);

  // Postal codes come from the shipped official table, never from the model,
  // so an address request always contains the correct code.
  const postalBlock = postalCodesPromptBlock(
    findPostalCodesInText([lastCustomerMessage?.content ?? '', args.instruction ?? ''].join(' '), 3),
  );

  const offerBlock = offerCollection
    ? collectionPromptBlock(offerCollection, offerProducts[0]?.name ?? null) ?? ''
    : offerPromptBlock(offerProducts, offerProducts.length);
  const offerLinkLine = offerCollection ? collectionLinkLine(offerCollection) : null;

  // Popis stvarnih predloga iz kataloga (ime, cijena, dostava) — model samo
  // bira kako će ih izgovoriti, ne izmišlja proizvode.
  const suggestionLines = suggestions.map(({ product, additional }) => {
    const price = formatMoney(product.price ?? 0, product.currency);
    const delivery = weightDelivery(product, additional?.weightKg, settings.calculator);
    return delivery
      ? `  - ${product.name}: ${price}, dostava ${formatMoney(delivery.amount, delivery.currency)}`
      : `  - ${product.name}: ${price}`;
  });
  const suggestionBlock = suggestions.length
    ? [
        'PREDLOZI ZA DODATNU PRODAJU (stvarno na stanju — smiješ ih ponuditi):',
        ...suggestionLines,
        'Ako je predlog tražen, navedi ove proizvode kao kombinaciju uz traženi proizvod, sa cijenom i dostavom. Ako nije tražen, ne spominji ih.',
      ].join('\n')
    : '';

  const userContent = [
    `KONTEKST SESIJE:
${contextText || '(nema strukturiranih podataka)'}`,
    productFactsBlock(confirmedProducts, settings.calculator),
    ...dimensionBlocks,
    packageQuote ? packagePromptBlock(packageQuote) : '',
    ...(packageQuote ? [] : deliveryBlocks),
    offerBlock,
    orderConfirmedBlock,
    notAvailableBlock,
    quantityBlock,
    suggestionBlock,
    typoBlock,
    postalBlock,
    transcript,
    args.instruction?.trim() ? `DODATNA UPUTA AGENTA ZA OVAJ ODGOVOR: ${args.instruction.trim()}` : '',
    'Napiši samo poruku kupcu, bez potpisa i bez objašnjenja.',
  ]
    .filter(Boolean)
    .join('\n');

  const result = await chatCompletion({
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: userContent },
    ],
    temperature: 0.5,
    maxTokens: 900,
    signal: args.signal,
  });

  let body = sanitizeReplyText(result.content);

  const deniesCatalogue = /nemamo|ne (imamo|posjedujemo)|nema(mo)? u ponudi|trenutno (ga )?nemamo/i.test(body);
  if (body && deniesCatalogue && confirmedProducts.length) {
    const names = confirmedProducts
      .map(({ product }) => `- ${product.name}: ${product.price !== null ? formatMoney(product.price, product.currency) : 'cijena nije poznata'} (${product.availability.status})`)
      .join('\n');
    const retry = await chatCompletion({
      messages: [
        { role: 'system', content: system },
        {
          role: 'user',
          content: [
            userContent,
            'TVOJ PRETHODNI NACRT JE BIO NETAČAN — rekao si da nemamo proizvod, a katalog ga ima.',
            `U poruci OBAVEZNO navedi ove proizvode iz kataloga:
${names}`,
            'Napiši samo poruku kupcu, bez potpisa i bez objašnjenja.',
          ].join('\n'),
        },
      ],
      temperature: 0.3,
      maxTokens: 900,
      signal: args.signal,
    });
    const retried = sanitizeReplyText(retry.content);
    if (retried) body = retried;
  }

  if (!body) throw new ApiError(502, 'AI nije vratio tekst poruke. Pokušajte ponovo.', 'ai_empty_reply');

  /**
   * Rule gate: the rules that protect the customer from invented data are
   * checked in code, not trusted to the model. One repair attempt, then a safe
   * template that cannot contain made-up numbers.
   */
  // R22 step 2: the delivery price the reply must quote, computed from the real
  // weight and the configured tiers — the model is not asked to invent it.
  const primary = confirmedProducts[0];
  const deliveryAmount = primary
    ? deliveryFor(primary.product, primary.product.price, primary.additional?.weightKg ?? null, primary.product.currency)
    : null;
  // Kod paketa je mjerodavan ukupan iznos dostave za sve proizvode zajedno.
  const packageDelivery = packageQuote?.deliveryAmount != null
    ? { amount: packageQuote.deliveryAmount, currency: packageQuote.currency }
    : null;
  // Dostava glavnog proizvoda: iznos kada težina postoji, inače praznina za agenta.
  if (primary && !packageQuote) {
    deliveryBlocks.push(
      deliveryAmount
        ? `  DOSTAVA ZA GLAVNI PROIZVOD: ${formatMoney(deliveryAmount.amount, deliveryAmount.currency)}`
        : '  DOSTAVA ZA GLAVNI PROIZVOD: težina nije unesena — u poruci ostavi tačno „dostava: ________ KM” (bez izmišljenog iznosa).',
    );
  }

  // R22 step 1: everything we really know about the product.
  const specPairs: { label: string; value: string }[] = [];
  for (const { product, additional } of confirmedProducts) {
    for (const [label, value] of Object.entries(product.specifications ?? {})) {
      if (typeof value === 'string' && value.trim()) specPairs.push({ label, value: value.trim() });
    }
    const dims = additional?.dimensionsCm;
    if (dims) {
      const parts = [dims.lengthCm, dims.widthCm, dims.heightCm].filter(
        (value): value is number => typeof value === 'number' && value > 0,
      );
      if (parts.length) specPairs.push({ label: 'Dimenzije', value: `${parts.join(' × ')} cm` });
    }
  }

  const deliveryFallback =
    typeof settings.calculator.fallbackWeightKg === 'number' && settings.calculator.fallbackWeightKg > 0;

  const guardCtx: ReplyGuardContext = {
    products: confirmedProducts,
    deliveryFallback,
    deliveryAmount: packageDelivery ?? deliveryAmount,
    packageQuote,
    specPairs,
    customerMessage: lastCustomerMessage?.content ?? '',
    deliveryAmounts: settings.calculator.weightTiers.filter((tier) => tier.enabled).map((tier) => tier.amount),
    dimensionOptions: dimensionGroups,
    // R26: proizvodi iz sesije koji nisu na stanju ne smiju se naci u ponudi.
    unavailable: confirmedProducts.filter(({ product }) => !isAvailable(product)).map(({ product }) => ({ name: product.name })),
    colorOptions,
    orderConfirmed,
    quantityDiscounts: qtyRules.map((rule) => ({ minQuantity: rule.minQuantity ?? 2, percent: rule.percent ?? 0 })),
    offerList,
    offerLink: offerCollection?.url ?? null,
    offerLinkLine,
    offerCategory: offerCollection?.title ?? null,
  };
  let guardWarning: string | null = null;
  let guardIssues = checkCustomerReply(body, guardCtx);
  if (guardIssues.length) {
    if (process.env.NODE_ENV !== 'production') {
      // Helps diagnose why a reply was rejected, without storing customer text.
      console.warn('[reply-guard]', guardIssues.map((issue) => `${issue.code} (${issue.hint.slice(0, 120)})`).join(' | '), '| text:', body.slice(0, 300));
    }
    const repair = await chatCompletion({
      messages: [
        { role: 'system', content: compactSystem },
        {
          role: 'user',
          content: [
            userContent,
            'ISPRAVI OVE GREŠKE U PORUCI:',
            ...guardIssues.map((issue) => `- ${issue.hint}`),
            'Napiši samo ispravljenu poruku kupcu, bez objašnjenja i bez potpisa.',
          ].join('\n'),
        },
      ],
      temperature: 0.2,
      maxTokens: 900,
      signal: args.signal,
    });
    const repaired = sanitizeReplyText(repair.content);
    if (repaired) body = repaired;
    guardIssues = checkCustomerReply(body, guardCtx);
    if (guardIssues.length) {
      // Approved sentences are appended deterministically before giving up on
      // the model's wording — that keeps the useful text and still obeys R15/R19/R21.
      const patched = applyDeterministicFixes(body, guardCtx, guardIssues);
      if (patched !== body) {
        const remaining = checkCustomerReply(patched, guardCtx);
        if (!remaining.length) {
          body = patched;
          guardIssues = [];
        }
      }
    }
    if (guardIssues.length) {
      if (process.env.NODE_ENV !== 'production') {
        console.warn('[reply-guard:poslije-popravki]', guardIssues.map((issue) => issue.code).join(','), '| text:', body.slice(0, 200));
      }
      body = buildSafeReply(guardCtx);
      guardWarning = `AI nacrt nije prošao provjeru pravila (${guardIssues
        .map((issue) => issue.message)
        .join(' ')}). Zato je sastavljena sigurna poruka iz podataka kataloga — provjeri je prije slanja.`;
    }
  }

  // Kod paketa model ponekad zalijepi dva puta isti blok sa stavkama —
  // zadrzava se prvi, da kupac ne dobije duple redove.
  if (packageQuote) body = collapseDuplicatePackageTotals(body);

  // R32/R34 — tezina je sada poznata za vecinu artikala, pa dostava MORA imati
  // iznos u poruci; praznina ostaje samo kada tezina stvarno ne postoji.
  if (!packageQuote && confirmedProducts.length) {
    const fallbackKg = deliveryFallback ? settings.calculator.fallbackWeightKg! : 0;
    const weighed = confirmedProducts
      .filter(({ product }) => isAvailable(product))
      .map(({ product, additional }) => {
        const own = typeof additional?.weightKg === 'number' && additional.weightKg > 0 ? additional.weightKg : 0;
        return {
          product,
          weight: own > 0 ? own : fallbackKg,
          quantity: quantityFor(product.name, lastCustomerMessage?.content ?? '') ?? 1,
        };
      })
      .filter((entry) => entry.weight > 0);
    const hasDeliveryLine = /(dostava|po[šs]tarina)[^.!?\n]{0,40}(\d|________)/i.test(body);
    if (weighed.length && !hasDeliveryLine) {
      const totalWeight = weighed.reduce((sum, entry) => sum + entry.weight * entry.quantity, 0);
      const delivery = deliveryFor(weighed[0]!.product, weighed[0]!.product.price, totalWeight, weighed[0]!.product.currency);
      if (delivery) {
        const label = weighed.length > 1 ? 'Dostava za cijeli paket' : 'Dostava';
        body = `${body}\n\n${label}: ${formatMoney(delivery.amount, delivery.currency)}`;
      }
    }
  }

  // R26/R31 — kupac traži proizvod kojeg GigaHub nema na stanju (kolicina 0 ili 1):
  // poruka to mora reći, bez obzira kako je model sastavio ostatak.
  if (notAvailable.length) {
    const askedWords = (lastCustomerMessage?.content ?? '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((word) => word.length >= 4);
    // Samo najbolje poklapanje: kupac koji pita za jedan adapter ne dobija
    // spisak svih adaptera kojih trenutno nema.
    const scoreFor = (name: string) => {
      const nameWords = name
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter((word) => word.length >= 3);
      const hits = askedWords.filter((word) => nameWords.some((nameWord) => nameWord.startsWith(word.slice(0, 5)))).length;
      return { hits, score: nameWords.length ? hits / nameWords.length : 0 };
    };
    const bestAvailable = Math.max(
      0,
      ...confirmedProducts
        .filter(({ product }) => isAvailable(product))
        .map(({ product }) => scoreFor(product.name).score),
    );
    const scored = notAvailable
      .map(({ product }) => ({ name: product.name, ...scoreFor(product.name) }))
      .filter((entry) => entry.hits >= 2 && entry.score > bestAvailable)
      .sort((a, b) => b.score - a.score);
    const askedUnavailable = scored.filter((entry) => entry.score === scored[0]?.score).map((entry) => entry.name);
    if (askedUnavailable.length && !/nemamo|nema na stanju|nije na stanju|nije dostupno/i.test(body)) {
      body = `Trenutno nemamo na stanju: ${askedUnavailable.slice(0, 2).join(', ')}.\n\n${body}`;
    }
  }
  const signatureConfigured = Boolean(renderSignature(settings.signature));
  // Praznina za dostavu uvijek isto dugačka (i poslije popravki), da agent ima
  // isto mjesto za ručni upis iznosa.
  body = body.replace(/(dostava|po[šs]tarina)\s*:?\s*_{1,}\s*KM/gi, 'dostava: ________ KM');
  // Sitne gramatičke ispravke: „uz dostava:” -> „uz dostavu:”.
  body = body.replace(/uz\s+dostava\s*:/gi, 'uz dostavu:').replace(/uz\s+po[šs]tarina\s*:/gi, 'uz poštarinu:');
  // Samostalan red „dostava: ________ KM” nema smisla kada svaka cijena već ima
  // svoju dostavu — uklanja se da poruka ne izgleda dvaput.
  {
    const isBlankOnly = (line: string) => /^\s*(?:dostava|po[šs]tarina)\s*:?\s*_{2,}\s*KM\s*$/i.test(line);
    const lines = body.split('\n');
    const blanks = lines.filter(isBlankOnly).length;
    const withPrice = lines.filter((line) => /_{2,}\s*KM/.test(line)).length;
    if (blanks && withPrice > blanks) {
      body = lines.filter((line) => !isBlankOnly(line)).join('\n').replace(/\n{3,}/g, '\n').trim();
    }
  }
  // R2/R37: poruka uvijek pocinje sa „Poštovani” i zavrsava zigom iz Postavki.
  // Predlog dodatnog proizvoda ide i iz koda, da ne zavisi od modela.
  if (suggestions.length && asksForSuggestion([args.instruction ?? '', lastCustomerMessage?.content ?? ''].join(' '))) {
    const suggestionLines = suggestions.map(({ product, additional }) => {
      const price = formatMoney(product.price ?? 0, product.currency);
      const delivery = weightDelivery(product, additional?.weightKg, settings.calculator);
      return '• ' + product.name + ' — ' + price + (delivery ? ', dostava ' + formatMoney(delivery.amount, delivery.currency) : '');
    });
    const alreadyListed = suggestions.every(({ product }) => body.includes(product.name));
    if (!alreadyListed) {
      body = body + '\n\nUz to Vam predlažemo:\n' + suggestionLines.join('\n');
    }
  }
  // Kada kupac trazi CIJELU ponudu jednog imena („koje THALIA stolove imate”),
  // model cesto navede samo prvih pet. Zato se puni spisak dopunjuje iz
  // kataloga — kupac mora dobiti sve sto imamo, sa cijenom i dostavom (R21/R26).
  const asksWholeOffer =
    /(koje\s+sve|sta\s+sve|šta\s+sve|sve\s+(imate|dostupne)|dostupne|imate\s+li|ponud|asortiman|iz\s+ponude)/iu.test(
      messageText,
    );
  const offerUniverse: Product[] = [];
  if (asksWholeOffer && !offerCollection) {
    const already = rankedProducts.filter(({ product }) => isAvailable(product)).map(({ product }) => product);
    // Prva rijec naziva je ime modela (THALIA, PULSAR…): po njoj se trazi
    // ostatak iste linije proizvoda, da spisak bude potpun, a ne prvih sest.
    const brandWord = (already[0]?.name ?? '').split(/\s+/u)[0] ?? '';
    const byId = new Map<string, Product>();
    for (const product of already) byId.set(product.id, product);
    if (brandWord.length >= 3) {
      const hits = await store.searchProducts(brandWord, 40);
      for (const hit of hits) {
        if (!isAvailable(hit)) continue;
        if (!hit.name.toLowerCase().includes(brandWord.toLowerCase())) continue;
        byId.set(hit.id, hit);
      }
    }
    offerUniverse.push(...[...byId.values()].slice(0, 40));
  }
  if (offerUniverse.length >= 2) {
    const flat = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim();
    const listedName = (name: string) => flat(body).includes(flat(name));
    const missingOffers = offerUniverse.filter((product) => !listedName(product.name));
    if (missingOffers.length) {
      const rows: string[] = [];
      for (const product of offerUniverse) {
        const additional = await store.getProductAdditional(product.id);
        const delivery = deliveryFor(product, product.price, additional?.weightKg ?? null, product.currency);
        rows.push(
          `• ${product.name} — ${
            product.price !== null ? formatMoney(product.price, product.currency) : 'cijena nije poznata'
          }${delivery ? `, dostava ${formatMoney(delivery.amount, delivery.currency)}` : ''}`,
        );
      }
      // Modelov djelimican spisak se uklanja, a puni spisak ide na isto mjesto
      // (odmah ispod recenice „u ponudi imamo …”), da poruka tece prirodno.
      const names = offerUniverse.map((product) => flat(product.name));
      const kept: string[] = [];
      let insertAt = -1;
      for (const line of body.split(/\n/u)) {
        const lower = flat(line);
        const isProductLine = names.some((name) => lower.includes(name));
        if (isProductLine && insertAt < 0) insertAt = kept.length;
        if (!isProductLine) kept.push(line);
      }
      const block = ['Sve što imamo na stanju:', ...rows];
      const merged =
        insertAt >= 0 ? [...kept.slice(0, insertAt), ...block, ...kept.slice(insertAt)] : [...kept, '', ...block];
      body = merged.join('\n').replace(/\n{3,}/gu, '\n\n').trim();
    }
  }

  body = ensureGreeting(body);
  const fullText = appendSignature(body, settings.signature);

  const citations: AiCitation[] = [
    ...confirmedProducts.map((p) => ({
      kind: 'product' as const,
      label: p.product.name,
      url: p.product.url,
      detail: `Provjereno ${p.product.scrapedAt ?? 'nepoznato'}`,
      updatedAt: p.product.scrapedAt ?? undefined,
    })),
    ...procedures
      .filter((p) => p.verified)
      .map((p) => ({ kind: 'procedure' as const, label: p.title, updatedAt: p.updatedAt })),
  ];

  const reply: GeneratedReply = {
    id: randomUUID(),
    sessionId,
    userId,
    body,
    fullText,
    signatureApplied: signatureConfigured,
    tone,
    createdAt: new Date().toISOString(),
    editedByAgent: false,
    citations,
    model: result.model,
  };

  await store.addReply(userId, reply);

  // Agent mora vidjeti šta AI nije imao, a kupac dobija prazninu za ručni upis.
  const notes: string[] = [...liveCheckNotes(liveChecks)];
  // Agent vidi kilažu koju kupac NIKAD ne vidi (R24/R35). Kada se naručuje više
  // stvari, dostava se računa na UKUPNU težinu paketa (R30/R32).
  const weightLines = (packageQuote ? packageQuote.lines.map((line) => ({
    name: line.name,
    weightKg: line.weightKg,
    quantity: line.quantity,
  })) : confirmedProducts.filter(({ product }) => isAvailable(product)).map(({ product, additional }) => ({
    name: product.name,
    weightKg: typeof additional?.weightKg === 'number' && additional.weightKg > 0 ? additional.weightKg : null,
    quantity: quantityFor(product.name, lastCustomerMessage?.content ?? '') ?? 1,
  }))).map((line) => {
    if (line.weightKg === null || line.weightKg <= 0) return `${line.name}: težina nije unesena`;
    const total = Math.round(line.weightKg * line.quantity * 100) / 100;
    return line.quantity > 1 ? `${line.name}: ${line.weightKg} kg × ${line.quantity} = ${total} kg` : `${line.name}: ${line.weightKg} kg`;
  });
  if (weightLines.length) {
    const knownTotal = (packageQuote ? packageQuote.lines.map((line) => ({
      weightKg: line.weightKg,
      quantity: line.quantity,
    })) : confirmedProducts.filter(({ product }) => isAvailable(product)).map(({ product, additional }) => ({
      weightKg: typeof additional?.weightKg === 'number' && additional.weightKg > 0 ? additional.weightKg : 0,
      quantity: quantityFor(product.name, lastCustomerMessage?.content ?? '') ?? 1,
    }))).reduce((sum, line) => sum + (line.weightKg ?? 0) * line.quantity, 0);
    const totalKg = packageQuote?.totalWeightKg ?? Math.round(knownTotal * 100) / 100;
    notes.push(
      `Težina za dostavu — ${weightLines.join('; ')}. UKUPNO ${totalKg} kg${
        packageQuote?.deliveryAmount != null
          ? ` → dostava ${formatMoney(packageQuote.deliveryAmount, packageQuote.currency)}`
          : ''
      }.`,
    );
  }

  const withoutWeight = confirmedProducts
    .filter(({ additional }) => typeof additional?.weightKg !== 'number' || additional.weightKg <= 0)
    .map(({ product }) => product.name);
  if (packageQuote) {
    // Kod paketa je dostava jedna — i napomena agentu mora biti jedna.
    notes.push(
      packageQuote.deliveryAmount === null
        ? `Dostava za cijeli paket je prazna jer nema kilaže za: ${packageQuote.missingWeights.join(', ')}. Unesi kilažu u /products da se iznos izračuna sam.`
        : `Dostava za cijeli paket (ukupno ${packageQuote.totalWeightKg} kg): ${formatMoney(packageQuote.deliveryAmount, packageQuote.currency)}. Ukupno za plaćanje: ${formatMoney(packageQuote.total ?? 0, packageQuote.currency)}.`,
    );
  } else if (withoutWeight.length === 1) {
    notes.push(`Nemam podatak o težini za „${withoutWeight[0]}” — u poruci je ostavljeno „dostava: ________ KM”.`);
  } else if (withoutWeight.length > 1) {
    notes.push(
      `Nemam podatak o težini za ${withoutWeight.length} proizvoda (${withoutWeight
        .slice(0, 2)
        .join(', ')}…) — u poruci je za svaku cijenu ostavljeno „dostava: ________ KM”.`,
    );
  }
  for (const group of dimensionGroups) {
    const unknown = group.options.filter((option) => !option.delivery).length;
    if (unknown > 0 && !notes.length) {
      notes.push(`Dostavu ne mogu izračunati za ${unknown} dimenzij(e) jer težina nije unesena — iznos je ostavljen prazan.`);
    }
  }

  return {
    reply,
    notes,
    warning:
      guardWarning ??
      (signatureConfigured
        ? null
        : 'Potpis nije konfiguriran. Unesite ime agenta i podatke firme u Postavkama → Potpis.'),
  };
}
