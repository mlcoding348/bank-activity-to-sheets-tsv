import assert from 'node:assert/strict';
import {
  parseTransactions,
  applySortOrder,
  detectSource,
  buildLocalDate,
  formatPlainNumber,
} from './parser.js';

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('TD: enforces strict 4-cell layout preserving MMM D, YYYY dates, strips clickable text & balance, and preserves raw text order', () => {
  const input = [
    'Dec 2, 2026\tSEND E-TFR ***Em2\t$2,300.00\t\t$1,452.10\tThis row is clickable',
    'Nov 30, 2026\tMONTHLY ACCOUNT FEE\t$3.95\t\t$3,752.10\tThis row is clickable',
    'Nov 30, 2026\tPLANET FITNESS FEE\t$28.24\t\t$3,756.05\tThis row is clickable',
    'Nov 17, 2026\tCARDINAL PATH I PAY\t\t$2,396.78\t$3,784.29\tThis row is clickable',
    'Nov 16, 2026\tPTS TO: 03306852791\t$10.00\t\t$1,387.51\tThis row is clickable',
  ].join('\n');

  const result = parseTransactions(input);
  assert.equal(result.source, 'td');
  assert.equal(result.sourceLabel, 'TD');
  assert.equal(result.warning, null);
  assert.equal(result.transactions.length, 5);

  const expectedTsv = [
    'Dec 2, 2026\tSEND E-TFR ***Em2\t$2,300.00\t',
    'Nov 30, 2026\tMONTHLY ACCOUNT FEE\t$3.95\t',
    'Nov 30, 2026\tPLANET FITNESS FEE\t$28.24\t',
    'Nov 17, 2026\tCARDINAL PATH I PAY\t\t$2,396.78',
    'Nov 16, 2026\tPTS TO: 03306852791\t$10.00\t',
  ].join('\n');

  assert.equal(result.tsv, expectedTsv);
});

test('TD: parses space-separated activity without tabs into 4-cell TSV preserving MMM D, YYYY dates and raw text order', () => {
  const input = [
    'Dec 2, 2026   TIM HORTONS #102   $3.95   $1,200.00   This row is clickable',
    'Nov 17, 2026   METRO GROCERY   $124.50   $1,203.95   This row is clickable',
  ].join('\n');

  const result = parseTransactions(input);
  assert.equal(result.source, 'td');
  assert.equal(
    result.tsv,
    'Dec 2, 2026\tTIM HORTONS #102\t$3.95\t\nNov 17, 2026\tMETRO GROCERY\t$124.50\t'
  );
});

test('TD: preserves exact literal tab-slot positions for parts[2] and parts[3], discards parts[4]+, and keeps raw text order', () => {
  const input = [
    'Nov 17, 2026\tCARDINAL PATH I PAY\t\t$2,396.78\tThis row is clickable',
    'Nov 16, 2026\tPTS TO: 03306852791\t$10.00\t\t$1,387.51\tExtra column\tThis row is clickable',
    'Nov 16, 2026\tSAME DAY SECOND\t$5.25\t\t$1,382.26',
  ].join('\n');

  const result = parseTransactions(input);
  assert.equal(result.source, 'td');
  assert.equal(result.warning, null);
  assert.equal(
    result.tsv,
    [
      'Nov 17, 2026\tCARDINAL PATH I PAY\t\t$2,396.78',
      'Nov 16, 2026\tPTS TO: 03306852791\t$10.00\t',
      'Nov 16, 2026\tSAME DAY SECOND\t$5.25\t',
    ].join('\n')
  );
});

