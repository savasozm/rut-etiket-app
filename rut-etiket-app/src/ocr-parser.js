import { APP_CONFIG } from './config.js';
import { foldTurkish, normalizeFirmaAdi, normalizeRutAdi } from './state.js';

const OGUN_KEYWORDS = ['KAHVALTI', 'SABAH', 'OGLE', 'AKSAM', 'GECE', 'ARA OGUN', 'SAHUR', 'IFTAR'];
const MENU_REGEX = /\b(NORMAL\s+MENU|DIABET\s+MENU|DIYET\s+MENU|VEJETARYEN\s+MENU|REJIM\s+MENU|OZEL\s+MENU|[A-ZÇĞİÖŞÜ]+\s+MEN[UÜ])\b/i;
const DATE_REGEX = /\b(0?[1-9]|[12][0-9]|3[01])[./-](0?[1-9]|1[0-2])[./-](20\d{2})\b/;
const SHIPMENT_CODE_REGEX = /\bM\d{8,14}\b/i;
const LONG_BARCODE_REGEX = /\b\d{12,20}\b/;
const RUT_CODE_REGEX = /\b([A-Z]{3,})\s*[-]\s*(\d{1,3})\b/;
const RUT_AFTER_SEQ_REGEX = /\(\s*\d{1,3}\s*\)\s*([A-Z]{3,}\s*[-\s]?\s*\d{1,3})\b/;
const PAREN_COUNT_REGEX = /\(\s*(\d{1,5})\s*\)/;
const LEADING_COUNT_PAIR_REGEX = /^\s*(\d{1,5})\s+\d{2,4}\s+\d{3,5}\s*$/;

const COMPANY_SUFFIX_REGEX = /\b(MAKINA|MAKİNA|GIDA|INSAAT|İNŞAAT|SANAYI|SANAYİ|TICARET|TİCARET|LTD|A\.?S\.?|STI|ŞTİ|LOJISTIK|LOJİSTİK|OTOMOTIV|OTOMOTİV|METAL|PLASTIK|PLASTİK|TEKSTIL|TEKSTİL|ENERJI|ENERJİ|MUHENDISLIK|MÜHENDİSLİK|KOZMETIK|KOZMETİK|YAPI|TARIM|KIMYA|KİMYA|ELEKTRIK|ELEKTRİK|HASTANE|FABRIKA|FABRİKA|OKUL|YURT|OTEL|HOLDING|GROUP|GRUP|MERKEZ|SUBE|ŞUBE|ISLETMESI|İŞLETMESİ|BELEDIYE|BELEDİYE)\b/i;

const NOISE_WORDS = new Set([
  'NORMAL', 'MENU', 'MENÜ', 'OGLE', 'ÖĞLE', 'AKSAM', 'AKŞAM', 'SABAH',
  'KAHVALTI', 'GECE', 'ADET', 'MIKTAR', 'MİKTAR', 'RUT', 'TARIH', 'TARİH',
]);

