// Pure ES Module ATOSS / ASES PDF Roster Parser (Zero external dependencies)

export const MONTH_NAMES = Object.freeze([
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
]);

export const VACATION_CODES = new Set(['U', 'SU', 'BU', 'EU', 'URL', 'URLAUB']);
export const TIMEOFF_CODES = new Set(['FA', 'FZA', 'ZA', 'SA', 'B--', 'GLZ', 'AZV', 'FP']);
export const ABSENCE_CODES = new Set(['K', 'AU', 'KR', 'EZ', 'MS', 'EF']);

const WEEKDAY_NAMES_UTC = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

const MONTH_NAME_MAP = new Map([
  ['januar', 0],
  ['februar', 1],
  ['märz', 2],
  ['maerz', 2],
  ['april', 3],
  ['mai', 4],
  ['juni', 5],
  ['juli', 6],
  ['august', 7],
  ['september', 8],
  ['oktober', 9],
  ['november', 10],
  ['dezember', 11],
]);

const FOOTER_CUTOFF_RE = /^(Summe\s+der\s+Lohnarten|Legende\s+zu|Schlusssalden|Summe\s+Sollzeit|Gedruckt\s+am)/i;
const SIBLING_HEADER_RE = /^(gepl\.?\s*AZ|tats\.?\s*AZ|SOLL|PLAN|IST)$/i;
const TABLE_HEADER_TOKEN_RE = /^(Tag|gepl\.?\s*AZ|Sonderdienst|tats\.?\s*AZ|Lohnarten\/Zuschläge|SOLL|PLAN|PAU|IST|\+\/-|ZKG|MBG|PZK|BD|RB)$/i;
const PII_TEXT_RE = /Pers\.?-?Nr|Stamm-?Nr|sc_emp|\b\d{5,}\b/i;
const FOOTER_PII_RE = /Gedruckt\s+am|von\s+Benutzer|Pers\.?-?Nr|Stamm-?Nr|sc_emp|\b\d{5,}\b/i;
const FOOTER_ROW_LABEL_RE = /^(Gedruckt\s+am|von\s+Benutzer)\b/i;
const REPORT_TITLE_RE = /Salden-?\s+und\s+Lohnartenübersicht/i;
const MONTH_WORD_RE = /(Januar|Februar|März|Maerz|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)/i;
const TIME_RANGE_RE = /(\d{1,2})\s*([:*.])\s*(\d{2})\s*[-–—−]\s*(\d{1,2})\s*([:*.])\s*(\d{2})/;
const SPECIAL_DUTY_RE = /^([A-ZÄÖÜ0-9-]+)\s+(\d{1,2})\s*([:*.])\s*(\d{2})\s*[-–—−]\s*(\d{1,2})\s*([:*.])\s*(\d{2})$/i;

/**
 * Classify a shift start hour into a consistent shift period.
 * @param {number} startH
 * @returns {'early' | 'day' | 'late' | 'night' | 'default'}
 */
export function classifyShiftTime(startH) {
  if (!Number.isFinite(startH)) return 'default';
  if (startH >= 5 && startH < 10) return 'early';
  if (startH >= 10 && startH < 14) return 'day';
  if (startH >= 14 && startH < 19) return 'late';
  return 'night';
}

/**
 * Compute planned duration in minutes for a DutyEntry.
 * Returns 0 for non-shift entries or entries missing numeric primary times.
 * @param {object} entry
 * @param {boolean} [includeSpecialDuty=true]
 * @returns {number}
 */
export function computeEntryMinutes(entry, includeSpecialDuty = true) {
  if (!entry || entry.category !== 'shift') return 0;
  if (
    !Number.isFinite(entry.startH) ||
    !Number.isFinite(entry.startM) ||
    !Number.isFinite(entry.endH) ||
    !Number.isFinite(entry.endM)
  ) {
    return 0;
  }

  const startOffset = Number.isFinite(entry.startDayOffset) ? entry.startDayOffset : 0;
  const endOffset = Number.isFinite(entry.endDayOffset) ? entry.endDayOffset : 0;
  const primaryStart = startOffset * 1440 + entry.startH * 60 + entry.startM;
  const primaryEnd = endOffset * 1440 + entry.endH * 60 + entry.endM;
  let total = Math.max(0, primaryEnd - primaryStart);

  if (includeSpecialDuty && entry.specialDuty) {
    const sd = entry.specialDuty;
    if (
      Number.isFinite(sd.startH) &&
      Number.isFinite(sd.startM) &&
      Number.isFinite(sd.endH) &&
      Number.isFinite(sd.endM)
    ) {
      const sdStartOffset = Number.isFinite(sd.startDayOffset) ? sd.startDayOffset : 0;
      const sdEndOffset = Number.isFinite(sd.endDayOffset) ? sd.endDayOffset : 0;
      const sdStart = sdStartOffset * 1440 + sd.startH * 60 + sd.startM;
      const sdEnd = sdEndOffset * 1440 + sd.endH * 60 + sd.endM;
      total += Math.max(0, sdEnd - sdStart);
    }
  }

  return total;
}

