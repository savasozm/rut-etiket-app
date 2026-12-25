import { APP_CONFIG } from './config.js';
import { localDB } from './local-db.js';
import { computeRouteSummary, formatDisplayDateTime } from './state.js';

export function buildWhatsAppSummaryMessage({ route, records = [], zipFileName = '', now = new Date() }) {
  const summary = computeRouteSummary(records);
  const lines = [
    `*RUT RAPORU: ${route?.name || '-'}*`,
    `Tarih: ${formatDisplayDateTime(now)}`,
    `Paket: ${zipFileName || '-'}`,
    `Firma: ${summary.firmaSayisi} | Kayıt: ${summary.kayitSayisi} | Toplam Adet: ${summary.toplamAdet}`,
    '',
    '*Firma Bazlı Dağılım:*',
  ];

  for (const g of summary.gruplar) {
    const eksikText = g.eksikUrunFotoSayisi > 0 ? ` (Foto eksik: ${g.eksikUrunFotoSayisi})` : '';
    const flag = g.firmaBelirsiz ? ' ⚠️' : '';
    lines.push(`• ${g.firmaAdi}${flag}: ${g.kayitSayisi} kayıt / ${g.toplamAdet} adet${eksikText}`);
  }

  if (summary.eksikUrunFotoSayisi > 0) {
    lines.push('');
    lines.push(`⚠️ Eksik ürün fotoğraflı / sadece etiket: ${summary.eksikUrunFotoSayisi}`);
  }
  if (summary.belirsizFirmaKayitSayisi > 0) {
    lines.push(`⚠️ FIRMA_BELIRSIZ kayıt: ${summary.belirsizFirmaKayitSayisi}`);
  }

  lines.push('');
  lines.push('Not: Kayıtlar cihazda güvenli olarak saklanmaktadır.');
  return lines.join('\n');
}

export async function shareRoutePackage({ route, records, exportPackage }) {
  const now = new Date();
  const message = buildWhatsAppSummaryMessage({
    route,
    records,
    zipFileName: exportPackage.zipFileName,
    now,
  });
  const summary = computeRouteSummary(records);
  const zipFile = new File([exportPackage.zipBlob], exportPackage.zipFileName, {
    type: 'application/zip',
  });

  let shareMethod = 'download_whatsapp';
  let shared = false;

  const capShare = window?.Capacitor?.Plugins?.Share;
  const capFs = window?.Capacitor?.Plugins?.Filesystem;
  if (capShare && capFs) {
    try {
      const base64 = await blobToBase64(exportPackage.zipBlob);
      const written = await capFs.writeFile({
        path: exportPackage.zipFileName,
        data: base64,
        directory: 'CACHE',
      });
      await capShare.share({
        title: `Rut Raporu - ${route.name}`,
        text: message,
        files: [written.uri],
        dialogTitle: 'ZIP Paketini WhatsApp ile Paylaş',
      });
      shareMethod = 'capacitor_share';
      shared = true;
    } catch {
      // Fallback Web Share
    }
  }

  if (!shared && typeof navigator !== 'undefined' && navigator.share) {
    try {
      const canShareFiles =
        typeof navigator.canShare === 'function'
          ? navigator.canShare({ files: [zipFile] })
          : false;

      if (canShareFiles) {
        await navigator.share({
          title: `Rut Raporu - ${route.name}`,
          text: message,
          files: [zipFile],
        });
        shareMethod = 'web_share_files';
        shared = true;
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        return {
          ok: false,
          cancelled: true,
          message: 'Paylaşım iptal edildi. Kayıtlarınız yerel hafızada güvenle duruyor.',
          summaryMessage: message,
        };
      }
    }
  }

  if (!shared) {
    triggerBlobDownload(exportPackage.zipBlob, exportPackage.zipFileName);
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(message);
    } catch {
      // Pano izni yoksa geç
    }
  }

  const dispatch = await localDB.recordDispatch({
    routeId: route.id,
    routeName: route.name,
    zipFileName: exportPackage.zipFileName,
    xlsxFileName: exportPackage.xlsxFileName,
    firmaSayisi: summary.firmaSayisi,
    kayitSayisi: summary.kayitSayisi,
    toplamAdet: summary.toplamAdet,
    eksikUrunFotoSayisi: summary.eksikUrunFotoSayisi,
    sentAt: now.toISOString(),
    shareMethod,
  });

  return {
    ok: true,
    shared,
    shareMethod,
    dispatch,
    waUrl: `https://wa.me/?text=${encodeURIComponent(message)}`,
    summaryMessage: message,
    message: shared
      ? `ZIP paketi paylaşıldı ve "Gönderildi (${formatDisplayDateTime(dispatch.sentAt)})" olarak kaydedildi. Veriler cihazda korundu.`
      : `ZIP indirildi (${exportPackage.zipFileName}). Özet mesajı kopyalandı — WhatsApp'tan gönderip dosyayı ekleyebilirsiniz.`,
  };
}

export function triggerBlobDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

export function validateResetConfirmation({ scope, routeName, checkAccepted, typedConfirmation }) {
  if (!checkAccepted) {
    return { ok: false, error: 'Devam etmek için önce veri silme onay kutusunu işaretlemelisiniz.' };
  }

  const expected =
    scope === 'all'
      ? APP_CONFIG.RESET_CONFIRM_WORD
      : String(routeName || '').trim().toUpperCase();
  const actual = String(typedConfirmation || '').trim().toUpperCase();

  if (!actual || (actual !== expected && actual !== APP_CONFIG.RESET_CONFIRM_WORD)) {
    return {
      ok: false,
      error:
        scope === 'all'
          ? `Doğrulama için "${APP_CONFIG.RESET_CONFIRM_WORD}" yazmalısınız.`
          : `Doğrulama için "${expected}" veya "${APP_CONFIG.RESET_CONFIRM_WORD}" yazmalısınız.`,
    };
  }
  return { ok: true, expected };
}

export async function executeGuardedReset({ scope, routeId, routeName, checkAccepted, typedConfirmation }) {
  const check = validateResetConfirmation({ scope, routeName, checkAccepted, typedConfirmation });
  if (!check.ok) return check;

  if (scope === 'all') {
    const res = await localDB.resetAllData();
    return {
      ok: true,
      message: `Tüm rutların kayıtları ve fotoğrafları yerel hafızadan sıfırlandı (${res.clearedRoutes} rut temizlendi).`,
    };
  }

  const res = await localDB.resetRouteData(routeId);
  return {
    ok: true,
    message: `"${routeName}" rutu sıfırlandı: ${res.deletedRecords} kayıt, ${res.deletedPhotos} fotoğraf silindi.`,
  };
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
