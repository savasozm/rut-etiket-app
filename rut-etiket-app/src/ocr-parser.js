import { APP_CONFIG, LABEL_TYPES } from './config.js';
import { foldTurkish, normalizeFirmaAdi } from './state.js';

const OGUN_KEYWORDS = ['KAHVALTI', 'SABAH', 'OGLE', 'AKSAM', 'GECE', 'ARA OGUN', 'SAHUR', 'IFTAR'];
const MENU_REGEX = /\b(NORMAL\s+MENU|DIABET\s+MENU|DIYET\s+MENU|VEJETARYEN\s+MENU|REJIM\s+MENU|OZEL\s+MENU|[A-ZÇĞİÖŞÜ]+\s+MEN[UÜ])\b/i;
const DATE_REGEX = /\b(0?[1-9]|[12][0-9]|3[01])[./-](0?[1-9]|1[0-2])[./-](20\d{2})\b/;
const PRODUCT_CODE_REGEX = /\b\d{3}-\d{4}-\d{4}\b/;
const SHIPMENT_CODE_REGEX = /\bM\d{8,14}\b/i;
const LONG_BARCODE_REGEX = /\b\d{12,20}\b/;
const PARTI_REGEX = /PART[Iİ]\s*(?:NO|NUMARASI|#|:|\.)*\s*([A-Z0-9-]+)/i;
const SKT_REGEX = /(?:SKT|S\.K\.T\.?|TETT|SON\s+KULLANMA(?:\s+TAR[Iİ]H[Iİ])?)\s*[:\-]?\s*((?:0?[1-9]|[12][0-9]|3[01])[./-](?:0?[1-9]|1[0-2])[./-](?:20\d{2}))/i;
const HAT_LOKASYON_REGEX = /\b([A-ZÇĞİÖŞÜ]{3,}-\d{1,3})\b/;
const HANDWRITTEN_NOTE_REGEX = /(?:EL\s*YAZISI|NOT|ACIKLAMA|AÇIKLAMA)\s*[:\-]\s*(.+)$/i;

const COMPANY_SUFFIX_REGEX = /\b(MAKINA|MAKİNA|GIDA|INSAAT|İNŞAAT|SANAYI|SANAYİ|TICARET|TİCARET|LTD|A\.?S\.?|STI|ŞTİ|LOJISTIK|LOJİSTİK|OTOMOTIV|OTOMOTİV|METAL|PLASTIK|PLASTİK|TEKSTIL|TEKSTİL|ENERJI|ENERJİ|MUHENDISLIK|MÜHENDİSLİK|KOZMETIK|KOZMETİK|YAPI|TARIM|KIMYA|KİMYA|ELEKTRIK|ELEKTRİK)\b/i;

const KNOWN_PRODUCT_NOISE = new Set([
  'PARTI', 'PARTİ', 'SKT', 'TETT', 'NORMAL', 'MENU', 'MENÜ', 'OGLE', 'ÖĞLE',
  'AKSAM', 'AKŞAM', 'SABAH', 'KAHVALTI', 'GECE', 'ADET', 'MIKTAR', 'MİKTAR',
]);

/**
 * Satır listesini temizler.
 */
function splitLines(rawText = '') {
  return String(rawText)
    .replace(/\r/g, '\n')
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/**
 * Verilen metnin etiket türünü belirler: PARTI_SKT veya SEVKIYAT.
 */
export function detectLabelType(rawText = '') {
  const folded = foldTurkish(rawText).toUpperCase();
  const hasPartiSktSignals =
    PRODUCT_CODE_REGEX.test(folded) ||
    PARTI_REGEX.test(folded) ||
    SKT_REGEX.test(folded);

  const hasShipmentSignals =
    SHIPMENT_CODE_REGEX.test(folded) ||
    MENU_REGEX.test(folded) ||
    OGUN_KEYWORDS.some((kw) => new RegExp(`\\b${kw}\\b`).test(folded)) ||
    HAT_LOKASYON_REGEX.test(folded);

  if (hasPartiSktSignals && !hasShipmentSignals) return LABEL_TYPES.PARTI_SKT;
  if (hasShipmentSignals && !hasPartiSktSignals) return LABEL_TYPES.SEVKIYAT;
  if (hasShipmentSignals) return LABEL_TYPES.SEVKIYAT;
  if (hasPartiSktSignals) return LABEL_TYPES.PARTI_SKT;
  return LABEL_TYPES.BELIRSIZ;
}

/**
 * Ham OCR veya manuel girilen etiket metnini ayrıştırır.
 * Firma adı okunamıyorsa `FIRMA_BELIRSIZ` olarak işaretler; asla veriyi gizlemez.
 *
 * Desteklenen örnekler:
 * 1) Parti/SKT:
 *    "150-0030-0044\nSUZME PEYNIR 25 GR\nParti No 1\nSKT 11.11.2027\n9261224000052834"
 * 2) Sevkiyat/Müşteri:
 *    "BARDAK YOGURT\n56\nLIBAL MAKINA\nNormal Menü\nOGLE\nM00008658421\n14.12.2026\nCIGLI-4\nel yazısı ACMA"
 */
export function parseLabelText(rawText = '') {
  const lines = splitLines(rawText);
  const fullText = lines.join('\n');
  const foldedFull = foldTurkish(fullText).toUpperCase();
  const tip = detectLabelType(fullText);

  const result = {
    tip,
    firmaAdi: '',
    firmaBelirsiz: false,
    urunAdi: '',
    urunKodu: '',
    adet: '',
    partiNo: '',
    tarihSkt: '',
    barkod: '',
    menu: '',
    ogun: '',
    hatLokasyon: '',
    notlar: '',
    hamMetin: fullText,
    warnings: [],
    confidence: 0,
  };

  if (!lines.length) {
    result.firmaAdi = APP_CONFIG.UNKNOWN_COMPANY;
    result.firmaBelirsiz = true;
    result.warnings.push('OCR metni boş. Firma adı FIRMA_BELIRSIZ olarak işaretlendi.');
    return result;
  }

  // 1) Ürün kodu (örn: 150-0030-0044)
  const productCodeMatch = foldedFull.match(PRODUCT_CODE_REGEX);
  if (productCodeMatch) {
    result.urunKodu = productCodeMatch[0];
  }

  // 2) Sevkiyat kodu / barkod (M00008658421 veya 16 haneli 9261224000052834)
  const shipmentCodeMatch = foldedFull.match(SHIPMENT_CODE_REGEX);
  const longBarcodeMatch = foldedFull.match(LONG_BARCODE_REGEX);
  if (shipmentCodeMatch) {
    result.barkod = shipmentCodeMatch[0].toUpperCase();
  } else if (longBarcodeMatch) {
    result.barkod = longBarcodeMatch[0];
  }

  // 3) SKT / Tarih
  const sktMatch = fullText.match(SKT_REGEX);
  const anyDateMatch = fullText.match(DATE_REGEX);
  if (sktMatch) {
    result.tarihSkt = sktMatch[1];
  } else if (anyDateMatch) {
    result.tarihSkt = anyDateMatch[0];
  }

  // 4) Parti No
  const partiMatch = fullText.match(PARTI_REGEX);
  if (partiMatch) {
    result.partiNo = partiMatch[1].trim();
  }

  // 5) Menü
  const menuMatch = fullText.match(MENU_REGEX);
  if (menuMatch) {
    result.menu = menuMatch[1].replace(/\s+/g, ' ').trim();
  }

  // 6) Öğün
  for (const line of lines) {
    const f = foldTurkish(line).toUpperCase();
    const matchedOgun = OGUN_KEYWORDS.find((kw) => new RegExp(`^${kw}$|\\b${kw}\\b`).test(f));
    if (matchedOgun) {
      result.ogun = matchedOgun;
      break;
    }
  }

  // 7) Hat / Lokasyon (örn: CIGLI-4)
  const hatMatch = foldedFull.match(HAT_LOKASYON_REGEX);
  if (hatMatch) {
    result.hatLokasyon = hatMatch[1];
  }

  // 8) El yazısı / Not (örn: "el yazısı ACMA", "ACMA")
  const notes = [];
  const usedLineIndexes = new Set();

  lines.forEach((line, idx) => {
    const folded = foldTurkish(line).toUpperCase();

    const handwrittenLabeled = line.match(/(?:EL\s*YAZISI|YAZI|NOT|AÇIKLAMA|ACIKLAMA)\s*[:\-]?\s*(.+)$/i);
    if (handwrittenLabeled && handwrittenLabeled[1].trim()) {
      const cleanedNote = handwrittenLabeled[1].trim();
      notes.push(cleanedNote);
      usedLineIndexes.add(idx);
      return;
    }

    if (
      (result.urunKodu && folded === result.urunKodu) ||
      (result.barkod && folded === result.barkod) ||
      (result.tarihSkt && line.includes(result.tarihSkt)) ||
      (result.partiNo && PARTI_REGEX.test(line)) ||
      (result.menu && folded === foldTurkish(result.menu).toUpperCase()) ||
      (result.ogun && folded === result.ogun) ||
      (result.hatLokasyon && folded === result.hatLokasyon)
    ) {
      usedLineIndexes.add(idx);
    }
  });

  // 9) Adet / Miktar (tek başına duran 1-5 haneli sayı veya "56 ADET")
  lines.forEach((line, idx) => {
    if (result.adet !== '' || usedLineIndexes.has(idx)) return;
    const pureNumber = line.match(/^(\d{1,5})$/);
    if (pureNumber) {
      result.adet = pureNumber[1];
      usedLineIndexes.add(idx);
      return;
    }
    const adetLabeled = line.match(/(?:ADET|MIKTAR|MİKTAR|QTY)\s*[:\-]?\s*(\d{1,5})/i) || line.match(/^(\d{1,5})\s*(?:ADET|AD\.?|KUTU|KASA|PAKET)$/i);
    if (adetLabeled) {
      result.adet = adetLabeled[1];
      usedLineIndexes.add(idx);
    }
  });

  // Kalan aday satırlar (ürün adı, firma adı, kısa el yazısı not)
  const remaining = lines
    .map((text, idx) => ({ text, idx, folded: foldTurkish(text).toUpperCase() }))
    .filter((item) => !usedLineIndexes.has(item.idx));

  // 10) Firma adı tespiti
  let firmaIdx = -1;

  // Önce açık etiketli "FİRMA: ..." / "MÜŞTERİ: ..."
  for (const item of remaining) {
    const labeled = item.text.match(/(?:FIRMA|FİRMA|MUSTERI|MÜŞTERİ|ALICI)\s*[:\-]\s*(.+)/i);
    if (labeled && labeled[1].trim()) {
      result.firmaAdi = normalizeFirmaAdi(labeled[1]);
      firmaIdx = item.idx;
      break;
    }
  }

  // Firma soneki içeren satır (örn: "LIBAL MAKINA")
  if (!result.firmaAdi) {
    const suffixMatch = remaining.find((item) => COMPANY_SUFFIX_REGEX.test(item.folded));
    if (suffixMatch) {
      result.firmaAdi = normalizeFirmaAdi(suffixMatch.text);
      firmaIdx = suffixMatch.idx;
    }
  }

  // Sevkiyat etiketinde ürün adı ve adetten sonra kalan 2+ kelimelik büyük harf satır
  if (!result.firmaAdi && tip === LABEL_TYPES.SEVKIYAT && remaining.length >= 2) {
    const candidate = remaining.find(
      (item, i) =>
        i > 0 &&
        item.text.length >= 5 &&
        item.text.split(/\s+/).length >= 2 &&
        !/\b(GR|KG|ML|LT)\b/i.test(item.folded)
    );
    if (candidate) {
      result.firmaAdi = normalizeFirmaAdi(candidate.text);
      firmaIdx = candidate.idx;
    }
  }

  if (firmaIdx !== -1) {
    usedLineIndexes.add(firmaIdx);
  }

  // 11) Ürün adı tespiti (henüz kullanılmamış ilk anlamlı satır)
  const afterFirma = lines
    .map((text, idx) => ({ text, idx, folded: foldTurkish(text).toUpperCase() }))
    .filter((item) => !usedLineIndexes.has(item.idx));

  if (afterFirma.length > 0) {
    const productItem = afterFirma.find((item) => {
      if (item.text.length < 3) return false;
      if (KNOWN_PRODUCT_NOISE.has(item.folded)) return false;
      return true;
    }) || afterFirma[0];

    result.urunAdi = productItem.text.trim();
    usedLineIndexes.add(productItem.idx);
  }

  // 12) Artık kalan kısa satırları notlara ekle (örn. etiket üstüne yazılmış "ACMA")
  lines.forEach((line, idx) => {
    if (usedLineIndexes.has(idx)) return;
    const f = foldTurkish(line).toUpperCase();
    if (f && f.length >= 2 && f.length <= 40 && !KNOWN_PRODUCT_NOISE.has(f)) {
      notes.push(line.trim());
    }
  });

  if (notes.length) {
    result.notlar = Array.from(new Set(notes)).join('; ');
  }

  // Firma adı boş ise FIRMA_BELIRSIZ
  if (!result.firmaAdi || result.firmaAdi === APP_CONFIG.UNKNOWN_COMPANY) {
    result.firmaAdi = APP_CONFIG.UNKNOWN_COMPANY;
    result.firmaBelirsiz = true;
    result.warnings.push(
      tip === LABEL_TYPES.PARTI_SKT
        ? 'Parti/SKT etiketinde firma adı bulunamadı; FIRMA_BELIRSIZ olarak işaretlendi. Onaylamadan önce elle düzenleyebilirsiniz.'
        : 'Firma adı okunamadı; FIRMA_BELIRSIZ olarak işaretlendi.'
    );
  }

  if (!result.urunAdi) {
    result.warnings.push('Ürün adı tespit edilemedi; lütfen kontrol edin.');
  }

  // Güven skoru hesapla
  const hits = [
    result.urunAdi,
    result.urunKodu,
    result.adet,
    result.partiNo,
    result.tarihSkt,
    result.barkod,
    result.menu,
    result.ogun,
    result.hatLokasyon,
    !result.firmaBelirsiz ? result.firmaAdi : '',
  ].filter(Boolean).length;
  result.confidence = Math.min(100, Math.round((hits / 5) * 100));

  return result;
}

/**
 * Tarayıcıda yerleşik BarcodeDetector API varsa (Android Chrome/WebView) yerel barkod okur.
 * İnternet bağlantısı gerekmez.
 */
export async function detectLocalBarcode(imageSource) {
  if (typeof window === 'undefined' || !('BarcodeDetector' in window)) {
    return null;
  }
  try {
    const detector = new window.BarcodeDetector({
      formats: ['code_128', 'ean_13', 'ean_8', 'qr_code', 'code_39', 'itf'],
    });
    const barcodes = await detector.detect(imageSource);
    if (barcodes && barcodes.length > 0) {
      return barcodes[0].rawValue || null;
    }
  } catch {
    // Sessizce geç; cihaz desteklemiyor olabilir
  }
  return null;
}

/**
 * Opsiyonel olarak cihazda yüklü Tesseract.js varsa yerel worker ile OCR dener.
 * Yoksa buluta bağlanmadan hızlıca boş döner ve kullanıcıya yerel metin/düzenleme ekranı sunulur.
 */
export async function runLocalOcrIfAvailable(imageBlob) {
  if (typeof window !== 'undefined' && window.Tesseract && typeof window.Tesseract.recognize === 'function') {
    try {
      const res = await window.Tesseract.recognize(imageBlob, 'tur+eng');
      return res?.data?.text || '';
    } catch {
      return '';
    }
  }
  return '';
}