/**
 * Compute summary statistics across included entries (`included !== false`).
 * @param {Array<object>} entries
 * @returns {object}
 */
export function computeStats(entries) {
  const included = Array.isArray(entries) ? entries.filter((e) => e && e.included !== false) : [];
  let shiftCount = 0;
  let specialDutyCount = 0;
  let totalMinutes = 0;
  let vacationDays = 0;
  let timeoffDays = 0;
  let absenceDays = 0;
  let earlyCount = 0;
  let dayCount = 0;
  let lateCount = 0;
  let nightCount = 0;

  for (const entry of included) {
    if (entry.category === 'shift') {
      shiftCount += 1;
      if (entry.specialDuty) specialDutyCount += 1;
      totalMinutes += computeEntryMinutes(entry, true);
      const bucket = classifyShiftTime(entry.startH);
      if (bucket === 'early') earlyCount += 1;
      else if (bucket === 'day') dayCount += 1;
      else if (bucket === 'late') lateCount += 1;
      else if (bucket === 'night') nightCount += 1;
    } else if (entry.category === 'vacation') {
      vacationDays += 1;
    } else if (entry.category === 'timeoff') {
      timeoffDays += 1;
    } else if (entry.category === 'absence') {
      absenceDays += 1;
    }
  }

  return {
    shiftCount,
    specialDutyCount,
    totalMinutes,
    vacationDays,
    timeoffDays,
    absenceDays,
    earlyCount,
    dayCount,
    lateCount,
    nightCount,
  };
}

function normalizeParsedTimes(rawStartH, sep1, rawStartM, rawEndH, sep2, rawEndM) {
  let startH = rawStartH;
  let startM = rawStartM;
  let endH = rawEndH;
  let endM = rawEndM;
  let startDayOffset = sep1 === '*' ? 1 : 0;
  let endDayOffset = sep2 === '*' ? 1 : 0;

  if (endH === 24 && endM === 0) {
    endH = 0;
    endDayOffset = Math.max(endDayOffset, startDayOffset + 1);
  }

  if (
    startH < 0 || startH > 23 ||
    endH < 0 || endH > 23 ||
    startM < 0 || startM > 59 ||
    endM < 0 || endM > 59
  ) {
    return null;
  }

  if (endDayOffset < startDayOffset) {
    endDayOffset = startDayOffset;
  }
  if (endDayOffset * 1440 + endH * 60 + endM <= startDayOffset * 1440 + startH * 60 + startM) {
    endDayOffset = startDayOffset + 1;
  }

  return { startH, startM, endH, endM, startDayOffset, endDayOffset };
}

/**
 * Parse a planned shift time range string like "15:00 - 00*00" or "23*00 - 08*00".
 * @param {string} str
 * @returns {{ startH: number, startM: number, endH: number, endM: number, startDayOffset: number, endDayOffset: number } | null}
 */
export function parseTimeString(str) {
  if (typeof str !== 'string') return null;
  const trimmed = str.trim();
  if (!trimmed || trimmed === '-' || trimmed === '--') return null;

  const m = trimmed.match(TIME_RANGE_RE);
  if (!m) return null;

  return normalizeParsedTimes(
    parseInt(m[1], 10),
    m[2],
    parseInt(m[3], 10),
    parseInt(m[4], 10),
    m[5],
    parseInt(m[6], 10)
  );
}

/**
 * Parse a special duty (Sonderdienst) string like "BM 00*25 - 08*00".
 * @param {string} str
 * @returns {{ code: string, startH: number, startM: number, endH: number, endM: number, startDayOffset: number, endDayOffset: number } | null}
 */
export function parseSpecialDutyString(str) {
  if (typeof str !== 'string') return null;
  const trimmed = str.trim().replace(/\s+/g, ' ');
  if (!trimmed || trimmed === '-' || trimmed === '--') return null;

  const m = trimmed.match(SPECIAL_DUTY_RE);
  if (!m) return null;

  const times = normalizeParsedTimes(
    parseInt(m[2], 10),
    m[3],
    parseInt(m[4], 10),
    parseInt(m[5], 10),
    m[6],
    parseInt(m[7], 10)
  );
  if (!times) return null;

  return {
    code: m[1].toUpperCase(),
    ...times,
  };
}

