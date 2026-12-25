import { parseLabelText } from './ocr-parser.js';
import { buildRouteExportPackage } from './xlsx-zip-builder.js';
import { groupRecordsByCompany, normalizeRecord } from './state.js';

/**
 * Fotoğraftaki gerçek etiket ve saha OCR gürültü varyasyonları.
 */
export const SAMPLE_RAW_TEXTS = {
  LIBAL_GERCEK: [
    'BARDAK YOGURT ( 56 )0',
    'LIBAL MAKINA',
    'Normal Menü OGLE',
    'M00008658421',
    '56 150 8400',
    '14.12.2026 (14) CIGLI-4',
  ].join('\n'),

  LIBAL_OCR_GURULTULU: [
    'BARDAK YOĞURT ( 56 )',
    'LİBAL MAKİNA',
    'Normal Menu  OGLE',
    'M00008658421',
    '56   150 8400',
    '14.12.2026  (14) CIGL1-4',
    'el yazısı ACMA',
  ].join('\n'),

  CIGLI_FIRMA_BOS: [
    'AYRAN 200 ML ( 24 )',
    'Normal Menü OGLE',
    '14.12.2026 (14) CIGLI-4',
  ].join('\n'),

  MENEMEN_BASKA_RUT: [
    'SUZME PEYNIR ( 12 )',
    'EGE GIDA SANAYI',
    '14.12.2026 (05) MENEMEN-2',
  ].join('\n'),
};

