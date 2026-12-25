import { APP_CONFIG } from './config.js';
import { localDB } from './local-db.js';
import { detectLocalBarcode, parseLabelText, runLocalOcrIfAvailable } from './ocr-parser.js';
import { photoManager } from './photo-manager.js';
import {
  buildWhatsAppSummaryMessage,
  executeGuardedReset,
  shareRoutePackage,
  triggerBlobDownload,
} from './share-reset-guard.js';
import {
  computeRouteSummary,
  formatDisplayDateTime,
  generateRecordId,
  normalizeFirmaAdi,
} from './state.js';
import { SAMPLE_RAW_TEXTS } from './test-samples.js';
import { buildRouteExportPackage } from './xlsx-zip-builder.js';

const ui = {};
let routes = [];
let activeRoute = null;
let routeRecords = [];
let settings = {};
let photoUrlCache = new Map();

// 2 Adımlı Çekim Draft State
let draft = createEmptyDraft();

function createEmptyDraft() {
  return {
    editingRecordId: null,
    recordId: generateRecordId(),
    labelBlob: null,
    labelPreviewUrl: null,
    productBlobs: [], // [{ blob, url }]
    parsed: null,
    sadeceEtiket: false,
  };
}

function qs(id) {
  return document.getElementById(id);
}

let toastTimer = null;
function showToast(msg) {
  const el = qs('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

function switchTab(tabName) {
  document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
  qs(`panel-${tabName}`)?.classList.add('active');
  document.querySelector(`.nav-btn[data-tab="${tabName}"]`)?.classList.add('active');
  if (tabName === 'groups') renderGroups();
  if (tabName === 'send') renderSendPanel();
  if (tabName === 'settings') renderSettingsPanel();
}

async function init() {
  // Service Worker kaydet (tam offline app shell)
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  cacheDom();
  bindEvents();

  await localDB.open();
  settings = await localDB.getSettings();
  routes = await localDB.getAllRoutes();

  const savedRouteId = localStorage.getItem(APP_CONFIG.STORAGE_KEYS.ACTIVE_ROUTE_ID);
  activeRoute = routes.find((r) => r.id === savedRouteId) || routes[0] || null;

  await refreshActiveRouteData();
  renderRouteBar();
  renderSettingsPanel();
  showToast('Yerel veritabanı hazır (offline).');
}

function cacheDom() {
  [
    'routeSelect', 'btnAddRouteToggle', 'newRouteRow', 'newRouteInput', 'btnCreateRoute', 'routeMeta',
    'stepPillA', 'stepPillB', 'stepACard', 'stepBCard', 'detectedTypeBadge',
    'labelPhotoInput', 'btnTakeLabelPhoto', 'btnLoadSampleShipment', 'btnLoadSampleParti', 'labelPreviewImg',
    'ocrRawInput', 'btnRunParser', 'parserWarnings',
    'fTip', 'fFirma', 'fUrunAdi', 'fAdet', 'fUrunKodu', 'fPartiNo', 'fTarihSkt', 'fBarkod', 'fMenu', 'fOgun', 'fHat', 'fNotlar',
    'btnClearStepA', 'btnConfirmStepA',
    'stepBSummary', 'productPhotoInput', 'btnAddProductPhoto', 'btnAddSyntheticProductPhoto', 'productThumbGrid',
    'btnBackToStepA', 'btnSkipProductPhoto', 'btnSaveRecordFinal',
    'groupsStats', 'companyGroupsContainer',
    'sendRouteBadge', 'sendSummaryStats', 'btnBuildAndSend', 'btnDownloadZipOnly', 'btnDownloadXlsxOnly',
    'sendResultBox', 'waMessagePreview', 'btnCopyWaMessage', 'dispatchHistoryContainer',
    'storageStatusAlert', 'sCustomRootPath', 'btnPickSafDir', 'btnSaveSettings', 'sAutoCompress',
    'btnLoadDemoData', 'resetScope', 'resetCheckbox', 'resetConfirmLabel', 'resetConfirmInput', 'resetFeedback', 'btnExecuteReset',
  ].forEach((id) => {
    ui[id] = qs(id);
  });
}

function bindEvents() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  ui.routeSelect.addEventListener('change', async (e) => {
    const next = routes.find((r) => r.id === e.target.value);
    if (!next) return;
    activeRoute = next;
    localStorage.setItem(APP_CONFIG.STORAGE_KEYS.ACTIVE_ROUTE_ID, next.id);
    await refreshActiveRouteData();
    renderRouteBar();
    renderGroups();
    renderSendPanel();
    updateResetLabel();
    showToast(`Aktif rut: ${next.name}`);
  });

  ui.btnAddRouteToggle.addEventListener('click', () => {
    ui.newRouteRow.classList.toggle('hidden');
    if (!ui.newRouteRow.classList.contains('hidden')) ui.newRouteInput.focus();
  });

  ui.btnCreateRoute.addEventListener('click', async () => {
    const name = ui.newRouteInput.value.trim();
    if (!name) return showToast('Rut adı girin.');
    const created = await localDB.createOrSelectRoute(name);
    routes = await localDB.getAllRoutes();
    activeRoute = created;
    localStorage.setItem(APP_CONFIG.STORAGE_KEYS.ACTIVE_ROUTE_ID, created.id);
    ui.newRouteInput.value = '';
    ui.newRouteRow.classList.add('hidden');
    await refreshActiveRouteData();
    renderRouteBar();
    updateResetLabel();
    showToast(`Rut seçildi: ${created.name}`);
  });

  // Adım A olayları
  ui.btnTakeLabelPhoto.addEventListener('click', () => ui.labelPhotoInput.click());
  ui.labelPhotoInput.addEventListener('change', handleLabelPhotoSelected);
  ui.btnLoadSampleShipment.addEventListener('click', () => loadSampleIntoForm('LIBAL_SEVKIYAT'));
  ui.btnLoadSampleParti.addEventListener('click', () => loadSampleIntoForm('SUZME_PARTI_SKT'));
  ui.btnRunParser.addEventListener('click', () => runParserFromTextarea());
  ui.btnClearStepA.addEventListener('click', resetDraftForm);
  ui.btnConfirmStepA.addEventListener('click', goToStepB);

  // Adım B olayları
  ui.btnAddProductPhoto.addEventListener('click', () => ui.productPhotoInput.click());
  ui.productPhotoInput.addEventListener('change', handleProductPhotosSelected);
  ui.btnAddSyntheticProductPhoto.addEventListener('click', handleAddSyntheticProductPhoto);
  ui.btnBackToStepA.addEventListener('click', () => toggleStep('A'));
  ui.btnSkipProductPhoto.addEventListener('click', async () => {
    draft.sadeceEtiket = true;
    await saveDraftRecord();
  });
  ui.btnSaveRecordFinal.addEventListener('click', async () => {
    draft.sadeceEtiket = draft.productBlobs.length === 0;
    await saveDraftRecord();
  });

  // Gönder / ZIP olayları
  ui.btnBuildAndSend.addEventListener('click', handleBuildAndSend);
  ui.btnDownloadZipOnly.addEventListener('click', () => handleDownloadOnly('zip'));
  ui.btnDownloadXlsxOnly.addEventListener('click', () => handleDownloadOnly('xlsx'));
  ui.btnCopyWaMessage.addEventListener('click', async () => {
    const text = ui.waMessagePreview.textContent || '';
    try {
      await navigator.clipboard.writeText(text);
      showToast('WhatsApp özet mesajı kopyalandı.');
    } catch {
      showToast('Kopyalama desteklenmiyor; metni elle seçebilirsiniz.');
    }
  });

  // Ayarlar & Sıfırla olayları
  ui.btnPickSafDir.addEventListener('click', async () => {
    const res = await photoManager.pickSafDirectory();
    showToast(res.message);
    renderSettingsPanel();
  });

  ui.btnSaveSettings.addEventListener('click', async () => {
    const customRootPath = ui.sCustomRootPath.value.trim();
    const verify = await photoManager.verifyCustomRootPath(customRootPath);
    settings = await localDB.saveSettings({
      ...settings,
      customRootPath,
      storageMode: verify.mode,
      autoCompress: ui.sAutoCompress.checked,
      lastStorageNote: verify.message,
    });
    renderSettingsPanel();
    showToast(verify.message);
  });

  ui.btnLoadDemoData.addEventListener('click', loadDemoRecordsIntoActiveRoute);
  ui.resetScope.addEventListener('change', updateResetLabel);
  ui.btnExecuteReset.addEventListener('click', handleGuardedReset);
}

async function refreshActiveRouteData() {
  if (!activeRoute) {
    routeRecords = [];
    return;
  }
  activeRoute = (await localDB.getRoute(activeRoute.id)) || activeRoute;
  routeRecords = await localDB.getRecordsByRoute(activeRoute.id);
}

function renderRouteBar() {
  ui.routeSelect.innerHTML = '';
  for (const r of routes) {
    const opt = document.createElement('option');
    opt.value = r.id;
    opt.textContent = r.name;
    if (activeRoute && r.id === activeRoute.id) opt.selected = true;
    ui.routeSelect.appendChild(opt);
  }

  if (!activeRoute) {
    ui.routeMeta.innerHTML = '<span class="badge warn">Rut seçilmedi</span>';
    return;
  }

  const summary = computeRouteSummary(routeRecords);
  const parts = [
    `<span class="badge info">Aktif: ${escapeHtml(activeRoute.name)}</span>`,
    `<span class="badge">${summary.firmaSayisi} firma</span>`,
    `<span class="badge">${summary.kayitSayisi} kayıt</span>`,
    `<span class="badge">${summary.toplamAdet} adet</span>`,
  ];

  if (summary.belirsizFirmaKayitSayisi > 0) {
    parts.push(`<span class="badge warn">⚠ ${summary.belirsizFirmaKayitSayisi} FIRMA_BELIRSIZ</span>`);
  }
  if (activeRoute.lastSentAt) {
    parts.push(`<span class="badge sent">✓ Gönderildi (${formatDisplayDateTime(activeRoute.lastSentAt)})</span>`);
  }

  ui.routeMeta.innerHTML = parts.join('');
}

async function handleLabelPhotoSelected(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;

  if (draft.labelPreviewUrl) URL.revokeObjectURL(draft.labelPreviewUrl);
  draft.labelBlob = file;
  draft.labelPreviewUrl = URL.createObjectURL(file);
  ui.labelPreviewImg.src = draft.labelPreviewUrl;
  ui.labelPreviewImg.classList.remove('hidden');

  showToast('Etiket fotoğrafı alındı, yerel barkod/OCR deneniyor...');

  // 1) Yerel Barkod okuma (Android Chrome BarcodeDetector)
  const detectedBarcode = await detectLocalBarcode(ui.labelPreviewImg);
  if (detectedBarcode && !ui.fBarkod.value.trim()) {
    ui.fBarkod.value = detectedBarcode;
  }

  // 2) Cihazda Tesseract.js yüklüyse offline OCR dene
  const ocrText = await runLocalOcrIfAvailable(file);
  if (ocrText.trim()) {
    ui.ocrRawInput.value = ocrText.trim();
    runParserFromTextarea();
  } else if (detectedBarcode) {
    showToast(`Barkod okundu: ${detectedBarcode}. Diğer alanları kontrol edin.`);
  } else {
    showToast('Fotoğraf kaydedilmek üzere hazır. OCR metnini girip "Metni Ayrıştır" diyebilirsiniz.');
  }
}

async function loadSampleIntoForm(key) {
  const raw = SAMPLE_RAW_TEXTS[key];
  ui.ocrRawInput.value = raw;
  const blob = await photoManager.createSyntheticPhotoBlob(
    key === 'LIBAL_SEVKIYAT' ? 'SEVKIYAT ETIKETI' : 'PARTI / SKT ETIKETI',
    raw,
    key === 'LIBAL_SEVKIYAT' ? '#0284c7' : '#d97706'
  );
  if (draft.labelPreviewUrl) URL.revokeObjectURL(draft.labelPreviewUrl);
  draft.labelBlob = blob;
  draft.labelPreviewUrl = URL.createObjectURL(blob);
  ui.labelPreviewImg.src = draft.labelPreviewUrl;
  ui.labelPreviewImg.classList.remove('hidden');
  runParserFromTextarea();
}

function runParserFromTextarea() {
  const parsed = parseLabelText(ui.ocrRawInput.value);
  draft.parsed = parsed;

  ui.fTip.value = parsed.tip;
  ui.fFirma.value = parsed.firmaAdi;
  ui.fUrunAdi.value = parsed.urunAdi;
  ui.fAdet.value = parsed.adet;
  ui.fUrunKodu.value = parsed.urunKodu;
  ui.fPartiNo.value = parsed.partiNo;
  ui.fTarihSkt.value = parsed.tarihSkt;
  ui.fBarkod.value = parsed.barkod;
  ui.fMenu.value = parsed.menu;
  ui.fOgun.value = parsed.ogun;
  ui.fHat.value = parsed.hatLokasyon;
  ui.fNotlar.value = parsed.notlar;

  ui.detectedTypeBadge.textContent = `${parsed.tip} • %${parsed.confidence}`;
  ui.detectedTypeBadge.classList.remove('hidden');

  if (parsed.warnings.length > 0) {
    ui.parserWarnings.innerHTML = parsed.warnings
      .map((w) => `<div class="alert warn">⚠ ${escapeHtml(w)}</div>`)
      .join('');
  } else {
    ui.parserWarnings.innerHTML = `<div class="alert success">✓ Alanlar ayrıştırıldı. Kontrol edip Adım B'ye geçebilirsiniz.</div>`;
  }
}

function readFormData() {
  const firmaAdi = normalizeFirmaAdi(ui.fFirma.value);
  return {
    tip: ui.fTip.value,
    firmaAdi,
    urunAdi: ui.fUrunAdi.value.trim(),
    adet: ui.fAdet.value.trim(),
    urunKodu: ui.fUrunKodu.value.trim(),
    partiNo: ui.fPartiNo.value.trim(),
    tarihSkt: ui.fTarihSkt.value.trim(),
    barkod: ui.fBarkod.value.trim(),
    menu: ui.fMenu.value.trim(),
    ogun: ui.fOgun.value.trim(),
    hatLokasyon: ui.fHat.value.trim(),
    notlar: ui.fNotlar.value.trim(),
    hamMetin: ui.ocrRawInput.value.trim(),
  };
}

function goToStepB() {
  if (!activeRoute) return showToast('Önce bir rut seçin.');
  const data = readFormData();
  if (!data.urunAdi && !data.barkod && !draft.labelBlob) {
    return showToast('Lütfen en azından etiket fotoğrafı, ürün adı veya barkod girin.');
  }
  ui.fFirma.value = data.firmaAdi;

  const badgeText = data.firmaAdi === APP_CONFIG.UNKNOWN_COMPANY ? '⚠ FIRMA_BELIRSIZ' : data.firmaAdi;
  ui.stepBSummary.innerHTML = `
    <strong>${escapeHtml(badgeText)}</strong> — ${escapeHtml(data.urunAdi || '(Ürün adı boş)')}
    ${data.adet ? `• Adet: <strong>${escapeHtml(data.adet)}</strong>` : ''}
    ${data.notlar ? `• Not: ${escapeHtml(data.notlar)}` : ''}
  `;
  renderProductThumbs();
  toggleStep('B');
}

function toggleStep(step) {
  if (step === 'A') {
    ui.stepACard.classList.remove('hidden');
    ui.stepBCard.classList.add('hidden');
    ui.stepPillA.classList.add('active');
    ui.stepPillA.classList.remove('done');
    ui.stepPillB.classList.remove('active');
  } else {
    ui.stepACard.classList.add('hidden');
    ui.stepBCard.classList.remove('hidden');
    ui.stepPillA.classList.remove('active');
    ui.stepPillA.classList.add('done');
    ui.stepPillB.classList.add('active');
  }
}

function handleProductPhotosSelected(e) {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  for (const file of files) {
    draft.productBlobs.push({ blob: file, url: URL.createObjectURL(file) });
  }
  renderProductThumbs();
}

async function handleAddSyntheticProductPhoto() {
  const data = readFormData();
  const idx = draft.productBlobs.length + 1;
  const blob = await photoManager.createSyntheticPhotoBlob(
    `URUN FOTO #${idx}`,
    `${data.firmaAdi}\n${data.urunAdi}\nAdet: ${data.adet || '-'}`,
    '#059669'
  );
  draft.productBlobs.push({ blob, url: URL.createObjectURL(blob) });
  renderProductThumbs();
}

function renderProductThumbs() {
  ui.productThumbGrid.innerHTML = '';
  draft.productBlobs.forEach((item, idx) => {
    const div = document.createElement('div');
    div.className = 'thumb-item';
    div.innerHTML = `
      <img src="${item.url}" alt="Ürün foto ${idx + 1}" />
      <button class="thumb-remove" type="button" data-idx="${idx}" title="Kaldır">×</button>
    `;
    div.querySelector('.thumb-remove').addEventListener('click', () => {
      URL.revokeObjectURL(item.url);
      draft.productBlobs.splice(idx, 1);
      renderProductThumbs();
    });
    ui.productThumbGrid.appendChild(div);
  });
}

async function saveDraftRecord() {
  if (!activeRoute) return;
  const data = readFormData();
  const recordId = draft.editingRecordId || draft.recordId;
  let existing = null;
  if (draft.editingRecordId) {
    existing = await localDB.getRecord(draft.editingRecordId);
  }

  let etiketFotoId = existing?.etiketFotoId || null;
  if (draft.labelBlob) {
    const saved = await photoManager.storePhoto({
      routeId: activeRoute.id,
      routeName: activeRoute.name,
      recordId,
      firmaAdi: data.firmaAdi,
      kind: 'etiket',
      index: 1,
      fileOrBlob: draft.labelBlob,
      settings,
    });
    etiketFotoId = saved.id;
  }

  const urunFotoIds = existing ? [...(existing.urunFotoIds || [])] : [];
  for (let i = 0; i < draft.productBlobs.length; i++) {
    const saved = await photoManager.storePhoto({
      routeId: activeRoute.id,
      routeName: activeRoute.name,
      recordId,
      firmaAdi: data.firmaAdi,
      kind: 'urun',
      index: urunFotoIds.length + 1,
      fileOrBlob: draft.productBlobs[i].blob,
      settings,
    });
    urunFotoIds.push(saved.id);
  }

  await localDB.saveRecord({
    ...existing,
    ...data,
    id: recordId,
    routeId: activeRoute.id,
    etiketFotoId,
    urunFotoIds,
    sadeceEtiket: draft.sadeceEtiket || urunFotoIds.length === 0,
    onaylandi: true,
    createdAt: existing?.createdAt || new Date().toISOString(),
  });

  await refreshActiveRouteData();
  renderRouteBar();
  resetDraftForm();
  toggleStep('A');
  showToast(`Kayıt yerelde saklandı (${data.firmaAdi}).`);
}

function resetDraftForm() {
  if (draft.labelPreviewUrl) URL.revokeObjectURL(draft.labelPreviewUrl);
  draft.productBlobs.forEach((p) => URL.revokeObjectURL(p.url));
  draft = createEmptyDraft();

  ui.labelPreviewImg.classList.add('hidden');
  ui.labelPreviewImg.src = '';
  ui.ocrRawInput.value = '';
  ui.parserWarnings.innerHTML = '';
  ui.detectedTypeBadge.classList.add('hidden');
  [
    'fFirma', 'fUrunAdi', 'fAdet', 'fUrunKodu', 'fPartiNo',
    'fTarihSkt', 'fBarkod', 'fMenu', 'fOgun', 'fHat', 'fNotlar',
  ].forEach((id) => {
    ui[id].value = '';
  });
  ui.fTip.value = 'SEVKIYAT';
  ui.productThumbGrid.innerHTML = '';
}

function renderGroups() {
  const summary = computeRouteSummary(routeRecords);
  ui.groupsStats.innerHTML = `
    <div class="stat-box"><div class="stat-val">${summary.firmaSayisi}</div><div class="stat-label">Firma Grubu</div></div>
    <div class="stat-box"><div class="stat-val">${summary.kayitSayisi}</div><div class="stat-label">Toplam Kayıt</div></div>
    <div class="stat-box"><div class="stat-val">${summary.toplamAdet}</div><div class="stat-label">Toplam Adet</div></div>
    <div class="stat-box"><div class="stat-val">${summary.eksikUrunFotoSayisi}</div><div class="stat-label">Ürün Foto Eksik</div></div>
  `;

  if (summary.gruplar.length === 0) {
    ui.companyGroupsContainer.innerHTML = `
      <div class="card muted" style="text-align:center;">
        Bu rut için henüz kayıt yok. <strong>Çekim</strong> sekmesinden başlayabilir veya
        <strong>Ayarlar</strong> sekmesinden örnek kayıtları yükleyebilirsiniz.
      </div>
    `;
    return;
  }

  ui.companyGroupsContainer.innerHTML = '';
  for (const g of summary.gruplar) {
    const groupEl = document.createElement('div');
    groupEl.className = `company-group ${g.firmaBelirsiz ? 'unknown' : ''}`;

    const header = document.createElement('div');
    header.className = 'company-header';
    header.innerHTML = `
      <div>
        <div class="company-name">${g.firmaBelirsiz ? '⚠ ' : '🏢 '}${escapeHtml(g.firmaAdi)}</div>
        <div class="small muted">Klasör: Fotograflar/${escapeHtml(g.firmaKlasor)}/</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <span class="badge">${g.kayitSayisi} kayıt</span>
        <span class="badge info">${g.toplamAdet} adet</span>
        ${g.eksikUrunFotoSayisi > 0 ? `<span class="badge warn">${g.eksikUrunFotoSayisi} foto eksik</span>` : ''}
      </div>
    `;
    groupEl.appendChild(header);

    for (const rec of g.kayitlar) {
      const recEl = document.createElement('div');
      recEl.className = 'record-item';
      recEl.innerHTML = `
        <div class="record-top">
          <div>
            <div class="record-title">${escapeHtml(rec.urunAdi || '(Ürün adı yok)')}</div>
            <div class="small muted">${escapeHtml(rec.id)} • ${escapeHtml(rec.tip)}</div>
          </div>
          <span class="badge ${rec.urunFotoIds.length > 0 ? 'sent' : 'warn'}">
            ${rec.etiketFotoId ? 'Etiket ✓' : 'Etiket -'} / Ürün: ${rec.urunFotoIds.length}
          </span>
        </div>
        <div class="record-details">
          ${rec.adet !== null ? `<span>Adet: <strong>${rec.adet}</strong></span>` : ''}
          ${rec.urunKodu ? `<span>Kod: ${escapeHtml(rec.urunKodu)}</span>` : ''}
          ${rec.partiNo ? `<span>Parti: ${escapeHtml(rec.partiNo)}</span>` : ''}
          ${rec.tarihSkt ? `<span>SKT/Tarih: ${escapeHtml(rec.tarihSkt)}</span>` : ''}
          ${rec.barkod ? `<span>Barkod: ${escapeHtml(rec.barkod)}</span>` : ''}
          ${rec.menu ? `<span>Menü: ${escapeHtml(rec.menu)}</span>` : ''}
          ${rec.ogun ? `<span>Öğün: ${escapeHtml(rec.ogun)}</span>` : ''}
          ${rec.hatLokasyon ? `<span>Hat: ${escapeHtml(rec.hatLokasyon)}</span>` : ''}
          ${rec.notlar ? `<span>Not: <strong>${escapeHtml(rec.notlar)}</strong></span>` : ''}
          ${rec.sadeceEtiket ? `<span class="badge warn">Sadece etiket</span>` : ''}
        </div>
        <div class="btn-row">
          <button class="btn sm" data-edit="${escapeHtml(rec.id)}" type="button">✎ Düzenle</button>
          <button class="btn sm danger" data-del="${escapeHtml(rec.id)}" type="button">Sil</button>
        </div>
      `;

      recEl.querySelector('[data-edit]').addEventListener('click', () => loadRecordForEdit(rec));
      recEl.querySelector('[data-del]').addEventListener('click', async () => {
        await localDB.deleteRecord(rec.id);
        await refreshActiveRouteData();
        renderRouteBar();
        renderGroups();
        showToast('Kayıt silindi.');
      });
      groupEl.appendChild(recEl);
    }

    ui.companyGroupsContainer.appendChild(groupEl);
  }
}

function loadRecordForEdit(rec) {
  resetDraftForm();
  draft.editingRecordId = rec.id;
  draft.recordId = rec.id;
  ui.ocrRawInput.value = rec.hamMetin || '';
  ui.fTip.value = rec.tip;
  ui.fFirma.value = rec.firmaAdi;
  ui.fUrunAdi.value = rec.urunAdi;
  ui.fAdet.value = rec.adet ?? '';
  ui.fUrunKodu.value = rec.urunKodu;
  ui.fPartiNo.value = rec.partiNo;
  ui.fTarihSkt.value = rec.tarihSkt;
  ui.fBarkod.value = rec.barkod;
  ui.fMenu.value = rec.menu;
  ui.fOgun.value = rec.ogun;
  ui.fHat.value = rec.hatLokasyon;
  ui.fNotlar.value = rec.notlar;
  switchTab('capture');
  toggleStep('A');
  showToast(`Düzenleniyor: ${rec.id}`);
}

async function renderSendPanel() {
  if (!activeRoute) return;
  const summary = computeRouteSummary(routeRecords);
  ui.sendRouteBadge.textContent = activeRoute.name;
  ui.sendSummaryStats.innerHTML = `
    <div class="stat-box"><div class="stat-val">${summary.firmaSayisi}</div><div class="stat-label">Firma</div></div>
    <div class="stat-box"><div class="stat-val">${summary.kayitSayisi}</div><div class="stat-label">Kayıt</div></div>
    <div class="stat-box"><div class="stat-val">${summary.etiketFotoSayisi + summary.urunFotoSayisi}</div><div class="stat-label">Fotoğraf</div></div>
    <div class="stat-box"><div class="stat-val">${summary.eksikUrunFotoSayisi}</div><div class="stat-label">Eksik Ürün Foto</div></div>
  `;

  ui.waMessagePreview.textContent = buildWhatsAppSummaryMessage({
    route: activeRoute,
    records: routeRecords,
    zipFileName: `Rut_${activeRoute.name}_YYYY-MM-DD_HHmm.zip`,
  });

  const dispatches = await localDB.getDispatchesByRoute(activeRoute.id);
  if (dispatches.length === 0) {
    ui.dispatchHistoryContainer.innerHTML = '<div class="muted">Bu rut için henüz gönderim kaydı yok.</div>';
  } else {
    ui.dispatchHistoryContainer.innerHTML = dispatches
      .map(
        (d) => `
        <div class="history-item">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
            <strong>${escapeHtml(d.zipFileName)}</strong>
            <span class="badge sent">Gönderildi (${formatDisplayDateTime(d.sentAt)})</span>
          </div>
          <div class="small muted" style="margin-top:4px;">
            ${d.firmaSayisi} firma • ${d.kayitSayisi} kayıt • ${d.toplamAdet} adet • Eksik ürün foto: ${d.eksikUrunFotoSayisi}
          </div>
        </div>
      `
      )
      .join('');
  }
}

async function buildCurrentRoutePackage() {
  const photos = await localDB.getPhotosByRoute(activeRoute.id);
  const photosById = new Map(photos.map((p) => [p.id, p]));
  return buildRouteExportPackage({
    route: activeRoute,
    records: routeRecords,
    photosById,
  });
}

async function handleBuildAndSend() {
  if (!activeRoute) return;
  if (routeRecords.length === 0) {
    return showToast('Göndermek için önce bu ruta en az 1 kayıt ekleyin.');
  }

  ui.btnBuildAndSend.disabled = true;
  try {
    const pkg = await buildCurrentRoutePackage();
    const res = await shareRoutePackage({
      route: activeRoute,
      records: routeRecords,
      exportPackage: pkg,
    });

    await refreshActiveRouteData();
    renderRouteBar();
    renderSendPanel();

    ui.sendResultBox.classList.remove('hidden');
    if (res.ok) {
      ui.sendResultBox.innerHTML = `
        <div class="alert success">
          ${escapeHtml(res.message)}
          <div class="small" style="margin-top:6px;">
            İçerik: <code>${escapeHtml(pkg.xlsxFileName)}</code> + ${pkg.packedPhotoCount} fotoğraf (${Math.round(pkg.zipBytes.length / 1024)} KB)
          </div>
        </div>
        <a class="btn success full" href="${res.waUrl}" target="_blank" rel="noopener">
          💬 WhatsApp'ta Özet Mesajını Aç
        </a>
      `;
    } else {
      ui.sendResultBox.innerHTML = `<div class="alert warn">${escapeHtml(res.message)}</div>`;
    }
  } catch (err) {
    showToast(`Paket hatası: ${err.message}`);
  } finally {
    ui.btnBuildAndSend.disabled = false;
  }
}

async function handleDownloadOnly(kind) {
  if (!activeRoute || routeRecords.length === 0) {
    return showToast('İndirmek için bu rutta kayıt olmalıdır.');
  }
  const pkg = await buildCurrentRoutePackage();
  if (kind === 'zip') {
    triggerBlobDownload(pkg.zipBlob, pkg.zipFileName);
    showToast(`ZIP indirildi: ${pkg.zipFileName}`);
  } else {
    triggerBlobDownload(pkg.xlsxBlob, pkg.xlsxFileName);
    showToast(`Excel indirildi: ${pkg.xlsxFileName}`);
  }
}

function renderSettingsPanel() {
  const status = photoManager.getActiveStorageStatus(settings);
  ui.storageStatusAlert.textContent = status.label;
  ui.sCustomRootPath.value = settings.customRootPath || '';
  ui.sAutoCompress.checked = settings.autoCompress !== false;
  updateResetLabel();
}

function updateResetLabel() {
  const scope = ui.resetScope.value;
  if (scope === 'all') {
    ui.resetConfirmLabel.textContent = `2. Onay: "${APP_CONFIG.RESET_CONFIRM_WORD}" yazın`;
    ui.resetConfirmInput.placeholder = APP_CONFIG.RESET_CONFIRM_WORD;
  } else {
    const rName = activeRoute?.name || 'RUT';
    ui.resetConfirmLabel.textContent = `2. Onay: "${rName}" veya "${APP_CONFIG.RESET_CONFIRM_WORD}" yazın`;
    ui.resetConfirmInput.placeholder = rName;
  }
}

async function handleGuardedReset() {
  if (!activeRoute && ui.resetScope.value === 'route') return;
  const res = await executeGuardedReset({
    scope: ui.resetScope.value,
    routeId: activeRoute?.id,
    routeName: activeRoute?.name,
    checkAccepted: ui.resetCheckbox.checked,
    typedConfirmation: ui.resetConfirmInput.value,
  });

  if (!res.ok) {
    ui.resetFeedback.innerHTML = `<div class="alert warn">⚠ ${escapeHtml(res.error)}</div>`;
    return;
  }

  ui.resetFeedback.innerHTML = `<div class="alert success">✓ ${escapeHtml(res.message)}</div>`;
  ui.resetCheckbox.checked = false;
  ui.resetConfirmInput.value = '';
  await refreshActiveRouteData();
  renderRouteBar();
  renderGroups();
  renderSendPanel();
  showToast(res.message);
}

async function loadDemoRecordsIntoActiveRoute() {
  if (!activeRoute) return;

  // 1) LIBAL MAKINA (Sevkiyat + 1 ürün fotosu)
  const libalParsed = parseLabelText(SAMPLE_RAW_TEXTS.LIBAL_SEVKIYAT);
  const id1 = generateRecordId();
  const libalEtiket = await photoManager.createSyntheticPhotoBlob(
    'SEVKIYAT - LIBAL MAKINA',
    SAMPLE_RAW_TEXTS.LIBAL_SEVKIYAT,
    '#0284c7'
  );
  const libalUrun = await photoManager.createSyntheticPhotoBlob(
    'URUN / KASA FOTO',
    'BARDAK YOGURT\n56 ADET\nLIBAL MAKINA\nCIGLI-4',
    '#059669'
  );
  const p1e = await photoManager.storePhoto({
    routeId: activeRoute.id,
    routeName: activeRoute.name,
    recordId: id1,
    firmaAdi: libalParsed.firmaAdi,
    kind: 'etiket',
    index: 1,
    fileOrBlob: libalEtiket,
    settings,
  });
  const p1u = await photoManager.storePhoto({
    routeId: activeRoute.id,
    routeName: activeRoute.name,
    recordId: id1,
    firmaAdi: libalParsed.firmaAdi,
    kind: 'urun',
    index: 1,
    fileOrBlob: libalUrun,
    settings,
  });
  await localDB.saveRecord({
    ...libalParsed,
    id: id1,
    routeId: activeRoute.id,
    etiketFotoId: p1e.id,
    urunFotoIds: [p1u.id],
    sadeceEtiket: false,
  });

  // 2) SUZME PEYNIR 25 GR (Parti/SKT -> FIRMA_BELIRSIZ, sadece etiket)
  const suzmeParsed = parseLabelText(SAMPLE_RAW_TEXTS.SUZME_PARTI_SKT);
  const id2 = `${generateRecordId()}B`;
  const suzmeEtiket = await photoManager.createSyntheticPhotoBlob(
    'PARTI / SKT ETIKETI',
    SAMPLE_RAW_TEXTS.SUZME_PARTI_SKT,
    '#d97706'
  );
  const p2e = await photoManager.storePhoto({
    routeId: activeRoute.id,
    routeName: activeRoute.name,
    recordId: id2,
    firmaAdi: suzmeParsed.firmaAdi,
    kind: 'etiket',
    index: 1,
    fileOrBlob: suzmeEtiket,
    settings,
  });
  await localDB.saveRecord({
    ...suzmeParsed,
    id: id2,
    routeId: activeRoute.id,
    etiketFotoId: p2e.id,
    urunFotoIds: [],
    sadeceEtiket: true,
  });

  await refreshActiveRouteData();
  renderRouteBar();
  renderGroups();
  renderSendPanel();
  showToast('Örnek kayıtlar yüklendi (LIBAL MAKINA + FIRMA_BELIRSIZ).');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

document.addEventListener('DOMContentLoaded', init);
