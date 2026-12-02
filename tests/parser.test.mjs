import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

async function loadESM(relPath) {
  const targetUrl = new URL(relPath, import.meta.url);
  let dir = path.dirname(fileURLToPath(targetUrl));
  let pkgType = null;
  while (true) {
    const pkgPath = path.join(dir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        pkgType = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).type ?? 'commonjs';
      } catch {
        pkgType = null;
      }
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (pkgType !== 'commonjs') {
    return import(targetUrl.href);
  }
  const code = fs.readFileSync(targetUrl, 'utf8') + `\n//# sourceURL=${targetUrl.href}\n`;
  return import(`data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`);
}

const {
  MONTH_NAMES,
  VACATION_CODES,
  TIMEOFF_CODES,
  ABSENCE_CODES,
  classifyShiftTime,
  computeEntryMinutes,
  computeStats,
  parseTimeString,
  parseSpecialDutyString,
  detectMonthYear,
  anonymizeDebugPages,
  extractDutiesFromPages,
  parsePDFBuffer,
} = await loadESM('../src/parser.js');

/**
 * Helper to create a rotated (rot: 90) PDF text item matching PDF.js transform [0, 10, -10, 0, x, y].
 */
function item(str, x, y, useTransformOnly = false) {
  if (useTransformOnly) {
    return { str, transform: [0, 10, -10, 0, x, y] };
  }
  return { str, x, y, transform: [0, 10, -10, 0, x, y] };
}

/**
 * Standard ATOSS rotated header items at x=107.8 (or custom headerX / yShift).
 */
function makeAtossHeader({ headerX = 107.8, yShift = 0 } = {}) {
  return [
    item('Tag', headerX, 36.2 + yShift),
    item('gepl. AZ', headerX, 76.6 + yShift),
    item('Sonderdienst', headerX, 122.1 + yShift),
    item('tats. AZ', headerX, 202.9 + yShift),
    item('Lohnarten/Zuschläge', headerX, 311.8 + yShift),
    item('SOLL', headerX, 461.9 + yShift),
    item('PLAN', headerX, 497.1 + yShift),
    item('IST', headerX, 581.1 + yShift),
  ];
}

/**
 * Builds a single synthetic ATOSS day row in rotated coordinates.
 */
function makeAtossRow({
  x,
  weekday,
  day,
  code,
  codeParts,
  gepl,
  sonderParts,
  tats,
  lohnarten,
  yShift = 0,
  useTransformOnly = false,
}) {
  const out = [];
  if (weekday) out.push(item(weekday, x, 21.0 + yShift, useTransformOnly));
  if (day) out.push(item(day, x, 37.0 + yShift, useTransformOnly));
  if (Array.isArray(codeParts)) {
    for (const part of codeParts) {
      out.push(item(part.str, part.x, (part.y ?? 53.0) + yShift, useTransformOnly));
    }
  } else if (code) {
    out.push(item(code, x, 53.0 + yShift, useTransformOnly));
  }
  if (Array.isArray(gepl)) {
    for (const g of gepl) {
      out.push(item(g.str, g.x ?? x, g.y + yShift, useTransformOnly));
    }
  } else if (gepl) {
    out.push(item(gepl, x, 69.2 + yShift, useTransformOnly));
  }
  if (Array.isArray(sonderParts)) {
    const defaultYs = [115.0, 148.8, 152.1];
    sonderParts.forEach((s, idx) => {
      if (typeof s === 'string') {
        out.push(item(s, x, (defaultYs[idx] ?? 115.0 + idx * 10) + yShift, useTransformOnly));
      } else {
        out.push(item(s.str, s.x ?? x, s.y + yShift, useTransformOnly));
      }
    });
  } else if (sonderParts) {
    out.push(item(sonderParts, x, 115.0 + yShift, useTransformOnly));
  }
  if (tats) {
    out.push(item(tats, x, 195.0 + yShift, useTransformOnly));
  }
  if (lohnarten) {
    out.push(item(lohnarten, x, 285.0 + yShift, useTransformOnly));
  }
  return out;
}

