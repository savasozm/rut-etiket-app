import { APP_CONFIG, DEFAULT_SETTINGS } from './config.js';
import { generateRouteId, normalizeRecord } from './state.js';

/**
 * Tamamen yerel IndexedDB katmanı.
 * Dış sunucu veya bulut bağlantısı olmadan her açılışta yerel veritabanını başlatır.
 */
class LocalDB {
  constructor() {
    this.db = null;
  }

  async open() {
    if (this.db) return this.db;
    if (typeof indexedDB === 'undefined') {
      throw new Error('Bu ortamda IndexedDB desteklenmiyor.');
    }

    this.db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(APP_CONFIG.DB_NAME, APP_CONFIG.DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        if (!db.objectStoreNames.contains('routes')) {
          const store = db.createObjectStore('routes', { keyPath: 'id' });
          store.createIndex('name', 'name', { unique: false });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
        }

        if (!db.objectStoreNames.contains('records')) {
          const store = db.createObjectStore('records', { keyPath: 'id' });
          store.createIndex('routeId', 'routeId', { unique: false });
          store.createIndex('firmaAdi', 'firmaAdi', { unique: false });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }

        if (!db.objectStoreNames.contains('photos')) {
          const store = db.createObjectStore('photos', { keyPath: 'id' });
          store.createIndex('routeId', 'routeId', { unique: false });
          store.createIndex('recordId', 'recordId', { unique: false });
        }

        if (!db.objectStoreNames.contains('dispatches')) {
          const store = db.createObjectStore('dispatches', { keyPath: 'id' });
          store.createIndex('routeId', 'routeId', { unique: false });
          store.createIndex('sentAt', 'sentAt', { unique: false });
        }

        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB açılamadı.'));
    });