function normalizePageItems(page) {
  const rawItems = Array.isArray(page?.items) ? page.items : [];
  const out = [];
  for (const it of rawItems) {
    if (!it || typeof it.str !== 'string') continue;
    const str = it.str.normalize('NFC');
    const trimmed = str.trim();
    const x = Number.isFinite(it.x)
      ? it.x
      : (Array.isArray(it.transform) && Number.isFinite(it.transform[4]) ? it.transform[4] : 0);
    const y = Number.isFinite(it.y)
      ? it.y
      : (Array.isArray(it.transform) && Number.isFinite(it.transform[5]) ? it.transform[5] : 0);
    out.push({ str, trimmed, x, y });
  }
  return out;
}

function findTagHeader(items) {
  const candidates = items.filter((it) => it.trimmed === 'Tag' && it.y < 70);
  for (const tagItem of candidates) {
    const hasSibling = items.some(
      (other) =>
        other !== tagItem &&
        Math.abs(other.x - tagItem.x) <= 6 &&
        SIBLING_HEADER_RE.test(other.trimmed)
    );
    if (hasSibling) return tagItem;
  }
  return null;
}

function computeFooterCutoffX(items, tagHeader) {
  let cutoff = Infinity;
  const minX = tagHeader ? tagHeader.x + 5 : -Infinity;
  for (const it of items) {
    if (it.x > minX && FOOTER_CUTOFF_RE.test(it.trimmed)) {
      if (it.x < cutoff) cutoff = it.x;
    }
  }
  return cutoff;
}

function isPrintFooterRow(items, item) {
  return items.some(
    (other) =>
      Math.abs(other.x - item.x) <= 2 &&
      FOOTER_ROW_LABEL_RE.test(other.trimmed)
  );
}

/**
 * Detect month (0..11) and year from PDF text items.
 * @param {Array<object>} pagesItems
 * @param {Date} [now=new Date()]
 * @returns {{ year: number, month: number, monthDetected: boolean }}
 */
export function detectMonthYear(pagesItems, now = new Date()) {
  const pages = Array.isArray(pagesItems) ? pagesItems : [];
  if (pages.length === 0) {
    return { year: now.getFullYear(), month: now.getMonth(), monthDetected: false };
  }

  const page1Items = normalizePageItems(pages[0]).filter((it) => it.trimmed !== '');
  const tagHeader = findTagHeader(page1Items);

  const sortReadingOrder = (list) =>
    [...list].sort((a, b) => (Math.abs(a.x - b.x) > 2 ? a.x - b.x : a.y - b.y));

  // Exclude "Gedruckt am ..." rows so print date never overrides roster month/year
  const nonPrintItems = sortReadingOrder(
    page1Items.filter((it) => !isPrintFooterRow(page1Items, it))
  );

  // Priority 1: Top header area (< tagHeader.x) or full Page 1 joined for "<MonthName> <YYYY>"
  const topHeaderItems = tagHeader
    ? nonPrintItems.filter((it) => it.x < tagHeader.x - 1)
    : nonPrintItems;

  const monthYearRe = /(Januar|Februar|März|Maerz|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)\s+(20\d{2})\b/i;

  const topJoined = topHeaderItems.map((it) => it.trimmed).join(' ');
  let m = topJoined.match(monthYearRe);
  if (m) {
    const monthIdx = MONTH_NAME_MAP.get(m[1].toLowerCase());
    if (monthIdx !== undefined) {
      return { year: parseInt(m[2], 10), month: monthIdx, monthDetected: true };
    }
  }

  const fullJoined = nonPrintItems.map((it) => it.trimmed).join(' ');
  m = fullJoined.match(monthYearRe);
  if (m) {
    const monthIdx = MONTH_NAME_MAP.get(m[1].toLowerCase());
    if (monthIdx !== undefined) {
      return { year: parseInt(m[2], 10), month: monthIdx, monthDetected: true };
    }
  }

  // Priority 2: Numeric dates tied to ATOSS balance rows or Stichtag
  const balanceDateRe = /\b\d{2}\.(0[1-9]|1[0-2])\.(20\d{2})\s+(?:Saldenvorträge|Zwischensalden|Neue\s+Startwerte|Schlusssalden)/i;
  const stichtagRe = /Stichtag\s+\d{2}\.(0[1-9]|1[0-2])\.(20\d{2})/i;
  for (const page of pages) {
    const pItems = sortReadingOrder(normalizePageItems(page).filter((it) => it.trimmed !== ''));
    const filtered = pItems.filter((it) => !isPrintFooterRow(pItems, it));
    const joined = filtered.map((it) => it.trimmed).join(' ');
    const bm = joined.match(balanceDateRe) || joined.match(stichtagRe);
    if (bm) {
      return {
        year: parseInt(bm[2], 10),
        month: parseInt(bm[1], 10) - 1,
        monthDetected: true,
      };
    }
  }

  // Priority 3: Month name in top header + standalone 20xx year in top header
  const topScope = tagHeader
    ? topHeaderItems
    : nonPrintItems.slice(0, Math.max(10, Math.ceil(nonPrintItems.length * 0.3)));

  let foundMonth = null;
  let foundYear = null;
  for (const it of topScope) {
    if (foundMonth === null) {
      const mm = it.trimmed.match(MONTH_WORD_RE);
      if (mm) {
        const idx = MONTH_NAME_MAP.get(mm[1].toLowerCase());
        if (idx !== undefined) foundMonth = idx;
      }
    }
    if (foundYear === null) {
      const ym = it.trimmed.match(/\b(20\d{2})\b/);
      if (ym) foundYear = parseInt(ym[1], 10);
    }
  }
  if (foundMonth !== null && foundYear !== null) {
    return { year: foundYear, month: foundMonth, monthDetected: true };
  }

  return { year: now.getFullYear(), month: now.getMonth(), monthDetected: false };
}