test('constants: MONTH_NAMES and category code sets match specification', () => {
  assert.equal(MONTH_NAMES.length, 12);
  assert.equal(MONTH_NAMES[0], 'Januar');
  assert.equal(MONTH_NAMES[2], 'März');
  assert.equal(MONTH_NAMES[11], 'Dezember');

  for (const c of ['U', 'SU', 'BU', 'EU', 'URL', 'URLAUB']) {
    assert.ok(VACATION_CODES.has(c), `Expected VACATION_CODES to have ${c}`);
  }
  for (const c of ['FA', 'FZA', 'ZA', 'SA', 'B--', 'GLZ', 'AZV', 'FP']) {
    assert.ok(TIMEOFF_CODES.has(c), `Expected TIMEOFF_CODES to have ${c}`);
  }
  for (const c of ['K', 'AU', 'KR', 'EZ', 'MS', 'EF']) {
    assert.ok(ABSENCE_CODES.has(c), `Expected ABSENCE_CODES to have ${c}`);
  }
});

test('classifyShiftTime: exact hour boundaries and non-finite fallback', () => {
  assert.equal(classifyShiftTime(NaN), 'default');
  assert.equal(classifyShiftTime(undefined), 'default');
  assert.equal(classifyShiftTime(Infinity), 'default');

  assert.equal(classifyShiftTime(0), 'night');
  assert.equal(classifyShiftTime(4), 'night');
  assert.equal(classifyShiftTime(5), 'early');
  assert.equal(classifyShiftTime(9), 'early');
  assert.equal(classifyShiftTime(10), 'day');
  assert.equal(classifyShiftTime(13), 'day');
  assert.equal(classifyShiftTime(14), 'late');
  assert.equal(classifyShiftTime(18), 'late');
  assert.equal(classifyShiftTime(19), 'night');
  assert.equal(classifyShiftTime(23), 'night');
});

test('parseTimeString: standard, asterisk +1 day, double-asterisk wrap, unicode dashes, invalid', () => {
  assert.deepEqual(parseTimeString('07:00 - 15:30'), {
    startH: 7,
    startM: 0,
    endH: 15,
    endM: 30,
    startDayOffset: 0,
    endDayOffset: 0,
  });

  // 15:00 - 00*00 -> 0..1
  assert.deepEqual(parseTimeString('15:00 - 00*00'), {
    startH: 15,
    startM: 0,
    endH: 0,
    endM: 0,
    startDayOffset: 0,
    endDayOffset: 1,
  });

  // Overnight without explicit asterisk: 22:00 – 06:00 -> 0..1
  assert.deepEqual(parseTimeString('22:00 – 06:00'), {
    startH: 22,
    startM: 0,
    endH: 6,
    endM: 0,
    startDayOffset: 0,
    endDayOffset: 1,
  });

  // Double-asterisk wrap: 23*00 - 08*00 -> startDayOffset=1, endDayOffset=2
  assert.deepEqual(parseTimeString('23*00 - 08*00'), {
    startH: 23,
    startM: 0,
    endH: 8,
    endM: 0,
    startDayOffset: 1,
    endDayOffset: 2,
  });

  // Same-day +1: 00*25 — 08*00 -> startDayOffset=1, endDayOffset=1
  assert.deepEqual(parseTimeString('00*25 — 08*00'), {
    startH: 0,
    startM: 25,
    endH: 8,
    endM: 0,
    startDayOffset: 1,
    endDayOffset: 1,
  });

  // Asterisk only on start with later end time without asterisk: endDayOffset promoted to startDayOffset
  assert.deepEqual(parseTimeString('01*00 − 08:00'), {
    startH: 1,
    startM: 0,
    endH: 8,
    endM: 0,
    startDayOffset: 1,
    endDayOffset: 1,
  });

  assert.equal(parseTimeString('-'), null);
  assert.equal(parseTimeString('--'), null);
  assert.equal(parseTimeString(''), null);
});

