import {
  MONTH_NAMES,
  classifyShiftTime,
  computeEntryMinutes,
  computeStats,
  parsePDFBuffer,
} from './parser.js';
import {
  countExportableEvents,
  downloadICSFile,
  formatEventTitle,
  generateICS,
  shareICSFile,
} from './ics.js';
import {
  loadSettings,
  resetMappings,
  saveSettings,
} from './storage.js';

const WEEKDAYS_DE = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const CALENDAR_HEADERS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

// Configure PDF.js worker
if (globalThis.pdfjsLib?.GlobalWorkerOptions) {
  globalThis.pdfjsLib.GlobalWorkerOptions.workerSrc = './lib/pdf.worker.min.js';
}

// App State
let settings = loadSettings();
let parseResult = null;
let currentView = 'list'; // 'list' | 'calendar'
let editingEntryId = null;
let undoState = null;
let deferredInstallPrompt = null;
let waitingSW = null;
let swReloading = false;

// DOM Elements
const swUpdateBanner = document.getElementById('sw-update-banner');
const swUpdateBtn = document.getElementById('sw-update-btn');
const installBtn = document.getElementById('install-btn');

const phase1 = document.getElementById('phase1');
const phase2 = document.getElementById('phase2');
const fileInput = document.getElementById('file-input');
const dropzone = document.getElementById('dropzone');
const progressBox = document.getElementById('progress-box');
const progressText = document.getElementById('progress-text');
const parseProgress = document.getElementById('parse-progress');
const errorBox = document.getElementById('error-box');
const errorMessage = document.getElementById('error-message');
const debugArea = document.getElementById('debug-area');
const debugText = document.getElementById('debug-text');
const copyDebugBtn = document.getElementById('copy-debug-btn');

const backToUploadBtn = document.getElementById('back-to-upload-btn');
const monthSelect = document.getElementById('month-select');
const yearInput = document.getElementById('year-input');
const warningsBox = document.getElementById('warnings-box');
const warningsList = document.getElementById('warnings-list');

const kpiShifts = document.getElementById('kpi-shifts');
const kpiHours = document.getElementById('kpi-hours');
const kpiBd = document.getElementById('kpi-bd');
const kpiVacation = document.getElementById('kpi-vacation');
const kpiBreakdown = document.getElementById('kpi-breakdown');

const viewListBtn = document.getElementById('view-list-btn');
const viewCalendarBtn = document.getElementById('view-calendar-btn');
const addShiftBtn = document.getElementById('add-shift-btn');
const shiftList = document.getElementById('shift-list');
const calendarCard = document.getElementById('calendar-card');
const calendarGrid = document.getElementById('calendar-grid');

const timeoffCard = document.getElementById('timeoff-card');
const vacationSection = document.getElementById('vacation-section');
const vacationList = document.getElementById('vacation-list');
const includeVacationToggle = document.getElementById('include-vacation-toggle');
const mergeVacationToggle = document.getElementById('merge-vacation-toggle');
const timeoffSection = document.getElementById('timeoff-section');
const timeoffList = document.getElementById('timeoff-list');
const includeTimeoffToggle = document.getElementById('include-timeoff-toggle');
const absenceSection = document.getElementById('absence-section');
const absenceList = document.getElementById('absence-list');

const settingsToggleBtn = document.getElementById('settings-toggle-btn');
const settingsPanel = document.getElementById('settings-panel');
const settingsSummary = document.getElementById('settings-summary');
const mappingContainer = document.getElementById('mapping-container');
const resetMappingsBtn = document.getElementById('reset-mappings-btn');
const locationInput = document.getElementById('location-input');
const clearLocationBtn = document.getElementById('clear-location');
const alarmToggle = document.getElementById('alarm-toggle');
const alarmOptions = document.getElementById('alarm-options');
const alarmTime = document.getElementById('alarm-time');
const alarmCustom = document.getElementById('alarm-custom');
const mergeSpecialToggle = document.getElementById('merge-special-toggle');
const includeCodeToggle = document.getElementById('include-code-toggle');

const actionBar = document.getElementById('action-bar');
const exportCountLabel = document.getElementById('export-count-label');
const exportBtn = document.getElementById('export-btn');
const shareIcsBtn = document.getElementById('share-ics-btn');
const exportSuccessHint = document.getElementById('export-success-hint');

const instructionsModal = document.getElementById('instructions-modal');
const legalModal = document.getElementById('legal-modal');
const iosInstallModal = document.getElementById('ios-install-modal');
const editEntryModal = document.getElementById('edit-entry-modal');

const editModalTitle = document.getElementById('edit-modal-title');
const editEntryForm = document.getElementById('edit-entry-form');
const editDay = document.getElementById('edit-day');
const editCode = document.getElementById('edit-code');
const editStartTime = document.getElementById('edit-start-time');
const editStartNextday = document.getElementById('edit-start-nextday');
const editEndTime = document.getElementById('edit-end-time');
const editEndNextday = document.getElementById('edit-end-nextday');
const editBdEnabled = document.getElementById('edit-bd-enabled');
const editBdFields = document.getElementById('edit-bd-fields');
const editBdCode = document.getElementById('edit-bd-code');
const editBdStartTime = document.getElementById('edit-bd-start-time');
const editBdStartNextday = document.getElementById('edit-bd-start-nextday');
const editBdEndTime = document.getElementById('edit-bd-end-time');
const editBdEndNextday = document.getElementById('edit-bd-end-nextday');
const editCancelBtn = document.getElementById('edit-cancel-btn');

const toastContainer = document.getElementById('toast-container');

// ---------- Utilities ----------

export function daysInMonth(year, month) {
  return new Date(year, month + 1, 0).getDate();
}

export function computeWeekday(year, month, day) {
  return WEEKDAYS_DE[new Date(year, month, day).getDay()];
}

export function formatDuration(totalMinutes) {
  const mins = Math.max(0, Math.round(totalMinutes || 0));
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  if (mins === 0) return '0h';
  if (rem === 0) return `${hours}h`;
  return `${hours}h ${String(rem).padStart(2, '0')}m`;
}

