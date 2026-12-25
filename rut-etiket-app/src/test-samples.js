import { parseLabelText } from './ocr-parser.js';
import { buildRouteExportPackage } from './xlsx-zip-builder.js';
import { groupRecordsByCompany, normalizeRecord } from './state.js';

/**
 * Kullanıcı tarafından verilen gerçek örnek etiket metinleri.
 */
export const SAMPLE_RAW_TEXTS = {
  LIBAL_SEVKIYAT: [
    'BARDAK YOGURT',
    '56',
    'LIBAL MAKINA',
    'Normal Menü',
    'OGLE',
    'M00008658421',
    '14.12.2026',
    'CIGLI-4',
    'el yazısı ACMA',
  ].join('\n'),

  SUZME_PARTI_SKT: [
    '150-0030-0044',
    'SUZME PEYNIR 25 GR',
    'Parti No 1',
    'SKT 11.11.2027',
    '9261224000052834',
  ].join('\n'),
};

/**
 * Parser ve XLSX/ZIP üretimini uçtan uca doğrulayan otomatik test paketi.
 */
export async function runVerificationSuite() {
  const results = [];
  const assert = (name, condition, detail = '') => {
    results.push({ name, pass: Boolean(condition), detail });
  };

  // TEST 1: LIBAL MAKINA sevkiyat etiketi parser testi
  const libalParsed = parseLabelText(SAMPLE_RAW_TEXTS.LIBAL_SEVKIYAT);
  assert('LIBAL etiket tipi SEVKIYAT', libalParsed.tip === 'SEVKIYAT', `tip=${libalParsed.tip}`);
  assert('LIBAL firma adı normalize edildi', libalParsed.firmaAdi === 'LIBAL MAKINA', `firmaAdi=${libalParsed.firmaAdi}`);
  assert('LIBAL ürün adı çıkarıldı', libalParsed.urunAdi === 'BARDAK YOGURT', `urunAdi=${libalParsed.urunAdi}`);
  assert('LIBAL adet 56', String(libalParsed.adet) === '56', `adet=${libalParsed.adet}`);
  assert('LIBAL menü Normal Menü', /Normal Men/i.test(libalParsed.menu), `menu=${libalParsed.menu}`);
  assert('LIBAL öğün OGLE', libalParsed.ogun === 'OGLE', `ogun=${libalParsed.ogun}`);
  assert('LIBAL barkod/sevkiyat M00008658421', libalParsed.barkod === 'M00008658421', `barkod=${libalParsed.barkod}`);
  assert('LIBAL tarih 14.12.2026', libalParsed.tarihSkt === '14.12.2026', `tarihSkt=${libalParsed.tarihSkt}`);
  assert('LIBAL hat/lokasyon CIGLI-4', libalParsed.hatLokasyon === 'CIGLI-4', `hatLokasyon=${libalParsed.hatLokasyon}`);
  assert('LIBAL el yazısı notu ACMA', /ACMA/i.test(libalParsed.notlar), `notlar=${libalParsed.notlar}`);

  // TEST 2: SUZME PEYNIR 25 GR parti/SKT etiketi parser testi
  const suzmeParsed = parseLabelText(SAMPLE_RAW_TEXTS.SUZME_PARTI_SKT);
  assert('SUZME etiket tipi PARTI_SKT', suzmeParsed.tip === 'PARTI_SKT', `tip=${suzmeParsed.tip}`);
  assert('SUZME ürün kodu 150-0030-0044', suzmeParsed.urunKodu === '150-0030-0044', `urunKodu=${suzmeParsed.urunKodu}`);
  assert('SUZME ürün adı çıkarıldı', /SUZME PEYNIR 25 GR/i.test(suzmeParsed.urunAdi), `urunAdi=${suzmeParsed.urunAdi}`);
  assert('SUZME parti no 1', suzmeParsed.partiNo === '1', `partiNo=${suzmeParsed.partiNo}`);
  assert('SUZME SKT 11.11.2027', suzmeParsed.tarihSkt === '11.11.2027', `tarihSkt=${suzmeParsed.tarihSkt}`);
  assert('SUZME barkod 9261224000052834', suzmeParsed.barkod === '9261224000052834', `barkod=${suzmeParsed.barkod}`);
  assert('SUZME boş firma FIRMA_BELIRSIZ işaretlendi', suzmeParsed.firmaAdi === 'FIRMA_BELIRSIZ' && suzmeParsed.firmaBelirsiz, `firmaAdi=${suzmeParsed.firmaAdi}`);

  // TEST 3: Firma gruplama
  const dummyEtiketBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  const r1 = normalizeRecord({
    id: 'K_TEST_01',
    routeId: 'R_ALIAGA',
    ...libalParsed,
    etiketFotoId: 'P_E1',
    urunFotoIds: ['P_U1'],
  });
  const r2 = normalizeRecord({
    id: 'K_TEST_02',
    routeId: 'R_ALIAGA',
    ...suzmeParsed,
    etiketFotoId: 'P_E2',
    urunFotoIds: [],
    sadeceEtiket: true,
  });

  const groups = groupRecordsByCompany([r1, r2]);
  assert('2 ayrı firma grubu oluştu (FIRMA_BELIRSIZ + LIBAL MAKINA)', groups.length === 2, `grup=${groups.map((g) => g.firmaAdi).join(', ')}`);
  assert('FIRMA_BELIRSIZ uyarı için ilk sırada', groups[0].firmaAdi === 'FIRMA_BELIRSIZ', `ilk=${groups[0].firmaAdi}`);

  // TEST 4: XLSX + ZIP paket üretimi
  const photosById = new Map([
    ['P_E1', { blob: new Blob([dummyEtiketBytes], { type: 'image/jpeg' }) }],
    ['P_U1', { blob: new Blob([dummyEtiketBytes], { type: 'image/jpeg' }) }],
    ['P_E2', { blob: new Blob([dummyEtiketBytes], { type: 'image/jpeg' }) }],
  ]);
  const now = new Date(2026, 11, 25, 4, 58, 0);
  const pkg = await buildRouteExportPackage({
    route: { id: 'R_ALIAGA', name: 'ALİAĞA' },
    records: [r1, r2],
    photosById,
    now,
  });

  const zipTextDecoder = new TextDecoder('utf-8', { fatal: false });
  const zipAsciiPreview = zipTextDecoder.decode(pkg.zipBytes);
  const isZipMagic = pkg.zipBytes[0] === 0x50 && pkg.zipBytes[1] === 0x4b && pkg.zipBytes[2] === 0x03 && pkg.zipBytes[3] === 0x04;
  const isXlsxMagic = pkg.xlsxBytes[0] === 0x50 && pkg.xlsxBytes[1] === 0x4b && pkg.xlsxBytes[2] === 0x03 && pkg.xlsxBytes[3] === 0x04;

  assert('ZIP binary magic (PK\\x03\\x04) geçerli', isZipMagic, `size=${pkg.zipBytes.length}`);
  assert('XLSX binary magic (PK\\x03\\x04) geçerli', isXlsxMagic, `size=${pkg.xlsxBytes.length}`);
  assert('ZIP içinde Rapor_ALIAGA_2026-12-25_0458.xlsx var', zipAsciiPreview.includes('Rapor_ALIAGA_2026-12-25_0458.xlsx'), pkg.xlsxFileName);
  assert('ZIP içinde Fotograflar/LIBAL_MAKINA/K_TEST_01_etiket.jpg var', zipAsciiPreview.includes('Fotograflar/LIBAL_MAKINA/K_TEST_01_etiket.jpg'));
  assert('ZIP içinde Fotograflar/LIBAL_MAKINA/K_TEST_01_urun_1.jpg var', zipAsciiPreview.includes('Fotograflar/LIBAL_MAKINA/K_TEST_01_urun_1.jpg'));
  assert('ZIP içinde Fotograflar/FIRMA_BELIRSIZ/K_TEST_02_etiket.jpg var', zipAsciiPreview.includes('Fotograflar/FIRMA_BELIRSIZ/K_TEST_02_etiket.jpg'));
  assert('Paket 1 xlsx + 3 foto = 4 dosya içeriyor', pkg.packedFileCount === 4 && pkg.packedPhotoCount === 3, `files=${pkg.packedFileCount}, photos=${pkg.packedPhotoCount}`);

  return {
    passed: results.filter((r) => r.pass).length,
    failed: results.filter((r) => !r.pass).length,
    total: results.length,
    results,
    samples: { libalParsed, suzmeParsed },
    exportPackage: pkg,
  };
}