test('parseSpecialDutyString: BM with * offsets and overnight wrap', () => {
  assert.deepEqual(parseSpecialDutyString('BM 00*25 - 08*00'), {
    code: 'BM',
    startH: 0,
    startM: 25,
    endH: 8,
    endM: 0,
    startDayOffset: 1,
    endDayOffset: 1,
  });

  assert.deepEqual(parseSpecialDutyString('BM 01*15 - 08*00'), {
    code: 'BM',
    startH: 1,
    startM: 15,
    endH: 8,
    endM: 0,
    startDayOffset: 1,
    endDayOffset: 1,
  });

  assert.deepEqual(parseSpecialDutyString('BM 23*00 - 08*00'), {
    code: 'BM',
    startH: 23,
    startM: 0,
    endH: 8,
    endM: 0,
    startDayOffset: 1,
    endDayOffset: 2,
  });

  assert.equal(parseSpecialDutyString('-'), null);
  assert.equal(parseSpecialDutyString('08:00 - 16:00'), null);
});

test('computeEntryMinutes and computeStats: respects included !== false and ignores non-shifts', () => {
  const shiftWithBd = {
    id: 'd04-METN-0',
    day: 4,
    weekday: 'Mo',
    code: 'METN',
    category: 'shift',
    startH: 16,
    startM: 25,
    endH: 0,
    endM: 25,
    startDayOffset: 0,
    endDayOffset: 1,
    specialDuty: {
      code: 'BM',
      startH: 0,
      startM: 25,
      endH: 8,
      endM: 0,
      startDayOffset: 1,
      endDayOffset: 1,
    },
    included: true,
  };
  assert.equal(computeEntryMinutes(shiftWithBd, true), 8 * 60 + 455); // 480 + 455 = 935
  assert.equal(computeEntryMinutes(shiftWithBd, false), 480);

  const vacation = {
    id: 'd05-U-0',
    day: 5,
    weekday: 'Di',
    code: 'U',
    category: 'vacation',
    startDayOffset: 0,
    endDayOffset: 0,
    included: true,
  };
  assert.equal(computeEntryMinutes(vacation), 0);

  const excludedShift = {
    id: 'd06-T-0',
    day: 6,
    weekday: 'Mi',
    code: 'T',
    category: 'shift',
    startH: 7,
    startM: 0,
    endH: 15,
    endM: 0,
    startDayOffset: 0,
    endDayOffset: 0,
    included: false,
  };

  const timeoff = {
    id: 'd07-FA-0',
    day: 7,
    weekday: 'Do',
    code: 'FA',
    category: 'timeoff',
    startDayOffset: 0,
    endDayOffset: 0,
    included: true,
  };

  const absence = {
    id: 'd08-K-0',
    day: 8,
    weekday: 'Fr',
    code: 'K',
    category: 'absence',
    startDayOffset: 0,
    endDayOffset: 0,
    included: true,
  };

  const stats = computeStats([shiftWithBd, vacation, excludedShift, timeoff, absence]);
  assert.equal(stats.shiftCount, 1);
  assert.equal(stats.specialDutyCount, 1);
  assert.equal(stats.totalMinutes, 935);
  assert.equal(stats.vacationDays, 1);
  assert.equal(stats.timeoffDays, 1);
  assert.equal(stats.absenceDays, 1);
  assert.equal(stats.lateCount, 1);
  assert.equal(stats.earlyCount, 0);
  assert.equal(stats.dayCount, 0);
  assert.equal(stats.nightCount, 0);
});