function formatTime(h, m) {
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function parseTimeInput(value) {
  const [hStr, mStr] = String(value || '00:00').split(':');
  const h = Math.max(0, Math.min(23, Number.parseInt(hStr, 10) || 0));
  const m = Math.max(0, Math.min(59, Number.parseInt(mStr, 10) || 0));
  return { h, m };
}

export function normalizeDayOffsets(startH, startM, endH, endM, rawStartOffset, rawEndOffset) {
  const startDayOffset = rawStartOffset ? 1 : 0;
  let endDayOffset = rawEndOffset ? 1 : 0;
  if (endDayOffset < startDayOffset) {
    endDayOffset = startDayOffset;
  }
  const startTotal = startDayOffset * 1440 + startH * 60 + startM;
  const endTotal = endDayOffset * 1440 + endH * 60 + endM;
  if (endTotal <= startTotal) {
    endDayOffset = startDayOffset + 1;
  }
  return { startDayOffset, endDayOffset };
}

function isSpecialDutyAdjacent(entry) {
  const sd = entry?.specialDuty;
  if (!sd || entry.category !== 'shift') return false;
  const shiftEndTotal = (entry.endDayOffset || 0) * 1440 + entry.endH * 60 + entry.endM;
  const bdStartTotal = (sd.startDayOffset || 0) * 1440 + sd.startH * 60 + sd.startM;
  const gap = bdStartTotal - shiftEndTotal;
  return gap >= 0 && gap <= 15;
}

function hasPdfMagicHeader(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 5) return false;
  return (
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d    // -
  );
}

function canShareICSFiles() {
  if (typeof navigator.canShare !== 'function' || typeof File !== 'function') {
    return false;
  }
  try {
    const testFile = new File(['BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'], 'test.ics', {
      type: 'text/calendar',
    });
    return navigator.canShare({ files: [testFile] });
  } catch {
    return false;
  }
}

function showToast(message, type = 'info', options = {}) {
  if (!toastContainer) return;
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;

  const textSpan = document.createElement('span');
  textSpan.textContent = message;
  toast.appendChild(textSpan);

  if (options.undoLabel && typeof options.onUndo === 'function') {
    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'toast-undo-btn';
    undoBtn.textContent = options.undoLabel;
    undoBtn.addEventListener('click', () => {
      options.onUndo();
      toast.remove();
    });
    toast.appendChild(undoBtn);
  }

  toastContainer.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('show'));

  const durationMs = options.durationMs ?? 4500;
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 220);
  }, durationMs);
}

// ---------- Dynamic Theme Color ----------

function initThemeColorSync() {
  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const apply = (isDark) => {
    const lightMeta = document.querySelector('meta[name="theme-color"][media*="light"]');
    const darkMeta = document.querySelector('meta[name="theme-color"][media*="dark"]');
    if (lightMeta) lightMeta.setAttribute('content', '#f8fafc');
    if (darkMeta) darkMeta.setAttribute('content', '#0f172a');
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  };
  apply(darkQuery.matches);
  darkQuery.addEventListener('change', (e) => apply(e.matches));
}

// ---------- Native <dialog> + Safari Light-Dismiss Fallback ----------

function isOutsideRect(clientX, clientY, rect) {
  return (
    clientX < rect.left ||
    clientX > rect.right ||
    clientY < rect.top ||
    clientY > rect.bottom
  );
}

function setupDialog(dialog) {
  if (!dialog) return;

  dialog.querySelectorAll('.dialog-close-btn, [data-dialog-close]').forEach((btn) => {
    btn.addEventListener('click', () => dialog.close());
  });

  if (!('closedBy' in HTMLDialogElement.prototype)) {
    let pointerDownOutside = false;

    dialog.addEventListener('pointerdown', (e) => {
      if (e.target !== dialog) {
        pointerDownOutside = false;
        return;
      }
      const rect = dialog.getBoundingClientRect();
      pointerDownOutside = isOutsideRect(e.clientX, e.clientY, rect);
    });

    dialog.addEventListener('pointerup', (e) => {
      if (!pointerDownOutside || e.target !== dialog) {
        pointerDownOutside = false;
        return;
      }
      const rect = dialog.getBoundingClientRect();
      const pointerUpOutside = isOutsideRect(e.clientX, e.clientY, rect);
      pointerDownOutside = false;
      if (pointerUpOutside) {
        dialog.close();
      }
    });

    dialog.addEventListener('pointercancel', () => {
      pointerDownOutside = false;
    });

    dialog.addEventListener('close', () => {
      pointerDownOutside = false;
    });
  }
}

function openDialog(dialog) {
  if (!dialog) return;
  if (!dialog.open) {
    dialog.showModal();
  }
}

// ---------- Service Worker & Install Prompt ----------

function initServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (swReloading) return;
    swReloading = true;
    window.location.reload();
  });

  swUpdateBtn?.addEventListener('click', () => {
    if (waitingSW) {
      waitingSW.postMessage({ type: 'SKIP_WAITING' });
    }
  });

  navigator.serviceWorker
    .register('./sw.js')
    .then((reg) => {
      if (reg.waiting && navigator.serviceWorker.controller) {
        waitingSW = reg.waiting;
        swUpdateBanner?.classList.remove('hidden');
      }

      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            waitingSW = installing;
            swUpdateBanner?.classList.remove('hidden');
          }
        });
      });
    })
    .catch((err) => {
      console.warn('Service Worker registration failed:', err);
    });
}

function initInstallPrompt() {
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;

  if (!isStandalone) {
    installBtn?.classList.remove('hidden');
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    installBtn?.classList.remove('hidden');
  });

  installBtn?.addEventListener('click', async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      if (outcome === 'accepted') {
        installBtn.classList.add('hidden');
      }
      deferredInstallPrompt = null;
    } else {
      openDialog(iosInstallModal);
    }
  });
}

// ---------- Web Share Target (?shared=1) ----------

async function handleSharedTargetPDF() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('shared') !== '1') return;

  try {
    const cleanUrl = window.location.pathname + window.location.hash;
    window.history.replaceState({}, '', cleanUrl);
  } catch {
    // Ignore history restrictions
  }

  if (!('caches' in window)) return;

  try {
    const cache = await caches.open('atoss-share-temp');
    const match = await cache.match('./_shared_pdf');
    await cache.delete('./_shared_pdf');
    if (!match) return;

    const buffer = await match.arrayBuffer();
    const rawName = match.headers.get('X-Filename');
    const filename = rawName ? decodeURIComponent(rawName) : 'dienstplan.pdf';
    await processPDFArrayBuffer(buffer, filename);
  } catch (err) {
    console.error('Failed to read shared PDF:', err);
    showPhase1Error('Die geteilte PDF-Datei konnte nicht geladen werden.');
  }
}

