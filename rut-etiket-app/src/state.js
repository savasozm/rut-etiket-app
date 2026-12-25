import { APP_CONFIG } from './config.js';

/**
 * Türkçe karakterleri sadeleştirerek karşılaştırma / dosya yolu için normalize eder.
 */
export function foldTurkish(input = '') {
  return String(input)
    .replace(/İ/g, 'I')
    .replace(/I/g, 'I')
    .replace(/ı/g, 'i')
    .replace(/Ğ/g, 'G')
    .replace(/ğ/g, 'g')
    .replace(/Ü/g, 'U')
    .replace(/ü/g, 'u')
    .replace(/Ş/g, 'S')
    .replace(/ş/g, 's')
    .replace(/Ö/g, 'O')
    .replace(/ö/g, 'o')
    .replace(/Ç/g, 'C')
    .replace(/ç/g, 'c');
}

/**
 * Firma adını gruplama için normalize eder (örn: "  libal  makina " -> "LIBAL MAKINA").
 * Boş ise FIRMA_BELIRSIZ döner.
 */
export function normalizeFirmaAdi(raw) {
  const cleaned = foldTurkish(String(raw ?? ''))
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^a-zA-Z0-9\s\-&().]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

  return cleaned || APP_CONFIG.UNKNOWN_COMPANY;
}

/**
 * Rut adını normalize eder (örn: "çiğli 4" / "cigli-4" -> "CIGLI-4").
 */
export function normalizeRutAdi(raw) {
  const cleaned = foldTurkish(String(raw ?? ''))
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^a-zA-Z0-9\s\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .replace(/^([A-Z]{2,})\s+(\d{1,3})$/, '$1-$2');

  return cleaned || '';
}

/**
 * ZIP/klasör yolu için güvenli firma/rut segmenti üretir.
 */
export function toSafePathSegment(raw, fallback = APP_CONFIG.UNKNOWN_COMPANY) {
  const normalized = foldTurkish(String(raw ?? ''))
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return normalized || fallback;
}

/**
 * Excel çalışma sayfası adı için güvenli ve en fazla 31 karakterlik isim üretir.
 */