test('RBC: enforces strict 4-column layout, blank 3rd column on inflows, quoted multi-line descriptions, and raw text order', () => {
  const input = [
    'Dec 2, 2026',
    'e-Transfer received',
    'DHANUSH KOBAL',
    'CAjrtEm2',
    '$2,300.00',
    '$5,412.80',
    'Online Banking transfer - 4412',
    '-$250.00',
    '$3,112.80',
    '',
    'Nov 30, 2026',
    'Mortgage payment',
    '-$4,298.50',
    '$3,362.80',
    'Misc Payment',
    'NSLSC',
    '-$212.25',
    '$7,661.30',
    'Overdraft Protection fee',
    '-$5.00',
    '$7,873.55',
    '',
    'Nov 17, 2026',
    'e-Transfer received',
    'JANE DOE',
    'AB12CD34',
    '$2,150.00',
    '$7,878.55',
  ].join('\n');

  const result = parseTransactions(input);
  assert.equal(result.source, 'rbc');
  assert.equal(result.sourceLabel, 'RBC');
  assert.equal(result.warning, null);
  assert.equal(result.transactions.length, 6);

  const expectedTsv = [
    '12/2/2026\t"e-Transfer received\nDHANUSH KOBAL\nCAjrtEm2"\t\t$2,300.00',
    '12/2/2026\tOnline Banking transfer - 4412\t-$250.00\t',
    '11/30/2026\tMortgage payment\t-$4,298.50\t',
    '11/30/2026\t"Misc Payment\nNSLSC"\t-$212.25\t',
    '11/30/2026\tOverdraft Protection fee\t-$5.00\t',
    '11/17/2026\t"e-Transfer received\nJANE DOE\nAB12CD34"\t\t$2,150.00',
  ].join('\n');

  assert.equal(result.tsv, expectedTsv);
});

test('Wealthsimple: normalizes M/D/YYYY, strips $ and CAD, strips trailing decimal zeros, keeps Unicode minus, and preserves raw text order', () => {
  const input = [
    'December 1, 2026',
    'Interest',
    'Chequing • Interest',
    '$0.12 CAD',
    '',
    'November 10, 2026',
    'Wealthsimple credit card',
    'Chequing • Credit Card Payments',
    '− $13.15 CAD',
    '',
    'November 1, 2026',
    'Interest',
    'Chequing • Interest',
    '$0.10 CAD',
    '',
    'October 19, 2026',
    'Wealthsimple credit card',
    'Credit card payment',
    '− $13.15 CAD',
  ].join('\n');

  const result = parseTransactions(input);
  assert.equal(result.source, 'wealthsimple');
  assert.equal(result.sourceLabel, 'Wealthsimple');
  assert.equal(result.warning, null);

  const expectedTsv = [
    '12/1/2026\tInterest\t0.12',
    '11/10/2026\tWealthsimple credit card\t-13.15',
    '11/1/2026\tInterest\t0.1',
    '10/19/2026\tWealthsimple credit card\t-13.15',
  ].join('\n');

  assert.equal(result.tsv, expectedTsv);
});

test('Wise: filters strictly to entries with explicit USD amount, warns on skipped non-USD entries, normalizes numbers & dates, and preserves raw text order', () => {
  const input = [
    '4 December',
    'Angele Roure',
    'Sent · 4 December 2026',
    '30 EUR',
    '33.02 USD',
    '',
    '3 December',
    'MiamMiam',
    'Completed · 3 December 2026',
    '22.50 EUR',
    '26.03 USD',
    '',
    'SNCF Voyageurs',
    'Completed · 3 December 2026',
    '3.00 EUR',
    '3.47 USD',
    '',
    '2 December',
    'Carrefour',
    'Completed · 2 December 2026',
    '10.00 EUR',
    '11.40 USD',
    '',
    '1 December',
    'Local Bakery',
    'Completed · 1 December 2026',
    '8.50 EUR',
  ].join('\n');

  const result = parseTransactions(input);
  assert.equal(result.source, 'wise');
  assert.equal(result.sourceLabel, 'Wise');
  assert.equal(result.warningLevel, 'partial');
  assert.equal(result.stats.parsedCount, 4);
  assert.equal(result.stats.skippedCount, 1);
  assert.match(result.warning || '', /Skipped 1 entry/i);

  const expectedTsv = [
    '12/4/2026\tAngele Roure\t33.02',
    '12/3/2026\tMiamMiam\t26.03',
    '12/3/2026\tSNCF Voyageurs\t3.47',
    '12/2/2026\tCarrefour\t11.4',
  ].join('\n');

  assert.equal(result.tsv, expectedTsv);
});