// ---------- Phase 1: Upload & Parsing ----------

function resetPhase1Feedback() {
  progressBox.classList.add('hidden');
  progressText.textContent = 'PDF wird vorbereitet...';
  parseProgress.value = 0;
  parseProgress.max = 100;
  errorBox.classList.add('hidden');
  errorMessage.textContent = '';
  debugArea.classList.add('hidden');
  debugText.value = '';
}

function showPhase1Error(message, rawDebugText = '') {
  errorMessage.textContent = message;
  errorBox.classList.remove('hidden');
  if (rawDebugText) {
    debugText.value = rawDebugText;
    debugArea.classList.remove('hidden');
  } else {
    debugArea.classList.add('hidden');
    debugText.value = '';
  }
}

async function readFileAsArrayBuffer(file) {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Datei konnte nicht gelesen werden.'));
    reader.readAsArrayBuffer(file);
  });
}

async function handleSelectedFile(file) {
  if (!file) return;
  resetPhase1Feedback();

  const isPdfExt = file.name?.toLowerCase().endsWith('.pdf');
  const isPdfMime = file.type?.toLowerCase().includes('pdf');
  if (!isPdfExt && !isPdfMime) {
    showPhase1Error('Bitte wähle eine gültige PDF-Datei (.pdf) aus.');
    showToast('Bitte eine PDF-Datei hochladen.', 'error');
    return;
  }

  try {
    const buffer = await readFileAsArrayBuffer(file);
    await processPDFArrayBuffer(buffer, file.name);
  } catch (err) {
    console.error(err);
    showPhase1Error(err?.message || 'Die Datei konnte nicht gelesen werden.', err?.rawDebugText || '');
    showToast('Fehler beim Lesen der PDF-Datei.', 'error');
  }
}

async function processPDFArrayBuffer(buffer, _filename = 'dienstplan.pdf') {
  resetPhase1Feedback();

  if (!hasPdfMagicHeader(buffer)) {
    const msg = 'Die ausgewählte Datei ist keine gültige PDF-Datei (fehlender %PDF-Header).';
    showPhase1Error(msg);
    showToast(msg, 'error');
    return;
  }

  progressBox.classList.remove('hidden');
  progressText.textContent = 'PDF wird geöffnet...';
  parseProgress.value = 0;
  parseProgress.max = 100;

  try {
    const result = await parsePDFBuffer(buffer, globalThis.pdfjsLib, (page, total) => {
      parseProgress.max = Math.max(1, total);
      parseProgress.value = page;
      progressText.textContent = `Seite ${page} von ${total} wird analysiert...`;
    });

    parseResult = result;
    clampAndSortEntries();
    enterPhase2();
    showToast('Dienstplan erfolgreich analysiert!', 'success');
  } catch (err) {
    console.error(err);
    const msg = err?.message || 'Fehler beim Analysieren der PDF.';
    showPhase1Error(msg, err?.rawDebugText || '');
    showToast(msg, 'error');
  } finally {
    progressBox.classList.add('hidden');
  }
}

// ---------- Phase 2: State Sync & Rendering ----------

function clampAndSortEntries() {
  if (!parseResult) return;
  const maxDay = daysInMonth(parseResult.year, parseResult.month);
  for (const entry of parseResult.entries) {
    const clamped = Math.max(1, Math.min(maxDay, Number.parseInt(entry.day, 10) || 1));
    entry.day = clamped;
    entry.weekday = computeWeekday(parseResult.year, parseResult.month, clamped);
  }
  parseResult.entries.sort((a, b) => {
    if (a.day !== b.day) return a.day - b.day;
    const ah = a.startH ?? 99;
    const bh = b.startH ?? 99;
    if (ah !== bh) return ah - bh;
    return (a.startM ?? 99) - (b.startM ?? 99);
  });
}

