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
  escapeICSText,
  foldLine,
  formatUTCDateTime,
  formatLocalDateTime,
  formatICSDate,
  buildVTimezoneBerlin,
  formatEventTitle,
  generateICS,
  countExportableEvents,
  downloadICSFile,
  shareICSFile,
} = await loadESM('../src/ics.js');

function makeBaseSettings(overrides = {}) {
  return {
    mappings: {
      T: 'Tagdienst',
      SD: 'Spätdienst',
      METN: 'MET Nachtdienst',
      BM: 'Bereitschaftsdienst',
      U: 'Urlaub',
      FA: 'Freizeitausgleich',
      'B--': 'Bereitschaftsausgleich',
    },
    location: 'Universitätsmedizin Mainz, Langenbeckstraße 1, 55131 Mainz',
    alarmActive: true,
    alarmMinutes: 30,
    includeVacation: true,
    mergeVacationBlocks: true,
    includeTimeOff: false,
    mergeSpecialDuty: true,
    includeCodeInTitle: false,
    ...overrides,
  };
}

function unfoldICS(ics) {
  return ics.replace(/\r\n /g, '');
}

function extractVEvents(ics) {
  const unfolded = unfoldICS(ics);
  const matches = unfolded.match(/BEGIN:VEVENT\r\n[\s\S]*?END:VEVENT/g);
  return matches || [];
}

test('MONTH_NAMES: local 12-month array in German', () => {
  assert.equal(MONTH_NAMES.length, 12);
  assert.equal(MONTH_NAMES[0], 'Januar');
  assert.equal(MONTH_NAMES[4], 'Mai');
  assert.equal(MONTH_NAMES[11], 'Dezember');
});

test('escapeICSText: escapes backslash, semicolon, comma, CRLF and LF', () => {
  assert.equal(
    escapeICSText('Station 1, Haus A; C:\\Test\r\nZeile 2\nZeile 3'),
    'Station 1\\, Haus A\\; C:\\\\Test\\nZeile 2\\nZeile 3'
  );
  assert.equal(escapeICSText(''), '');
});

test('foldLine: respects 75-octet UTF-8 limit without splitting multi-byte chars', () => {
  const encoder = new TextEncoder();

  // Short line stays unfolded
  assert.equal(foldLine('SUMMARY:Tagdienst'), 'SUMMARY:Tagdienst');

  // Construct line where multi-byte emojis (4 UTF-8 bytes) and umlauts (2 UTF-8 bytes) sit across byte 75
  const line = 'DESCRIPTION:' + 'ä'.repeat(31) + '🏥'.repeat(10) + 'ö'.repeat(20);
  const folded = foldLine(line);
  const physicalLines = folded.split('\r\n');

  assert.ok(physicalLines.length >= 2);
  physicalLines.forEach((phys, i) => {
    const octets = encoder.encode(phys).length;
    assert.ok(octets <= 75, `Physical line ${i} exceeded 75 octets (${octets})`);
    if (i > 0) {
      assert.ok(phys.startsWith(' '), `Continuation line ${i} must start with single space`);
    }
    // Verify no replacement characters or broken surrogate halves
    assert.equal(phys.includes('\uFFFD'), false);
    assert.equal(new TextDecoder('utf-8', { fatal: true }).decode(encoder.encode(phys)), phys);
  });

  // Unfolding restores exact original line
  assert.equal(folded.replace(/\r\n /g, ''), line);
});

test('Date formatting & DST boundary arithmetic (March / October / month rollover)', () => {
  const utc = formatUTCDateTime(new Date(Date.UTC(2026, 4, 15, 9, 5, 3)));
  assert.equal(utc, '20260515T090503Z');

  // March DST spring-forward weekend (2026-03-29 in Europe/Berlin): +1 day from day 28 -> 29, +3 -> 31, +4 -> April 1
  assert.equal(formatICSDate(2026, 2, 28), '20260328');
  assert.equal(formatICSDate(2026, 2, 29), '20260329');
  assert.equal(formatICSDate(2026, 2, 32), '20260401');

  // October DST fall-back weekend (2026-10-25): day 25 + 1 -> 26, day 31 + 1 -> Nov 1, Dec 31 + 1 -> Jan 1 2027
  assert.equal(formatICSDate(2026, 9, 25), '20261025');
  assert.equal(formatICSDate(2026, 9, 26), '20261026');
  assert.equal(formatICSDate(2026, 9, 32), '20261101');
  assert.equal(formatICSDate(2026, 11, 32), '20270101');

  assert.equal(formatLocalDateTime(2026, 4, 32, 8, 5), '20260601T080500');
});

