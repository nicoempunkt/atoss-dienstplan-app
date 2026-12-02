/**
 * RFC 5545 iCalendar (.ics) generator & export helpers.
 * Zero runtime dependency on src/parser.js.
 */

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

const textEncoder = new TextEncoder();

function pad2(value) {
  return String(value).padStart(2, '0');
}

function pad4(value) {
  return String(value).padStart(4, '0');
}

function formatHHMM(h, m) {
  return `${pad2(h)}:${pad2(m)}`;
}

/**
 * Escapes text values per RFC 5545 Section 3.3.11.
 * @param {string} value
 * @returns {string}
 */
export function escapeICSText(value) {
  if (value == null) return '';
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/**
 * Folds an iCalendar content line at 75 UTF-8 octets without splitting
 * multi-byte UTF-8 code points.
 * @param {string} line
 * @returns {string}
 */
export function foldLine(line) {
  if (!line) return '';
  if (textEncoder.encode(line).length <= 75) {
    return line;
  }

  const chunks = [];
  let currentChunk = '';
  let currentBytes = 0;
  let maxBytes = 75;

  for (const cp of line) {
    const cpBytes = textEncoder.encode(cp).length;
    if (currentBytes + cpBytes > maxBytes && currentChunk.length > 0) {
      chunks.push(currentChunk);
      currentChunk = cp;
      currentBytes = cpBytes;
      maxBytes = 74; // Continuation lines start with a single leading space (1 octet)
    } else {
      currentChunk += cp;
      currentBytes += cpBytes;
    }
  }

  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }

  return chunks.join('\r\n ');
}

/**
 * Formats a Date as UTC timestamp YYYYMMDDTHHMMSSZ.
 * @param {Date} date
 * @returns {string}
 */
export function formatUTCDateTime(date) {
  const d = date instanceof Date ? date : new Date(date);
  return (
    `${pad4(d.getUTCFullYear())}` +
    `${pad2(d.getUTCMonth() + 1)}` +
    `${pad2(d.getUTCDate())}T` +
    `${pad2(d.getUTCHours())}` +
    `${pad2(d.getUTCMinutes())}` +
    `${pad2(d.getUTCSeconds())}Z`
  );
}

/**
 * Calendar-safe YYYYMMDD using Date.UTC so DST transitions never shift days.
 * @param {number} year
 * @param {number} month 0-based (0..11)
 * @param {number} dayOffsetTotal 1-based day + offset
 * @returns {string}
 */
export function formatICSDate(year, month, dayOffsetTotal) {
  const d = new Date(Date.UTC(year, month, dayOffsetTotal));
  return (
    `${pad4(d.getUTCFullYear())}` +
    `${pad2(d.getUTCMonth() + 1)}` +
    `${pad2(d.getUTCDate())}`
  );
}

/**
 * Formats YYYYMMDDTHHMM00 using calendar-safe UTC date math.
 * @param {number} year
 * @param {number} month 0-based (0..11)
 * @param {number} dayOffsetTotal 1-based day + offset
 * @param {number} h
 * @param {number} m
 * @returns {string}
 */
export function formatLocalDateTime(year, month, dayOffsetTotal, h, m) {
  return `${formatICSDate(year, month, dayOffsetTotal)}T${pad2(h)}${pad2(m)}00`;
}

/**
 * Returns the VTIMEZONE component lines for Europe/Berlin.
 * @returns {string[]}
 */
