/**
 * Uygulama sabitleri ve varsayılan yapılandırma.
 * Tüm veriler tamamen yerel (local) hafızada tutulur.
 */
export const APP_CONFIG = {
  APP_NAME: 'Rut & Etiket',
  DB_NAME: 'rut_etiket_local_db',
  DB_VERSION: 1,
  UNKNOWN_COMPANY: 'FIRMA_BELIRSIZ',
  DEFAULT_ROUTES: ['ALİAĞA', 'ÇİĞLİ-4', 'MENEMEN', 'BORNOVA'],
  LOCAL_ROOT_DIR: 'rut-etiket-local',
  PHOTO_MAX_DIMENSION: 1600,
  PHOTO_JPEG_QUALITY: 0.78,
  RESET_CONFIRM_WORD: 'SIFIRLA',
  STORAGE_KEYS: {
    ACTIVE_ROUTE_ID: 'rut_etiket_active_route_id',
    SETTINGS: 'rut_etiket_local_settings',
  },
};

export const LABEL_TYPES = {
  PARTI_SKT: 'PARTI_SKT',
  SEVKIYAT: 'SEVKIYAT',
  BELIRSIZ: 'BELIRSIZ',
};

export const DEFAULT_SETTINGS = {
  storageMode: 'app_local', // 'app_local' | 'saf_dir' | 'custom_root'
  customRootPath: '',
  autoCompress: true,
  jpegQuality: 0.78,
  ocrPreferOfflineParser: true,
  lastStorageNote: 'Varsayılan uygulama içi yerel dizin aktif.',
};