    await this.seedDefaultsIfEmpty();
    return this.db;
  }

  async _tx(storeName, mode, operation) {
    await this.open();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let req;
      try {
        req = operation(store);
      } catch (err) {
        reject(err);
        return;
      }

      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error || req?.error || new Error(`DB işlem hatası: ${storeName}`));
      tx.onabort = () => reject(tx.error || new Error(`DB işlem iptali: ${storeName}`));
    });
  }

  async seedDefaultsIfEmpty() {
    const routes = await this.getAllRoutes();
    if (routes.length === 0) {
      const now = new Date().toISOString();
      for (const name of APP_CONFIG.DEFAULT_ROUTES) {
        const route = {
          id: generateRouteId(name),
          name: name.toUpperCase(),
          createdAt: now,
          updatedAt: now,
          lastSentAt: null,
          lastSentZipName: null,
          sentCount: 0,
        };
        await this.putRoute(route);
      }
    }
  }

  // --- ROUTES ---
  async getAllRoutes() {
    const rows = await this._tx('routes', 'readonly', (s) => s.getAll());
    return (rows || []).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }

  async getRoute(routeId) {
    if (!routeId) return null;
    return this._tx('routes', 'readonly', (s) => s.get(routeId));
  }

  async putRoute(route) {
    const updated = {
      ...route,
      name: String(route.name || '').trim().toUpperCase(),
      updatedAt: new Date().toISOString(),
    };
    await this._tx('routes', 'readwrite', (s) => s.put(updated));
    return updated;
  }

  async createOrSelectRoute(routeName) {
    const clean = String(routeName || '').trim().toUpperCase();
    if (!clean) throw new Error('Rut adı boş olamaz.');
    const all = await this.getAllRoutes();
    const existing = all.find((r) => r.name.toUpperCase() === clean);
    if (existing) return existing;

    const now = new Date().toISOString();
    return this.putRoute({
      id: generateRouteId(clean),
      name: clean,
      createdAt: now,
      updatedAt: now,
      lastSentAt: null,
      lastSentZipName: null,
      sentCount: 0,
    });
  }

  // --- RECORDS ---
  async getRecordsByRoute(routeId) {
    if (!routeId) return [];
    const rows = await this._tx('records', 'readonly', (s) => s.index('routeId').getAll(routeId));
    return (rows || []).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  async getRecord(recordId) {
    if (!recordId) return null;
    return this._tx('records', 'readonly', (s) => s.get(recordId));
  }

  async saveRecord(rawRecord) {
    const normalized = normalizeRecord(rawRecord);
    await this._tx('records', 'readwrite', (s) => s.put(normalized));
    return normalized;
  }

  async deleteRecord(recordId) {
    const rec = await this.getRecord(recordId);
    if (!rec) return;
    if (rec.etiketFotoId) await this.deletePhoto(rec.etiketFotoId);
    for (const pid of rec.urunFotoIds || []) {
      await this.deletePhoto(pid);
    }
    await this._tx('records', 'readwrite', (s) => s.delete(recordId));
  }

  // --- PHOTOS ---
  async savePhoto(photoEntry) {
    // photoEntry: { id, routeId, recordId, kind: 'etiket'|'urun', fileName, mimeType, blob, size, createdAt }
    await this._tx('photos', 'readwrite', (s) => s.put(photoEntry));
    return photoEntry;
  }

  async getPhoto(photoId) {
    if (!photoId) return null;
    return this._tx('photos', 'readonly', (s) => s.get(photoId));
  }

  async getPhotosByRoute(routeId) {
    if (!routeId) return [];
    return this._tx('photos', 'readonly', (s) => s.index('routeId').getAll(routeId));
  }

  async deletePhoto(photoId) {
    if (!photoId) return;
    await this._tx('photos', 'readwrite', (s) => s.delete(photoId));
  }

  // --- DISPATCH HISTORY (Gönderildi rozeti) ---
  async recordDispatch(entry) {
    const dispatch = {
      id: entry.id || `D_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      routeId: entry.routeId,
      routeName: entry.routeName,
      zipFileName: entry.zipFileName,
      xlsxFileName: entry.xlsxFileName,
      firmaSayisi: entry.firmaSayisi || 0,
      kayitSayisi: entry.kayitSayisi || 0,
      toplamAdet: entry.toplamAdet || 0,
      eksikUrunFotoSayisi: entry.eksikUrunFotoSayisi || 0,
      sentAt: entry.sentAt || new Date().toISOString(),
      shareMethod: entry.shareMethod || 'share_sheet',
    };
    await this._tx('dispatches', 'readwrite', (s) => s.put(dispatch));

    // Rut üzerindeki gönderim bilgisini güncelle (VERİLERİ ASLA SİLME!)
    const route = await this.getRoute(entry.routeId);
    if (route) {
      route.lastSentAt = dispatch.sentAt;
      route.lastSentZipName = dispatch.zipFileName;
      route.sentCount = (route.sentCount || 0) + 1;
      await this.putRoute(route);
    }

    return dispatch;
  }

  async getDispatchesByRoute(routeId) {
    if (!routeId) return [];
    const rows = await this._tx('dispatches', 'readonly', (s) => s.index('routeId').getAll(routeId));
    return (rows || []).sort((a, b) => String(b.sentAt).localeCompare(String(a.sentAt)));
  }

  async getAllDispatches() {
    const rows = await this._tx('dispatches', 'readonly', (s) => s.getAll());
    return (rows || []).sort((a, b) => String(b.sentAt).localeCompare(String(a.sentAt)));
  }

  // --- SETTINGS ---
  async getSettings() {
    const row = await this._tx('settings', 'readonly', (s) => s.get('app_settings'));
    return { ...DEFAULT_SETTINGS, ...(row?.value || {}) };
  }

  async saveSettings(nextSettings) {
    const merged = { ...DEFAULT_SETTINGS, ...nextSettings };
    await this._tx('settings', 'readwrite', (s) =>
      s.put({ key: 'app_settings', value: merged })
    );
    return merged;
  }

  // --- RESET (SADECE ÇİFT ONAYLI GUARD TARAFINDAN ÇAĞRILIR) ---
  async resetRouteData(routeId) {
    const records = await this.getRecordsByRoute(routeId);
    const photos = await this.getPhotosByRoute(routeId);
    const dispatches = await this.getDispatchesByRoute(routeId);

    for (const p of photos) {
      await this.deletePhoto(p.id);
    }
    for (const r of records) {
      await this._tx('records', 'readwrite', (s) => s.delete(r.id));
    }
    for (const d of dispatches) {
      await this._tx('dispatches', 'readwrite', (s) => s.delete(d.id));
    }

    const route = await this.getRoute(routeId);
    if (route) {
      route.lastSentAt = null;
      route.lastSentZipName = null;
      route.sentCount = 0;
      await this.putRoute(route);
    }

    return {
      deletedRecords: records.length,
      deletedPhotos: photos.length,
      deletedDispatches: dispatches.length,
    };
  }

  async resetAllData() {
    await this._tx('records', 'readwrite', (s) => s.clear());
    await this._tx('photos', 'readwrite', (s) => s.clear());
    await this._tx('dispatches', 'readwrite', (s) => s.clear());
    const routes = await this.getAllRoutes();
    for (const route of routes) {
      route.lastSentAt = null;
      route.lastSentZipName = null;
      route.sentCount = 0;
      await this.putRoute(route);
    }
    return { clearedRoutes: routes.length };
  }
}

export const localDB = new LocalDB();