export async function runVerificationSuite() {
  const results = [];
  const assert = (name, condition, detail = '') => {
    results.push({ name, pass: Boolean(condition), detail });
  };

  // TEST 1: Fotoğraftaki gerçek LIBAL MAKINA / BARDAK YOGURT / CIGLI-4 / 56 etiketi
  const libal = parseLabelText(SAMPLE_RAW_TEXTS.LIBAL_GERCEK);
  assert('Gerçek etiket: Ürün adı BARDAK YOGURT', libal.urunAdi === 'BARDAK YOGURT', `urunAdi=${libal.urunAdi}`);
  assert('Gerçek etiket: Firma LIBAL MAKINA', libal.firmaAdi === 'LIBAL MAKINA', `firmaAdi=${libal.firmaAdi}`);
  assert('Gerçek etiket: Rut CIGLI-4', libal.rutKodu === 'CIGLI-4', `rutKodu=${libal.rutKodu}`);
  assert('Gerçek etiket: Sayı 56 ((14) ve 150 8400 ile karışmadı)', String(libal.adet) === '56', `adet=${libal.adet}`);
  assert('Gerçek etiket: Tarih 14.12.2026', libal.tarih === '14.12.2026', `tarih=${libal.tarih}`);
  assert('Gerçek etiket: Barkod M00008658421', libal.barkod === 'M00008658421', `barkod=${libal.barkod}`);

  // TEST 2: OCR gürültülü versiyon (CIGL1-4, Türkçe karakter, el yazısı ACMA)
  const noisy = parseLabelText(SAMPLE_RAW_TEXTS.LIBAL_OCR_GURULTULU);
  assert('OCR gürültü: CIGL1-4 -> CIGLI-4 düzeltildi', noisy.rutKodu === 'CIGLI-4', `rutKodu=${noisy.rutKodu}`);
  assert('OCR gürültü: LİBAL MAKİNA -> LIBAL MAKINA', noisy.firmaAdi === 'LIBAL MAKINA', `firmaAdi=${noisy.firmaAdi}`);
  assert('OCR gürültü: Sayı 56 doğru', String(noisy.adet) === '56', `adet=${noisy.adet}`);
  assert('OCR gürültü: Not ACMA yakalandı', /ACMA/i.test(noisy.notlar), `notlar=${noisy.notlar}`);

  // TEST 3: Firma boşsa FIRMA_BELIRSIZ + Rut yine yakalandı
  const bosFirma = parseLabelText(SAMPLE_RAW_TEXTS.CIGLI_FIRMA_BOS);
  assert('Boş firma -> FIRMA_BELIRSIZ işaretlendi', bosFirma.firmaAdi === 'FIRMA_BELIRSIZ' && bosFirma.firmaBelirsiz, `firma=${bosFirma.firmaAdi}`);
  assert('Boş firma: Ürün AYRAN 200 ML', bosFirma.urunAdi === 'AYRAN 200 ML', `urun=${bosFirma.urunAdi}`);
  assert('Boş firma: Rut CIGLI-4', bosFirma.rutKodu === 'CIGLI-4', `rut=${bosFirma.rutKodu}`);
  assert('Boş firma: Sayı 24', String(bosFirma.adet) === '24', `adet=${bosFirma.adet}`);

  // TEST 4: Farklı rut ayrımı (MENEMEN-2)
  const menemen = parseLabelText(SAMPLE_RAW_TEXTS.MENEMEN_BASKA_RUT);
  assert('Farklı rut: MENEMEN-2 yakalandı', menemen.rutKodu === 'MENEMEN-2', `rut=${menemen.rutKodu}`);
  assert('Farklı rut: EGE GIDA SANAYI yakalandı', menemen.firmaAdi === 'EGE GIDA SANAYI', `firma=${menemen.firmaAdi}`);
  assert('Farklı rut: Sayı 12 yakalandı', String(menemen.adet) === '12', `adet=${menemen.adet}`);

  // TEST 5: Firma gruplama & XLSX + ZIP Binary üretimi
  const dummyJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  const r1 = normalizeRecord({ id: 'K_01', routeId: 'R_CIGLI4', ...libal, etiketFotoId: 'PE1', urunFotoIds: ['PU1'] });
  const r2 = normalizeRecord({ id: 'K_02', routeId: 'R_CIGLI4', ...bosFirma, etiketFotoId: 'PE2', urunFotoIds: [], sadeceEtiket: true });

  const groups = groupRecordsByCompany([r1, r2]);
  assert('CIGLI-4 altında 2 grup (FIRMA_BELIRSIZ + LIBAL MAKINA)', groups.length === 2, groups.map((g) => g.firmaAdi).join(', '));

  const pkg = await buildRouteExportPackage({
    route: { id: 'R_CIGLI4', name: 'CIGLI-4' },
    records: [r1, r2],
    photosById: new Map([
      ['PE1', { blob: new Blob([dummyJpg], { type: 'image/jpeg' }) }],
      ['PU1', { blob: new Blob([dummyJpg], { type: 'image/jpeg' }) }],
      ['PE2', { blob: new Blob([dummyJpg], { type: 'image/jpeg' }) }],
    ]),
    now: new Date(2026, 11, 25, 6, 15, 0),
  });

  const zipText = new TextDecoder('utf-8', { fatal: false }).decode(pkg.zipBytes);
  const validZip = pkg.zipBytes[0] === 0x50 && pkg.zipBytes[1] === 0x4b && pkg.zipBytes[2] === 0x03 && pkg.zipBytes[3] === 0x04;
  const validXlsx = pkg.xlsxBytes[0] === 0x50 && pkg.xlsxBytes[1] === 0x4b && pkg.xlsxBytes[2] === 0x03 && pkg.xlsxBytes[3] === 0x04;

  assert('ZIP binary header (PK) geçerli', validZip, `${pkg.zipBytes.length} bytes`);
  assert('XLSX binary header (PK) geçerli', validXlsx, `${pkg.xlsxBytes.length} bytes`);
  assert('ZIP içinde Rapor_CIGLI_4_2026-12-25_0615.xlsx mevcut', zipText.includes('Rapor_CIGLI_4_2026-12-25_0615.xlsx'), pkg.xlsxFileName);
  assert('ZIP içinde Fotograflar/LIBAL_MAKINA/K_01_etiket.jpg mevcut', zipText.includes('Fotograflar/LIBAL_MAKINA/K_01_etiket.jpg'));
  assert('ZIP içinde Fotograflar/LIBAL_MAKINA/K_01_urun_1.jpg mevcut', zipText.includes('Fotograflar/LIBAL_MAKINA/K_01_urun_1.jpg'));
  assert('ZIP içinde Fotograflar/FIRMA_BELIRSIZ/K_02_etiket.jpg mevcut', zipText.includes('Fotograflar/FIRMA_BELIRSIZ/K_02_etiket.jpg'));

  return {
    passed: results.filter((r) => r.pass).length,
    failed: results.filter((r) => !r.pass).length,
    total: results.length,
    results,
    samples: { libal, noisy, bosFirma, menemen },
    exportPackage: pkg,
  };
}
