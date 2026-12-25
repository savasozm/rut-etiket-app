# Rut & Etiket Pro (Offline-First PWA + Capacitor Android)

Tamamen telefonun kendi yerel hafızasında çalışan, dış sunucu/bulut bağımlılığı olmayan ticari saha/depo sevkiyat, otomatik rut ayrımı ve etiket toplama uygulaması.

## Odaklanmış İş Akışı
1. **Etiket Oku (Adım A)**: Fotoğraftan / barkoddan 4 temel bilgiyi otomatik ayırır:
   - **Ürün Adı** (örn: `BARDAK YOGURT`)
   - **Kime / Firma Adı** (örn: `LIBAL MAKINA` — boşsa `FIRMA_BELIRSIZ`)
   - **Rut** (örn: `CIGLI-4` — *Otomatik Rut* modu açıkken kaydı otomatik olarak o rutun altına yönlendirir)
   - **Sayı / Adet** (örn: `56`)
2. **Bağlı Ürün Fotoğrafı (Adım B)**: Ürüne/kasaya ait 1 veya daha fazla fotoğraf eklenir (isteğe bağlı *"Sadece Etiket / Atla"*).
3. **Rut & Firma Gruplama**: Aynı rut ve firma altındaki tüm kayıtlar tek grupta toplanır.
4. **Tek ZIP + Excel + WhatsApp Gönderim**:
   - `Rapor_<RUTADI>_YYYY-MM-DD_HHmm.xlsx` (`Ozet`, `Detay` ve her firma için ayrı sayfa)
   - `Fotograflar/<FIRMA_ADI>/<KAYIT_ID>_etiket.jpg` & `_urun_1.jpg`
   - Gönderim sonrası veriler **ASLA** otomatik silinmez; `"Gönderildi (Tarih/Saat)"` rozeti görünür.
5. **Çift Onaylı Sıfırla**: Yalnızca yetkili onay kutusu + rut adı/`SIFIRLA` yazarak doğruladığında siler.

## Offline OCR (APK & PWA)
- GitHub Actions workflow'u (`.github/workflows/build-android-apk.yml`) APK derlerken **Tesseract.js + Türkçe/İngilizce dil paketlerini (`tur.traineddata.gz`, `eng.traineddata.gz`)** doğrudan APK içine paketler.
- Sarı/termal zeminli etiketler OCR öncesinde yüksek kontrastla temizlenir (`preprocessLabelImageForOcr`).