test('Wise: groups transactions by full date lines without relying on blank lines, ignores Yesterday/short headers/status, filters USD-only, and preserves raw text order', () => {
  const input = [
    'Yesterday',
    '5 December 2026',
    'Tim Hortons',
    'Pending',
    '8.50 CAD',
    '6.11 USD',
    '5 December 2026',
    "EXKi Nature's Kitchen",
    'Completed',
    '5.20 EUR',
    '6.08 USD',
    '4 December',
    '4 December 2026',
    'Angele Roure',
    'Sent',
    '30 EUR',
    '33.02 USD',
    '3 December 2026',
    'MiamMiam',
    'Completed',
    '22.50 EUR',
    '26.03 USD',
    '3 December 2026',
    'SNCF Voyageurs',
    'Completed',
    '3.00 EUR',
    '3.47 USD',
    '2 December 2026',
    'Uber',
    'Completed',
    '32.40 EUR',
    '37.94 USD',
    '2 December 2026',
    'Carrefour',
    'Completed',
    '10.00 EUR',
    '11.40 USD',
    '30 November 2026',
    'Hotel Indigo',
    'Completed',
    '52.10 EUR',
    '60.59 USD',
    '30 November 2026',
    'CAD Only Coffee',
    'Completed',
    '4.75 CAD',
  ].join('\n');

  const result = parseTransactions(input);
  assert.equal(result.source, 'wise');
  assert.equal(result.warningLevel, 'partial');
  assert.equal(result.stats.parsedCount, 8);
  assert.equal(result.stats.skippedCount, 1);

  const expectedTsv = [
    '12/5/2026\tTim Hortons\t6.11',
    "12/5/2026\tEXKi Nature's Kitchen\t6.08",
    '12/4/2026\tAngele Roure\t33.02',
    '12/3/2026\tMiamMiam\t26.03',
    '12/3/2026\tSNCF Voyageurs\t3.47',
    '12/2/2026\tUber\t37.94',
    '12/2/2026\tCarrefour\t11.4',
    '11/30/2026\tHotel Indigo\t60.59',
  ].join('\n');

  assert.equal(result.tsv, expectedTsv);
});

test('Sort order toggle: DESC defaults to raw pasted order and ASC performs direct reversal ([...rows].reverse()) including same-day rows', () => {
  const wiseInput = [
    '4 December 2026',
    'Angele Roure',
    'Sent',
    '30 EUR',
    '33.02 USD',
    '3 December 2026',
    'SNCF Voyageurs',
    'Completed',
    '3.00 EUR',
    '3.47 USD',
    '3 December 2026',
    'MiamMiam',
    'Completed',
    '22.50 EUR',
    '26.03 USD',
  ].join('\n');

  const descResult = parseTransactions(wiseInput);
  assert.equal(descResult.sortOrder, 'desc');
  assert.equal(
    descResult.tsv,
    [
      '12/4/2026\tAngele Roure\t33.02',
      '12/3/2026\tSNCF Voyageurs\t3.47',
      '12/3/2026\tMiamMiam\t26.03',
    ].join('\n')
  );

  const ascResult = parseTransactions(wiseInput, { sortOrder: 'asc' });
  assert.equal(ascResult.sortOrder, 'asc');
  assert.equal(
    ascResult.tsv,
    [
      '12/3/2026\tMiamMiam\t26.03',
      '12/3/2026\tSNCF Voyageurs\t3.47',
      '12/4/2026\tAngele Roure\t33.02',
    ].join('\n')
  );

  assert.deepEqual(applySortOrder(['a', 'b', 'c'], 'desc'), ['a', 'b', 'c']);
  assert.deepEqual(applySortOrder(['a', 'b', 'c'], 'asc'), ['c', 'b', 'a']);

  const tdInput = [
    'Dec 2, 2026\tSEND E-TFR ***Em2\t$2,300.00\t\t$1,452.10\tThis row is clickable',
    'Nov 17, 2026\tCARDINAL PATH I PAY\t\t$2,396.78\t$3,784.29\tThis row is clickable',
    'Nov 16, 2026\tPTS TO: 03306852791\t$10.00\t\t$1,387.51\tThis row is clickable',
  ].join('\n');
  const tdAsc = parseTransactions(tdInput, { sortOrder: 'asc' });
  assert.equal(
    tdAsc.tsv,
    [
      'Nov 16, 2026\tPTS TO: 03306852791\t$10.00\t',
      'Nov 17, 2026\tCARDINAL PATH I PAY\t\t$2,396.78',
      'Dec 2, 2026\tSEND E-TFR ***Em2\t$2,300.00\t',
    ].join('\n')
  );
});