function isMonthYearHeaderItem(trimmed) {
  if (/^(Januar|Februar|März|Maerz|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)$/i.test(trimmed)) {
    return true;
  }
  if (/^20\d{2}$/.test(trimmed)) return true;
  if (/^(Januar|Februar|März|Maerz|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)\s+20\d{2}$/i.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * Produce an anonymized coordinate dump for debugging parse issues without leaking PII.
 * @param {Array<object>} pagesItems
 * @returns {string}
 */
export function anonymizeDebugPages(pagesItems) {
  const pages = Array.isArray(pagesItems) ? pagesItems : [];
  const lines = [];

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const page = pages[pIdx];
    const pageNum = page?.pageNum ?? (pIdx + 1);
    const items = normalizePageItems(page).filter((it) => it.trimmed !== '');
    const tagHeader = findTagHeader(items);
    const footerCutoffX = tagHeader ? computeFooterCutoffX(items, tagHeader) : Infinity;

    lines.push(`--- Page ${pageNum} (rotate=${page?.rotate ?? 0}, items=${items.length}, atoss=${Boolean(tagHeader)}) ---`);

    const sorted = [...items].sort((a, b) => (Math.abs(a.x - b.x) > 1 ? a.x - b.x : a.y - b.y));

    if (tagHeader) {
      for (const it of sorted) {
        const isHeaderBand = Math.abs(it.x - tagHeader.x) <= 6;
        const isTopMeta = it.x < tagHeader.x - 2;
        const isFooterZone = it.x >= footerCutoffX - 1;
        const isPrintLine = isPrintFooterRow(items, it);

        let text = it.trimmed;

        if (PII_TEXT_RE.test(text)) {
          text = '[REDACTED]';
        } else if (isTopMeta) {
          if (
            !isMonthYearHeaderItem(text) &&
            !REPORT_TITLE_RE.test(text) &&
            !(isHeaderBand && TABLE_HEADER_TOKEN_RE.test(text))
          ) {
            text = '[REDACTED]';
          }
        } else if (isHeaderBand) {
          // Keep table column headers at [tagHeader.x - 2, tagHeader.x + 6]
        } else if (isFooterZone && (FOOTER_PII_RE.test(text) || isPrintLine)) {
          text = '[REDACTED]';
        }

        lines.push(`[${it.x.toFixed(1)}, ${it.y.toFixed(1)}] ${text}`);
      }
    } else {
      // Generic fallback page: keep time ranges, month/year, day/weekday/code tokens; redact PII/metadata
      for (const it of sorted) {
        let text = it.trimmed;
        const hasTime = TIME_RANGE_RE.test(text);
        const isDayOrWd = /^(0?[1-9]|[12]\d|3[01])\.?$|^(Mo|Di|Mi|Do|Fr|Sa|So)\.?$/i.test(text);
        const isShortCode = /^[A-ZÄÖÜ0-9-]{1,6}$/.test(text) && !/^\d{5,}$/.test(text);
        const isKeep = hasTime || isDayOrWd || isShortCode || isMonthYearHeaderItem(text) || REPORT_TITLE_RE.test(text);

        if (FOOTER_PII_RE.test(text) || isPrintFooterRow(items, it) || !isKeep) {
          text = '[REDACTED]';
        }
        lines.push(`[${it.x.toFixed(1)}, ${it.y.toFixed(1)}] ${text}`);
      }
    }
  }

  return lines.join('\n');
}

function normalizeWeekday(raw) {
  const clean = raw.replace(/\.$/, '').trim();
  if (clean.length < 2) return clean;
  return clean[0].toUpperCase() + clean.slice(1).toLowerCase();
}

function extractAtossRosterPage(items, tagHeader) {
  const footerCutoffX = computeFooterCutoffX(items, tagHeader);

  // Locate dynamic column headers in the header band
  const headerBand = items.filter((it) => Math.abs(it.x - tagHeader.x) <= 6);
  const geplHeader = headerBand.find((it) => /^gepl\.?\s*AZ$/i.test(it.trimmed));
  const sonderHeader = headerBand.find((it) => /^Sonderdienst$/i.test(it.trimmed));
  const tatsHeader = headerBand.find((it) => /^tats\.?\s*AZ$/i.test(it.trimmed));

  const tagY = tagHeader.y;
  const geplY = geplHeader ? geplHeader.y : tagY + 40.4;
  const sonderY = sonderHeader ? sonderHeader.y : geplY + 45.5;
  const tatsY = tatsHeader ? tatsHeader.y : sonderY + 80.8;

  const weekdayMaxY = tagY - 6;
  const dayMinY = tagY - 6;
  const dayMaxY = tagY + 10;
  const codeMinY = tagY + 10;
  const codeMaxY = geplY - 12;
  const geplMinY = geplY - 12;
  const geplMaxY = sonderY - 10;
  const sonderMinY = sonderY - 10;
  const sonderMaxY = tatsY - 18;

  const bodyItems = items.filter(
    (it) => it.x > tagHeader.x + 5 && it.x < footerCutoffX - 1 && it.y < sonderMaxY && it.trimmed !== ''
  );

  const weekdayItems = bodyItems.filter(
    (it) => it.y < weekdayMaxY && /^(Mo|Di|Mi|Do|Fr|Sa|So)\.?$/i.test(it.trimmed)
  );
  const dayItems = bodyItems.filter(
    (it) => it.y >= dayMinY && it.y < dayMaxY && /^(0?[1-9]|[12]\d|3[01])$/.test(it.trimmed)
  );

  // Pair each day item with a weekday item within |wd.x - day.x| <= 2.5
  const anchors = [];
  for (const dayItem of dayItems) {
    let bestWd = null;
    let bestDist = Infinity;
    for (const wd of weekdayItems) {
      const dist = Math.abs(wd.x - dayItem.x);
      if (dist <= 2.5 && dist < bestDist) {
        bestDist = dist;
        bestWd = wd;
      }
    }
    if (bestWd) {
      anchors.push({
        x: dayItem.x,
        day: parseInt(dayItem.trimmed, 10),
        weekday: normalizeWeekday(bestWd.trimmed),
      });
    }
  }

  anchors.sort((a, b) => a.x - b.x);

  const codeColItems = bodyItems.filter((it) => it.y >= codeMinY && it.y < codeMaxY);
  const geplColItems = bodyItems.filter((it) => it.y >= geplMinY && it.y < geplMaxY);
  const sonderColItems = bodyItems.filter((it) => it.y >= sonderMinY && it.y < sonderMaxY);

  const pageEntries = [];

  for (let i = 0; i < anchors.length; i++) {
    const anchor = anchors[i];
    const anchorX = anchor.x;
    const prevMid = i > 0 ? (anchors[i - 1].x + anchorX) / 2 : -Infinity;
    const nextMid = i < anchors.length - 1 ? (anchorX + anchors[i + 1].x) / 2 : Infinity;

    const codeMinX = Math.max(anchorX - 6.5, prevMid + 0.5);
    const codeMaxX = Math.min(anchorX + 6.5, nextMid - 0.5);

    const matchedCodeItems = codeColItems
      .filter((it) => it.x >= codeMinX && it.x <= codeMaxX)
      .sort((a, b) => (Math.abs(a.x - b.x) > 0.5 ? a.x - b.x : a.y - b.y));
    const rawCode = matchedCodeItems.map((it) => it.trimmed).join('');

    const matchedGeplItems = geplColItems
      .filter((it) => Math.abs(it.x - anchorX) <= 3.0)
      .sort((a, b) => a.y - b.y);
    const geplStr = matchedGeplItems.map((it) => it.trimmed).join(' ').trim();
    const geplTime = parseTimeString(geplStr);

    const matchedSonderItems = sonderColItems
      .filter((it) => Math.abs(it.x - anchorX) <= 3.0)
      .sort((a, b) => a.y - b.y);
    const sonderStr = matchedSonderItems.map((it) => it.trimmed).join(' ').trim();
    const specialDuty = parseSpecialDutyString(sonderStr);

    const upperCode = rawCode.toUpperCase();

    if ((!rawCode || rawCode === '-' || rawCode === '--') && !geplTime && !specialDuty) {
      continue;
    }

    if (VACATION_CODES.has(upperCode)) {
      pageEntries.push({
        id: '',
        day: anchor.day,
        weekday: anchor.weekday,
        code: upperCode,
        category: 'vacation',
        startDayOffset: 0,
        endDayOffset: 0,
        included: true,
      });
    } else if (TIMEOFF_CODES.has(upperCode)) {
      pageEntries.push({
        id: '',
        day: anchor.day,
        weekday: anchor.weekday,
        code: upperCode,
        category: 'timeoff',
        startDayOffset: 0,
        endDayOffset: 0,
        included: true,
      });
    } else if (ABSENCE_CODES.has(upperCode)) {
      pageEntries.push({
        id: '',
        day: anchor.day,
        weekday: anchor.weekday,
        code: upperCode,
        category: 'absence',
        startDayOffset: 0,
        endDayOffset: 0,
        included: true,
      });
    } else if (geplTime) {
      const code = rawCode && rawCode !== '-' && rawCode !== '--'
        ? rawCode
        : (specialDuty ? specialDuty.code : 'DIENST');
      const entry = {
        id: '',
        day: anchor.day,
        weekday: anchor.weekday,
        code,
        category: 'shift',
        startH: geplTime.startH,
        startM: geplTime.startM,
        endH: geplTime.endH,
        endM: geplTime.endM,
        startDayOffset: geplTime.startDayOffset,
        endDayOffset: geplTime.endDayOffset,
        included: true,
      };
      if (specialDuty) {
        entry.specialDuty = specialDuty;
      }
      pageEntries.push(entry);
    } else if (specialDuty) {
      // Standalone specialDuty invariant: promote to primary shift fields with specialDuty undefined
      const code = rawCode && rawCode !== '-' && rawCode !== '--' ? rawCode : specialDuty.code;
      pageEntries.push({
        id: '',
        day: anchor.day,
        weekday: anchor.weekday,
        code,
        category: 'shift',
        startH: specialDuty.startH,
        startM: specialDuty.startM,
        endH: specialDuty.endH,
        endM: specialDuty.endM,
        startDayOffset: specialDuty.startDayOffset,
        endDayOffset: specialDuty.endDayOffset,
        included: true,
      });
    }
  }

  return pageEntries;
}

function variance(values) {
  if (values.length < 2) return 0;
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length;
  return values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
}

function extractGenericFallback(pages, year, month) {
  const entries = [];

  for (const page of pages) {
    const items = normalizePageItems(page).filter((it) => it.trimmed !== '');
    const timeItems = [];
    for (const it of items) {
      const parsed = parseTimeString(it.trimmed);
      if (parsed) timeItems.push({ ...it, parsed });
    }
    if (timeItems.length === 0) continue;

    // Determine row axis via variance of x vs y on time-range items;
    // when < 2 distinct time rows exist, align with whichever axis pairs a day number
    let rowAxis;
    if (timeItems.length >= 2) {
      const varX = variance(timeItems.map((it) => it.x));
      const varY = variance(timeItems.map((it) => it.y));
      if (varX !== varY) {
        rowAxis = varX > varY ? 'x' : 'y';
      }
    }
    if (!rowAxis) {
      const t0 = timeItems[0];
      const dayOnX = items.some(
        (it) => it !== t0 && Math.abs(it.x - t0.x) <= 5 && /^(0?[1-9]|[12]\d|3[01])\.?$/.test(it.trimmed)
      );
      const dayOnY = items.some(
        (it) => it !== t0 && Math.abs(it.y - t0.y) <= 5 && /^(0?[1-9]|[12]\d|3[01])\.?$/.test(it.trimmed)
      );
      if (dayOnX && !dayOnY) rowAxis = 'x';
      else if (dayOnY && !dayOnX) rowAxis = 'y';
      else rowAxis = (page?.rotate === 90 || page?.rotate === 270) ? 'x' : 'y';
    }

    for (const tItem of timeItems) {
      const rowVal = tItem[rowAxis];
      const rowItems = items.filter((it) => it !== tItem && Math.abs(it[rowAxis] - rowVal) <= 5);

      let day = null;
      let weekday = null;
      let code = null;

      for (const rItem of rowItems) {
        if (day === null && /^(0?[1-9]|[12]\d|3[01])\.?$/.test(rItem.trimmed)) {
          day = parseInt(rItem.trimmed, 10);
          continue;
        }
        if (weekday === null && /^(Mo|Di|Mi|Do|Fr|Sa|So)\.?$/i.test(rItem.trimmed)) {
          weekday = normalizeWeekday(rItem.trimmed);
          continue;
        }
        if (
          code === null &&
          /^[A-ZÄÖÜ0-9-]{1,8}$/i.test(rItem.trimmed) &&
          !TIME_RANGE_RE.test(rItem.trimmed)
        ) {
          code = rItem.trimmed;
        }
      }

      if (day === null) continue;

      if (!weekday) {
        const dt = new Date(Date.UTC(year, month, day));
        weekday = WEEKDAY_NAMES_UTC[dt.getUTCDay()];
      }

      const finalCode = code || 'DIENST';
      const upperCode = finalCode.toUpperCase();

      if (VACATION_CODES.has(upperCode)) {
        entries.push({
          id: '',
          day,
          weekday,
          code: upperCode,
          category: 'vacation',
          startDayOffset: 0,
          endDayOffset: 0,
          included: true,
        });
      } else if (TIMEOFF_CODES.has(upperCode)) {
        entries.push({
          id: '',
          day,
          weekday,
          code: upperCode,
          category: 'timeoff',
          startDayOffset: 0,
          endDayOffset: 0,
          included: true,
        });
      } else if (ABSENCE_CODES.has(upperCode)) {
        entries.push({
          id: '',
          day,
          weekday,
          code: upperCode,
          category: 'absence',
          startDayOffset: 0,
          endDayOffset: 0,
          included: true,
        });
      } else {
        entries.push({
          id: '',
          day,
          weekday,
          code: finalCode,
          category: 'shift',
          startH: tItem.parsed.startH,
          startM: tItem.parsed.startM,
          endH: tItem.parsed.endH,
          endM: tItem.parsed.endM,
          startDayOffset: tItem.parsed.startDayOffset,
          endDayOffset: tItem.parsed.endDayOffset,
          included: true,
        });
      }
    }
  }

  return entries;
}

function finalizeEntries(entries) {
  entries.sort((a, b) => {
    if (a.day !== b.day) return a.day - b.day;
    const aMin = Number.isFinite(a.startH)
      ? a.startDayOffset * 1440 + a.startH * 60 + (a.startM ?? 0)
      : -1;
    const bMin = Number.isFinite(b.startH)
      ? b.startDayOffset * 1440 + b.startH * 60 + (b.startM ?? 0)
      : -1;
    return aMin - bMin;
  });

  const daySlotCounts = new Map();
  for (const entry of entries) {
    const slot = daySlotCounts.get(entry.day) ?? 0;
    daySlotCounts.set(entry.day, slot + 1);
    const dd = String(entry.day).padStart(2, '0');
    entry.id = `d${dd}-${entry.code}-${slot}`;
  }
}

/**
 * Pure, synchronous extraction of duties from extracted PDF page text items.
 * @param {Array<object>} pagesItems
 * @param {{ now?: Date }} [options]
 * @returns {object} ParseResult
 */
export function extractDutiesFromPages(pagesItems, options = {}) {
  const pages = Array.isArray(pagesItems) ? pagesItems : [];
  const now = options?.now instanceof Date ? options.now : new Date();
  const rawDebugText = anonymizeDebugPages(pages);

  const totalNonEmptyItems = pages.reduce(
    (sum, p) => sum + normalizePageItems(p).filter((it) => it.trimmed !== '').length,
    0
  );

  if (totalNonEmptyItems === 0) {
    const err = new Error(
      'Keine lesbaren Textdaten im PDF gefunden (möglicherweise ein reiner Scan ohne Texterkennung).'
    );
    err.rawDebugText = rawDebugText;
    throw err;
  }

  const { year, month, monthDetected } = detectMonthYear(pages, now);
  const warnings = [];
  if (!monthDetected) {
    warnings.push('Monat/Jahr konnte nicht sicher erkannt werden – aktueller Monat wurde als Fallback gewählt.');
  }

  const normalizedPages = pages.map((p) => ({
    items: normalizePageItems(p),
  }));

  const pageHeaders = normalizedPages.map((np) => findTagHeader(np.items));
  const hasAnyAtossHeader = pageHeaders.some(Boolean);

  let reportType = 'atoss-roster';
  let entries = [];

  if (hasAnyAtossHeader) {
    for (let i = 0; i < normalizedPages.length; i++) {
      const tagHeader = pageHeaders[i];
      if (!tagHeader) continue;
      entries.push(...extractAtossRosterPage(normalizedPages[i].items, tagHeader));
    }
  } else {
    reportType = 'generic-fallback';
    warnings.push('ATOSS-Tabellenkopf nicht gefunden – Fallback-Erkennung verwendet. Bitte Zeiten sorgfältig prüfen.');
    entries = extractGenericFallback(pages, year, month);
  }

  if (entries.length === 0) {
    const err = new Error('Keine Schichten oder Termine im PDF gefunden.');
    err.rawDebugText = rawDebugText;
    throw err;
  }

  finalizeEntries(entries);
  const stats = computeStats(entries);

  return {
    year,
    month,
    monthDetected,
    reportType,
    entries,
    stats,
    warnings,
    rawDebugText,
  };
}

/**
 * Parse a PDF binary buffer using pdf.js and return a structured ParseResult.
 * @param {ArrayBuffer | Uint8Array} arrayBuffer
 * @param {object} [pdfjs=globalThis.pdfjsLib]
 * @param {(page: number, total: number) => void} [onProgress]
 * @returns {Promise<object>} ParseResult
 */
export async function parsePDFBuffer(arrayBuffer, pdfjs = globalThis.pdfjsLib, onProgress) {
  let bytes;
  if (arrayBuffer instanceof Uint8Array) {
    bytes = arrayBuffer;
  } else if (arrayBuffer instanceof ArrayBuffer) {
    bytes = new Uint8Array(arrayBuffer);
  } else if (ArrayBuffer.isView(arrayBuffer)) {
    bytes = new Uint8Array(arrayBuffer.buffer, arrayBuffer.byteOffset, arrayBuffer.byteLength);
  } else {
    throw new Error('Ungültige Eingabedaten: Es wurde kein gültiger PDF-Puffer übergeben.');
  }

  if (bytes.byteLength < 5) {
    throw new Error('Die ausgewählte Datei ist zu klein oder leer und kein gültiges PDF.');
  }

  // Validate %PDF- magic header
  if (
    bytes[0] !== 0x25 || // %
    bytes[1] !== 0x50 || // P
    bytes[2] !== 0x44 || // D
    bytes[3] !== 0x46 || // F
    bytes[4] !== 0x2d    // -
  ) {
    throw new Error('Ungültiges Dateiformat: Die Datei beginnt nicht mit einem %PDF-Header.');
  }

  if (!pdfjs || typeof pdfjs.getDocument !== 'function') {
    throw new Error('PDF-Engine (pdf.js) ist nicht verfügbar.');
  }

  let pdf;
  try {
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
    pdf = await loadingTask.promise;
  } catch (err) {
    if (err?.name === 'PasswordException' || /password/i.test(err?.message || '')) {
      throw new Error('Das PDF ist passwortgeschützt und kann nicht entschlüsselt werden.');
    }
    throw new Error(`PDF konnte nicht geladen werden: ${err?.message || 'Unbekannter Fehler'}`);
  }

  const totalPages = pdf.numPages || 0;
  const pagesItems = [];
  let totalItems = 0;

  for (let p = 1; p <= totalPages; p++) {
    if (typeof onProgress === 'function') {
      onProgress(p, totalPages);
    }
    const page = await pdf.getPage(p);
    const textContent = await page.getTextContent();
    const items = Array.isArray(textContent?.items) ? textContent.items : [];
    totalItems += items.filter((it) => typeof it?.str === 'string' && it.str.trim() !== '').length;
    pagesItems.push({
      pageNum: p,
      rotate: page.rotate ?? 0,
      items,
    });
  }

  if (totalItems === 0) {
    throw new Error(
      'Keine lesbaren Textdaten im PDF gefunden (möglicherweise ein reiner Scan ohne Texterkennung).'
    );
  }

  return extractDutiesFromPages(pagesItems);
}
