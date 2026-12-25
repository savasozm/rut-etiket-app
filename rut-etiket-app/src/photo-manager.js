import { APP_CONFIG } from './config.js';
import { localDB } from './local-db.js';
import { toSafePathSegment } from './state.js';

/**
 * Yerel fotoğraf ve dizin yöneticisi.
 * - Varsayılan olarak uygulama içi IndexedDB / Capacitor Directory.Data kullanır.
 * - SAF (File System Access API) klasörü seçilebilir.
 * - Ayarlarda opsiyonel özel/root yolu tanımlanırsa erişim denenir; yoksa hata vermeden
 *   sessizce normal uygulama içi yerel dizine devam edilir.
 */
class PhotoManager {
  constructor() {
    this.safDirectoryHandle = null;
  }

  getActiveStorageStatus(settings = {}) {
    const hasCapacitorFs = Boolean(window?.Capacitor?.Plugins?.Filesystem);
    if (settings.storageMode === 'custom_root' && settings.customRootPath?.trim()) {
      if (hasCapacitorFs) {
        return {
          mode: 'custom_root',
          label: `Özel/Root yol tanımlı (${settings.customRootPath.trim()}) — erişim yoksa local dizine düşülür`,
          fallbackSafe: true,
        };
      }
      return {
        mode: 'app_local_fallback',
        label: 'Özel/Root yoluna bu ortamda erişim yok — normal yerel dizin (IndexedDB) kullanılıyor',
        fallbackSafe: true,
      };
    }
    if (this.safDirectoryHandle) {
      return {
        mode: 'saf_dir',
        label: `SAF klasörü bağlı: ${this.safDirectoryHandle.name}`,
        fallbackSafe: true,
      };
    }
    return {
      mode: 'app_local',
      label: hasCapacitorFs
        ? 'Uygulama içi yerel dizin (Capacitor Directory.Data + IndexedDB)'
        : 'Uygulama içi yerel hafıza (IndexedDB)',
      fallbackSafe: true,
    };
  }

  async pickSafDirectory() {
    if (typeof window === 'undefined' || !('showDirectoryPicker' in window)) {
      return {
        ok: false,
        message: 'Bu cihaz/tarayıcı SAF klasör seçiciyi desteklemiyor; varsayılan yerel hafıza kullanılmaya devam edecek.',
      };
    }
    try {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      this.safDirectoryHandle = handle;
      return {
        ok: true,
        name: handle.name,
        message: `Yerel klasör bağlandı: ${handle.name}`,
      };
    } catch {
      return {
        ok: false,
        message: 'Klasör seçimi iptal edildi; normal yerel hafıza ile devam ediliyor.',
      };
    }
  }

  /**
   * Opsiyonel özel/root yolu testi (hata vermez, erişim yoksa fallback döner).
   */
  async verifyCustomRootPath(customPath) {
    const clean = String(customPath || '').trim();
    if (!clean) {
      return { ok: true, mode: 'app_local', message: 'Varsayılan yerel dizin aktif.' };
    }
    const fs = window?.Capacitor?.Plugins?.Filesystem;
    if (!fs) {
      return {
        ok: false,
        mode: 'app_local',
        message: `Özel yol (${clean}) doğrulanamadı (native Filesystem yok). Hata vermeden uygulama içi yerel dizin kullanılacak.`,
      };
    }
    try {
      await fs.readdir({ path: clean });
      return { ok: true, mode: 'custom_root', message: `Özel yol erişilebilir: ${clean}` };
    } catch {
      return {
        ok: false,
        mode: 'app_local',
        message: `Özel yola (${clean}) erişim/root izni yok. Normal yerel dizin ile devam ediliyor.`,
      };
    }
  }

  /**
   * Görsel dosyasını JPEG'e çevirip optimize eder (tamamen tarayıcı içinde/offline).
   */
  async compressToJpeg(fileOrBlob, maxDim = APP_CONFIG.PHOTO_MAX_DIMENSION, quality = APP_CONFIG.PHOTO_JPEG_QUALITY) {
    if (!fileOrBlob) throw new Error('Fotoğraf dosyası bulunamadı.');
    if (typeof createImageBitmap === 'undefined' && typeof Image === 'undefined') {
      return fileOrBlob;
    }

    try {
      const imgUrl = URL.createObjectURL(fileOrBlob);
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = imgUrl;
      });
      URL.revokeObjectURL(imgUrl);