test('Empty and unrecognized inputs return appropriate states and warning banners', () => {
  const empty = parseTransactions('   \n  ');
  assert.equal(empty.source, null);
  assert.equal(empty.warning, null);
  assert.equal(empty.warningLevel, 'none');
  assert.equal(empty.tsv, '');

  const bogus = parseTransactions('Random notes from a meeting\nBuy milk and eggs\n42');
  assert.equal(detectSource('Random notes'), null);
  assert.equal(bogus.source, null);
  assert.equal(bogus.warningLevel, 'unrecognized');
  assert.equal(bogus.tsv, '');
  assert.match(bogus.warning || '', /Format not recognized/i);
});

test('Local date builder avoids UTC off-by-one shifts and rejects invalid dates', () => {
  const jan1 = buildLocalDate(2026, 1, 1);
  assert.equal(jan1?.formatted, '1/1/2026');
  const dec31 = buildLocalDate(2026, 12, 31);
  assert.equal(dec31?.formatted, '12/31/2026');
  assert.equal(buildLocalDate(2026, 2, 30), null);
  assert.equal(formatPlainNumber('−', '0.10'), '-0.1');
  assert.equal(formatPlainNumber('', '1,200.00'), '1200');
});

test('forcedSource option: overrides auto-detection for td, rbc, wealthsimple, and wise while preserving auto default', () => {
  // 1. Minimal TD line without "This row is clickable" that auto-detect handles or minimal RBC-like single row forced as TD
  const tdForcedInput = 'Nov 17, 2026\tCARDINAL PATH I PAY\t\t$2,396.78';
  const tdForced = parseTransactions(tdForcedInput, { forcedSource: 'td' });
  assert.equal(tdForced.forcedSource, 'td');
  assert.equal(tdForced.source, 'td');
  assert.equal(tdForced.sourceLabel, 'TD');
  assert.equal(tdForced.tsv, 'Nov 17, 2026\tCARDINAL PATH I PAY\t\t$2,396.78');

  // 2. Minimal RBC block without RBC keywords that would fail auto-detection sanity checks or score threshold
  const minimalRbc = ['Dec 2, 2026', 'Local Transfer', '$50.00'].join('\n');
  const rbcAuto = parseTransactions(minimalRbc, { forcedSource: 'auto' });
  assert.equal(rbcAuto.forcedSource, 'auto');
  const rbcForced = parseTransactions(minimalRbc, { forcedSource: 'rbc' });
  assert.equal(rbcForced.forcedSource, 'rbc');
  assert.equal(rbcForced.source, 'rbc');
  assert.equal(rbcForced.sourceLabel, 'RBC');
  assert.equal(rbcForced.tsv, '12/2/2026\tLocal Transfer\t\t$50.00');

  // 3. Force Wealthsimple
  const minimalWs = ['December 1, 2026', 'Interest', '$0.12 CAD'].join('\n');
  const wsForced = parseTransactions(minimalWs, { forcedSource: 'wealthsimple' });
  assert.equal(wsForced.forcedSource, 'wealthsimple');
  assert.equal(wsForced.source, 'wealthsimple');
  assert.equal(wsForced.sourceLabel, 'Wealthsimple');
  assert.equal(wsForced.tsv, '12/1/2026\tInterest\t0.12');

  // 4. Force Wise (including USD-only filter)
  const minimalWise = [
    '5 December 2026',
    'Tim Hortons',
    'Pending',
    '8.50 CAD',
    '6.11 USD',
    '5 December 2026',
    'Local Cafe',
    'Completed',
    '4.00 CAD',
  ].join('\n');
  const wiseForced = parseTransactions(minimalWise, { forcedSource: 'wise' });
  assert.equal(wiseForced.forcedSource, 'wise');
  assert.equal(wiseForced.source, 'wise');
  assert.equal(wiseForced.sourceLabel, 'Wise');
  assert.equal(wiseForced.tsv, '12/5/2026\tTim Hortons\t6.11');
  assert.equal(wiseForced.stats.skippedCount, 1);

  // 5. Empty input with forcedSource preserves forcedSource cleanly without warning
  const emptyForced = parseTransactions('   ', { forcedSource: 'wise' });
  assert.equal(emptyForced.forcedSource, 'wise');
  assert.equal(emptyForced.source, null);
  assert.equal(emptyForced.tsv, '');
  assert.equal(emptyForced.warning, null);
});

