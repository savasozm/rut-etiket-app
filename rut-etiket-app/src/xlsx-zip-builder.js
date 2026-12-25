import {
  formatDisplayDateTime,
  formatFileTimestamp,
  groupRecordsByCompany,
  toSafePathSegment,
  toSafeSheetName,
} from './state.js';

/**
 * SIFIR BAĞIMLILIKLI (100% OFFLINE) GERÇEK .XLSX & .ZIP BINARY ÜRETİCİSİ.
 * - Harici CDN / npm paketi gerekmez; telefonda tamamen local çalışır.
 * - Standart CRC32 + ZIP (method 0 / STORE) üretir; Windows, Android, WhatsApp,
 *   Excel ve LibreOffice tarafından doğrudan açılır.
 */

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

const textEncoder = new TextEncoder();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((Math.floor(date.getSeconds() / 2)) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Verilen [{ path: string, data: Uint8Array }] listesini standart ZIP (Uint8Array) olarak paketler.
 */
export function buildZipBytes(entries = [], date = new Date()) {
  const { dosTime, dosDate } = dosDateTime(date);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanPath = String(entry.path || '').replace(/^\/+/, '').replace(/\\/g, '/');
    const nameBytes = textEncoder.encode(cleanPath);
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data || []);
    const crc = crc32(data);

    // Local File Header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // compression method: STORE
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true); // compressed size
    lv.setUint32(22, data.length, true); // uncompressed size
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // extra length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    // Central Directory Header (46 bytes + name)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // signature
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // method STORE
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // extra
    cv.setUint16(32, 0, true); // comment
    cv.setUint16(34, 0, true); // disk start
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, offset, true); // relative offset
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // EOCD signature
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) {
    output.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    output.set(part, pos);
    pos += part.length;
  }
  output.set(eocd, pos);
  return output;
}

// --- XML / XLSX Helpers ---
function escapeXml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function columnIndexToLetters(index) {
  let num = index + 1;
  let letters = '';
  while (num > 0) {
    const rem = (num - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    num = Math.floor((num - 1) / 26);
  }
  return letters;
}

function buildWorksheetXml(rows = [], options = {}) {
  const colWidths = options.colWidths || [];
  const colsXml = colWidths.length
    ? `<cols>${colWidths
        .map(
          (w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`
        )
        .join('')}</cols>`
    : '';

  const rowsXml = rows
    .map((cells, rIdx) => {
      const rowNum = rIdx + 1;
      const isHeader = rIdx === 0;
      const cellXml = cells
        .map((val, cIdx) => {
          const ref = `${columnIndexToLetters(cIdx)}${rowNum}`;
          const styleAttr = isHeader ? ' s="1"' : '';
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<c r="${ref}"${styleAttr}><v>${val}</v></c>`;
          }
          const str = escapeXml(val ?? '');
          return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${str}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowNum}">${cellXml}</row>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `${colsXml}` +
    `<sheetData>${rowsXml}</sheetData>` +
    `</worksheet>`;
}

/**
 * Birden fazla çalışma sayfasını gerçek .xlsx (Uint8Array) olarak üretir.
 * sheets: [{ name: string, rows: Array<Array<string|number>>, colWidths?: number[] }]
 */