function getAllDetectedCodes() {
  if (!parseResult) return [];
  const counts = new Map();
  for (const entry of parseResult.entries) {
    if (entry.included === false || entry.category === 'absence') continue;
    if (entry.code) {
      counts.set(entry.code, (counts.get(entry.code) || 0) + 1);
    }
    if (entry.specialDuty?.code) {
      counts.set(entry.specialDuty.code, (counts.get(entry.specialDuty.code) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => a[0].localeCompare(b[0], 'de'))
    .map(([code, count]) => ({ code, count }));
}

function hasUnknownCodes() {
  if (!parseResult) return false;
  for (const entry of parseResult.entries) {
    if (entry.included === false || entry.category !== 'shift') continue;
    if (entry.code) {
      const mapped = settings.mappings?.[entry.code];
      if (typeof mapped !== 'string' || mapped.trim() === '') return true;
    }
    if (entry.specialDuty?.code) {
      const bdMapped = settings.mappings?.[entry.specialDuty.code];
      if (typeof bdMapped !== 'string' || bdMapped.trim() === '') return true;
    }
  }
  return false;
}

function setSettingsOpen(isOpen) {
  settingsToggleBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  settingsPanel.classList.toggle('hidden', !isOpen);
}

function renderMonthYearControls() {
  if (!parseResult) return;
  if (monthSelect.options.length === 0) {
    MONTH_NAMES.forEach((name, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = name;
      monthSelect.appendChild(opt);
    });
  }
  monthSelect.value = String(parseResult.month);
  yearInput.value = String(parseResult.year);
}

function renderWarnings() {
  warningsList.textContent = '';
  const warnings = parseResult?.warnings || [];
  if (warnings.length === 0) {
    warningsBox.classList.add('hidden');
    return;
  }
  for (const msg of warnings) {
    const li = document.createElement('li');
    li.textContent = msg;
    warningsList.appendChild(li);
  }
  warningsBox.classList.remove('hidden');
}

function renderKPIBar() {
  if (!parseResult) return;
  const stats = computeStats(parseResult.entries);
  parseResult.stats = stats;

  kpiShifts.textContent = String(stats.shiftCount);
  kpiHours.textContent = formatDuration(stats.totalMinutes);
  kpiBd.textContent = String(stats.specialDutyCount);
  kpiVacation.textContent = String(stats.vacationDays);

  kpiBreakdown.textContent = '';
  const items = [
    { label: 'Früh', count: stats.earlyCount, dotClass: 'dot-early' },
    { label: 'Tag', count: stats.dayCount, dotClass: 'dot-day' },
    { label: 'Spät', count: stats.lateCount, dotClass: 'dot-late' },
    { label: 'Nacht', count: stats.nightCount, dotClass: 'dot-night' },
  ];

  const prefix = document.createElement('span');
  prefix.textContent = 'Schichtverteilung:';
  kpiBreakdown.appendChild(prefix);

  for (const item of items) {
    const chip = document.createElement('span');
    chip.className = 'breakdown-chip';

    const dot = document.createElement('span');
    dot.className = `dot ${item.dotClass}`;
    dot.setAttribute('aria-hidden', 'true');

    const txt = document.createElement('span');
    txt.textContent = `${item.count} ${item.label}`;

    chip.append(dot, txt);
    kpiBreakdown.appendChild(chip);
  }
}

function renderShiftList() {
  shiftList.textContent = '';
  if (!parseResult) return;

  const shiftEntries = parseResult.entries.filter(
    (entry) => entry.included !== false && entry.category === 'shift'
  );

  if (shiftEntries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const p = document.createElement('p');
    p.style.margin = '0';
    p.textContent = 'Keine Arbeitsschichten vorhanden. Tippe auf „+ Schicht hinzufügen“, um manuell eine Schicht anzulegen.';
    empty.appendChild(p);
    shiftList.appendChild(empty);
    return;
  }

  for (const entry of shiftEntries) {
    const cat = classifyShiftTime(entry.startH);
    const row = document.createElement('div');
    row.className = 'shift-row';
    row.dataset.cat = cat;

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'shift-row-main';
    mainBtn.setAttribute('aria-label', `${entry.day}. ${entry.weekday}, ${entry.code} bearbeiten`);
    mainBtn.addEventListener('click', () => openEditModal(entry));

    // Day block
    const dayBox = document.createElement('div');
    dayBox.className = 'shift-day';

    const dayNum = document.createElement('span');
    dayNum.className = 'shift-day-num';
    dayNum.textContent = `${String(entry.day).padStart(2, '0')}.`;

    const wdSpan = document.createElement('span');
    wdSpan.className = 'shift-weekday';
    wdSpan.textContent = entry.weekday;

    dayBox.append(dayNum, wdSpan);

    // Info block
    const infoBox = document.createElement('div');
    infoBox.className = 'shift-info';

    const titleLine = document.createElement('div');
    titleLine.className = 'shift-title-line';

    const mappedTitle = settings.mappings?.[entry.code]?.trim();
    const displayName = mappedTitle && mappedTitle !== entry.code ? mappedTitle : entry.code;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'shift-name';
    nameSpan.textContent = displayName;
    titleLine.appendChild(nameSpan);

    if (displayName !== entry.code) {
      const chip = document.createElement('span');
      chip.className = 'shift-code-chip';
      chip.dataset.cat = cat;
      chip.textContent = entry.code;
      titleLine.appendChild(chip);
    } else {
      const chip = document.createElement('span');
      chip.className = 'shift-code-chip';
      chip.dataset.cat = cat;
      chip.textContent = entry.code;
      titleLine.appendChild(chip);
      nameSpan.classList.add('visually-hidden');
    }

    const timeLine = document.createElement('div');
    timeLine.className = 'shift-time-line';

    const sd = entry.specialDuty;
    const mergedBd = Boolean(sd && settings.mergeSpecialDuty !== false && isSpecialDutyAdjacent(entry));

    const timeSpan = document.createElement('span');
    timeSpan.className = 'shift-time';

    const mainStartSuffix = entry.startDayOffset > 0 ? ` (+${entry.startDayOffset})` : '';
    const mainEndSuffix = entry.endDayOffset > 0 ? ` (+${entry.endDayOffset})` : '';

    if (mergedBd) {
      timeSpan.textContent = `${formatTime(entry.startH, entry.startM)}${mainStartSuffix} – ${formatTime(sd.endH, sd.endM)}`;
      timeLine.appendChild(timeSpan);

      if (sd.endDayOffset > 0) {
        const nextDayTag = document.createElement('span');
        nextDayTag.className = 'pill-tag';
        nextDayTag.textContent = `+${sd.endDayOffset} ${sd.endDayOffset === 1 ? 'Tag' : 'Tage'}`;
        timeLine.appendChild(nextDayTag);
      }

      const bdTag = document.createElement('span');
      bdTag.className = 'pill-tag pill-tag-bd';
      bdTag.textContent = `inkl. ${sd.code}`;
      timeLine.appendChild(bdTag);

      const durSpan = document.createElement('span');
      durSpan.className = 'shift-duration';
      durSpan.textContent = `(${formatDuration(computeEntryMinutes(entry, true))})`;
      timeLine.appendChild(durSpan);
    } else {
      timeSpan.textContent = `${formatTime(entry.startH, entry.startM)}${mainStartSuffix} – ${formatTime(entry.endH, entry.endM)}`;
      timeLine.appendChild(timeSpan);

      if (entry.endDayOffset > 0) {
        const nextDayTag = document.createElement('span');
        nextDayTag.className = 'pill-tag';
        nextDayTag.textContent = `+${entry.endDayOffset} ${entry.endDayOffset === 1 ? 'Tag' : 'Tage'}`;
        timeLine.appendChild(nextDayTag);
      }

      const durSpan = document.createElement('span');
      durSpan.className = 'shift-duration';
      durSpan.textContent = `(${formatDuration(computeEntryMinutes(entry, false))})`;
      timeLine.appendChild(durSpan);
    }

    infoBox.append(titleLine, timeLine);

    if (sd) {
      const subline = document.createElement('div');
      subline.className = 'shift-subline';
      const sdStartSuffix = sd.startDayOffset > 0 ? ` (+${sd.startDayOffset})` : '';
      const sdEndSuffix = sd.endDayOffset > 0 ? ` (+${sd.endDayOffset})` : '';
      if (mergedBd) {
        subline.textContent = `Kernzeit ${formatTime(entry.startH, entry.startM)}${mainStartSuffix}–${formatTime(entry.endH, entry.endM)}${mainEndSuffix} • ${sd.code} ${formatTime(sd.startH, sd.startM)}${sdStartSuffix}–${formatTime(sd.endH, sd.endM)}${sdEndSuffix}`;
      } else {
        subline.textContent = `+ ${sd.code}: ${formatTime(sd.startH, sd.startM)}${sdStartSuffix} – ${formatTime(sd.endH, sd.endM)}${sdEndSuffix}`;
      }
      infoBox.appendChild(subline);
    }

    mainBtn.append(dayBox, infoBox);

    // Delete button
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'delete-shift-btn';
    delBtn.setAttribute('aria-label', `Schicht am ${entry.day}. (${entry.code}) entfernen`);
    delBtn.textContent = '×';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteShiftWithUndo(entry);
    });

    row.append(mainBtn, delBtn);
    shiftList.appendChild(row);
  }
}

function renderCalendarGrid() {
  calendarGrid.textContent = '';
  if (!parseResult) return;

  for (const hdr of CALENDAR_HEADERS) {
    const hCell = document.createElement('div');
    hCell.className = 'cal-header';
    hCell.textContent = hdr;
    calendarGrid.appendChild(hCell);
  }

  const { year, month } = parseResult;
  const totalDays = daysInMonth(year, month);
  const leadingEmpty = (new Date(year, month, 1).getDay() + 6) % 7; // 0=Mo .. 6=So

  for (let i = 0; i < leadingEmpty; i++) {
    const blank = document.createElement('div');
    blank.className = 'cal-cell cal-cell-empty';
    blank.setAttribute('aria-hidden', 'true');
    calendarGrid.appendChild(blank);
  }

  const byDay = new Map();
  for (const entry of parseResult.entries) {
    if (entry.included === false) continue;
    if (!byDay.has(entry.day)) byDay.set(entry.day, []);
    byDay.get(entry.day).push(entry);
  }

  for (let day = 1; day <= totalDays; day++) {
    const dayEntries = byDay.get(day) || [];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cal-cell';

    const firstShift = dayEntries.find((e) => e.category === 'shift');
    const summaryLabel = dayEntries.map((e) => e.code).join(', ');
    btn.setAttribute(
      'aria-label',
      summaryLabel ? `${day}. ${MONTH_NAMES[month]}: ${summaryLabel}` : `${day}. ${MONTH_NAMES[month]}: Frei, Schicht hinzufügen`
    );

    btn.addEventListener('click', () => {
      if (firstShift) {
        openEditModal(firstShift);
      } else {
        openAddModal(day);
      }
    });

    const numSpan = document.createElement('span');
    numSpan.className = 'cal-day-num';
    numSpan.textContent = String(day);
    btn.appendChild(numSpan);

    const visibleEntries = dayEntries.slice(0, 2);
    for (const entry of visibleEntries) {
      const pill = document.createElement('span');
      pill.className = 'cal-pill';
      pill.dataset.cat = entry.category === 'shift' ? classifyShiftTime(entry.startH) : entry.category;
      pill.textContent = entry.code;
      btn.appendChild(pill);
    }

    if (dayEntries.length > 2) {
      const extra = document.createElement('span');
      extra.className = 'cal-extra';
      extra.textContent = `+${dayEntries.length - 2}`;
      btn.appendChild(extra);
    }

    calendarGrid.appendChild(btn);
  }
}

function groupConsecutiveDays(entries) {
  if (entries.length === 0) return [];
  const sorted = [...entries].sort((a, b) => a.day - b.day);
  const blocks = [];
  let block = { start: sorted[0].day, end: sorted[0].day, code: sorted[0].code };

  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    if (cur.day === block.end + 1 && cur.code === block.code) {
      block.end = cur.day;
    } else {
      blocks.push(block);
      block = { start: cur.day, end: cur.day, code: cur.code };
    }
  }
  blocks.push(block);
  return blocks;
}