export function toSafeSheetName(raw, usedNames = new Set()) {
  let base = String(raw ?? '')
    .replace(/[\[\]:*?/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) base = APP_CONFIG.UNKNOWN_COMPANY;
  base = base.slice(0, 31).trim();

  let candidate = base;
  let counter = 2;
  while (usedNames.has(candidate.toUpperCase())) {
    const suffix = `_${counter}`;
    candidate = base.slice(0, Math.max(1, 31 - suffix.length)) + suffix;
    counter += 1;
  }
  usedNames.add(candidate.toUpperCase());
  return candidate;
}

/**
 * Benzersiz ve sıralanabilir kayıt kimliği (örn: K20261225_045812_A1B2)
 */
export function generateRecordId(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `K${y}${m}${d}_${hh}${mm}${ss}_${rand}`;
}

/**
 * Rut ID üretir.
 */
export function generateRouteId(routeName = '') {
  const safe = toSafePathSegment(routeName, 'RUT');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `R_${safe}_${rand}`;
}

/**
 * Tarih/saat formatı: YYYY-MM-DD_HHmm (rapor dosya adı için)
 */
export function formatFileTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}`;
}

/**
 * Ekranda gösterilecek TR tarih/saat formatı.
 */
export function formatDisplayDateTime(isoOrDate) {
  if (!isoOrDate) return '-';
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return String(isoOrDate);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Bir kaydı temiz, odaklanmış şemaya dönüştürür.
 * 4 Ana Alan: urunAdi, firmaAdi, rutKodu, adet
 */
export function normalizeRecord(input = {}) {
  const firmaAdi = normalizeFirmaAdi(input.firmaAdi);
  const firmaKlasor = toSafePathSegment(firmaAdi, APP_CONFIG.UNKNOWN_COMPANY);
  const rutKodu = normalizeRutAdi(input.rutKodu || input.hatLokasyon || '');
  const id = input.id || generateRecordId();
  const parsedAdet =
    input.adet === '' || input.adet === null || input.adet === undefined
      ? null
      : Number(String(input.adet).replace(',', '.'));

  return {
    id,
    routeId: input.routeId || '',
    rutKodu,
    firmaAdi,
    firmaKlasor,
    firmaBelirsiz: firmaAdi === APP_CONFIG.UNKNOWN_COMPANY,
    urunAdi: foldTurkish(String(input.urunAdi ?? '')).trim().toUpperCase(),
    adet: Number.isFinite(parsedAdet) ? parsedAdet : null,
    // İkincil detaylar (opsiyonel / arka planda)
    tarih: String(input.tarih || input.tarihSkt || '').trim(),
    barkod: String(input.barkod ?? '').trim(),
    menu: String(input.menu ?? '').trim(),
    ogun: String(input.ogun ?? '').trim(),
    notlar: String(input.notlar ?? '').trim(),
    hamMetin: String(input.hamMetin ?? '').trim(),
    etiketFotoId: input.etiketFotoId || null,
    etiketFotoDosya: input.etiketFotoId ? `${id}_etiket.jpg` : '',
    urunFotoIds: Array.isArray(input.urunFotoIds) ? [...input.urunFotoIds] : [],
    urunFotoDosyalari: Array.isArray(input.urunFotoIds)
      ? input.urunFotoIds.map((_, idx) => `${id}_urun_${idx + 1}.jpg`)
      : [],
    sadeceEtiket: Boolean(input.sadeceEtiket),
    onaylandi: input.onaylandi !== false,
    createdAt: input.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Aktif rut içindeki kayıtları normalize edilmiş `firmaAdi` bazında gruplar.
 */
export function groupRecordsByCompany(records = []) {
  const map = new Map();

  for (const raw of records) {
    const rec = normalizeRecord(raw);
    const key = rec.firmaAdi;
    if (!map.has(key)) {
      map.set(key, {
        firmaAdi: key,
        firmaKlasor: rec.firmaKlasor,
        firmaBelirsiz: key === APP_CONFIG.UNKNOWN_COMPANY,
        kayitSayisi: 0,
        toplamAdet: 0,
        etiketFotoSayisi: 0,
        urunFotoSayisi: 0,
        eksikUrunFotoSayisi: 0,
        sadeceEtiketSayisi: 0,
        kayitlar: [],
      });
    }

    const group = map.get(key);
    group.kayitlar.push(rec);
    group.kayitSayisi += 1;
    if (typeof rec.adet === 'number' && Number.isFinite(rec.adet)) {
      group.toplamAdet += rec.adet;
    }
    if (rec.etiketFotoId) group.etiketFotoSayisi += 1;
    group.urunFotoSayisi += rec.urunFotoIds.length;
    if (rec.urunFotoIds.length === 0) {
      group.eksikUrunFotoSayisi += 1;
      if (rec.sadeceEtiket) group.sadeceEtiketSayisi += 1;
    }
  }

  // FIRMA_BELIRSIZ en üstte uyarı olarak görünsün, diğerleri alfabetik sıralı
  return Array.from(map.values()).sort((a, b) => {
    if (a.firmaBelirsiz && !b.firmaBelirsiz) return -1;
    if (!a.firmaBelirsiz && b.firmaBelirsiz) return 1;
    return a.firmaAdi.localeCompare(b.firmaAdi, 'tr');
  });
}

/**
 * Rut genel özet istatistiklerini hesaplar.
 */
export function computeRouteSummary(records = []) {
  const groups = groupRecordsByCompany(records);
  return {
    firmaSayisi: groups.length,
    kayitSayisi: records.length,
    toplamAdet: groups.reduce((s, g) => s + g.toplamAdet, 0),
    etiketFotoSayisi: groups.reduce((s, g) => s + g.etiketFotoSayisi, 0),
    urunFotoSayisi: groups.reduce((s, g) => s + g.urunFotoSayisi, 0),
    eksikUrunFotoSayisi: groups.reduce((s, g) => s + g.eksikUrunFotoSayisi, 0),
    belirsizFirmaKayitSayisi: groups
      .filter((g) => g.firmaBelirsiz)
      .reduce((s, g) => s + g.kayitSayisi, 0),
    gruplar: groups,
  };
}