function splitLines(rawText = '') {
  return String(rawText)
    .replace(/\r/g, '\n')
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/**
 * GERÇEK ETİKET FORMATINA GÖRE AKILLI AYRIŞTIRICI.
 *
 * Örnek gerçek etiket:
 *   BARDAK YOGURT ( 56 )0
 *   LIBAL MAKINA
 *   Normal Menü OGLE
 *   M00008658421
 *   56 150 8400
 *   14.12.2026 (14) CIGLI-4
 *
 * Çıkarılan 4 Ana Bilgi:
 *   1. urunAdi  -> BARDAK YOGURT
 *   2. firmaAdi -> LIBAL MAKINA (boşsa FIRMA_BELIRSIZ)
 *   3. rutKodu  -> CIGLI-4
 *   4. adet     -> 56
 */
export function parseLabelText(rawText = '') {
  const lines = splitLines(rawText);
  const fullText = lines.join('\n');
  const foldedFull = foldTurkish(fullText).toUpperCase();

  const result = {
    urunAdi: '',
    firmaAdi: '',
    firmaBelirsiz: false,
    rutKodu: '',
    adet: '',
    tarih: '',
    barkod: '',
    menu: '',
    ogun: '',
    notlar: '',
    hamMetin: fullText,
    warnings: [],
    confidence: 0,
  };

  if (!lines.length) {
    result.firmaAdi = APP_CONFIG.UNKNOWN_COMPANY;
    result.firmaBelirsiz = true;
    result.warnings.push('Etiket metni boş. Bilgileri elle girebilirsiniz.');
    return result;
  }

  // 1) RUT KODU (örn: "(14) CIGLI-4" veya "CIGLI-4" veya OCR'da "CIGL1-4")
  // Önce tarih satırındaki "(14) CIGLI-4" kalıbını ara
  const normalizedOcrRutText = foldedFull
    .replace(/\b([A-Z]{3,})1(\s*-\s*\d)/g, '$1I$2') // CIGL1-4 -> CIGLI-4
    .replace(/\b([A-Z]{3,})0(\s*-\s*\d)/g, '$1O$2');

  const afterSeqMatch = normalizedOcrRutText.match(RUT_AFTER_SEQ_REGEX);
  const directRutMatch = normalizedOcrRutText.match(RUT_CODE_REGEX);
  if (afterSeqMatch) {
    result.rutKodu = normalizeRutAdi(afterSeqMatch[1]);
  } else if (directRutMatch) {
    result.rutKodu = normalizeRutAdi(`${directRutMatch[1]}-${directRutMatch[2]}`);
  } else {
    // "RUT: CIGLI-4" veya "RUT CIGLI 4"
    const labeledRut = fullText.match(/(?:RUT|HAT|BOLGE|BÖLGE)\s*[:\-]?\s*([A-ZÇĞİÖŞÜa-zçğıöşü0-9\-\s]{2,24})/i);
    if (labeledRut) {
      result.rutKodu = normalizeRutAdi(labeledRut[1]);
    }
  }

  // 2) TARİH (14.12.2026)
  const dateMatch = fullText.match(DATE_REGEX);
  if (dateMatch) {
    result.tarih = dateMatch[0];
  }

  // 3) BARKOD / SEVKİYAT NO (M00008658421 veya 12-20 haneli sayı)
  const shipMatch = foldedFull.match(SHIPMENT_CODE_REGEX);
  const longBarcode = foldedFull.match(LONG_BARCODE_REGEX);
  if (shipMatch) {
    result.barkod = shipMatch[0].toUpperCase();
  } else if (longBarcode) {
    result.barkod = longBarcode[0];
  }

  // 4) MENÜ & ÖĞÜN
  const menuMatch = fullText.match(MENU_REGEX);
  if (menuMatch) {
    result.menu = menuMatch[1].replace(/\s+/g, ' ').trim();
  }
  for (const kw of OGUN_KEYWORDS) {
    if (new RegExp(`\\b${kw}\\b`).test(foldedFull)) {
      result.ogun = kw;
      break;
    }
  }

  // 5) SAYI / ADET ÇIKARMA (Çok dikkatli: (14) sıra no, 150 8400 referans kodu, tarih ve barkod ile KARIŞMAZ!)
  // Öncelik A: Satır 1'deki "BARDAK YOGURT ( 56 )0" veya "( 56 )" (ancak tarih/rut satırındaki (14) değil!)
  for (const line of lines) {
    const f = foldTurkish(line).toUpperCase();
    // Tarih veya rut satırındaki (14) sıra numarasını atla
    if (DATE_REGEX.test(f) || (result.rutKodu && f.includes(result.rutKodu))) {
      continue;
    }
    const paren = f.match(PAREN_COUNT_REGEX);
    if (paren) {
      result.adet = paren[1];
      break;
    }
  }

  // Öncelik B: Alt satırdaki "56 150 8400" kalıbının ilk sayısı (56)
  if (!result.adet) {
    for (const line of lines) {
      const pair = line.match(LEADING_COUNT_PAIR_REGEX);
      if (pair) {
        result.adet = pair[1];
        break;
      }
    }
  }

  // Öncelik C: Tek başına duran sayı satırı ("56") veya "56 ADET"
  if (!result.adet) {
    for (const line of lines) {
      const pure = line.match(/^(\d{1,5})$/);
      if (pure) {
        result.adet = pure[1];
        break;
      }
      const labeled = line.match(/(?:ADET|SAYI|MIKTAR|MİKTAR|QTY)\s*[:\-]?\s*(\d{1,5})/i) ||
        line.match(/^(\d{1,5})\s*(?:ADET|AD\.?|KUTU|KASA|PKT|PAKET)$/i);
      if (labeled) {
        result.adet = labeled[1];
        break;
      }
    }
  }

  // 6) KULLANILAN SATIRLARI İŞARETLE (Ürün & Firma tespiti için)
  const usedIdx = new Set();
  const notes = [];

  lines.forEach((line, idx) => {
    const f = foldTurkish(line).toUpperCase();

    // El yazısı / not satırı
    const noteMatch = line.match(/(?:EL\s*YAZISI|YAZI|NOT|AÇIKLAMA|ACIKLAMA)\s*[:\-]?\s*(.+)$/i);
    if (noteMatch && noteMatch[1].trim()) {
      notes.push(noteMatch[1].trim());
      usedIdx.add(idx);
      return;
    }

    // Sadece sayı / barkod / tarih+rut / menü+öğün satırlarını işaretle
    if (
      (result.barkod && f === result.barkod) ||
      (result.tarih && f.includes(result.tarih)) ||
      (result.rutKodu && f.includes(result.rutKodu) && !COMPANY_SUFFIX_REGEX.test(f)) ||
      LEADING_COUNT_PAIR_REGEX.test(line) ||
      /^\d{1,5}$/.test(line) ||
      ((result.menu || result.ogun) &&
        f
          .replace(MENU_REGEX, '')
          .replace(new RegExp(`\\b(${OGUN_KEYWORDS.join('|')})\\b`, 'g'), '')
          .replace(/[^A-Z0-9]/g, '') === '')
    ) {
      usedIdx.add(idx);
    }
  });

  // 7) ÜRÜN ADI VE FİRMA ADI TESPİTİ
  // Kural: "BARDAK YOGURT ( 56 )0" satırından parantez ve sonrasını temizleyince ürün adı kalır!
  const remaining = lines
    .map((text, idx) => {
      // Ürün satırının yanındaki "( 56 )0" gibi sayıyı temizle
      const cleanLine = text
        .replace(/\(\s*\d{1,5}\s*\)\s*\d*$/g, '')
        .replace(/\(\s*\d{1,5}\s*\)/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      return {
        idx,
        raw: text,
        clean: cleanLine,
        folded: foldTurkish(cleanLine).toUpperCase(),
      };
    })
    .filter((item) => !usedIdx.has(item.idx) && item.clean.length >= 2);

  // Önce açık etiketli firma varsa yakala
  let firmaIdx = -1;
  for (const item of remaining) {
    const labeled = item.raw.match(/(?:FIRMA|FİRMA|MUSTERI|MÜŞTERİ|ALICI|KIME|KİME)\s*[:\-]\s*(.+)/i);
    if (labeled && labeled[1].trim()) {
      result.firmaAdi = normalizeFirmaAdi(labeled[1]);
      firmaIdx = item.idx;
      break;
    }
  }

  // Firma soneki (MAKINA, GIDA, LTD, SANAYI vb.) içeren satır -> kesin FİRMA!
  if (!result.firmaAdi) {
    const suffixHit = remaining.find((item) => COMPANY_SUFFIX_REGEX.test(item.folded));
    if (suffixHit) {
      result.firmaAdi = normalizeFirmaAdi(suffixHit.clean);
      firmaIdx = suffixHit.idx;
    }
  }

  // İlk satır genelde ÜRÜN ADI ("BARDAK YOGURT ( 56 )0"), ikinci kalan satır FİRMA ("LIBAL MAKINA")
  const firstProduct = remaining.find((item) => item.idx !== firmaIdx && !NOISE_WORDS.has(item.folded));
  if (firstProduct) {
    result.urunAdi = firstProduct.folded;
    usedIdx.add(firstProduct.idx);
  }

  if (!result.firmaAdi) {
    const secondCandidate = remaining.find(
      (item) =>
        item.idx !== firstProduct?.idx &&
        item.clean.length >= 3 &&
        !NOISE_WORDS.has(item.folded)
    );
    if (secondCandidate) {
      result.firmaAdi = normalizeFirmaAdi(secondCandidate.clean);
      firmaIdx = secondCandidate.idx;
    }
  }

  if (firmaIdx !== -1) usedIdx.add(firmaIdx);

  // Artık kalan kısa satırları notlara ekle (örn: "ACMA")
  lines.forEach((line, idx) => {
    if (usedIdx.has(idx)) return;
    const f = foldTurkish(line).toUpperCase();
    if (f && f.length >= 2 && f.length <= 35 && !NOISE_WORDS.has(f)) {
      notes.push(line.trim());
    }
  });
  if (notes.length) {
    result.notlar = Array.from(new Set(notes)).join('; ');
  }

  // Firma boş kaldıysa FIRMA_BELIRSIZ
  if (!result.firmaAdi || result.firmaAdi === APP_CONFIG.UNKNOWN_COMPANY) {
    result.firmaAdi = APP_CONFIG.UNKNOWN_COMPANY;
    result.firmaBelirsiz = true;
    result.warnings.push('Firma adı okunamadı; FIRMA_BELIRSIZ olarak işaretlendi. Elle düzeltebilirsiniz.');
  }
  if (!result.rutKodu) {
    result.warnings.push('Rut kodu etiketten okunamadı; aktif rut kullanılacak.');
  }
  if (!result.adet) {
    result.warnings.push('Adet/sayı okunamadı; lütfen kontrol edin.');
  }

  const hits = [result.urunAdi, !result.firmaBelirsiz, result.rutKodu, result.adet].filter(Boolean).length;
  result.confidence = Math.round((hits / 4) * 100);

  return result;
}

/**
 * Termal / sarı zeminli etiket fotoğrafını OCR öncesi yüksek kontrastlı S/B hale getirir.
 * Böylece telefon kamerası çekimlerinde okuma başarısı ciddi oranda artar.
 */
export async function preprocessLabelImageForOcr(fileOrBlob) {
  if (typeof document === 'undefined' || !fileOrBlob) return fileOrBlob;
  try {
    const url = URL.createObjectURL(fileOrBlob);
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    URL.revokeObjectURL(url);

    // En az 1200px genişliğe ölçekle (küçük yazıları netleştirmek için)
    const targetW = Math.min(1800, Math.max(1000, img.naturalWidth || img.width));
    const scale = targetW / (img.naturalWidth || img.width || 1);
    const targetH = Math.round((img.naturalHeight || img.height) * scale);

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const imgData = ctx.getImageData(0, 0, targetW, targetH);
    const d = imgData.data;

    // Ortalama parlaklık hesapla ve adaptif eşik + kontrast uygula
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      sum += lum;
    }
    const avg = sum / (d.length / 4);
    const threshold = Math.max(95, Math.min(185, avg * 0.82));

    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      // Yumuşak yüksek kontrast (tam keskin eşik yerine okunaklı gri geçiş)
      const boosted = lum < threshold ? Math.max(0, (lum - threshold) * 2.4 + 40) : Math.min(255, (lum - threshold) * 2.2 + 215);
      d[i] = d[i + 1] = d[i + 2] = boosted;
    }
    ctx.putImageData(imgData, 0, 0);

    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b || fileOrBlob), 'image/png'));
  } catch {
    return fileOrBlob;
  }
}