function renderTimeOffCard() {
  if (!parseResult) return;

  const active = parseResult.entries.filter((e) => e.included !== false);
  const vacations = active.filter((e) => e.category === 'vacation');
  const timeoffs = active.filter((e) => e.category === 'timeoff');
  const absences = active.filter((e) => e.category === 'absence');

  if (vacations.length === 0 && timeoffs.length === 0 && absences.length === 0) {
    timeoffCard.classList.add('hidden');
    return;
  }

  timeoffCard.classList.remove('hidden');

  // Vacation
  if (vacations.length > 0) {
    vacationSection.classList.remove('hidden');
    vacationList.textContent = '';
    const monthNum = String(parseResult.month + 1).padStart(2, '0');
    const blocks = settings.mergeVacationBlocks !== false
      ? groupConsecutiveDays(vacations)
      : vacations.map((v) => ({ start: v.day, end: v.day, code: v.code }));

    for (const blk of blocks) {
      const chip = document.createElement('span');
      chip.className = 'info-chip';
      const startStr = `${String(blk.start).padStart(2, '0')}.${monthNum}.`;
      const endStr = `${String(blk.end).padStart(2, '0')}.${monthNum}.`;
      const label = formatEventTitle(blk.code, settings);
      chip.textContent = blk.start === blk.end
        ? `${startStr} ${label}`
        : `${startStr} – ${endStr} (${blk.end - blk.start + 1} Tage) ${label}`;
      vacationList.appendChild(chip);
    }
  } else {
    vacationSection.classList.add('hidden');
  }

  // TimeOff
  if (timeoffs.length > 0) {
    timeoffSection.classList.remove('hidden');
    timeoffList.textContent = '';
    const monthNum = String(parseResult.month + 1).padStart(2, '0');
    for (const item of timeoffs) {
      const chip = document.createElement('span');
      chip.className = 'info-chip';
      const label = formatEventTitle(item.code, settings);
      chip.textContent = `${String(item.day).padStart(2, '0')}.${monthNum}. ${label}`;
      timeoffList.appendChild(chip);
    }
  } else {
    timeoffSection.classList.add('hidden');
  }

  // Absence (read-only info)
  if (absences.length > 0) {
    absenceSection.classList.remove('hidden');
    absenceList.textContent = '';
    const monthNum = String(parseResult.month + 1).padStart(2, '0');
    for (const item of absences) {
      const chip = document.createElement('span');
      chip.className = 'info-chip';
      chip.textContent = `${String(item.day).padStart(2, '0')}.${monthNum}. ${item.code}`;
      absenceList.appendChild(chip);
    }
  } else {
    absenceSection.classList.add('hidden');
  }
}