test('extractDutiesFromPages: rotated ATOSS layout, multi-line vertical codes, 4.9pt boundary, Sonderdienst split items', () => {
  const multiLineCases = [
    { parts: ['SKI', 'N'], expected: 'SKIN', gepl: '15:00 - 23:30' },
    { parts: ['SRI', 'N'], expected: 'SRIN', gepl: '07:00 - 16:00' },
    { parts: ['ME', 'TT'], expected: 'METT', gepl: '07:30 - 16:30' },
    { parts: ['ME', 'TN'], expected: 'METN', gepl: '16:25 - 00*25', sonder: ['BM 00*25', '-', '08*00'] },
    { parts: ['2D', 'N'], expected: '2DN', gepl: '17:15 - 01*15', sonder: ['BM 01*15', '-', '08*00'] },
    { parts: ['NA1', 'N'], expected: 'NA1N', gepl: '17:15 - 01*15', sonder: ['BM 01*15', '-', '08*00'], nearbyNoiseXOffset: -9.5 },
    { parts: ['NA2', 'T'], expected: 'NA2T', gepl: '08:00 - 17:00' },
    { parts: ['NA2', 'N'], expected: 'NA2N', gepl: '16:25 - 00*25', sonder: ['BM 00*25', '-', '08*00'] },
  ];

  const items = [
    item('Salden- und Lohnartenübersicht', 70, 50),
    item('Juni 2026', 85, 50),
    ...makeAtossHeader(),
  ];

  const weekdays = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  multiLineCases.forEach((tc, idx) => {
    const anchorX = 140 + idx * 28;
    const dayStr = String(idx + 1).padStart(2, '0');
    const wd = weekdays[idx % 7];

    if (tc.nearbyNoiseXOffset !== undefined) {
      // Unrelated noise sitting 9.5pt above anchorX in code/lohnarten region (4.9pt outside NA1 at -4.6pt)
      items.push(item('XX', anchorX + tc.nearbyNoiseXOffset, 53.0));
      items.push(item('BD MB Nacht 20:00 - 6*00', anchorX + tc.nearbyNoiseXOffset, 285.0));
    }

    items.push(
      ...makeAtossRow({
        x: anchorX,
        weekday: wd,
        day: dayStr,
        codeParts: [
          { str: tc.parts[0], x: anchorX - 4.6, y: 53.0 },
          { str: tc.parts[1], x: anchorX + 4.2, y: 53.0 },
        ],
        gepl: tc.gepl,
        sonderParts: tc.sonder,
        tats: '06:00 - 20:00',
        lohnarten: 'BD MB Tag 6:00 - 20:00',
        useTransformOnly: idx % 2 === 1,
      })
    );
  });

  const result = extractDutiesFromPages([{ pageNum: 1, rotate: 90, items }]);
  assert.equal(result.reportType, 'atoss-roster');
  assert.equal(result.year, 2026);
  assert.equal(result.month, 5); // Juni
  assert.equal(result.monthDetected, true);
  assert.equal(result.entries.length, multiLineCases.length);

  multiLineCases.forEach((tc, idx) => {
    const entry = result.entries[idx];
    assert.equal(entry.code, tc.expected, `Row ${idx + 1} code mismatch`);
    assert.equal(entry.category, 'shift');
    assert.equal(entry.included, true);
    if (tc.sonder) {
      assert.ok(entry.specialDuty, `Expected specialDuty for ${tc.expected}`);
      assert.equal(entry.specialDuty.code, 'BM');
      assert.equal(entry.specialDuty.startDayOffset, 1);
      assert.equal(entry.specialDuty.endDayOffset, 1);
      assert.equal(entry.specialDuty.endH, 8);
      assert.equal(entry.specialDuty.endM, 0);
    }
  });
});

