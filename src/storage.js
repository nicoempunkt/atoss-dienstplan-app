/**
 * Persistent settings storage with legacy v1 migration and safe falsy preservation.
 */

export const STORAGE_KEY = 'atoss_settings_v2';

export const DEFAULT_LOCATION =
  'Universitätsmedizin Mainz, Langenbeckstraße 1, 55131 Mainz';

export const DEFAULT_MAPPINGS = Object.freeze({
  T: 'Tagdienst',
  SD: 'Spätdienst',
  FIN: 'Frühdienst Intensiv',
  SIN: 'Spätdienst Intensiv',
  SIT: 'Spätdienst Tag',
  SRI: 'Regeldienst Intensiv',
  SRIN: 'Regeldienst Intensiv',
  SKI: 'Kurzdienst Intensiv',
  SKIN: 'Kurzdienst Intensiv',
  '2DT': '2. Dienst Tag',
  '2DN': '2. Dienst Nacht',
  METT: 'MET Tagdienst',
  METN: 'MET Nachtdienst',
  NA1N: 'NA1 Nachtdienst',
  NA2T: 'NA2 Tagdienst',
  NA2N: 'NA2 Nachtdienst',
  BM: 'Bereitschaftsdienst',
  U: 'Urlaub',
  FA: 'Freizeitausgleich',
  SA: 'Schichtausgleich',
  'B--': 'Bereitschaftsausgleich',
});

export const DEFAULT_SETTINGS = Object.freeze({
  mappings: DEFAULT_MAPPINGS,
  location: DEFAULT_LOCATION,
  alarmActive: false,
  alarmMinutes: 120,
  includeVacation: true,
  mergeVacationBlocks: true,
  includeTimeOff: false,
  mergeSpecialDuty: true,
  includeCodeInTitle: false,
});

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function safeGetItem(key) {
  try {
    if (typeof globalThis.localStorage === 'undefined') return null;
    return globalThis.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(key, value) {
  try {
    if (typeof globalThis.localStorage === 'undefined') return false;
    globalThis.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function sanitizeMappings(rawMappings, { ignoreIdentityValues = false } = {}) {
  const merged = { ...DEFAULT_MAPPINGS };
  if (!isPlainObject(rawMappings)) {
    return merged;
  }
  for (const [code, label] of Object.entries(rawMappings)) {
    if (typeof label !== 'string') continue;
    if (ignoreIdentityValues) {
      const trimmed = label.trim();
      if (!trimmed || trimmed === code) continue;
    }
    merged[code] = label;
  }
  return merged;
}

function normalizeSettings(raw) {
  const src = isPlainObject(raw) ? raw : {};

  const alarmMinutes =
    typeof src.alarmMinutes === 'number' &&
    Number.isFinite(src.alarmMinutes) &&
    src.alarmMinutes >= 0
      ? Math.round(src.alarmMinutes)
      : DEFAULT_SETTINGS.alarmMinutes;

  return {
    mappings: sanitizeMappings(src.mappings),
    location: typeof src.location === 'string' ? src.location : DEFAULT_LOCATION,
    alarmActive:
      typeof src.alarmActive === 'boolean'
        ? src.alarmActive
        : DEFAULT_SETTINGS.alarmActive,
    alarmMinutes,
    includeVacation:
      typeof src.includeVacation === 'boolean'
        ? src.includeVacation
        : DEFAULT_SETTINGS.includeVacation,
    mergeVacationBlocks:
      typeof src.mergeVacationBlocks === 'boolean'
        ? src.mergeVacationBlocks
        : DEFAULT_SETTINGS.mergeVacationBlocks,
    includeTimeOff:
      typeof src.includeTimeOff === 'boolean'
        ? src.includeTimeOff
        : DEFAULT_SETTINGS.includeTimeOff,
    mergeSpecialDuty:
      typeof src.mergeSpecialDuty === 'boolean'
        ? src.mergeSpecialDuty
        : DEFAULT_SETTINGS.mergeSpecialDuty,
    includeCodeInTitle:
      typeof src.includeCodeInTitle === 'boolean'
        ? src.includeCodeInTitle
        : DEFAULT_SETTINGS.includeCodeInTitle,
  };
}

function migrateLegacySettings() {
  const legacyMappingsRaw = safeGetItem('atoss_mappings');
  const legacyLocation = safeGetItem('atoss_location');
  const legacyAlarmActive = safeGetItem('atoss_alarm_active');
  const legacyAlarmTime = safeGetItem('atoss_alarm_time');

  const hasLegacy =
    legacyMappingsRaw !== null ||
    legacyLocation !== null ||
    legacyAlarmActive !== null ||
    legacyAlarmTime !== null;

  if (!hasLegacy) {
    return null;
  }

  let parsedMappings = null;
  if (legacyMappingsRaw !== null) {
    try {
      parsedMappings = JSON.parse(legacyMappingsRaw);
    } catch {
      parsedMappings = null;
    }
  }

  let alarmActive = DEFAULT_SETTINGS.alarmActive;
  if (legacyAlarmActive === 'true') alarmActive = true;
  else if (legacyAlarmActive === 'false') alarmActive = false;

  let alarmMinutes = DEFAULT_SETTINGS.alarmMinutes;
  if (legacyAlarmTime !== null) {
    const parsedMin = Number.parseInt(legacyAlarmTime, 10);
    if (Number.isFinite(parsedMin) && parsedMin >= 0) {
      alarmMinutes = parsedMin;
    }
  }

  return normalizeSettings({
    mappings: sanitizeMappings(parsedMappings, { ignoreIdentityValues: true }),
    location: legacyLocation ?? DEFAULT_LOCATION,
    alarmActive,
    alarmMinutes,
  });
}

/**
 * Loads settings from localStorage (migrating v1 keys on first load).
 * Preserves falsy values like location: '' and boolean false flags.
 * @returns {import('./types').ExportSettings}
 */
export function loadSettings() {
  const raw = safeGetItem(STORAGE_KEY);
  if (raw !== null) {
    try {
      const parsed = JSON.parse(raw);
      if (isPlainObject(parsed)) {
        return normalizeSettings(parsed);
      }
    } catch {
      // Fall through to legacy/defaults if stored JSON is corrupted
    }
  }

  const migrated = migrateLegacySettings();
  if (migrated !== null) {
    saveSettings(migrated);
    return migrated;
  }

  return normalizeSettings(DEFAULT_SETTINGS);
}

/**
 * Persists settings to localStorage.
 * @param {object} settings
 * @returns {boolean}
 */
export function saveSettings(settings) {
  const normalized = normalizeSettings(settings);
  try {
    return safeSetItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    return false;
  }
}

/**
 * Resets shift mappings to DEFAULT_MAPPINGS while preserving other settings.
 * @returns {import('./types').ExportSettings}
 */
export function resetMappings() {
  const current = loadSettings();
  const updated = {
    ...current,
    mappings: { ...DEFAULT_MAPPINGS },
  };
  saveSettings(updated);
  return updated;
}