function renderMappings() {
  mappingContainer.textContent = '';
  const detected = getAllDetectedCodes();

  if (detected.length === 0) {
    const p = document.createElement('p');
    p.className = 'settings-help';
    p.textContent = 'Noch keine Schichtkürzel erkannt.';
    mappingContainer.appendChild(p);
    return;
  }

  for (const { code, count } of detected) {
    const row = document.createElement('div');
    row.className = 'mapping-item';

    const codeBox = document.createElement('div');
    codeBox.className = 'mapping-code';

    const codeText = document.createElement('span');
    codeText.textContent = code;
    const countText = document.createElement('span');
    countText.className = 'mapping-count';
    countText.textContent = `${count}×`;
    codeBox.append(codeText, countText);

    const inputId = `map-input-${code.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const label = document.createElement('label');
    label.className = 'visually-hidden';
    label.setAttribute('for', inputId);
    label.textContent = `Klarname für ${code}`;

    const input = document.createElement('input');
    input.type = 'text';
    input.id = inputId;
    input.className = 'form-control mapping-input';
    input.placeholder = 'Klarnamen eingeben...';
    input.value = settings.mappings?.[code] ?? '';

    input.addEventListener('input', () => {
      settings.mappings = { ...settings.mappings, [code]: input.value };
      saveSettings(settings);
      renderShiftList();
      renderTimeOffCard();
      updateActionBar();
    });

    row.append(codeBox, label, input);
    mappingContainer.appendChild(row);
  }
}

function syncSettingsControlsFromState() {
  locationInput.value = settings.location ?? '';

  alarmToggle.checked = Boolean(settings.alarmActive);
  alarmOptions.classList.toggle('alarm-options-disabled', !settings.alarmActive);

  const minsStr = String(settings.alarmMinutes ?? 120);
  if (['30', '60', '120'].includes(minsStr)) {
    alarmTime.value = minsStr;
    alarmCustom.classList.add('hidden');
  } else {
    alarmTime.value = 'custom';
    alarmCustom.classList.remove('hidden');
    alarmCustom.value = minsStr;
  }

  includeVacationToggle.checked = settings.includeVacation !== false;
  mergeVacationToggle.checked = settings.mergeVacationBlocks !== false;
  mergeVacationToggle.disabled = settings.includeVacation === false;
  includeTimeoffToggle.checked = settings.includeTimeOff === true;
  mergeSpecialToggle.checked = settings.mergeSpecialDuty !== false;
  includeCodeToggle.checked = settings.includeCodeInTitle === true;

  updateSettingsSummary();
}

function updateSettingsSummary() {
  const loc = (settings.location || '').trim();
  let locPart = 'Kein Ort';
  if (loc) {
    locPart = loc.length > 22 ? `${loc.slice(0, 22).trim()}…` : loc;
  }
  const alarmPart = settings.alarmActive
    ? `Wecker ${settings.alarmMinutes} Min`
    : 'Wecker Aus';
  const bdPart = settings.mergeSpecialDuty !== false ? 'BD kombiniert' : 'BD getrennt';

  settingsSummary.textContent = `${locPart} • ${alarmPart} • ${bdPart}`;
}

function updateActionBar() {
  if (!parseResult) return;
  const count = countExportableEvents(parseResult.entries, settings);
  exportCountLabel.textContent = count === 1 ? '1 Termin bereit' : `${count} Termine bereit`;
  exportBtn.disabled = count === 0;
  shareIcsBtn.disabled = count === 0;

  if (canShareICSFiles()) {
    shareIcsBtn.classList.remove('hidden');
  } else {
    shareIcsBtn.classList.add('hidden');
  }
}

function refreshPhase2() {
  if (!parseResult) return;
  renderMonthYearControls();
  renderWarnings();
  renderKPIBar();
  renderShiftList();
  renderCalendarGrid();
  renderTimeOffCard();
  renderMappings();
  syncSettingsControlsFromState();
  updateActionBar();
}

function enterPhase2() {
  phase1.classList.add('hidden');
  phase2.classList.remove('hidden');
  actionBar.classList.remove('hidden');
  document.body.classList.add('phase2-body');
  exportSuccessHint.classList.add('hidden');
  exportSuccessHint.textContent = '';

  setView('list');
  setSettingsOpen(hasUnknownCodes());
  refreshPhase2();
}

function returnToPhase1() {
  parseResult = null;
  undoState = null;
  editingEntryId = null;
  fileInput.value = '';
  resetPhase1Feedback();
  exportSuccessHint.classList.add('hidden');
  exportSuccessHint.textContent = '';

  phase2.classList.add('hidden');
  actionBar.classList.add('hidden');
  document.body.classList.remove('phase2-body');
  phase1.classList.remove('hidden');
}

function setView(view) {
  currentView = view === 'calendar' ? 'calendar' : 'list';
  const isCalendar = currentView === 'calendar';
  viewListBtn.setAttribute('aria-pressed', isCalendar ? 'false' : 'true');
  viewCalendarBtn.setAttribute('aria-pressed', isCalendar ? 'true' : 'false');
  shiftList.classList.toggle('hidden', isCalendar);
  calendarCard.classList.toggle('hidden', !isCalendar);
}

// ---------- Delete & Undo ----------

function deleteShiftWithUndo(entry) {
  if (!parseResult) return;
  const idx = parseResult.entries.indexOf(entry);
  if (idx === -1) return;

  parseResult.entries.splice(idx, 1);
  undoState = { entry };
  refreshPhase2();

  showToast(`Schicht am ${entry.day}. (${entry.code}) entfernt.`, 'info', {
    undoLabel: 'Rückgängig',
    durationMs: 5000,
    onUndo: () => {
      if (!parseResult || !undoState) return;
      parseResult.entries.push(undoState.entry);
      undoState = null;
      clampAndSortEntries();
      refreshPhase2();
      showToast('Schicht wiederhergestellt.', 'success', { durationMs: 2500 });
    },
  });
}

// ---------- Edit / Add Shift Modal ----------

function updateBdFieldsVisibility() {
  const enabled = editBdEnabled.checked;
  editBdFields.classList.toggle('hidden', !enabled);
  editBdStartTime.required = enabled;
  editBdEndTime.required = enabled;
}

function openEditModal(entry) {
  if (!parseResult) return;
  editingEntryId = entry.id;
  editModalTitle.textContent = 'Schicht bearbeiten';

  const maxDay = daysInMonth(parseResult.year, parseResult.month);
  editDay.max = String(maxDay);
  editDay.value = String(entry.day);
  editCode.value = entry.code;
  editStartTime.value = formatTime(entry.startH ?? 7, entry.startM ?? 0);
  editStartNextday.checked = (entry.startDayOffset || 0) > 0;
  editEndTime.value = formatTime(entry.endH ?? 15, entry.endM ?? 30);
  editEndNextday.checked = (entry.endDayOffset || 0) > 0;

  if (entry.specialDuty) {
    editBdEnabled.checked = true;
    editBdCode.value = entry.specialDuty.code || 'BM';
    editBdStartTime.value = formatTime(entry.specialDuty.startH, entry.specialDuty.startM);
    editBdStartNextday.checked = (entry.specialDuty.startDayOffset || 0) > 0;
    editBdEndTime.value = formatTime(entry.specialDuty.endH, entry.specialDuty.endM);
    editBdEndNextday.checked = (entry.specialDuty.endDayOffset || 0) > 0;
  } else {
    editBdEnabled.checked = false;
    editBdCode.value = 'BM';
    editBdStartTime.value = '00:25';
    editBdStartNextday.checked = true;
    editBdEndTime.value = '08:00';
    editBdEndNextday.checked = true;
  }

  updateBdFieldsVisibility();
  openDialog(editEntryModal);
}

function openAddModal(presetDay = 1) {
  if (!parseResult) return;
  editingEntryId = null;
  editModalTitle.textContent = 'Schicht hinzufügen';

  const maxDay = daysInMonth(parseResult.year, parseResult.month);
  const clampedDay = Math.max(1, Math.min(maxDay, presetDay));
  editDay.max = String(maxDay);
  editDay.value = String(clampedDay);
  editCode.value = 'T';
  editStartTime.value = '07:45';
  editStartNextday.checked = false;
  editEndTime.value = '16:30';
  editEndNextday.checked = false;

  editBdEnabled.checked = false;
  editBdCode.value = 'BM';
  editBdStartTime.value = '00:25';
  editBdStartNextday.checked = true;
  editBdEndTime.value = '08:00';
  editBdEndNextday.checked = true;

  updateBdFieldsVisibility();
  openDialog(editEntryModal);
}

function handleEditFormSubmit(e) {
  e.preventDefault();
  if (!parseResult) return;

  const maxDay = daysInMonth(parseResult.year, parseResult.month);
  const rawDay = Number.parseInt(editDay.value, 10) || 1;
  const day = Math.max(1, Math.min(maxDay, rawDay));
  const weekday = computeWeekday(parseResult.year, parseResult.month, day);
  const code = (editCode.value || '').trim().toUpperCase() || 'DIENST';

  const start = parseTimeInput(editStartTime.value);
  const end = parseTimeInput(editEndTime.value);
  const { startDayOffset, endDayOffset } = normalizeDayOffsets(
    start.h,
    start.m,
    end.h,
    end.m,
    editStartNextday.checked,
    editEndNextday.checked
  );

  let specialDuty;
  if (editBdEnabled.checked) {
    const bdCode = (editBdCode.value || '').trim().toUpperCase() || 'BM';
    const bdStart = parseTimeInput(editBdStartTime.value);
    const bdEnd = parseTimeInput(editBdEndTime.value);
    const bdOffsets = normalizeDayOffsets(
      bdStart.h,
      bdStart.m,
      bdEnd.h,
      bdEnd.m,
      editBdStartNextday.checked,
      editBdEndNextday.checked
    );
    specialDuty = {
      code: bdCode,
      startH: bdStart.h,
      startM: bdStart.m,
      endH: bdEnd.h,
      endM: bdEnd.m,
      startDayOffset: bdOffsets.startDayOffset,
      endDayOffset: bdOffsets.endDayOffset,
    };
  }

  if (editingEntryId) {
    const target = parseResult.entries.find((item) => item.id === editingEntryId);
    if (target) {
      target.day = day;
      target.weekday = weekday;
      target.code = code;
      target.category = 'shift';
      target.startH = start.h;
      target.startM = start.m;
      target.endH = end.h;
      target.endM = end.m;
      target.startDayOffset = startDayOffset;
      target.endDayOffset = endDayOffset;
      target.specialDuty = specialDuty;
      target.included = true;
    }
  } else {
    const newId = `d${String(day).padStart(2, '0')}-${code}-manual-${Date.now()}`;
    parseResult.entries.push({
      id: newId,
      day,
      weekday,
      code,
      category: 'shift',
      startH: start.h,
      startM: start.m,
      endH: end.h,
      endM: end.m,
      startDayOffset,
      endDayOffset,
      specialDuty,
      included: true,
    });
  }

  clampAndSortEntries();
  refreshPhase2();
  editEntryModal.close();
  showToast('Schicht gespeichert.', 'success', { durationMs: 2500 });
}

// ---------- Export & Share ----------

function buildCurrentICS() {
  if (!parseResult) return null;
  const filename = `Dienstplan_${MONTH_NAMES[parseResult.month]}_${parseResult.year}.ics`;
  const icsContent = generateICS(parseResult.entries, settings, {
    year: parseResult.year,
    month: parseResult.month,
  });
  return { filename, icsContent };
}

function showPostExportHint() {
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);

  if (isIOS) {
    exportSuccessHint.textContent = '✓ Gespeichert! Tipp (iOS): Datei in „Dateien“ oder Downloads antippen und in „Kalender“ öffnen.';
  } else if (isAndroid) {
    exportSuccessHint.textContent = '✓ Gespeichert! Tipp (Android): Heruntergeladene .ics-Datei antippen und in Google Kalender importieren.';
  } else {
    exportSuccessHint.textContent = '✓ Kalenderdatei (.ics) gespeichert! Doppelklicke die Datei zum Import in deine Kalender-App.';
  }
  exportSuccessHint.classList.remove('hidden');
}

// ---------- Event Bindings ----------

function initEventListeners() {
  // Dialogs
  setupDialog(instructionsModal);
  setupDialog(legalModal);
  setupDialog(iosInstallModal);
  setupDialog(editEntryModal);

  document.getElementById('open-instructions')?.addEventListener('click', () => {
    openDialog(instructionsModal);
  });

  document.getElementById('open-legal')?.addEventListener('click', () => {
    openDialog(legalModal);
  });

  document.getElementById('share-btn')?.addEventListener('click', async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'DienstSync',
          text: 'Mit DienstSync importierst du deinen ATOSS / ASES Dienstplan in Sekunden offline in den Handy-Kalender!',
          url: window.location.href,
        });
      } catch (err) {
        if (err?.name !== 'AbortError') {
          console.error(err);
        }
      }
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(window.location.href);
      showToast('Link in die Zwischenablage kopiert!', 'success');
    }
  });

  // Upload & Drag-Drop
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });

  dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('dragover');
  });

  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer?.files?.length) {
      handleSelectedFile(e.dataTransfer.files[0]);
    }
  });

  fileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) handleSelectedFile(file);
  });

  copyDebugBtn.addEventListener('click', async () => {
    if (!debugText.value) return;
    try {
      await navigator.clipboard.writeText(debugText.value);
      showToast('Anonymisierte Debug-Daten kopiert!', 'success');
    } catch {
      debugText.select();
      showToast('Text markiert – bitte manuell kopieren.', 'info');
    }
  });

  // Phase 2 Navigation & Month/Year
  backToUploadBtn.addEventListener('click', returnToPhase1);

  monthSelect.addEventListener('change', () => {
    if (!parseResult) return;
    parseResult.month = Number.parseInt(monthSelect.value, 10) || 0;
    clampAndSortEntries();
    refreshPhase2();
  });

  yearInput.addEventListener('change', () => {
    if (!parseResult) return;
    const yr = Number.parseInt(yearInput.value, 10);
    if (Number.isFinite(yr) && yr >= 2000 && yr <= 2099) {
      parseResult.year = yr;
      clampAndSortEntries();
      refreshPhase2();
    } else {
      yearInput.value = String(parseResult.year);
    }
  });

  // View Toggle & Add Shift
  viewListBtn.addEventListener('click', () => setView('list'));
  viewCalendarBtn.addEventListener('click', () => setView('calendar'));
  addShiftBtn.addEventListener('click', () => openAddModal(1));

  // Vacation & TimeOff Toggles
  includeVacationToggle.addEventListener('change', () => {
    settings.includeVacation = includeVacationToggle.checked;
    mergeVacationToggle.disabled = !settings.includeVacation;
    saveSettings(settings);
    updateActionBar();
  });

  mergeVacationToggle.addEventListener('change', () => {
    settings.mergeVacationBlocks = mergeVacationToggle.checked;
    saveSettings(settings);
    renderTimeOffCard();
    updateActionBar();
  });

  includeTimeoffToggle.addEventListener('change', () => {
    settings.includeTimeOff = includeTimeoffToggle.checked;
    saveSettings(settings);
    updateActionBar();
  });

  // Collapsible Settings
  settingsToggleBtn.addEventListener('click', () => {
    const isExpanded = settingsToggleBtn.getAttribute('aria-expanded') === 'true';
    setSettingsOpen(!isExpanded);
  });

  resetMappingsBtn.addEventListener('click', () => {
    settings = resetMappings();
    renderMappings();
    renderShiftList();
    renderTimeOffCard();
    updateActionBar();
    showToast('Standard-Schichtnamen wiederhergestellt.', 'success');
  });

  locationInput.addEventListener('input', () => {
    settings.location = locationInput.value;
    saveSettings(settings);
    updateSettingsSummary();
  });

  clearLocationBtn.addEventListener('click', () => {
    locationInput.value = '';
    settings.location = '';
    saveSettings(settings);
    updateSettingsSummary();
    locationInput.focus();
  });

  alarmToggle.addEventListener('change', () => {
    settings.alarmActive = alarmToggle.checked;
    alarmOptions.classList.toggle('alarm-options-disabled', !settings.alarmActive);
    saveSettings(settings);
    updateSettingsSummary();
  });

  alarmTime.addEventListener('change', () => {
    if (alarmTime.value === 'custom') {
      alarmCustom.classList.remove('hidden');
      const customVal = Number.parseInt(alarmCustom.value, 10);
      if (Number.isFinite(customVal) && customVal > 0) {
        settings.alarmMinutes = customVal;
      }
    } else {
      alarmCustom.classList.add('hidden');
      settings.alarmMinutes = Number.parseInt(alarmTime.value, 10) || 120;
    }
    saveSettings(settings);
    updateSettingsSummary();
  });

  alarmCustom.addEventListener('input', () => {
    const val = Number.parseInt(alarmCustom.value, 10);
    if (Number.isFinite(val) && val > 0) {
      settings.alarmMinutes = val;
      saveSettings(settings);
      updateSettingsSummary();
    }
  });

  mergeSpecialToggle.addEventListener('change', () => {
    settings.mergeSpecialDuty = mergeSpecialToggle.checked;
    saveSettings(settings);
    updateSettingsSummary();
    renderShiftList();
    updateActionBar();
  });

  includeCodeToggle.addEventListener('change', () => {
    settings.includeCodeInTitle = includeCodeToggle.checked;
    saveSettings(settings);
    renderShiftList();
    renderTimeOffCard();
  });

  // Edit Shift Modal
  editBdEnabled.addEventListener('change', updateBdFieldsVisibility);
  editCancelBtn.addEventListener('click', () => editEntryModal.close());
  editEntryForm.addEventListener('submit', handleEditFormSubmit);

  // Export & Share ICS
  exportBtn.addEventListener('click', () => {
    const payload = buildCurrentICS();
    if (!payload) return;
    downloadICSFile(payload.icsContent, payload.filename);
    showPostExportHint();
    showToast('Kalenderdatei (.ics) erstellt!', 'success');
  });

  shareIcsBtn.addEventListener('click', async () => {
    const payload = buildCurrentICS();
    if (!payload) return;
    const shared = await shareICSFile(payload.icsContent, payload.filename);
    if (shared) {
      showPostExportHint();
      showToast('Kalenderdatei geteilt!', 'success');
    } else {
      downloadICSFile(payload.icsContent, payload.filename);
      showPostExportHint();
    }
  });
}

// ---------- Bootstrap ----------

function init() {
  initThemeColorSync();
  initServiceWorker();
  initInstallPrompt();
  initEventListeners();
  handleSharedTargetPDF();
}

init();