test('extractDutiesFromPages: dynamic column y-shift, standalone specialDuty promotion, adjacent-day code isolation', () => {
  const yShift = 18;
  const items = [
    item('Oktober 2026', 80, 50),
    ...makeAtossHeader({ headerX: 110, yShift }),
    // Day 1: close to Day 2 (only 12pt apart -> midpoint at 136)
    ...makeAtossRow({
      x: 130,
      weekday: 'Do',
      day: '01',
      codeParts: [
        { str: 'ME', x: 126, y: 53 },
        { str: 'TT', x: 134, y: 53 },
      ],
      gepl: '07:00 - 15:00',
      yShift,
    }),
    // Day 2: standalone specialDuty with NO gepl. AZ and code '-'
    ...makeAtossRow({
      x: 142,
      weekday: 'Fr',
      day: '02',
      code: '-',
      gepl: '-',
      sonderParts: ['BM 00*25', '-', '08*00'],
      yShift,
    }),
    // Day 3: standalone specialDuty with explicit row code 'RD' and NO gepl. AZ
    ...makeAtossRow({
      x: 165,
      weekday: 'Sa',
      day: '03',
      code: 'RD',
      gepl: '--',
      sonderParts: ['BM 23*00', '-', '08*00'],
      yShift,
    }),
  ];

  const result = extractDutiesFromPages([{ pageNum: 1, rotate: 90, items }]);
  assert.equal(result.entries.length, 3);
  assert.equal(result.entries[0].code, 'METT');

  // Standalone specialDuty promoted to primary DutyEntry fields
  const e2 = result.entries[1];
  assert.equal(e2.category, 'shift');
  assert.equal(e2.code, 'BM');
  assert.equal(e2.startH, 0);
  assert.equal(e2.startM, 25);
  assert.equal(e2.endH, 8);
  assert.equal(e2.endM, 0);
  assert.equal(e2.startDayOffset, 1);
  assert.equal(e2.endDayOffset, 1);
  assert.equal(e2.specialDuty, undefined);

  const e3 = result.entries[2];
  assert.equal(e3.category, 'shift');
  assert.equal(e3.code, 'RD');
  assert.equal(e3.startH, 23);
  assert.equal(e3.startM, 0);
  assert.equal(e3.endH, 8);
  assert.equal(e3.endM, 0);
  assert.equal(e3.startDayOffset, 1);
  assert.equal(e3.endDayOffset, 2);
  assert.equal(e3.specialDuty, undefined);
});

test('extractDutiesFromPages: exclusions (tats. AZ, Lohnarten, Page 3 Summe der Lohnarten, Schlusssalden, Legende, Tag false-positive)', () => {
  // Page 1: has a false-positive 'Tag' in a note at x=75 WITHOUT sibling headers, plus real header at x=108
  const page1Items = [
    item('Mai 2026', 68, 50),
    item('Tag', 75, 40), // False-positive 'Tag' (no sibling ATOSS headers near x=75)
    item('Freitext Notiz', 75, 140),
    ...makeAtossHeader({ headerX: 108 }),
    ...makeAtossRow({
      x: 140,
      weekday: 'Fr',
      day: '01',
      code: 'T',
      gepl: '07:00 - 15:30',
      tats: '07:05 - 15:40',
      lohnarten: 'BD MB Tag 6:00 - 20:00',
    }),
  ];

  // Page 2: days 28..30 followed by Schlusssalden at x=180.7, Summe der Lohnarten at x=300.1, Legende at x=329.1
  const page2Items = [
    ...makeAtossHeader({ headerX: 108 }),
    ...makeAtossRow({ x: 144, weekday: 'Do', day: '28', code: 'T', gepl: '07:00 - 15:30' }),
    ...makeAtossRow({ x: 168, weekday: 'Sa', day: '30', code: 'SD', gepl: '11:36 - 20:30' }),
    item('Schlusssalden', 180.7, 36),
    // Synthetic row below Schlusssalden that must be cut off
    ...makeAtossRow({ x: 210, weekday: 'So', day: '31', code: 'T', gepl: '08:00 - 16:00' }),
    item('Summe der Lohnarten im Monat', 300.1, 36),
    item('BD MB Nacht 20:00 - 6*00', 308, 285),
    item('Legende zu Abkürzungen', 329.1, 36),
  ];

  // Page 3: repeated table header above Summe der Lohnarten im Monat at x=125.1 -> must produce 0 entries
  const page3Items = [
    ...makeAtossHeader({ headerX: 108 }),
    item('Summe der Lohnarten im Monat', 125.1, 36),
    item('Mo', 140, 21),
    item('01', 140, 37),
    item('BD MB Tag 6:00 - 20:00', 140, 285),
  ];

  const result = extractDutiesFromPages([
    { pageNum: 1, rotate: 90, items: page1Items },
    { pageNum: 2, rotate: 90, items: page2Items },
    { pageNum: 3, rotate: 90, items: page3Items },
  ]);

  assert.equal(result.reportType, 'atoss-roster');
  assert.deepEqual(
    result.entries.map((e) => [e.day, e.code]),
    [
      [1, 'T'],
      [28, 'T'],
      [30, 'SD'],
    ]
  );
  // tats. AZ and Lohnarten must not create separate entries or alter gepl. AZ
  assert.equal(result.entries[0].startH, 7);
  assert.equal(result.entries[0].startM, 0);
  assert.equal(result.entries[0].endH, 15);
  assert.equal(result.entries[0].endM, 30);
});