test('buildVTimezoneBerlin: contains complete Europe/Berlin DAYLIGHT and STANDARD rules', () => {
  const tzLines = buildVTimezoneBerlin().join('\r\n');
  assert.match(tzLines, /BEGIN:VTIMEZONE/);
  assert.match(tzLines, /TZID:Europe\/Berlin/);
  assert.match(tzLines, /BEGIN:DAYLIGHT/);
  assert.match(tzLines, /TZOFFSETFROM:\+0100/);
  assert.match(tzLines, /TZOFFSETTO:\+0200/);
  assert.match(tzLines, /TZNAME:CEST/);
  assert.match(tzLines, /BEGIN:STANDARD/);
  assert.match(tzLines, /TZOFFSETFROM:\+0200/);
  assert.match(tzLines, /TZOFFSETTO:\+0100/);
  assert.match(tzLines, /TZNAME:CET/);
  assert.match(tzLines, /END:VTIMEZONE/);
});

test('formatEventTitle: includeCodeInTitle and no duplicate [code] when unmapped or identical', () => {
  const sNoCode = makeBaseSettings({ includeCodeInTitle: false });
  const sWithCode = makeBaseSettings({
    includeCodeInTitle: true,
    mappings: { ...makeBaseSettings().mappings, SAME: 'SAME' },
  });

  // Mapped
  assert.equal(formatEventTitle('T', sNoCode), 'Tagdienst');
  assert.equal(formatEventTitle('T', sWithCode), 'Tagdienst [T]');

  // Unmapped or identical mapping -> NEVER 'XYZ [XYZ]'
  assert.equal(formatEventTitle('XYZ', sWithCode), 'XYZ');
  assert.equal(formatEventTitle('SAME', sWithCode), 'SAME');

  // Merged shift + specialDuty
  assert.equal(
    formatEventTitle('METN', sNoCode, 'BM'),
    'MET Nachtdienst + Bereitschaftsdienst'
  );
  assert.equal(
    formatEventTitle('METN', sWithCode, 'BM'),
    'MET Nachtdienst + Bereitschaftsdienst [METN+BM]'
  );

  // Merged when only one is mapped
  assert.equal(
    formatEventTitle('XYZ', sWithCode, 'BM'),
    'XYZ + Bereitschaftsdienst [XYZ+BM]'
  );
  // Merged when neither is mapped -> no trailing [XYZ+QD]
  assert.equal(
    formatEventTitle('XYZ', sWithCode, 'QD'),
    'XYZ + QD'
  );
});

