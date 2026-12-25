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
  normalizeRutAdi,
} from './state.js';
import { SAMPLE_RAW_TEXTS } from './test-samples.js';
import { buildRouteExportPackage } from './xlsx-zip-builder.js';

const ui = {};
let routes = [];
let activeRoute = null;
let routeRecords = [];
let allRecords = [];
let settings = {};
let draft = createEmptyDraft();

function createEmptyDraft() {
  return {
    editingRecordId: null,
    recordId: generateRecordId(),
    labelBlob: null,
    labelPreviewUrl: null,
    productBlobs: [],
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
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  cacheDom();
  bindEvents();

  await localDB.open();
  settings = await localDB.getSettings();
  routes = await localDB.getAllRoutes();
  ui.chkAutoRoute.checked = settings.autoRouteFromLabel !== false;

  const savedRouteId = localStorage.getItem(APP_CONFIG.STORAGE_KEYS.ACTIVE_ROUTE_ID);
  activeRoute = routes.find((r) => r.id === savedRouteId) || routes[0] || null;

  await refreshData();
  renderRouteBar();
  renderSettingsPanel();
  showToast('Yerel veritabanı hazır (offline).');
}

function cacheDom() {
  [
    'routeSelect', 'btnAddRouteToggle', 'newRouteRow', 'newRouteInput', 'btnCreateRoute',
    'chkAutoRoute', 'routeMeta',
    'stepPillA', 'stepPillB', 'stepACard', 'stepBCard', 'ocrConfidenceBadge',
    'labelPhotoInput', 'btnTakeLabelPhoto', 'btnLoadSampleLibal', 'ocrStatusBox', 'labelPreviewImg',
    'fUrunAdi', 'fFirma', 'fRut', 'fAdet', 'parserWarnings', 'secondaryDetails',
    'ocrRawInput', 'btnRunParser', 'fTarih', 'fBarkod', 'fMenu', 'fNotlar',
    'btnClearStepA', 'btnConfirmStepA',
    'stepBSummary', 'productPhotoInput', 'btnAddProductPhoto', 'btnAddSyntheticProductPhoto', 'productThumbGrid',
    'btnBackToStepA', 'btnSkipProductPhoto', 'btnSaveRecordFinal',
    'routeOverviewList', 'groupsStats', 'companyGroupsContainer',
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
    await selectRouteById(e.target.value);
  });

  ui.chkAutoRoute.addEventListener('change', async () => {
    settings = await localDB.saveSettings({
      ...settings,
      autoRouteFromLabel: ui.chkAutoRoute.checked,
    });
    showToast(
      settings.autoRouteFromLabel
        ? 'Otomatik rut ayrımı AÇIK (etiketten okunan ruta gider).'
        : 'Sabit rut modu AÇIK (tüm kayıtlar seçili ruta gider).'
    );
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
    await refreshData();
    renderRouteBar();
    updateResetLabel();
    showToast(`Rut seçildi: ${created.name}`);
  });

  // Adım A
  ui.btnTakeLabelPhoto.addEventListener('click', () => ui.labelPhotoInput.click());
  ui.labelPhotoInput.addEventListener('change', handleLabelPhotoSelected);
  ui.btnLoadSampleLibal.addEventListener('click', loadSampleLibal);
  ui.btnRunParser.addEventListener('click', () => applyParsedToForm(parseLabelText(ui.ocrRawInput.value)));
  ui.btnClearStepA.addEventListener('click', resetDraftForm);
  ui.btnConfirmStepA.addEventListener('click', goToStepB);

  // Adım B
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

  // Gönder
  ui.btnBuildAndSend.addEventListener('click', handleBuildAndSend);
  ui.btnDownloadZipOnly.addEventListener('click', () => handleDownloadOnly('zip'));
  ui.btnDownloadXlsxOnly.addEventListener('click', () => handleDownloadOnly('xlsx'));
  ui.btnCopyWaMessage.addEventListener('click', async () => {
    const text = ui.waMessagePreview.textContent || '';
    try {
      await navigator.clipboard.writeText(text);
      showToast('WhatsApp özeti kopyalandı.');
    } catch {
      showToast('Kopyalama desteklenmiyor.');
    }
  });

  // Ayarlar & Sıfırla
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

  ui.btnLoadDemoData.addEventListener('click', loadDemoRecords);
  ui.resetScope.addEventListener('change', updateResetLabel);
  ui.btnExecuteReset.addEventListener('click', handleGuardedReset);
}