/**
 * Yerleşik BarcodeDetector API (Android Chrome / WebView) ile barkodu yerel okur.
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
    // Sessiz geç
  }
  return null;
}

let tesseractLoadPromise = null;
let cachedWorker = null;

/**
 * Yerel (vendor/ocr/tesseract.min.js) veya önbellekli Tesseract OCR motorunu yükler.
 * APK içine bundle edilmişse 100% internetsiz çalışır.
 */
async function ensureTesseractLoaded() {
  if (typeof window === 'undefined') return null;
  if (window.Tesseract) return window.Tesseract;
  if (tesseractLoadPromise) return tesseractLoadPromise;

  tesseractLoadPromise = new Promise((resolve) => {
    const tryLoad = (src, onFail) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve(window.Tesseract || null);
      s.onerror = onFail;
      document.head.appendChild(s);
    };

    // Önce yerel paket (APK / offline bundle), yoksa ilk kullanımda CDN (SW cache'ler)
    tryLoad('./vendor/ocr/tesseract.min.js', () => {
      if (navigator.onLine) {
        tryLoad('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js', () => resolve(null));
      } else {
        resolve(null);
      }
    });
  });

  return tesseractLoadPromise;
}

/**
 * Fotoğraftan gerçek OCR metni çıkarır (ön-işleme + Tesseract worker).
 */