export function buildXlsxBytes(sheets = [], date = new Date()) {
  const usedNames = new Set();
  const safeSheets = sheets.map((s) => ({
    ...s,
    safeName: toSafeSheetName(s.name, usedNames),
  }));

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    safeSheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      )
      .join('') +
    `</Types>`;

  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>` +
    safeSheets
      .map(
        (s, i) =>
          `<sheet name="${escapeXml(s.safeName)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
      )
      .join('') +
    `</sheets>` +
    `</workbook>`;

  const workbookRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    safeSheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
      )
      .join('') +
    `<Relationship Id="rId${safeSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="2">` +
    `<font><sz val="11"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` +
    `</fonts>` +
    `<fills count="3">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/></patternFill></fill>` +
    `</fills>` +
    `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="2">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
    `</cellXfs>` +
    `</styleSheet>`;

  const zipEntries = [
    { path: '[Content_Types].xml', data: textEncoder.encode(contentTypes) },
    { path: '_rels/.rels', data: textEncoder.encode(rootRels) },
    { path: 'xl/workbook.xml', data: textEncoder.encode(workbookXml) },
    { path: 'xl/_rels/workbook.xml.rels', data: textEncoder.encode(workbookRels) },
    { path: 'xl/styles.xml', data: textEncoder.encode(stylesXml) },
  ];

  safeSheets.forEach((sheet, i) => {
    const xml = buildWorksheetXml(sheet.rows, { colWidths: sheet.colWidths });
    zipEntries.push({
      path: `xl/worksheets/sheet${i + 1}.xml`,
      data: textEncoder.encode(xml),
    });
  });

  return buildZipBytes(zipEntries, date);
}

const DETAIL_HEADERS = [
  'Kayit_ID',
  'Rut',
  'Firma_Adi',
  'Etiket_Tipi',
  'Urun_Kodu',
  'Urun_Adi',
  'Adet',
  'Parti_No',
  'Tarih_SKT',
  'Barkod_Sevkiyat',
  'Menu',
  'Ogun',
  'Hat_Lokasyon',
  'Not_El_Yazisi',
  'Etiket_Foto_Dosya',
  'Urun_Foto_Dosyalari',
  'Firma_Klasor_Yolu',
  'Sadece_Etiket',
  'Kayit_Zamani',
];

function recordToDetailRow(rec, routeName) {
  const folderPath = `Fotograflar/${rec.firmaKlasor}/`;
  const etiketDosya = rec.etiketFotoId ? `${rec.id}_etiket.jpg` : '';
  const urunDosyalar = (rec.urunFotoIds || [])
    .map((_, idx) => `${rec.id}_urun_${idx + 1}.jpg`)
    .join(', ');

  return [
    rec.id,
    routeName,
    rec.firmaAdi,
    rec.tip,
    rec.urunKodu || '',
    rec.urunAdi || '',
    typeof rec.adet === 'number' ? rec.adet : '',
    rec.partiNo || '',
    rec.tarihSkt || '',
    rec.barkod || '',
    rec.menu || '',
    rec.ogun || '',
    rec.hatLokasyon || '',
    rec.notlar || '',
    etiketDosya,
    urunDosyalar,
    folderPath,
    rec.sadeceEtiket ? 'EVET' : 'HAYIR',
    formatDisplayDateTime(rec.createdAt),
  ];
}

/**
 * Seçili rut için Excel çalışma sayfalarını (`Ozet`, `Detay`, ve firma bazlı sayfalar) hazırlar.
 */
export function buildRouteWorkbookSheets(routeName, records = []) {
  const groups = groupRecordsByCompany(records);

  // 1) Ozet sayfası
  const ozetRows = [
    [
      'Firma_Adi',
      'Kayit_Sayisi',
      'Toplam_Adet',
      'Etiket_Foto_Sayisi',
      'Urun_Foto_Sayisi',
      'Eksik_Urun_Foto',
      'Firma_Belirsiz_Mi',
      'Firma_Klasor_Yolu',
    ],
  ];

  for (const g of groups) {
    ozetRows.push([
      g.firmaAdi,
      g.kayitSayisi,
      g.toplamAdet,
      g.etiketFotoSayisi,
      g.urunFotoSayisi,
      g.eksikUrunFotoSayisi,
      g.firmaBelirsiz ? 'EVET' : 'HAYIR',
      `Fotograflar/${g.firmaKlasor}/`,
    ]);
  }

  ozetRows.push([
    'GENEL TOPLAM',
    records.length,
    groups.reduce((s, g) => s + g.toplamAdet, 0),
    groups.reduce((s, g) => s + g.etiketFotoSayisi, 0),
    groups.reduce((s, g) => s + g.urunFotoSayisi, 0),
    groups.reduce((s, g) => s + g.eksikUrunFotoSayisi, 0),
    groups.some((g) => g.firmaBelirsiz) ? 'KONTROL ET' : 'HAYIR',
    'Fotograflar/',
  ]);

  // 2) Detay sayfası (firma sütunuyla gruplanmış)
  const detayRows = [DETAIL_HEADERS];
  for (const g of groups) {
    for (const rec of g.kayitlar) {
      detayRows.push(recordToDetailRow(rec, routeName));
    }
  }

  const sheets = [
    {
      name: 'Ozet',
      rows: ozetRows,
      colWidths: [26, 14, 14, 18, 18, 16, 18, 34],
    },
    {
      name: 'Detay',
      rows: detayRows,
      colWidths: [22, 14, 24, 14, 16, 26, 10, 12, 14, 20, 16, 12, 14, 20, 26, 36, 32, 14, 18],
    },
  ];

  // 3) Her firma için ayrı sayfa
  for (const g of groups) {
    const compRows = [DETAIL_HEADERS];
    for (const rec of g.kayitlar) {
      compRows.push(recordToDetailRow(rec, routeName));
    }
    sheets.push({
      name: g.firmaAdi,
      rows: compRows,
      colWidths: [22, 14, 24, 14, 16, 26, 10, 12, 14, 20, 16, 12, 14, 20, 26, 36, 32, 14, 18],
    });
  }

  return { sheets, groups };
}

/**
 * Tek bir rut için tam XLSX + Fotoğraf ZIP paketi üretir.
 *
 * Çıktı:
 * - Rapor_<RUTADI>_YYYY-MM-DD_HHmm.xlsx
 * - Fotograflar/<FIRMA_ADI>/<KAYIT_ID>_etiket.jpg
 * - Fotograflar/<FIRMA_ADI>/<KAYIT_ID>_urun_1.jpg
 */
export async function buildRouteExportPackage({ route, records = [], photosById = new Map(), now = new Date() }) {
  const safeRoute = toSafePathSegment(route?.name, 'RUT');
  const stamp = formatFileTimestamp(now);
  const xlsxFileName = `Rapor_${safeRoute}_${stamp}.xlsx`;
  const zipFileName = `Rut_${safeRoute}_${stamp}.zip`;

  const { sheets, groups } = buildRouteWorkbookSheets(route?.name || safeRoute, records);
  const xlsxBytes = buildXlsxBytes(sheets, now);

  const zipEntries = [
    { path: xlsxFileName, data: xlsxBytes },
  ];

  let packedPhotoCount = 0;

  for (const g of groups) {
    for (const rec of g.kayitlar) {
      const folder = `Fotograflar/${rec.firmaKlasor}`;

      if (rec.etiketFotoId && photosById.has(rec.etiketFotoId)) {
        const photo = photosById.get(rec.etiketFotoId);
        const bytes = await blobOrBytesToUint8(photo.blob || photo.data);
        if (bytes.length > 0) {
          zipEntries.push({
            path: `${folder}/${rec.id}_etiket.jpg`,
            data: bytes,
          });
          packedPhotoCount += 1;
        }
      }

      const urunIds = rec.urunFotoIds || [];
      for (let i = 0; i < urunIds.length; i++) {
        const pid = urunIds[i];
        if (!photosById.has(pid)) continue;
        const photo = photosById.get(pid);
        const bytes = await blobOrBytesToUint8(photo.blob || photo.data);
        if (bytes.length > 0) {
          zipEntries.push({
            path: `${folder}/${rec.id}_urun_${i + 1}.jpg`,
            data: bytes,
          });
          packedPhotoCount += 1;
        }
      }
    }
  }

  const zipBytes = buildZipBytes(zipEntries, now);
  const zipBlob = new Blob([zipBytes], { type: 'application/zip' });
  const xlsxBlob = new Blob([xlsxBytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

  return {
    zipFileName,
    xlsxFileName,
    zipBytes,
    xlsxBytes,
    zipBlob,
    xlsxBlob,
    groups,
    packedFileCount: zipEntries.length,
    packedPhotoCount,
  };
}

async function blobOrBytesToUint8(input) {
  if (!input) return new Uint8Array(0);
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (typeof input.arrayBuffer === 'function') {
    const ab = await input.arrayBuffer();
    return new Uint8Array(ab);
  }
  return new Uint8Array(0);
}