test('extractDutiesFromPages: categorization and dummy-time suppression for vacation, timeoff, absence, free days', () => {
  const items = [
    item('September 2026', 80, 50),
    ...makeAtossHeader(),
    ...makeAtossRow({ x: 130, weekday: 'Di', day: '01', code: 'U', gepl: '07:45 - 16:39' }),
    ...makeAtossRow({ x: 145, weekday: 'Mi', day: '02', code: 'SU', gepl: '07:45 - 16:39' }),
    ...makeAtossRow({ x: 160, weekday: 'Do', day: '03', code: 'FA', gepl: '07:45 - 16:39' }),
    ...makeAtossRow({ x: 175, weekday: 'Fr', day: '04', code: 'B--', gepl: '-' }),
    ...makeAtossRow({ x: 190, weekday: 'Sa', day: '05', code: 'SA', gepl: '-' }),
    ...makeAtossRow({ x: 205, weekday: 'So', day: '06', code: '-', gepl: '-' }),
    ...makeAtossRow({ x: 220, weekday: 'Mo', day: '07', code: '--', gepl: '--' }),
    ...makeAtossRow({ x: 235, weekday: 'Di', day: '08', code: 'K', gepl: '07:45 - 16:39' }),
    ...makeAtossRow({ x: 250, weekday: 'Mi', day: '09', code: 'AU', gepl: '-' }),
  ];

  const result = extractDutiesFromPages([{ pageNum: 1, rotate: 90, items }]);
  assert.equal(result.entries.length, 7);

  const byDay = Object.fromEntries(result.entries.map((e) => [e.day, e]));
  assert.equal(byDay[1].category, 'vacation');
  assert.equal(byDay[1].startH, undefined);
  assert.equal(byDay[1].endH, undefined);
  assert.equal(byDay[2].category, 'vacation');
  assert.equal(byDay[2].startH, undefined);

  assert.equal(byDay[3].category, 'timeoff');
  assert.equal(byDay[3].startH, undefined);
  assert.equal(byDay[4].category, 'timeoff');
  assert.equal(byDay[5].category, 'timeoff');

  assert.equal(byDay[6], undefined);
  assert.equal(byDay[7], undefined);

  assert.equal(byDay[8].category, 'absence');
  assert.equal(byDay[8].startH, undefined);
  assert.equal(byDay[9].category, 'absence');

  assert.equal(result.stats.vacationDays, 2);
  assert.equal(result.stats.timeoffDays, 3);
  assert.equal(result.stats.absenceDays, 2);
  assert.equal(result.stats.totalMinutes, 0);
});