test('generateICS: RFC-5545 structure, CRLF endings, calendar headers, UTC DTSTAMP, deterministic slot UIDs', () => {
  const entries = [
    {
      id: 'd02-T-0',
      day: 2,
      weekday: 'Sa',
      code: 'T',
      category: 'shift',
      startH: 7,
      startM: 0,
      endH: 15,
      endM: 30,
      startDayOffset: 0,
      endDayOffset: 0,
      included: true,
    },
    {
      id: 'd02-SD-1',
      day: 2,
      weekday: 'Sa',
      code: 'SD',
      category: 'shift',
      startH: 16,
      startM: 0,
      endH: 20,
      endM: 0,
      startDayOffset: 0,
      endDayOffset: 0,
      included: false, // excluded -> must not consume slot or emit VEVENT
    },
    {
      id: 'd02-UNMAPPED-2',
      day: 2,
      weekday: 'Sa',
      code: 'X1',
      category: 'shift',
      startH: 21,
      startM: 0,
      endH: 23,
      endM: 0,
      startDayOffset: 0,
      endDayOffset: 0,
      included: true,
    },
  ];

  const settings = makeBaseSettings({ includeCodeInTitle: true });
  const now = new Date(Date.UTC(2026, 4, 1, 12, 30, 45));
  const ics = generateICS(entries, settings, { year: 2026, month: 4, now });

  // Strict CRLF endings only (no bare \n)
  assert.ok(ics.endsWith('\r\n'));
  assert.equal(/(?<!\r)\n/.test(ics), false, 'ICS must not contain bare LF');

  // Every physical line <= 75 UTF-8 bytes
  const encoder = new TextEncoder();
  for (const line of ics.split('\r\n')) {
    assert.ok(encoder.encode(line).length <= 75, `Line exceeded 75 bytes: ${line}`);
  }

  const unfolded = unfoldICS(ics);
  assert.match(unfolded, /^BEGIN:VCALENDAR\r\n/);
  assert.match(unfolded, /\r\nVERSION:2\.0\r\n/);
  assert.match(unfolded, /\r\nPRODID:-\/\/ATOSS Dienstplan Konverter\/\/DE\r\n/);
  assert.match(unfolded, /\r\nCALSCALE:GREGORIAN\r\n/);
  assert.match(unfolded, /\r\nMETHOD:PUBLISH\r\n/);
  assert.match(unfolded, /\r\nX-WR-CALNAME:Dienstplan Mai 2026\r\n/);
  assert.match(unfolded, /\r\nX-WR-TIMEZONE:Europe\/Berlin\r\n/);
  assert.match(unfolded, /\r\nBEGIN:VTIMEZONE\r\n/);
  assert.match(unfolded, /\r\nDTSTAMP:20260501T123045Z\r\n/);
  assert.match(unfolded, /\r\nLOCATION:Universitätsmedizin Mainz\\, Langenbeckstraße 1\\, 55131 Mainz\r\n/);

  const events = extractVEvents(ics);
  assert.equal(events.length, 2);
  assert.equal(countExportableEvents(entries, settings), events.length);

  // Slot 0 and Slot 1 UIDs
  assert.match(events[0], /UID:atoss-202605-02-shift-0@dienstplan\.local/);
  assert.match(events[0], /SUMMARY:Tagdienst \[T\]/);
  assert.match(events[0], /BEGIN:VALARM/);
  assert.match(events[0], /TRIGGER:-PT30M/);

  assert.match(events[1], /UID:atoss-202605-02-shift-1@dienstplan\.local/);
  assert.match(events[1], /SUMMARY:X1\r\n/); // unmapped -> no X1 [X1]
});