export function buildVTimezoneBerlin() {
  return [
    'BEGIN:VTIMEZONE',
    'TZID:Europe/Berlin',
    'X-LIC-LOCATION:Europe/Berlin',
    'BEGIN:DAYLIGHT',
    'TZOFFSETFROM:+0100',
    'TZOFFSETTO:+0200',
    'TZNAME:CEST',
    'DTSTART:19700329T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
    'END:DAYLIGHT',
    'BEGIN:STANDARD',
    'TZOFFSETFROM:+0200',
    'TZOFFSETTO:+0100',
    'TZNAME:CET',
    'DTSTART:19701025T030000',
    'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];
}

function resolveMappedLabel(code, settings) {
  const mapped = settings?.mappings?.[code];
  if (typeof mapped !== 'string') return null;
  const trimmed = mapped.trim();
  return trimmed && trimmed !== code ? trimmed : null;
}

/**
 * Formats event SUMMARY without emitting redundant [CODE] for unmapped codes.
 * @param {string} code
 * @param {object} settings
 * @param {string} [specialDutyCode]
 * @returns {string}
 */
export function formatEventTitle(code, settings, specialDutyCode) {
  const mappedPrimary = resolveMappedLabel(code, settings);

  if (specialDutyCode) {
    const mappedSpecial = resolveMappedLabel(specialDutyCode, settings);
    const shiftLabel = mappedPrimary ?? code;
    const bdLabel = mappedSpecial ?? specialDutyCode;
    const base = `${shiftLabel} + ${bdLabel}`;
    if (settings?.includeCodeInTitle && (mappedPrimary || mappedSpecial)) {
      return `${base} [${code}+${specialDutyCode}]`;
    }
    return base;
  }

  if (!mappedPrimary) {
    return code;
  }
  return settings?.includeCodeInTitle ? `${mappedPrimary} [${code}]` : mappedPrimary;
}

function hasValidShiftTimes(entry) {
  return (
    Number.isFinite(entry?.startH) &&
    Number.isFinite(entry?.startM) &&
    Number.isFinite(entry?.endH) &&
    Number.isFinite(entry?.endM)
  );
}

function hasValidSpecialDuty(sd) {
  return Boolean(
    sd &&
    typeof sd.code === 'string' &&
    sd.code.trim() !== '' &&
    Number.isFinite(sd.startH) &&
    Number.isFinite(sd.startM) &&
    Number.isFinite(sd.endH) &&
    Number.isFinite(sd.endM)
  );
}

function isAdjacentSpecialDuty(entry) {
  const sd = entry?.specialDuty;
  if (!hasValidShiftTimes(entry) || !hasValidSpecialDuty(sd)) {
    return false;
  }
  const entryEndMin = (entry.endDayOffset ?? 0) * 1440 + entry.endH * 60 + entry.endM;
  const sdStartMin = (sd.startDayOffset ?? 0) * 1440 + sd.startH * 60 + sd.startM;
  const gap = sdStartMin - entryEndMin;
  return gap >= 0 && gap <= 15;
}

function groupVacationEntries(vacationEntries, mergeBlocks) {
  const sorted = vacationEntries.toSorted((a, b) => a.day - b.day);
  if (!mergeBlocks) {
    return sorted.map((entry) => ({
      startDay: entry.day,
      endDay: entry.day,
      code: entry.code,
    }));
  }

  const blocks = [];
  for (const entry of sorted) {
    const last = blocks.at(-1);
    if (last && (entry.day === last.endDay + 1 || entry.day === last.endDay)) {
      last.endDay = Math.max(last.endDay, entry.day);
    } else {
      blocks.push({
        startDay: entry.day,
        endDay: entry.day,
        code: entry.code,
      });
    }
  }
  return blocks;
}

function normalizeAlarmMinutes(settings) {
  const raw = Number(settings?.alarmMinutes);
  if (Number.isFinite(raw) && raw >= 0) {
    return Math.round(raw);
  }
  return 120;
}

function appendValarm(lines, alarmMinutes) {
  lines.push('BEGIN:VALARM');
  lines.push('ACTION:DISPLAY');
  lines.push(`TRIGGER:-PT${alarmMinutes}M`);
  lines.push('DESCRIPTION:Dienst beginnt bald');
  lines.push('END:VALARM');
}

/**
 * Counts the exact number of VEVENT blocks that generateICS() will emit.
 * @param {Array} entries
 * @param {object} settings
 * @returns {number}
 */
export function countExportableEvents(entries, settings) {
  const active = (entries ?? []).filter((e) => e && e.included !== false);
  const mergeSpecialDuty = settings?.mergeSpecialDuty !== false;
  const includeVacation = settings?.includeVacation !== false;
  const mergeVacationBlocks = settings?.mergeVacationBlocks !== false;
  const includeTimeOff = settings?.includeTimeOff === true;

  let count = 0;
  const vacationEntries = [];

  for (const entry of active) {
    if (entry.category === 'shift') {
      if (!hasValidShiftTimes(entry)) continue;
      if (hasValidSpecialDuty(entry.specialDuty)) {
        if (mergeSpecialDuty && isAdjacentSpecialDuty(entry)) {
          count += 1;
        } else {
          count += 2;
        }
      } else {
        count += 1;
      }
    } else if (entry.category === 'vacation') {
      if (includeVacation) {
        vacationEntries.push(entry);
      }
    } else if (entry.category === 'timeoff') {
      if (includeTimeOff) {
        count += 1;
      }
    }
  }

  if (includeVacation && vacationEntries.length > 0) {
    count += groupVacationEntries(vacationEntries, mergeVacationBlocks).length;
  }

  return count;
}

/**
 * Generates an RFC 5545 compliant .ics calendar string.
 * @param {Array} entries
 * @param {object} settings
 * @param {{ year: number, month: number, now?: Date }} context
 * @returns {string}
 */
export function generateICS(entries, settings, context) {
  const year = context.year;
  const month = context.month;
  const dtstamp = formatUTCDateTime(context?.now ?? new Date());
  const yyyymm = `${pad4(year)}${pad2(month + 1)}`;

  const mergeSpecialDuty = settings?.mergeSpecialDuty !== false;
  const includeVacation = settings?.includeVacation !== false;
  const mergeVacationBlocks = settings?.mergeVacationBlocks !== false;
  const includeTimeOff = settings?.includeTimeOff === true;
  const alarmActive = settings?.alarmActive === true;
  const alarmMinutes = normalizeAlarmMinutes(settings);
  const location = typeof settings?.location === 'string' ? settings.location.trim() : '';

  const monthLabel = MONTH_NAMES[month] ?? '';
  const calName = monthLabel ? `Dienstplan ${monthLabel} ${year}` : `Dienstplan ${year}`;

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ATOSS Dienstplan Konverter//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeICSText(calName)}`,
    'X-WR-TIMEZONE:Europe/Berlin',
    ...buildVTimezoneBerlin(),
  ];

  const active = (entries ?? []).filter((e) => e && e.included !== false);
  const dayShiftSlot = new Map();
  const vacationEntries = [];
  const timeoffDayCount = new Map();

  for (const entry of active) {
    if (entry.category === 'shift') {
      if (!hasValidShiftTimes(entry)) continue;

      const slot = dayShiftSlot.get(entry.day) ?? 0;
      dayShiftSlot.set(entry.day, slot + 1);
      const dd = pad2(entry.day);
      const sd = entry.specialDuty;
      const hasSD = hasValidSpecialDuty(sd);

      if (hasSD && mergeSpecialDuty && isAdjacentSpecialDuty(entry)) {
        const dtStart = formatLocalDateTime(
          year,
          month,
          entry.day + (entry.startDayOffset ?? 0),
          entry.startH,
          entry.startM
        );
        const dtEnd = formatLocalDateTime(
          year,
          month,
          entry.day + (sd.endDayOffset ?? 0),
          sd.endH,
          sd.endM
        );
        const summary = formatEventTitle(entry.code, settings, sd.code);
        const shiftEndSuffix = entry.endDayOffset ? ' (+1)' : '';
        const shiftStartSuffix = entry.startDayOffset ? ' (+1)' : '';
        const bdStartSuffix = sd.startDayOffset ? ' (+1)' : '';
        const bdEndSuffix = sd.endDayOffset ? ' (+1)' : '';
        const description =
          `Kernarbeitszeit (${entry.code}): ${formatHHMM(entry.startH, entry.startM)}${shiftStartSuffix} - ${formatHHMM(entry.endH, entry.endM)}${shiftEndSuffix}\n` +
          `Bereitschaftsdienst (${sd.code}): ${formatHHMM(sd.startH, sd.startM)}${bdStartSuffix} - ${formatHHMM(sd.endH, sd.endM)}${bdEndSuffix}`;

        lines.push('BEGIN:VEVENT');
        lines.push(`UID:atoss-${yyyymm}-${dd}-shift-${slot}@dienstplan.local`);
        lines.push(`DTSTAMP:${dtstamp}`);
        lines.push(`DTSTART;TZID=Europe/Berlin:${dtStart}`);
        lines.push(`DTEND;TZID=Europe/Berlin:${dtEnd}`);
        lines.push(`SUMMARY:${escapeICSText(summary)}`);
        if (location) {
          lines.push(`LOCATION:${escapeICSText(location)}`);
        }
        lines.push(`DESCRIPTION:${escapeICSText(description)}`);
        if (alarmActive) {
          appendValarm(lines, alarmMinutes);
        }
        lines.push('END:VEVENT');
      } else {
        // Primary shift VEVENT
        const dtStart = formatLocalDateTime(
          year,
          month,
          entry.day + (entry.startDayOffset ?? 0),
          entry.startH,
          entry.startM
        );
        const dtEnd = formatLocalDateTime(
          year,
          month,
          entry.day + (entry.endDayOffset ?? 0),
          entry.endH,
          entry.endM
        );
        const summary = formatEventTitle(entry.code, settings);
        const shiftStartSuffix = entry.startDayOffset ? ' (+1)' : '';
        const shiftEndSuffix = entry.endDayOffset ? ' (+1)' : '';
        const description = `Schicht: ${entry.code}\nZeit: ${formatHHMM(entry.startH, entry.startM)}${shiftStartSuffix} - ${formatHHMM(entry.endH, entry.endM)}${shiftEndSuffix}`;

        lines.push('BEGIN:VEVENT');
        lines.push(`UID:atoss-${yyyymm}-${dd}-shift-${slot}@dienstplan.local`);
        lines.push(`DTSTAMP:${dtstamp}`);
        lines.push(`DTSTART;TZID=Europe/Berlin:${dtStart}`);
        lines.push(`DTEND;TZID=Europe/Berlin:${dtEnd}`);
        lines.push(`SUMMARY:${escapeICSText(summary)}`);
        if (location) {
          lines.push(`LOCATION:${escapeICSText(location)}`);
        }
        lines.push(`DESCRIPTION:${escapeICSText(description)}`);
        if (alarmActive) {
          appendValarm(lines, alarmMinutes);
        }
        lines.push('END:VEVENT');

        // Separate Special Duty VEVENT
        if (hasSD) {
          const sdStart = formatLocalDateTime(
            year,
            month,
            entry.day + (sd.startDayOffset ?? 0),
            sd.startH,
            sd.startM
          );
          const sdEnd = formatLocalDateTime(
            year,
            month,
            entry.day + (sd.endDayOffset ?? 0),
            sd.endH,
            sd.endM
          );
          const bdSummary = formatEventTitle(sd.code, settings);
          const bdStartSuffix = sd.startDayOffset ? ' (+1)' : '';
          const bdEndSuffix = sd.endDayOffset ? ' (+1)' : '';
          const bdDesc = `Sonderdienst (${sd.code} zu ${entry.code})\nZeit: ${formatHHMM(sd.startH, sd.startM)}${bdStartSuffix} - ${formatHHMM(sd.endH, sd.endM)}${bdEndSuffix}`;

          lines.push('BEGIN:VEVENT');
          lines.push(`UID:atoss-${yyyymm}-${dd}-bd-${slot}@dienstplan.local`);
          lines.push(`DTSTAMP:${dtstamp}`);
          lines.push(`DTSTART;TZID=Europe/Berlin:${sdStart}`);
          lines.push(`DTEND;TZID=Europe/Berlin:${sdEnd}`);
          lines.push(`SUMMARY:${escapeICSText(bdSummary)}`);
          if (location) {
            lines.push(`LOCATION:${escapeICSText(location)}`);
          }
          lines.push(`DESCRIPTION:${escapeICSText(bdDesc)}`);
          if (alarmActive) {
            appendValarm(lines, alarmMinutes);
          }
          lines.push('END:VEVENT');
        }
      }
    } else if (entry.category === 'vacation') {
      if (includeVacation) {
        vacationEntries.push(entry);
      }
    } else if (entry.category === 'timeoff') {
      if (includeTimeOff) {
        const dd = pad2(entry.day);
        const dupIdx = timeoffDayCount.get(entry.day) ?? 0;
        timeoffDayCount.set(entry.day, dupIdx + 1);
        const uidSuffix = dupIdx === 0 ? '' : `-${dupIdx}`;

        lines.push('BEGIN:VEVENT');
        lines.push(`UID:atoss-${yyyymm}-${dd}-timeoff${uidSuffix}@dienstplan.local`);
        lines.push(`DTSTAMP:${dtstamp}`);
        lines.push(`DTSTART;VALUE=DATE:${formatICSDate(year, month, entry.day)}`);
        lines.push(`DTEND;VALUE=DATE:${formatICSDate(year, month, entry.day + 1)}`);
        lines.push('TRANSP:TRANSPARENT');
        lines.push('X-MICROSOFT-CDO-BUSYSTATUS:FREE');
        lines.push(`SUMMARY:${escapeICSText(formatEventTitle(entry.code, settings))}`);
        lines.push(`DESCRIPTION:${escapeICSText(`Ausgleich / Frei (${entry.code})`)}`);
        lines.push('END:VEVENT');
      }
    }
  }

  if (includeVacation && vacationEntries.length > 0) {
    const blocks = groupVacationEntries(vacationEntries, mergeVacationBlocks);
    for (const block of blocks) {
      const startDD = pad2(block.startDay);
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:atoss-${yyyymm}-${startDD}-urlaub@dienstplan.local`);
      lines.push(`DTSTAMP:${dtstamp}`);
      lines.push(`DTSTART;VALUE=DATE:${formatICSDate(year, month, block.startDay)}`);
      lines.push(`DTEND;VALUE=DATE:${formatICSDate(year, month, block.endDay + 1)}`);
      lines.push('TRANSP:TRANSPARENT');
      lines.push('X-MICROSOFT-CDO-BUSYSTATUS:FREE');
      lines.push(`SUMMARY:${escapeICSText(formatEventTitle(block.code, settings))}`);
      lines.push(`DESCRIPTION:${escapeICSText(`Urlaub (${block.code})`)}`);
      lines.push('END:VEVENT');
    }
  }

  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

/**
 * Triggers an .ics file download with 60s delayed URL revocation (Safari/iOS safe).
 * @param {string} icsContent
 * @param {string} filename
 */
export function downloadICSFile(icsContent, filename = 'dienstplan.ics') {
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}

/**
 * Shares the .ics file via the Web Share API when file sharing is supported.
 * @param {string} icsContent
 * @param {string} filename
 * @returns {Promise<boolean>}
 */
export async function shareICSFile(icsContent, filename = 'dienstplan.ics') {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return false;
  }

  try {
    const file = new File([icsContent], filename, { type: 'text/calendar;charset=utf-8' });
    if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
      return false;
    }
    await navigator.share({
      files: [file],
      title: filename,
    });
    return true;
  } catch {
    return false;
  }
}