test('detectMonthYear: NFD März, Maerz, split items, balance dates, ignoring Gedruckt am, fallback', () => {
  // 1. NFD Ma\u0308rz
  const nfdRes = detectMonthYear([
    {
      pageNum: 1,
      items: [
        item('Ma\u0308rz 2026', 80, 50),
        ...makeAtossHeader(),
      ],
    },
  ]);
  assert.deepEqual(nfdRes, { year: 2026, month: 2, monthDetected: true });

  // 2. Maerz
  const maerzRes = detectMonthYear([
    {
      pageNum: 1,
      items: [item('Maerz 2027', 80, 50), ...makeAtossHeader()],
    },
  ]);
  assert.deepEqual(maerzRes, { year: 2027, month: 2, monthDetected: true });

  // 3. Split ["September", " ", "2026"]
  const splitRes = detectMonthYear([
    {
      pageNum: 1,
      items: [
        item('September', 80, 50),
        item(' ', 80, 95),
        item('2026', 80, 100),
        ...makeAtossHeader(),
      ],
    },
  ]);
  assert.deepEqual(splitRes, { year: 2026, month: 8, monthDetected: true });

  // 4. Numeric balance date while ignoring Gedruckt am in a different month/year
  const balanceRes = detectMonthYear([
    {
      pageNum: 1,
      items: [
        ...makeAtossHeader(),
        item('01.05.2026 Saldenvorträge', 130, 50),
        item('Gedruckt am 02.12.2026', 550, 50),
      ],
    },
  ]);
  assert.deepEqual(balanceRes, { year: 2026, month: 4, monthDetected: true });

  // 5. Only Gedruckt am present -> must NOT detect from Gedruckt am
  const fallbackNow = new Date(2028, 7, 15);
  const onlyPrinted = detectMonthYear(
    [
      {
        pageNum: 1,
        items: [...makeAtossHeader(), item('Gedruckt am 17.11.2026', 550, 50)],
      },
    ],
    fallbackNow
  );
  assert.deepEqual(onlyPrinted, { year: 2028, month: 7, monthDetected: false });
});

test('anonymizeDebugPages: keeps headers & month/year, redacts personal header/footer/IDs', () => {
  const pages = [
    {
      pageNum: 1,
      rotate: 90,
      items: [
        item('Salden- und Lohnartenübersicht', 65, 36),
        item('Mai 2026', 75, 36),
        item('Musterperson, Alex', 85, 36),
        item('Pers.-Nr: 998877', 92, 36),
        item('Stamm-Nr 123456', 92, 180),
        ...makeAtossHeader({ headerX: 108 }),
        ...makeAtossRow({ x: 140, weekday: 'Fr', day: '01', code: 'T', gepl: '07:00 - 15:30' }),
        item('Summe der Lohnarten im Monat', 480, 36),
        item('Gedruckt am 02.12.2026 von Benutzer sc_emp_1', 540, 36),
      ],
    },
  ];

  const debug = anonymizeDebugPages(pages);
  assert.match(debug, /Salden- und Lohnartenübersicht/);
  assert.match(debug, /Mai 2026/);
  assert.match(debug, /Tag/);
  assert.doesNotMatch(debug, /Musterperson/);
  assert.doesNotMatch(debug, /998877/);
  assert.doesNotMatch(debug, /123456/);
  assert.doesNotMatch(debug, /sc_emp_1/);
  assert.doesNotMatch(debug, /Gedruckt am 02\.12\.2026/);
  assert.match(debug, /\[REDACTED\]/);
});

test('extractDutiesFromPages: attaches err.rawDebugText on failure and supports generic fallback', () => {
  // ATOSS header present but 0 entries -> throws with rawDebugText
  assert.throws(
    () =>
      extractDutiesFromPages([
        {
          pageNum: 1,
          rotate: 90,
          items: [
            item('Mai 2026', 80, 50),
            item('Musterperson, Pat', 90, 50),
            ...makeAtossHeader(),
          ],
        },
      ]),
    (err) => {
      assert.ok(err instanceof Error);
      assert.equal(typeof err.rawDebugText, 'string');
      assert.ok(err.rawDebugText.length > 0);
      assert.doesNotMatch(err.rawDebugText, /Musterperson/);
      return true;
    }
  );

  // Generic fallback when NO page has an ATOSS 'Tag' header
  const fallbackPages = [
    {
      pageNum: 1,
      rotate: 0,
      items: [
        { str: 'Dienstplan Juli 2026', x: 50, y: 780 },
        { str: '03', x: 50, y: 700 },
        { str: 'Fr', x: 75, y: 700 },
        { str: 'T', x: 105, y: 700 },
        { str: '08:00 - 16:30', x: 140, y: 700 },
        { str: '04', x: 50, y: 670 },
        { str: 'Sa', x: 75, y: 670 },
        { str: 'SD', x: 105, y: 670 },
        { str: '12:00 - 20:00', x: 140, y: 670 },
      ],
    },
  ];

  const fbResult = extractDutiesFromPages(fallbackPages);
  assert.equal(fbResult.reportType, 'generic-fallback');
  assert.ok(fbResult.warnings.some((w) => w.includes('Fallback-Erkennung')));
  assert.equal(fbResult.entries.length, 2);
  assert.equal(fbResult.entries[0].day, 3);
  assert.equal(fbResult.entries[0].startH, 8);
  assert.equal(fbResult.entries[1].day, 4);
  assert.equal(fbResult.entries[1].startH, 12);

  // Generic fallback with zero time ranges -> throws with rawDebugText
  assert.throws(
    () =>
      extractDutiesFromPages([
        {
          pageNum: 1,
          rotate: 0,
          items: [{ str: 'Nur Text ohne Zeiten', x: 50, y: 700 }],
        },
      ]),
    (err) => {
      assert.ok(err instanceof Error);
      assert.equal(typeof err.rawDebugText, 'string');
      return true;
    }
  );
});