export async function runLocalOcrIfAvailable(imageBlob, onStatus = () => {}) {
  const Tesseract = await ensureTesseractLoaded();
  if (!Tesseract) return '';

  try {
    onStatus('Görüntü netleştiriliyor...');
    const processed = await preprocessLabelImageForOcr(imageBlob);

    if (!cachedWorker && typeof Tesseract.createWorker === 'function') {
      onStatus('Offline OCR motoru hazırlanıyor...');
      // Yerel vendor dosyaları varsa onları kullan
      const hasLocalVendor = await fetch('./vendor/ocr/worker.min.js', { method: 'HEAD' })
        .then((r) => r.ok)
        .catch(() => false);

      if (hasLocalVendor) {
        cachedWorker = await Tesseract.createWorker(['tur', 'eng'], 1, {
          workerPath: './vendor/ocr/worker.min.js',
          corePath: './vendor/ocr/tesseract-core-simd.wasm.js',
          langPath: './vendor/ocr/lang',
        });
      } else {
        cachedWorker = await Tesseract.createWorker(['tur', 'eng']);
      }
    }

    onStatus('Etiket yazısı okunuyor...');
    if (cachedWorker) {
      const res = await cachedWorker.recognize(processed);
      return res?.data?.text || '';
    }
    if (typeof Tesseract.recognize === 'function') {
      const res = await Tesseract.recognize(processed, 'tur+eng');
      return res?.data?.text || '';
    }
  } catch {
    // Sessiz fallback
  }
  return '';
}