test('generateICS: mergeSpecialDuty true vs false vs non-adjacent (>15 min gap)', () => {
  const adjacentEntry = {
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

  // Exactly 15 min gap -> still adjacent
  const gap15Entry = {
    id: 'd06-2DN-0',
    day: 6,
    weekday: 'Mi',
    code: '2DN',
    category: 'shift',
    startH: 17,
    startM: 0,
    endH: 1,
    endM: 0,
    startDayOffset: 0,
    endDayOffset: 1,
    specialDuty: {
      code: 'BM',
      startH: 1,
      startM: 15,
      endH: 8,
      endM: 0,
      startDayOffset: 1,
      endDayOffset: 1,
    },
    included: true,
  };

  // 20 min gap -> non-adjacent -> must emit 2 VEVENTs even when mergeSpecialDuty: true
  const nonAdjacentEntry = {
    id: 'd08-METN-0',
    day: 8,
    weekday: 'Fr',
    code: 'METN',
    category: 'shift',
    startH: 16,
    startM: 0,
    endH: 0,
    endM: 0,
    startDayOffset: 0,
    endDayOffset: 1,
    specialDuty: {
      code: 'BM',
      startH: 0,
      startM: 20,
      endH: 8,
      endM: 0,
      startDayOffset: 1,
      endDayOffset: 1,
    },
    included: true,
  };

  const now = new Date(Date.UTC(2026, 4, 1, 0, 0, 0));

  // 1. mergeSpecialDuty: true on adjacent entry -> 1 VEVENT spanning 16:25 -> 08:00 (+1)
  const sMerge = makeBaseSettings({ mergeSpecialDuty: true, includeCodeInTitle: true });
  const icsMerged = generateICS([adjacentEntry], sMerge, { year: 2026, month: 4, now });
  const evMerged = extractVEvents(icsMerged);
  assert.equal(evMerged.length, 1);
  assert.equal(countExportableEvents([adjacentEntry], sMerge), 1);
  assert.match(evMerged[0], /UID:atoss-202605-04-shift-0@dienstplan\.local/);
  assert.match(evMerged[0], /DTSTART;TZID=Europe\/Berlin:20260504T162500/);
  assert.match(evMerged[0], /DTEND;TZID=Europe\/Berlin:20260505T080000/);
  assert.match(evMerged[0], /SUMMARY:MET Nachtdienst \+ Bereitschaftsdienst \[METN\+BM\]/);
  assert.match(evMerged[0], /DESCRIPTION:.*Kernarbeitszeit.*Bereitschaftsdienst/);

  // 2. 15-min gap merges
  const icsGap15 = generateICS([gap15Entry], sMerge, { year: 2026, month: 4, now });
  assert.equal(extractVEvents(icsGap15).length, 1);
  assert.equal(countExportableEvents([gap15Entry], sMerge), 1);

  // 3. mergeSpecialDuty: false -> 2 separate VEVENTs
  const sSplit = makeBaseSettings({ mergeSpecialDuty: false });
  const icsSplit = generateICS([adjacentEntry], sSplit, { year: 2026, month: 4, now });
  const evSplit = extractVEvents(icsSplit);
  assert.equal(evSplit.length, 2);
  assert.equal(countExportableEvents([adjacentEntry], sSplit), 2);
  assert.match(evSplit[0], /UID:atoss-202605-04-shift-0@dienstplan\.local/);
  assert.match(evSplit[0], /DTSTART;TZID=Europe\/Berlin:20260504T162500/);
  assert.match(evSplit[0], /DTEND;TZID=Europe\/Berlin:20260505T002500/);
  assert.match(evSplit[0], /BEGIN:VALARM/);
  assert.match(evSplit[1], /UID:atoss-202605-04-bd-0@dienstplan\.local/);
  assert.match(evSplit[1], /DTSTART;TZID=Europe\/Berlin:20260505T002500/);
  assert.match(evSplit[1], /DTEND;TZID=Europe\/Berlin:20260505T080000/);
  assert.match(evSplit[1], /BEGIN:VALARM/);
  assert.match(evSplit[1], /LOCATION:/);

  // 4. Non-adjacent (>15 min gap) with mergeSpecialDuty: true -> falls back to 2 VEVENTs
  const icsNonAdj = generateICS([nonAdjacentEntry], sMerge, { year: 2026, month: 4, now });
  const evNonAdj = extractVEvents(icsNonAdj);
  assert.equal(evNonAdj.length, 2);
  assert.equal(countExportableEvents([nonAdjacentEntry], sMerge), 2);
  assert.match(evNonAdj[0], /UID:atoss-202605-08-shift-0@dienstplan\.local/);
  assert.match(evNonAdj[1], /UID:atoss-202605-08-bd-0@dienstplan\.local/);
});

test('generateICS: vacation blocks, timeoff toggle, absence exclusion, no VALARM on all-day events, location/alarm toggles', () => {
  const entries = [
    // Consecutive vacation days 10..12
    { id: 'd10-U-0', day: 10, weekday: 'Do', code: 'U', category: 'vacation', startDayOffset: 0, endDayOffset: 0, included: true },
    { id: 'd11-U-0', day: 11, weekday: 'Fr', code: 'U', category: 'vacation', startDayOffset: 0, endDayOffset: 0, included: true },
    { id: 'd12-U-0', day: 12, weekday: 'Sa', code: 'U', category: 'vacation', startDayOffset: 0, endDayOffset: 0, included: true },
    // Non-consecutive vacation day 18
    { id: 'd18-U-0', day: 18, weekday: 'Fr', code: 'U', category: 'vacation', startDayOffset: 0, endDayOffset: 0, included: true },
    // TimeOff days
    { id: 'd20-FA-0', day: 20, weekday: 'So', code: 'FA', category: 'timeoff', startDayOffset: 0, endDayOffset: 0, included: true },
    { id: 'd21-B---0', day: 21, weekday: 'Mo', code: 'B--', category: 'timeoff', startDayOffset: 0, endDayOffset: 0, included: true },
    // Absence day (never exported)
    { id: 'd25-K-0', day: 25, weekday: 'Fr', code: 'K', category: 'absence', startDayOffset: 0, endDayOffset: 0, included: true },
  ];

  const now = new Date(Date.UTC(2026, 11, 1, 10, 0, 0));

  // Default: includeVacation=true, mergeVacationBlocks=true, includeTimeOff=false
  const sDefault = makeBaseSettings({ location: '   ', alarmActive: false });
  const icsDefault = generateICS(entries, sDefault, { year: 2026, month: 11, now });
  const evDefault = extractVEvents(icsDefault);
  assert.equal(evDefault.length, 2); // 10..12 merged + 18
  assert.equal(countExportableEvents(entries, sDefault), 2);
  assert.equal(evDefault.some((e) => /^LOCATION:/m.test(e)), false, 'Empty location should not emit LOCATION');

  // Empty location & alarmActive=false on a shift entry
  const shiftOnly = [{
    id: 'd05-T-0',
    day: 5,
    weekday: 'Sa',
    code: 'T',
    category: 'shift',
    startH: 7,
    startM: 0,
    endH: 15,
    endM: 0,
    startDayOffset: 0,
    endDayOffset: 0,
    included: true,
  }];
  const icsNoLocNoAlarm = generateICS(shiftOnly, sDefault, { year: 2026, month: 11, now });
  const evNoLocNoAlarm = extractVEvents(icsNoLocNoAlarm);
  assert.equal(evNoLocNoAlarm.length, 1);
  assert.equal(/^LOCATION:/m.test(evNoLocNoAlarm[0]), false, 'Whitespace location should not emit LOCATION');
  assert.equal(/BEGIN:VALARM/.test(evNoLocNoAlarm[0]), false, 'alarmActive=false should not emit VALARM');

  assert.match(evDefault[0], /UID:atoss-202612-10-urlaub@dienstplan\.local/);
  assert.match(evDefault[0], /DTSTART;VALUE=DATE:20261210/);
  assert.match(evDefault[0], /DTEND;VALUE=DATE:20261213/);
  assert.match(evDefault[0], /TRANSP:TRANSPARENT/);
  assert.match(evDefault[0], /X-MICROSOFT-CDO-BUSYSTATUS:FREE/);
  assert.equal(/BEGIN:VALARM/.test(evDefault[0]), false);

  assert.match(evDefault[1], /UID:atoss-202612-18-urlaub@dienstplan\.local/);
  assert.match(evDefault[1], /DTSTART;VALUE=DATE:20261218/);
  assert.match(evDefault[1], /DTEND;VALUE=DATE:20261219/);

  // mergeVacationBlocks=false + includeTimeOff=true (even with alarmActive=true, all-day has NO VALARM)
  const sAll = makeBaseSettings({
    mergeVacationBlocks: false,
    includeTimeOff: true,
    alarmActive: true,
  });
  const icsAll = generateICS(entries, sAll, { year: 2026, month: 11, now });
  const evAll = extractVEvents(icsAll);
  assert.equal(evAll.length, 6); // 4 vacation + 2 timeoff; absence K never exported
  assert.equal(countExportableEvents(entries, sAll), 6);

  const timeoffEvents = evAll.filter((e) => e.includes('-timeoff@dienstplan.local'));
  assert.equal(timeoffEvents.length, 2);
  for (const tev of timeoffEvents) {
    assert.match(tev, /VALUE=DATE/);
    assert.match(tev, /TRANSP:TRANSPARENT/);
    assert.match(tev, /X-MICROSOFT-CDO-BUSYSTATUS:FREE/);
    assert.equal(/BEGIN:VALARM/.test(tev), false);
  }
  assert.match(timeoffEvents[0], /UID:atoss-202612-20-timeoff@dienstplan\.local/);
  assert.match(timeoffEvents[0], /SUMMARY:Freizeitausgleich/);
  assert.match(timeoffEvents[1], /UID:atoss-202612-21-timeoff@dienstplan\.local/);
  assert.match(timeoffEvents[1], /SUMMARY:Bereitschaftsausgleich/);

  // Ensure absence 'K' (day 25) never appears in output
  assert.equal(evAll.some((e) => e.includes('d25-K') || e.includes('20261225')), false);

  // includeVacation=false -> 0 vacation events
  const sNoVac = makeBaseSettings({ includeVacation: false, includeTimeOff: false });
  assert.equal(countExportableEvents(entries, sNoVac), 0);
  assert.equal(extractVEvents(generateICS(entries, sNoVac, { year: 2026, month: 11, now })).length, 0);
});

test('downloadICSFile and shareICSFile: 60s delayed revokeObjectURL and Web Share API fallback', async () => {
  // 1. shareICSFile returns false when navigator.share is unavailable
  assert.equal(await shareICSFile('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n', 'test.ics'), false);

  // 2. downloadICSFile triggers click and schedules revokeObjectURL with 60_000ms delay
  const origDocument = globalThis.document;
  const origSetTimeout = globalThis.setTimeout;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  const calls = { clicked: false, revokedUrl: null, timeoutMs: null, removed: false };
  try {
    URL.createObjectURL = () => 'blob:mock-123';
    URL.revokeObjectURL = (url) => {
      calls.revokedUrl = url;
    };
    const mockLink = {
      href: '',
      download: '',
      style: {},
      click() {
        calls.clicked = true;
      },
      remove() {
        calls.removed = true;
      },
    };
    globalThis.document = {
      createElement: () => mockLink,
      body: { appendChild: () => {} },
    };
    globalThis.setTimeout = (fn, ms) => {
      calls.timeoutMs = ms;
      fn();
      return 1;
    };

    downloadICSFile('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n', 'plan.ics');
    assert.equal(mockLink.download, 'plan.ics');
    assert.equal(calls.clicked, true);
    assert.equal(calls.removed, true);
    assert.equal(calls.timeoutMs, 60_000);
    assert.equal(calls.revokedUrl, 'blob:mock-123');
  } finally {
    globalThis.document = origDocument;
    globalThis.setTimeout = origSetTimeout;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  }
});

test('generateICS adversarial: 4-byte UTF-8 emojis & umlauts folding, DST overnight shifts, and Jan 30-31 month-end rollover', () => {
  const longLoc = '🏥🚑 Universitätsmedizin Mainz – Haus ÄÖÜäöüß ' + '🏥äöüß🔥'.repeat(12);
  const longSummary = 'Spätdienst Intensiv ÄÖÜäöüß ' + '🩺💉🚑'.repeat(10);
  const settings = makeBaseSettings({
    mappings: { S1: longSummary, N: 'Nachtdienst 🌙', U: 'Urlaub 🌴' },
    location: longLoc,
    includeCodeInTitle: true,
    alarmActive: true,
  });

  // DST Spring-Forward (2026-03-29) overnight shift + Jan 30-31 vacation rollover
  const marEntries = [
    {
      id: 'd29-S1-0',
      day: 29,
      weekday: 'So',
      code: 'S1',
      category: 'shift',
      startH: 22,
      startM: 0,
      endH: 6,
      endM: 0,
      startDayOffset: 0,
      endDayOffset: 1,
      included: true,
    },
  ];
  const icsMar = generateICS(marEntries, settings, {
    year: 2026,
    month: 2,
    now: new Date(Date.UTC(2026, 2, 1)),
  });

  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const physLine of icsMar.split('\r\n')) {
    const octets = encoder.encode(physLine);
    assert.ok(octets.length <= 75, `Line exceeded 75 UTF-8 octets (${octets.length})`);
    assert.equal(decoder.decode(octets), physLine);
  }
  const unfoldedMar = unfoldICS(icsMar);
  assert.equal(decoder.decode(encoder.encode(unfoldedMar)), unfoldedMar);
  assert.match(unfoldedMar, /DTSTART;TZID=Europe\/Berlin:20260329T220000/);
  assert.match(unfoldedMar, /DTEND;TZID=Europe\/Berlin:20260330T060000/);

  // DST Fall-Back (2026-10-25) overnight shift
  const octEntries = [
    {
      id: 'd25-N-0',
      day: 25,
      weekday: 'So',
      code: 'N',
      category: 'shift',
      startH: 21,
      startM: 0,
      endH: 6,
      endM: 30,
      startDayOffset: 0,
      endDayOffset: 1,
      included: true,
    },
  ];
  const icsOct = generateICS(octEntries, settings, {
    year: 2026,
    month: 9,
    now: new Date(Date.UTC(2026, 9, 1)),
  });
  const unfoldedOct = unfoldICS(icsOct);
  assert.match(unfoldedOct, /DTSTART;TZID=Europe\/Berlin:20261025T210000/);
  assert.match(unfoldedOct, /DTEND;TZID=Europe\/Berlin:20261026T063000/);

  // Jan 30-31 vacation block crossing month-end -> DTEND:20260201
  const janVac = [
    { id: 'd30-U-0', day: 30, weekday: 'Fr', code: 'U', category: 'vacation', startDayOffset: 0, endDayOffset: 0, included: true },
    { id: 'd31-U-0', day: 31, weekday: 'Sa', code: 'U', category: 'vacation', startDayOffset: 0, endDayOffset: 0, included: true },
  ];
  const icsJan = generateICS(janVac, settings, {
    year: 2026,
    month: 0,
    now: new Date(Date.UTC(2026, 0, 1)),
  });
  const unfoldedJan = unfoldICS(icsJan);
  assert.match(unfoldedJan, /DTSTART;VALUE=DATE:20260130/);
  assert.match(unfoldedJan, /DTEND;VALUE=DATE:20260201/);
  assert.equal(/BEGIN:VALARM/.test(unfoldedJan), false);
});