      let width = img.naturalWidth || img.width;
      let height = img.naturalHeight || img.height;
      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.max(1, Math.round(width * ratio));
        height = Math.max(1, Math.round(height * ratio));
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      const blob = await new Promise((resolve) =>
        canvas.toBlob((b) => resolve(b || fileOrBlob), 'image/jpeg', quality)
      );
      return blob;
    } catch {
      return fileOrBlob;
    }
  }

  /**
   * Fotoğrafı yerel veritabanına ve varsa bağlı SAF klasörüne / Capacitor local dizinine kaydeder.
   */
  async storePhoto({ routeId, routeName, recordId, firmaAdi, kind, index = 1, fileOrBlob, settings }) {
    const isCompressed = settings?.autoCompress !== false;
    const blob = isCompressed
      ? await this.compressToJpeg(
          fileOrBlob,
          APP_CONFIG.PHOTO_MAX_DIMENSION,
          settings?.jpegQuality ?? APP_CONFIG.PHOTO_JPEG_QUALITY
        )
      : fileOrBlob;

    const safeFirma = toSafePathSegment(firmaAdi, APP_CONFIG.UNKNOWN_COMPANY);
    const safeRoute = toSafePathSegment(routeName, 'RUT');
    const fileName = kind === 'etiket' ? `${recordId}_etiket.jpg` : `${recordId}_urun_${index}.jpg`;
    const relativePath = `Fotograflar/${safeFirma}/${fileName}`;
    const photoId = `P_${recordId}_${kind}_${index}_${Date.now().toString(36)}`;

    const entry = {
      id: photoId,
      routeId,
      recordId,
      firmaKlasor: safeFirma,
      kind,
      index,
      fileName,
      relativePath,
      mimeType: 'image/jpeg',
      size: blob.size || 0,
      blob,
      createdAt: new Date().toISOString(),
    };

    await localDB.savePhoto(entry);

    // Opsiyonel: SAF klasörü seçiliyse ayna kopya yaz (hata olursa sessizce geç)
    if (this.safDirectoryHandle) {
      try {
        const rootDir = await this.safDirectoryHandle.getDirectoryHandle(APP_CONFIG.LOCAL_ROOT_DIR, { create: true });
        const routeDir = await rootDir.getDirectoryHandle(safeRoute, { create: true });
        const fotoDir = await routeDir.getDirectoryHandle('Fotograflar', { create: true });
        const firmaDir = await fotoDir.getDirectoryHandle(safeFirma, { create: true });
        const fileHandle = await firmaDir.getFileHandle(fileName, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();
      } catch {
        // Fallback: IndexedDB zaten kaydı tutuyor
      }
    }

    // Opsiyonel: Capacitor Filesystem varsa ayna kopya yaz (root yolu erişilemezse local Data dizini)
    const fs = window?.Capacitor?.Plugins?.Filesystem;
    if (fs) {
      const base64 = await this.blobToBase64(blob);
      const localPath = `${APP_CONFIG.LOCAL_ROOT_DIR}/${safeRoute}/${relativePath}`;
      try {
        await fs.writeFile({
          path: localPath,
          data: base64,
          directory: 'DATA',
          recursive: true,
        });
      } catch {
        // Sessiz fallback
      }
    }

    return entry;
  }

  /**
   * Test veya demo için canvas üzerinden örnek etiket/ürün JPEG Blob üretir.
   */
  async createSyntheticPhotoBlob(title, subtitle = '', accent = '#0284c7') {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, canvas.width, 72);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText(title, 28, 46);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 22px monospace';
    const lines = String(subtitle).split('\n');
    lines.forEach((line, idx) => {
      ctx.fillText(line.slice(0, 44), 28, 125 + idx * 36);
    });
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  }

  blobToBase64(blob) {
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
}

export const photoManager = new PhotoManager();