async function selectRouteById(routeId) {
  const next = routes.find((r) => r.id === routeId);
  if (!next) return;
  activeRoute = next;
  localStorage.setItem(APP_CONFIG.STORAGE_KEYS.ACTIVE_ROUTE_ID, next.id);
  await refreshData();
  renderRouteBar();
  renderGroups();
  renderSendPanel();
  updateResetLabel();
}

async function refreshData() {
  routes = await localDB.getAllRoutes();
  allRecords = await localDB.getAllRecords();
  if (!activeRoute && routes.length > 0) activeRoute = routes[0];
  if (activeRoute) {
    activeRoute = routes.find((r) => r.id === activeRoute.id) || activeRoute;
    routeRecords = allRecords.filter((r) => r.routeId === activeRoute.id);
  } else {
    routeRecords = [];
  }
}

function renderRouteBar() {
  ui.routeSelect.innerHTML = '';
  for (const r of routes) {
    const opt = document.createElement('option');
    opt.value = r.id;
    const count = allRecords.filter((rec) => rec.routeId === r.id).length;
    opt.textContent = count > 0 ? `${r.name} (${count} kayıt)` : r.name;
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

  setOcrStatus('Barkod ve etiket yazısı okunuyor...');

  const detectedBarcode = await detectLocalBarcode(ui.labelPreviewImg);
  if (detectedBarcode && !ui.fBarkod.value.trim()) {
    ui.fBarkod.value = detectedBarcode;
  }

  const ocrText = await runLocalOcrIfAvailable(file, setOcrStatus);
  if (ocrText.trim()) {
    ui.ocrRawInput.value = ocrText.trim();
    const parsed = parseLabelText(ocrText);
    if (detectedBarcode && !parsed.barkod) parsed.barkod = detectedBarcode;
    await applyParsedToForm(parsed);
    setOcrStatus(`OCR tamamlandı (${parsed.confidence}% eşleşme). Bilgileri kontrol edip onaylayın.`, 'success');
  } else if (detectedBarcode) {
    setOcrStatus(`Barkod okundu (${detectedBarcode}). OCR motoru çevrimdışı/yüklü değilse temel alanları doldurup onaylayın.`, 'warn');
  } else {
    setOcrStatus('Fotoğraf kaydedilmek üzere hazır. Alanları doldurup Adım B’ye geçebilirsiniz.', 'warn');
  }
}

function setOcrStatus(msg, variant = 'info') {
  if (!msg) {
    ui.ocrStatusBox.classList.add('hidden');
    return;
  }
  ui.ocrStatusBox.className = `alert ${variant}`;
  ui.ocrStatusBox.textContent = msg;
  ui.ocrStatusBox.classList.remove('hidden');
}

async function loadSampleLibal() {
  const raw = SAMPLE_RAW_TEXTS.LIBAL_GERCEK;
  ui.ocrRawInput.value = raw;
  const parsed = parseLabelText(raw);
  const blob = await photoManager.createThermalLabelImageBlob({
    urunAdi: 'BARDAK YOGURT',
    adet: 56,
    firmaAdi: 'LIBAL MAKINA',
    menu: 'Normal Menu',
    ogun: 'OGLE',
    barkod: 'M00008658421',
    tarih: '14.12.2026',
    rutKodu: 'CIGLI-4',
  });
  if (draft.labelPreviewUrl) URL.revokeObjectURL(draft.labelPreviewUrl);
  draft.labelBlob = blob;
  draft.labelPreviewUrl = URL.createObjectURL(blob);
  ui.labelPreviewImg.src = draft.labelPreviewUrl;
  ui.labelPreviewImg.classList.remove('hidden');
  await applyParsedToForm(parsed);
  setOcrStatus('Örnek etiket ayrıştırıldı: BARDAK YOGURT • LIBAL MAKINA • CIGLI-4 • 56 adet', 'success');
}

async function applyParsedToForm(parsed) {
  ui.fUrunAdi.value = parsed.urunAdi;
  ui.fFirma.value = parsed.firmaAdi;
  ui.fRut.value = parsed.rutKodu || activeRoute?.name || '';
  ui.fAdet.value = parsed.adet;
  ui.fTarih.value = parsed.tarih;
  ui.fBarkod.value = parsed.barkod;
  ui.fMenu.value = [parsed.menu, parsed.ogun].filter(Boolean).join(' / ');
  ui.fNotlar.value = parsed.notlar;

  ui.ocrConfidenceBadge.textContent = `%${parsed.confidence} okundu`;
  ui.ocrConfidenceBadge.classList.remove('hidden');

  if (parsed.warnings.length > 0) {
    ui.parserWarnings.innerHTML = parsed.warnings
      .map((w) => `<div class="alert warn">⚠ ${escapeHtml(w)}</div>`)
      .join('');
  } else {
    ui.parserWarnings.innerHTML = `<div class="alert success">✓ Ürün, Firma, Rut ve Adet başarıyla çıkarıldı.</div>`;
  }

  // Otomatik rut ayrımı açıksa ve etiketten rut okunduysa otomatik seç/oluştur
  if (settings.autoRouteFromLabel !== false && parsed.rutKodu) {
    const matchedRoute = await localDB.createOrSelectRoute(parsed.rutKodu);
    await refreshData();
    activeRoute = matchedRoute;
    localStorage.setItem(APP_CONFIG.STORAGE_KEYS.ACTIVE_ROUTE_ID, matchedRoute.id);
    renderRouteBar();
    updateResetLabel();
    showToast(`Otomatik Rut: ${matchedRoute.name}`);
  }
}

function readFormData() {
  const firmaAdi = normalizeFirmaAdi(ui.fFirma.value);
  const rutKodu = normalizeRutAdi(ui.fRut.value) || activeRoute?.name || APP_CONFIG.UNKNOWN_ROUTE;
  const menuParts = ui.fMenu.value.split('/').map((s) => s.trim());

  return {
    urunAdi: ui.fUrunAdi.value.trim(),
    firmaAdi,
    rutKodu,
    adet: ui.fAdet.value.trim(),
    tarih: ui.fTarih.value.trim(),
    barkod: ui.fBarkod.value.trim(),
    menu: menuParts[0] || '',
    ogun: menuParts[1] || '',
    notlar: ui.fNotlar.value.trim(),
    hamMetin: ui.ocrRawInput.value.trim(),
  };
}

async function goToStepB() {
  const data = readFormData();
  if (!data.urunAdi && !data.adet && !draft.labelBlob) {
    return showToast('Lütfen en azından etiket fotoğrafı, ürün adı veya adet girin.');
  }

  // Kullanıcı rut alanını elle değiştirdiyse ve otomatik rut açıksa hedef rutu hazırla
  if (settings.autoRouteFromLabel !== false && data.rutKodu) {
    const targetRoute = await localDB.createOrSelectRoute(data.rutKodu);
    if (!activeRoute || activeRoute.id !== targetRoute.id) {
      activeRoute = targetRoute;
      localStorage.setItem(APP_CONFIG.STORAGE_KEYS.ACTIVE_ROUTE_ID, targetRoute.id);
      await refreshData();
      renderRouteBar();
    }
  }

  if (!activeRoute) return showToast('Önce bir rut seçin.');
  ui.fFirma.value = data.firmaAdi;
  ui.fRut.value = data.rutKodu;

  const badgeText = data.firmaAdi === APP_CONFIG.UNKNOWN_COMPANY ? '⚠ FIRMA_BELIRSIZ' : data.firmaAdi;
  ui.stepBSummary.innerHTML = `
    <strong>${escapeHtml(badgeText)}</strong> • Rut: <strong>${escapeHtml(activeRoute.name)}</strong><br/>
    ${escapeHtml(data.urunAdi || '(Ürün adı boş)')} ${data.adet ? `— <strong>${escapeHtml(data.adet)} adet</strong>` : ''}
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
    `${data.firmaAdi} | ${data.rutKodu}\n${data.urunAdi}\nSayi: ${data.adet || '-'}`,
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
  ui.btnSaveRecordFinal.disabled = true;
  ui.btnSkipProductPhoto.disabled = true;
  const prevSaveLabel = ui.btnSaveRecordFinal.textContent;
  ui.btnSaveRecordFinal.textContent = '⏳ Yerel hafızaya kaydediliyor...';

  try {
    const data = readFormData();
    let targetRoute = activeRoute;
    if (settings.autoRouteFromLabel !== false && data.rutKodu) {
      targetRoute = await localDB.createOrSelectRoute(data.rutKodu);
      activeRoute = targetRoute;
      localStorage.setItem(APP_CONFIG.STORAGE_KEYS.ACTIVE_ROUTE_ID, targetRoute.id);
    }
    if (!targetRoute) return;

    const recordId = draft.editingRecordId || draft.recordId;
    const existing = draft.editingRecordId ? await localDB.getRecord(draft.editingRecordId) : null;

    let etiketFotoId = existing?.etiketFotoId || null;
    if (draft.labelBlob) {
      const saved = await photoManager.storePhoto({
        routeId: targetRoute.id,
        routeName: targetRoute.name,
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
        routeId: targetRoute.id,
        routeName: targetRoute.name,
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
      routeId: targetRoute.id,
      etiketFotoId,
      urunFotoIds,
      sadeceEtiket: draft.sadeceEtiket || urunFotoIds.length === 0,
      onaylandi: true,
      createdAt: existing?.createdAt || new Date().toISOString(),
    });

    await refreshData();
    renderRouteBar();
    resetDraftForm();
    toggleStep('A');
    showToast(`Kaydedildi → ${targetRoute.name} / ${data.firmaAdi}`);
  } finally {
    ui.btnSaveRecordFinal.disabled = false;
    ui.btnSkipProductPhoto.disabled = false;
    ui.btnSaveRecordFinal.textContent = prevSaveLabel;
  }
}

function resetDraftForm() {
  if (draft.labelPreviewUrl) URL.revokeObjectURL(draft.labelPreviewUrl);
  draft.productBlobs.forEach((p) => URL.revokeObjectURL(p.url));
  draft = createEmptyDraft();

  ui.labelPreviewImg.classList.add('hidden');
  ui.labelPreviewImg.src = '';
  ui.ocrRawInput.value = '';
  ui.parserWarnings.innerHTML = '';
  ui.ocrConfidenceBadge.classList.add('hidden');
  setOcrStatus('');
  ['fUrunAdi', 'fFirma', 'fRut', 'fAdet', 'fTarih', 'fBarkod', 'fMenu', 'fNotlar'].forEach((id) => {
    ui[id].value = '';
  });
  ui.productThumbGrid.innerHTML = '';
}

function renderGroups() {
  // Tüm rutların özet chip listesi
  ui.routeOverviewList.innerHTML = '';
  for (const r of routes) {
    const rRecords = allRecords.filter((rec) => rec.routeId === r.id);
    const totalAdet = rRecords.reduce((s, rec) => s + (typeof rec.adet === 'number' ? rec.adet : 0), 0);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `route-chip-btn ${activeRoute?.id === r.id ? 'active' : ''}`;
    btn.textContent = `${r.name}: ${rRecords.length} kayıt / ${totalAdet} adet`;
    btn.addEventListener('click', () => selectRouteById(r.id));
    ui.routeOverviewList.appendChild(btn);
  }

  const summary = computeRouteSummary(routeRecords);
  ui.groupsStats.innerHTML = `
    <div class="stat-box"><div class="stat-val">${summary.firmaSayisi}</div><div class="stat-label">${escapeHtml(activeRoute?.name || '')} Firma</div></div>
    <div class="stat-box"><div class="stat-val">${summary.kayitSayisi}</div><div class="stat-label">Toplam Kayıt</div></div>
    <div class="stat-box"><div class="stat-val">${summary.toplamAdet}</div><div class="stat-label">Toplam Adet</div></div>
    <div class="stat-box"><div class="stat-val">${summary.eksikUrunFotoSayisi}</div><div class="stat-label">Ürün Foto Eksik</div></div>
  `;

  if (summary.gruplar.length === 0) {
    ui.companyGroupsContainer.innerHTML = `
      <div class="card muted" style="text-align:center;">
        <strong>${escapeHtml(activeRoute?.name || 'Bu rut')}</strong> için henüz kayıt yok.
        Çekim sekmesinden etiket okutup ekleyebilirsiniz.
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
            <div class="small muted">Rut: <strong>${escapeHtml(rec.rutKodu || activeRoute?.name || '-')}</strong> • ${escapeHtml(rec.id)}</div>
          </div>
          <span class="badge ${rec.urunFotoIds.length > 0 ? 'sent' : 'warn'}">
            ${rec.etiketFotoId ? 'Etiket ✓' : 'Etiket -'} / Ürün: ${rec.urunFotoIds.length}
          </span>
        </div>
        <div class="record-details">
          ${rec.adet !== null ? `<span>Adet: <strong>${rec.adet}</strong></span>` : ''}
          ${rec.tarih ? `<span>Tarih: ${escapeHtml(rec.tarih)}</span>` : ''}
          ${rec.barkod ? `<span>Barkod: ${escapeHtml(rec.barkod)}</span>` : ''}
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
        await refreshData();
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
  ui.fUrunAdi.value = rec.urunAdi;
  ui.fFirma.value = rec.firmaAdi;
  ui.fRut.value = rec.rutKodu || activeRoute?.name || '';
  ui.fAdet.value = rec.adet ?? '';
  ui.fTarih.value = rec.tarih || '';
  ui.fBarkod.value = rec.barkod || '';
  ui.fMenu.value = [rec.menu, rec.ogun].filter(Boolean).join(' / ');
  ui.fNotlar.value = rec.notlar || '';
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
    <div class="stat-box"><div class="stat-val">${summary.toplamAdet}</div><div class="stat-label">Toplam Adet</div></div>
    <div class="stat-box"><div class="stat-val">${summary.etiketFotoSayisi + summary.urunFotoSayisi}</div><div class="stat-label">Fotoğraf</div></div>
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
            ${d.firmaSayisi} firma • ${d.kayitSayisi} kayıt • ${d.toplamAdet} adet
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

    await refreshData();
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
  await refreshData();
  renderRouteBar();
  renderGroups();
  renderSendPanel();
  showToast(res.message);
}

async function loadDemoRecords() {
  // 1) CIGLI-4 / LIBAL MAKINA (56 adet)
  const libalParsed = parseLabelText(SAMPLE_RAW_TEXTS.LIBAL_GERCEK);
  const routeCigli = await localDB.createOrSelectRoute(libalParsed.rutKodu || 'CIGLI-4');
  const id1 = generateRecordId();
  const libalEtiket = await photoManager.createThermalLabelImageBlob({
    urunAdi: 'BARDAK YOGURT',
    adet: 56,
    firmaAdi: 'LIBAL MAKINA',
    menu: 'Normal Menu',
    ogun: 'OGLE',
    barkod: 'M00008658421',
    tarih: '14.12.2026',
    rutKodu: 'CIGLI-4',
  });
  const libalUrun = await photoManager.createSyntheticPhotoBlob(
    'URUN / KASA FOTO',
    'BARDAK YOGURT\n56 ADET\nLIBAL MAKINA\nCIGLI-4',
    '#059669'
  );
  const p1e = await photoManager.storePhoto({
    routeId: routeCigli.id,
    routeName: routeCigli.name,
    recordId: id1,
    firmaAdi: libalParsed.firmaAdi,
    kind: 'etiket',
    index: 1,
    fileOrBlob: libalEtiket,
    settings,
  });
  const p1u = await photoManager.storePhoto({
    routeId: routeCigli.id,
    routeName: routeCigli.name,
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
    routeId: routeCigli.id,
    etiketFotoId: p1e.id,
    urunFotoIds: [p1u.id],
    sadeceEtiket: false,
  });

  // 2) CIGLI-4 / FIRMA_BELIRSIZ örnek kayıt
  const noFirmaParsed = parseLabelText(SAMPLE_RAW_TEXTS.CIGLI_FIRMA_BOS);
  const id2 = `${generateRecordId()}B`;
  const e2 = await photoManager.createSyntheticPhotoBlob('ETIKET (FIRMA YOK)', SAMPLE_RAW_TEXTS.CIGLI_FIRMA_BOS, '#d97706');
  const p2e = await photoManager.storePhoto({
    routeId: routeCigli.id,
    routeName: routeCigli.name,
    recordId: id2,
    firmaAdi: noFirmaParsed.firmaAdi,
    kind: 'etiket',
    index: 1,
    fileOrBlob: e2,
    settings,
  });
  await localDB.saveRecord({
    ...noFirmaParsed,
    id: id2,
    routeId: routeCigli.id,
    etiketFotoId: p2e.id,
    urunFotoIds: [],
    sadeceEtiket: true,
  });

  activeRoute = routeCigli;
  localStorage.setItem(APP_CONFIG.STORAGE_KEYS.ACTIVE_ROUTE_ID, routeCigli.id);
  await refreshData();
  renderRouteBar();
  renderGroups();
  renderSendPanel();
  showToast('Örnek kayıtlar CIGLI-4 rutuna yüklendi.');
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