test('Preview table row data: exposes aligned columns array with blank cells and active DESC/ASC ordering across sources', () => {
  const rbcInput = [
    'Dec 2, 2026',
    'e-Transfer received',
    'DHANUSH KOBAL',
    'CAjrtEm2',
    '$2,300.00',
    '$5,412.80',
    'Online Banking transfer - 4412',
    '-$250.00',
    '$3,112.80',
  ].join('\n');

  const rbcDesc = parseTransactions(rbcInput, { sortOrder: 'desc' });
  assert.equal(rbcDesc.transactions.length, 2);
  assert.deepEqual(rbcDesc.transactions[0].columns, [
    '12/2/2026',
    '"e-Transfer received\nDHANUSH KOBAL\nCAjrtEm2"',
    '',
    '$2,300.00',
  ]);
  assert.deepEqual(rbcDesc.transactions[1].columns, [
    '12/2/2026',
    'Online Banking transfer - 4412',
    '-$250.00',
    '',
  ]);

  const rbcAsc = parseTransactions(rbcInput, { sortOrder: 'asc' });
  assert.deepEqual(rbcAsc.transactions[0].columns, rbcDesc.transactions[1].columns);
  assert.deepEqual(rbcAsc.transactions[1].columns, rbcDesc.transactions[0].columns);

  const tdInput = [
    'Dec 2, 2026\tSEND E-TFR ***Em2\t$2,300.00\t\t$1,452.10\tThis row is clickable',
    'Nov 17, 2026\tCARDINAL PATH I PAY\t\t$2,396.78\t$3,784.29\tThis row is clickable',
  ].join('\n');
  const tdResult = parseTransactions(tdInput);
  assert.deepEqual(tdResult.transactions[0].columns, ['Dec 2, 2026', 'SEND E-TFR ***Em2', '$2,300.00', '']);
  assert.deepEqual(tdResult.transactions[1].columns, ['Nov 17, 2026', 'CARDINAL PATH I PAY', '', '$2,396.78']);

  const wiseInput = [
    '5 December 2026',
    'Tim Hortons',
    'Pending',
    '8.50 CAD',
    '6.11 USD',
  ].join('\n');
  const wiseResult = parseTransactions(wiseInput);
  assert.deepEqual(wiseResult.transactions[0].columns, ['12/5/2026', 'Tim Hortons', '6.11']);
});

let failed = 0;
for (const t of tests) {
  try {
    t.fn();
    console.log(`PASS: ${t.name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${t.name}`);
    console.error(err);
  }
}

console.log(`\n${tests.length - failed}/${tests.length} tests passed.`);
if (failed > 0) {
  process.exit(1);
}