test('parsePDFBuffer: validates %PDF- magic bytes, scan detection (0 items), and happy path with mock pdfjs', async () => {
  const badBytes = new TextEncoder().encode('NOT_A_PDF');
  await assert.rejects(() => parsePDFBuffer(badBytes, {}), /PDF/i);

  const validHeader = new TextEncoder().encode('%PDF-1.7\n');

  // Scan detection: 0 text items across all pages
  const scanMockPdfjs = {
    getDocument() {
      return {
        promise: Promise.resolve({
          numPages: 2,
          async getPage() {
            return {
              rotate: 90,
              async getTextContent() {
                return { items: [] };
              },
            };
          },
        }),
      };
    },
  };

  await assert.rejects(
    () => parsePDFBuffer(validHeader, scanMockPdfjs),
    /Scan/i
  );

  // Happy path with progress callback
  const progressCalls = [];
  const goodMockPdfjs = {
    getDocument() {
      return {
        promise: Promise.resolve({
          numPages: 1,
          async getPage() {
            return {
              rotate: 90,
              async getTextContent() {
                return {
                  items: [
                    item('August 2026', 80, 50, true),
                    ...makeAtossHeader(),
                    ...makeAtossRow({
                      x: 140,
                      weekday: 'Sa',
                      day: '01',
                      code: 'T',
                      gepl: '07:00 - 15:30',
                      useTransformOnly: true,
                    }),
                  ],
                };
              },
            };
          },
        }),
      };
    },
  };

  const parsed = await parsePDFBuffer(validHeader, goodMockPdfjs, (p, t) =>
    progressCalls.push([p, t])
  );
  assert.deepEqual(progressCalls, [[1, 1]]);
  assert.equal(parsed.month, 7);
  assert.equal(parsed.year, 2026);
  assert.equal(parsed.entries.length, 1);
  assert.equal(parsed.entries[0].code, 'T');
});

test('anonymizeDebugPages regression: redacts personal header text positioned 3-5pt above Tag header', () => {
  const pages = [
    {
      pageNum: 1,
      rotate: 90,
      items: [
        item('Salden- und Lohnartenübersicht', 65, 36),
        item('Mai 2026', 75, 36),
        item('Musterperson, Alex', 103.0, 36), // 4.8pt above Tag (x=107.8): falls in |x - tag.x| <= 6 AND x < tag.x - 2
        ...makeAtossHeader({ headerX: 107.8 }),
        ...makeAtossRow({ x: 140, weekday: 'Fr', day: '01', code: 'T', gepl: '07:00 - 15:30' }),
      ],
    },
  ];

  const debug = anonymizeDebugPages(pages);
  assert.match(debug, /Tag/);
  assert.match(debug, /gepl\. AZ/);
  assert.doesNotMatch(debug, /Musterperson/, 'Personal header text above Tag must be redacted even within 6pt of tagHeader.x');
});
