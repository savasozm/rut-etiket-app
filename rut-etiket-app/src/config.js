/**
 * Uygulama sabitleri ve varsayılan yapılandırma.
 * Tüm veriler telefonun kendi yerel (local) hafızasında tutulur.
 */
export const APP_CONFIG = {
  APP_NAME: 'Rut & Etiket Pro',
  APP_VERSION: '2.0.0',
  DB_NAME: 'rut_etiket_local_db',
  DB_VERSION: 2,
  UNKNOWN_COMPANY: 'FIRMA_BELIRSIZ',
  UNKNOWN_ROUTE: 'RUT_BELIRSIZ',
  DEFAULT_ROUTES: ['CIGLI-4', 'ALIAGA', 'MENEMEN', 'BORNOVA'],
  LOCAL_ROOT_DIR: 'rut-etiket-local',
  PHOTO_MAX_DIMENSION: 1600,
  PHOTO_JPEG_QUALITY: 0.8,
  RESET_CONFIRM_WORD: 'SIFIRLA',
  STORAGE_KEYS: {
    ACTIVE_ROUTE_ID: 'rut_etiket_active_route_id',
    AUTO_ROUTE_MODE: 'rut_etiket_auto_route_mode',
  },
};

export const DEFAULT_SETTINGS = {
  storageMode: 'app_local', // 'app_local' | 'saf_dir' | 'custom_root'
  customRootPath: '',
  autoCompress: true,
  jpegQuality: 0.8,
  autoRouteFromLabel: true, // Etiketten okunan ruta (örn: CIGLI-4) otomatik ayır
  lastStorageNote: 'Varsayılan uygulama içi yerel dizin aktif.',
};
