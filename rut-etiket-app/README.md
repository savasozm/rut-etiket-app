# Rut & Etiket Toplama (Offline-First PWA + Capacitor Android)

Tamamen telefonun kendi yerel (local) hafızasında çalışan, bulut/sunucu bağımlılığı olmayan saha/depo rut ve etiket toplama uygulaması.

## Özellikler

- **Sabit Aktif Rut**: Personel rut adını seçer veya yeni rut ekler (örnek: `ALİAĞA`). Aktif rut üst çubukta sabit kalır.
- **2 Adımlı Çekim**:
  - **Adım A (Etiket)**: Kamera/dosya ile etiket alınır; yerleşik barkod/OCR adaptörü ve kural tabanlı ayrıştırıcı (`src/ocr-parser.js`) **Parti/SKT** ve **Sevkiyat/Müşteri** etiketlerini ayırır. Firma adı okunamıyorsa `FIRMA_BELIRSIZ` olarak işaretler ve kaydı asla gizlemez.
  - **Adım B (Bağlı Ürün Fotoğrafı)**: Birden fazla ürün/kasa/sevkiyat fotoğrafı eklenebilir. **"Sadece Etiket / Atla"** seçeneği mevcuttur.
- **Firma Bazlı Gruplama**: Aynı rut içinde normalize edilmiş `Firma_Adi` (`LIBAL MAKINA`, `FIRMA_BELIRSIZ` vb.) altında tüm kayıtlar ve fotoğraflar tek grup halinde toplanır.
- **Tek ZIP Paket + WhatsApp Paylaşım**:
  - `Rapor_<RUTADI>_YYYY-MM-DD_HHmm.xlsx` (`Ozet`, `Detay` ve her firma için ayrı çalışma sayfası)
  - `Fotograflar/<FIRMA_ADI>/<KAYIT_ID>_etiket.jpg`
  - `Fotograflar/<FIRMA_ADI>/<KAYIT_ID>_urun_1.jpg`
  - Harici kütüphane/CDN gerekmez (`src/xlsx-zip-builder.js` sıfır bağımlılıklı gerçek `.xlsx` ve `.zip` üretir).
- **Kalıcılık ve Çift Onaylı "Sıfırla"**:
  - Gönderim sonrası veriler **ASLA** otomatik silinmez; `"Gönderildi (Tarih/Saat)"` rozeti görünür.
  - Yalnızca yetkili iki adımlı onayı (onay kutusu + rut adı veya `SIFIRLA` yazarak) geçtiğinde silinir.
- **Tam Local Depolama**:
  - IndexedDB + opsiyonel SAF klasör seçici (`showDirectoryPicker`) + Ayarlar ekranında opsiyonel özel/root yolu (erişim yoksa hata vermeden normal local dizine devam eder).

## Proje Yapısı

```text
rut-etiket-app/
├── index.html                    # Ana PWA arayüzü
├── tests.html                    # LIBAL MAKINA & SUZME PEYNIR otomatik test sayfası
├── manifest.json                 # PWA manifest
├── sw.js                         # Offline-first Service Worker
├── capacitor.config.json         # Capacitor Android yapılandırması
├── package.json                  # Opsiyonel Capacitor CLI bağımlılıkları
├── assets/
│   ├── icon.svg
│   └── styles.css
└── src/
    ├── config.js                 # Sabitler ve varsayılan ayarlar
    ├── state.js                  # Rut/Firma normalizasyon ve gruplama
    ├── ocr-parser.js             # Parti/SKT + Sevkiyat OCR parser & barkod adaptörü
    ├── local-db.js               # IndexedDB yerel veritabanı
    ├── photo-manager.js          # Kamera, JPEG sıkıştırma, SAF/root fallback
    ├── xlsx-zip-builder.js       # Sıfır-bağımlılıklı gerçek XLSX + ZIP binary üretici
    ├── share-reset-guard.js      # Native Share Sheet / WhatsApp + çift onaylı Sıfırla
    ├── test-samples.js           # Örnek veriler ve doğrulama suite'i
    └── app.js                    # 2 adımlı çekim ve UI kontrolcüsü
```

## Çalıştırma (PWA — Derleme Gerekmez)

Herhangi bir yerel HTTP sunucusuyla (veya doğrudan Android'de Capacitor içinde) çalıştırabilirsiniz:

- Otomatik testleri görmek için tarayıcıda `./tests.html` açın.
- Uygulamayı kullanmak için `./index.html` açın (Service Worker offline çalışmayı etkinleştirir).

## Capacitor Android Paketleme (Node.js olan makinede)

```bash
npm install
npx cap add android
npx cap sync android
npx cap open android
```

Android Studio'dan doğrudan APK/AAB çıktısı alabilirsiniz.
