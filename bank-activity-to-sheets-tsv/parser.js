/**
 * Deterministic bank/payment activity parser and Google Sheets TSV formatter.
 * Supports: TD, RBC, Wealthsimple, and Wise.
 * Pure local logic — no network calls or AI APIs.
 */

const MONTH_MAP = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const FULL_MONTH_NAMES_PATTERN =
  '(?:January|February|March|April|May|June|July|August|September|October|November|December)';

const ANY_MONTH_NAMES_PATTERN =
  '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';

const CURRENCY_DOLLAR_RE = /^[−-]?\$[\d,]+(?:\.\d{2})?$/;
const CURRENCY_DOLLAR_CAPTURE_RE = /([−-]?\$[\d,]+(?:\.\d{2})?)/g;

const WISE_STATUS_WORDS = new Set([
  'completed',
  'sent',
  'pending',
  'processing',
  'paid',
  'received',
  'added',
  'converted',
  'spent',
  'transferred',
  'card check',
  'declined',
  'cancelled',
  'canceled',
  'refunded',
  'failed',
  'in progress',
]);

const WISE_RELATIVE_HEADERS = new Set([
  'today',
  'yesterday',
  'last week',
  'earlier this month',
  'older',
]);

const WEALTHSIMPLE_NOISE_WORDS = new Set([
  'completed',
  'posted',
  'pending',
  'processing',
  'cancelled',
  'canceled',
  'declined',
  'failed',
  'activity',
]);

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/**
 * Validate calendar date without using timezone-sensitive Date(string) parsing.
 * @param {number} year
 * @param {number} month 1-12
 * @param {number} day 1-31
 * @returns {{ year: number, month: number, day: number, formatted: string, mmmDyyyy: string, dateKey: number } | null}
 */
export function buildLocalDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return null;
  }
  return {
    year,
    month,
    day,
    formatted: `${month}/${day}/${year}`,
    mmmDyyyy: `${SHORT_MONTHS[month - 1]} ${day}, ${year}`,
    dateKey: year * 10000 + month * 100 + day,
  };
}

/**
 * Parse "MMM D, YYYY" or "MMMM D, YYYY" locally.
 * @param {string} str
 */
export function parseMonthDayYear(str) {
  const m = String(str)
    .trim()
    .match(new RegExp(`^(${ANY_MONTH_NAMES_PATTERN})\\.?\\s+(\\d{1,2}),\\s*(\\d{4})$`, 'i'));
  if (!m) return null;
  const month = MONTH_MAP[m[1].toLowerCase()];
  if (!month) return null;
  const day = parseInt(m[2], 10);
  const year = parseInt(m[3], 10);
  return buildLocalDate(year, month, day);
}

/**
 * Parse "D MMMM YYYY" or "D MMM YYYY" locally (Wise style).
 * @param {string} str
 */
export function parseDayMonthYear(str) {
  const m = String(str)
    .trim()
    .match(new RegExp(`(\\d{1,2})\\s+(${ANY_MONTH_NAMES_PATTERN})\\s+(\\d{4})`, 'i'));
  if (!m) return null;
  const day = parseInt(m[1], 10);
  const month = MONTH_MAP[m[2].toLowerCase()];
  const year = parseInt(m[3], 10);
  if (!month) return null;
  return buildLocalDate(year, month, day);
}

/**
 * Normalize numeric string without $ or currency code, stripping commas and unnecessary trailing zeros.
 * @param {string} sign
 * @param {string} numericPart
 * @returns {string}
 */
export function formatPlainNumber(sign, numericPart) {
  const cleaned = String(numericPart).replace(/,/g, '').trim();
  let trimmed = cleaned;
  if (trimmed.includes('.')) {
    trimmed = trimmed.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
  }
  const isNegative = sign === '-' || sign === '−';
  if (trimmed === '0') {
    return '0';
  }
  return isNegative ? `-${trimmed}` : trimmed;
}

/**
 * Format TSV cell, quoting with double quotes if it contains newlines, tabs, or double quotes.
 * @param {string} value
 * @returns {string}
 */
export function formatTsvCell(value) {
  const str = String(value ?? '');
  if (str.includes('\n') || str.includes('"') || str.includes('\t')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Human-readable source label.
 * @param {string | null} source
 * @returns {string | null}
 */
export function formatSourceName(source) {
  switch (source) {
    case 'td':
      return 'TD';
    case 'rbc':
      return 'RBC';
    case 'wealthsimple':
      return 'Wealthsimple';
    case 'wise':
      return 'Wise';
    default:
      return null;
  }
}

/**
 * Normalize line endings and clean invisible characters.
 * @param {string} rawText
 * @returns {string[]}
 */
function normalizeLines(rawText) {
  return String(rawText || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00A0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[\u200B-\u200D\uFEFF]/g, '').trimEnd());
}

/**
 * Auto-detect which of the 4 supported formats the pasted text matches.
 * @param {string} rawText
 * @returns {'td' | 'rbc' | 'wealthsimple' | 'wise' | null}
 */
export function detectSource(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;

  const lines = normalizeLines(trimmed)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  const scores = {
    td: 0,
    rbc: 0,
    wealthsimple: 0,
    wise: 0,
  };

  // 1. Wise cues: "4 December 2026" (day-first full month + year) & 3-letter currency codes like USD/EUR
  const wiseFullDateRe = new RegExp(`\\b\\d{1,2}\\s+${FULL_MONTH_NAMES_PATTERN}\\s+\\d{4}\\b`, 'i');
  const wiseHeaderRe = new RegExp(`^\\d{1,2}\\s+${FULL_MONTH_NAMES_PATTERN}$`, 'i');
  const wiseCurrencyRe = /^[+−-]?\s*[\d,]+(?:\.\d+)?\s+(?:USD|EUR|GBP|CAD|AUD|CHF|JPY|NZD|SGD|INR|MXN)\b/;

  // 2. Wealthsimple cues: "December 1, 2026" & "$... CAD"
  const wsDateHeaderRe = new RegExp(`^${FULL_MONTH_NAMES_PATTERN}\\s+\\d{1,2},\\s*\\d{4}$`, 'i');
  const wsCadAmountRe = /(?:^|\t|\s{2,})[+−-]?\s*\$\s*[\d,]+(?:\.\d+)?\s*CAD\b/im;

  // 3. TD cues: "This row is clickable" & rows starting with "MMM D, YYYY" + dollar amount on same line
  const tdRowStartWithAmountRe = new RegExp(
    `^${ANY_MONTH_NAMES_PATTERN}\\.?\\s+\\d{1,2},\\s*\\d{4}(?:\\t|\\s+).*\\$[\\d,]+(?:\\.\\d{2})?`,
    'im'
  );
  const tdClickableRe = /\bThis row is clickable\b/i;

  // 4. RBC cues: Standalone "MMM D, YYYY" date header lines, "-$..." amounts, RBC keywords
  const rbcStandaloneDateRe = new RegExp(`^[A-Za-z]{3}\\.?\\s+\\d{1,2},\\s*\\d{4}$`, 'i');
  const rbcNegativeDollarRe = /^-\$[\d,]+(?:\.\d{2})?(?:(?:\t|\s{2,})\$[\d,]+(?:\.\d{2})?)?$/;
  const rbcKeywordRe =
    /^(?:e-Transfer received|e-Transfer sent|Online Banking transfer|Misc Payment|Overdraft Protection fee|Mortgage payment|Insurance\b|Payroll deposit)/i;

  for (const line of lines) {
    // Check Wise
    if (wiseFullDateRe.test(line)) scores.wise += 4;
    if (wiseHeaderRe.test(line)) scores.wise += 2;
    if (wiseCurrencyRe.test(line)) scores.wise += 3;
    if (/\b(?:Completed|Sent)\s*[·•-]\s*\d{1,2}\s+[A-Za-z]+\s+\d{4}/i.test(line)) scores.wise += 5;

    // Check Wealthsimple
    if (wsDateHeaderRe.test(line)) scores.wealthsimple += 3;
    if (wsCadAmountRe.test(line)) scores.wealthsimple += 5;
    if (/•/.test(line) && /(?:Chequing|Cash|Credit Card|Interest|TFSA|RRSP|FHSA)/i.test(line)) {
      scores.wealthsimple += 3;
    }
    if (/^Wealthsimple\b/i.test(line)) scores.wealthsimple += 3;

    // Check TD
    if (tdClickableRe.test(line)) scores.td += 6;
    const cleanedTdLine = line.replace(/\bThis row is clickable\b/gi, '').trim();
    if (tdRowStartWithAmountRe.test(cleanedTdLine)) {
      // Distinguish TD single-line rows from rare RBC single-line rows
      if (/-\$[\d,]+/.test(cleanedTdLine) && rbcKeywordRe.test(cleanedTdLine)) {
        scores.rbc += 3;
      } else {
        scores.td += 4;
      }
    }

    // Check RBC
    if (rbcStandaloneDateRe.test(line) && !tdClickableRe.test(trimmed)) {
      scores.rbc += 4;
    }
    if (rbcNegativeDollarRe.test(line)) scores.rbc += 4;
    if (rbcKeywordRe.test(line)) scores.rbc += 3;
    if (/^\$[\d,]+(?:\.\d{2})?$/.test(line)) scores.rbc += 1;
  }

  // Disambiguate TD when "This row is clickable" is present even if multi-line
  if (tdClickableRe.test(trimmed)) {
    scores.td += 10;
  }

  // Find highest score above minimum threshold
  const entries = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [topSource, topScore] = entries[0];

  if (topScore < 4) {
    return null;
  }

  // Additional sanity verification per topSource to prevent false positives on random text
  if (topSource === 'wise' && !wiseFullDateRe.test(trimmed)) {
    return null;
  }
  if (topSource === 'wealthsimple' && !wsCadAmountRe.test(trimmed)) {
    return null;
  }
  if (topSource === 'td' && !tdRowStartWithAmountRe.test(trimmed) && !tdClickableRe.test(trimmed)) {
    return null;
  }
  if (topSource === 'rbc' && !/\$[\d,]+/.test(trimmed)) {
    return null;
  }

  return /** @type {'td' | 'rbc' | 'wealthsimple' | 'wise'} */ (topSource);
}

/**
 * Parse TD activity text.
 * Strict 4-column TSV output: Date (MMM D, YYYY)\tDescription\tCol3\tCol4
 * @param {string} rawText
 */
function parseTD(rawText) {
  const rawLines = normalizeLines(rawText);
  const transactions = [];
  const skippedReasons = [];
  let skippedCount = 0;

  const tdHeaderRe = /^(?:Date\b.*(?:Description|Amount|Debit|Credit|Balance)|Posted Transactions|Pending Transactions)$/i;
  const datePrefixRe = new RegExp(`^(${ANY_MONTH_NAMES_PATTERN}\\.?\\s+\\d{1,2},\\s*\\d{4})(?:([\\t\\s]+)(.*))?$`, 'i');
  const clickableInlineRe = /\bThis row is clickable\b/gi;
  const currencyInCellRe = /([−-]?\$[\d,]+(?:\.\d{2})?)/;

  const extractCellCurrency = (rawCell) => {
    if (rawCell === undefined || rawCell === null) return '';
    const cleaned = String(rawCell).replace(clickableInlineRe, '').trim();
    if (!cleaned) return '';
    const match = cleaned.match(currencyInCellRe);
    if (!match) return '';
    return cleaned.replace(/^−/, '-');
  };

  // Pre-filter completely empty lines and standalone "This row is clickable" / table header lines,
  // while preserving raw tab structure on transaction rows.
  const lines = [];
  for (const rawLine of rawLines) {
    const trimmedCheck = rawLine.replace(clickableInlineRe, '').trim();
    if (!trimmedCheck) continue;
    if (tdHeaderRe.test(trimmedCheck)) continue;
    lines.push(rawLine);
  }

  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i];

    // Strict literal-tab path when the row contains tab characters
    if (rawLine.includes('\t')) {
      const parts = rawLine.split('\t');
      const rawDate = (parts[0] || '').trim();
      const dateInfo = parseMonthDayYear(rawDate);

      if (!dateInfo) {
        const displayLine = rawLine.replace(clickableInlineRe, '').trim();
        skippedCount++;
        skippedReasons.push(`Unrecognized TD line: "${displayLine.slice(0, 40)}"`);
        i++;
        continue;
      }

      const description = (parts[1] || '')
        .replace(clickableInlineRe, '')
        .replace(/\s+/g, ' ')
        .trim();

      // If there are no currency amounts on this line yet, check for wrapped lines below
      const hasAmountOnLine = parts
        .slice(2)
        .some((cell) => currencyInCellRe.test(String(cell).replace(clickableInlineRe, '')));

      let col3Amount = '';
      let col4Amount = '';

      if (hasAmountOnLine) {
        col3Amount = extractCellCurrency(parts[2]);
        col4Amount = extractCellCurrency(parts[3]);
        i++;
      } else {
        const collected = [];
        let j = i + 1;
        while (j < lines.length && !datePrefixRe.test(lines[j].trimStart())) {
          const part = lines[j].replace(clickableInlineRe, '').trim();
          if (part) collected.push(part);
          j++;
        }
        i = j;
        if (collected.length >= 1) {
          col3Amount = extractCellCurrency(collected[0]);
          col4Amount = extractCellCurrency(collected[1]);
        }
      }

      if (!description || (!col3Amount && !col4Amount)) {
        skippedCount++;
        skippedReasons.push(`Incomplete TD row on ${dateInfo.mmmDyyyy}`);
        continue;
      }

      transactions.push({
        date: dateInfo.mmmDyyyy,
        dateKey: dateInfo.dateKey,
        description,
        amountDisplay: col3Amount || col4Amount,
        columns: [dateInfo.mmmDyyyy, formatTsvCell(description), col3Amount, col4Amount],
        originalIndex: transactions.length,
      });
      continue;
    }

    // Fallback for non-tab (space-separated or multi-line) TD rows
    const trimmedStart = rawLine.trimStart();
    const dateMatch = trimmedStart.match(datePrefixRe);

    if (!dateMatch) {
      const displayLine = rawLine.replace(clickableInlineRe, '').trim();
      skippedCount++;
      skippedReasons.push(`Unrecognized TD line: "${displayLine.slice(0, 40)}"`);
      i++;
      continue;
    }

    const dateInfo = parseMonthDayYear(dateMatch[1]);
    if (!dateInfo) {
      skippedCount++;
      skippedReasons.push(`Invalid TD date: "${dateMatch[1]}"`);
      i++;
      continue;
    }

    let rest = (dateMatch[3] || '').replace(clickableInlineRe, '').trim();
    if (!/\$[\d,]+/.test(rest)) {
      const collected = rest ? [rest] : [];
      let j = i + 1;
      while (j < lines.length && !datePrefixRe.test(lines[j].trimStart())) {
        const part = lines[j].replace(clickableInlineRe, '').trim();
        if (part) collected.push(part);
        j++;
      }
      rest = collected.join('   ');
      i = j;
    } else {
      i++;
    }

    let description = '';
    let col3Amount = '';
    const col4Amount = '';

    const matches = [...rest.matchAll(CURRENCY_DOLLAR_CAPTURE_RE)];
    if (matches.length >= 2) {
      const amtMatch = matches[matches.length - 2];
      col3Amount = amtMatch[1].replace(/^−/, '-');
      description = rest.slice(0, amtMatch.index).trim();
    } else if (matches.length === 1) {
      const amtMatch = matches[0];
      col3Amount = amtMatch[1].replace(/^−/, '-');
      description = rest.slice(0, amtMatch.index).trim();
    }

    description = description.replace(/\s+/g, ' ').trim();

    if (!description || !col3Amount) {
      skippedCount++;
      skippedReasons.push(`Incomplete TD row on ${dateInfo.mmmDyyyy}`);
      continue;
    }

    transactions.push({
      date: dateInfo.mmmDyyyy,
      dateKey: dateInfo.dateKey,
      description,
      amountDisplay: col3Amount,
      columns: [dateInfo.mmmDyyyy, formatTsvCell(description), col3Amount, col4Amount],
      originalIndex: transactions.length,
    });
  }

  return { transactions, skippedCount, skippedReasons };
}

/**
 * Parse RBC activity text.
 * Output 4 columns: Date\tDescription\tOutflow/Expense\tInflow/Deposit
 * @param {string} rawText
 */
function parseRBC(rawText) {
  const rawLines = normalizeLines(rawText);
  const lines = rawLines.map((l) => l.trim()).filter((l) => l.length > 0);
  const transactions = [];
  const skippedReasons = [];
  let skippedCount = 0;

  const rbcHeaderRe = /^(?:Date\b.*(?:Description|Withdrawals|Deposits|Balance)|Account Activity|Posted Transactions|Pending Transactions)$/i;
  const dateHeaderRe = new RegExp(`^(${ANY_MONTH_NAMES_PATTERN}\\.?\\s+\\d{1,2},\\s*\\d{4})$`, 'i');
  const dateInlinePrefixRe = new RegExp(`^(${ANY_MONTH_NAMES_PATTERN}\\.?\\s+\\d{1,2},\\s*\\d{4})\\t+(.+)$`, 'i');
  const singleCurrencyRe = /^[−-]?\$[\d,]+(?:\.\d{2})?$/;
  const positiveCurrencyRe = /^\$[\d,]+(?:\.\d{2})?$/;
  const twoCurrenciesLineRe = /^([−-]?\$[\d,]+(?:\.\d{2})?)(?:\t+|\s{2,})([−-]?\$[\d,]+(?:\.\d{2})?)$/;
  const descWithTrailingCurrenciesRe = /^(.+?)(?:\t+|\s{2,})([−-]?\$[\d,]+(?:\.\d{2})?)(?:(?:\t+|\s{2,})([−-]?\$[\d,]+(?:\.\d{2})?))?$/;

  let currentDate = null;
  let descLines = [];

  const finalizeRbcTx = (dateObj, descArr, rawAmount) => {
    const cleanDesc = descArr
      .map((s) => s.trim())
      .filter(Boolean)
      .join('\n');

    if (!dateObj || !cleanDesc || !rawAmount) {
      skippedCount++;
      skippedReasons.push(`Incomplete RBC entry${dateObj ? ` on ${dateObj.formatted}` : ''}`);
      return;
    }

    const normalizedAmount = rawAmount.replace(/^−/, '-');
    const isOutflow = normalizedAmount.startsWith('-');
    const outflow = isOutflow ? normalizedAmount : '';
    const inflow = isOutflow ? '' : normalizedAmount;

    transactions.push({
      date: dateObj.formatted,
      dateKey: dateObj.dateKey,
      description: cleanDesc,
      amountDisplay: normalizedAmount,
      columns: [dateObj.formatted, formatTsvCell(cleanDesc), outflow, inflow],
      originalIndex: transactions.length,
    });
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (rbcHeaderRe.test(line)) {
      i++;
      continue;
    }

    // Standalone date header: "Dec 2, 2026"
    const dateMatch = line.match(dateHeaderRe);
    if (dateMatch) {
      if (descLines.length > 0) {
        skippedCount++;
        skippedReasons.push(`Skipped RBC block without amount: "${descLines[0]}"`);
        descLines = [];
      }
      const parsed = parseMonthDayYear(dateMatch[1]);
      if (parsed) {
        currentDate = parsed;
      } else {
        skippedCount++;
        skippedReasons.push(`Invalid RBC date header: "${dateMatch[1]}"`);
      }
      i++;
      continue;
    }

    // Tab-separated row starting with date header
    const inlineDateMatch = line.match(dateInlinePrefixRe);
    if (inlineDateMatch) {
      if (descLines.length > 0) {
        skippedCount++;
        skippedReasons.push(`Skipped RBC block without amount: "${descLines[0]}"`);
        descLines = [];
      }
      const parsed = parseMonthDayYear(inlineDateMatch[1]);
      if (parsed) {
        currentDate = parsed;
        const remainder = inlineDateMatch[2].trim();
        const cells = remainder.split('\t').map((c) => c.trim()).filter(Boolean);
        let currencyTrail = 0;
        for (let k = cells.length - 1; k >= 0; k--) {
          if (singleCurrencyRe.test(cells[k])) currencyTrail++;
          else break;
        }
        if (currencyTrail >= 1) {
          const amt = currencyTrail >= 2 ? cells[cells.length - 2] : cells[cells.length - 1];
          const descParts = cells.slice(0, cells.length - currencyTrail);
          finalizeRbcTx(currentDate, descParts, amt);
        } else {
          descLines.push(remainder);
        }
      }
      i++;
      continue;
    }

    // Two currencies on same line: "-$212.25\t$902.05"
    const twoCurMatch = line.match(twoCurrenciesLineRe);
    if (twoCurMatch) {
      if (!currentDate || descLines.length === 0) {
        skippedCount++;
        skippedReasons.push(`Skipped orphan RBC amount line: "${line}"`);
      } else {
        finalizeRbcTx(currentDate, descLines, twoCurMatch[1]);
      }
      descLines = [];
      i++;
      continue;
    }

    // Single currency line: "-$212.25" or "$2,300.00"
    if (singleCurrencyRe.test(line)) {
      if (!currentDate || descLines.length === 0) {
        skippedCount++;
        skippedReasons.push(`Skipped orphan RBC amount line: "${line}"`);
        descLines = [];
        i++;
        continue;
      }
      const rawAmount = line;
      // Consume next line if it is a positive running balance
      if (i + 1 < lines.length && positiveCurrencyRe.test(lines[i + 1])) {
        i += 2;
      } else {
        i += 1;
      }
      finalizeRbcTx(currentDate, descLines, rawAmount);
      descLines = [];
      continue;
    }

    // Description + trailing currency amount(s) on same line: "NSLSC\t-$212.25\t$902.05"
    const trailMatch = line.match(descWithTrailingCurrenciesRe);
    if (trailMatch && currentDate) {
      descLines.push(trailMatch[1].trim());
      const rawAmount = trailMatch[2];
      const hasInlineBalance = Boolean(trailMatch[3]);
      if (!hasInlineBalance && i + 1 < lines.length && positiveCurrencyRe.test(lines[i + 1])) {
        i += 2;
      } else {
        i += 1;
      }
      finalizeRbcTx(currentDate, descLines, rawAmount);
      descLines = [];
      continue;
    }

    // Otherwise accumulate description line
    if (!currentDate) {
      skippedCount++;
      skippedReasons.push(`RBC text before any date header: "${line.slice(0, 40)}"`);
    } else {
      descLines.push(line);
    }
    i++;
  }

  if (descLines.length > 0) {
    skippedCount++;
    skippedReasons.push(`Incomplete RBC block at end of input: "${descLines[0]}"`);
  }

  return { transactions, skippedCount, skippedReasons };
}

/**
 * Parse Wealthsimple activity text.
 * Output columns: Date\tDescription\tSignedAmount
 * @param {string} rawText
 */
function parseWealthsimple(rawText) {
  const rawLines = normalizeLines(rawText);
  const lines = rawLines.map((l) => l.trim()).filter((l) => l.length > 0);
  const transactions = [];
  const skippedReasons = [];
  let skippedCount = 0;

  const dateHeaderRe = new RegExp(`^(${ANY_MONTH_NAMES_PATTERN}\\.?\\s+\\d{1,2},\\s*\\d{4})$`, 'i');
  const standaloneCadRe = /^([+−-])?\s*\$\s*([\d,]+(?:\.\d+)?)\s*CAD$/i;
  const inlineCadRe = /^(.+?)(?:\t+|\s{2,})(?:.+?(?:\t+|\s{2,}))?([+−-])?\s*\$\s*([\d,]+(?:\.\d+)?)\s*CAD$/i;

  let currentDate = null;
  let blockLines = [];

  const finalizeWs = (dateObj, descCandidates, sign, numericPart) => {
    const primaryDesc = descCandidates.find((d) => !WEALTHSIMPLE_NOISE_WORDS.has(d.toLowerCase()));
    if (!dateObj || !primaryDesc) {
      skippedCount++;
      skippedReasons.push(`Incomplete Wealthsimple entry${dateObj ? ` on ${dateObj.formatted}` : ''}`);
      return;
    }
    const formattedAmount = formatPlainNumber(sign || '', numericPart);
    transactions.push({
      date: dateObj.formatted,
      dateKey: dateObj.dateKey,
      description: primaryDesc,
      amountDisplay: formattedAmount,
      columns: [dateObj.formatted, formatTsvCell(primaryDesc), formattedAmount],
      originalIndex: transactions.length,
    });
  };

  for (const line of lines) {
    const dateMatch = line.match(dateHeaderRe);
    if (dateMatch) {
      if (blockLines.length > 0) {
        const nonNoise = blockLines.filter((b) => !WEALTHSIMPLE_NOISE_WORDS.has(b.toLowerCase()));
        if (nonNoise.length > 0) {
          skippedCount++;
          skippedReasons.push(`Skipped Wealthsimple block without CAD amount: "${nonNoise[0]}"`);
        }
        blockLines = [];
      }
      const parsed = parseMonthDayYear(dateMatch[1]);
      if (parsed) {
        currentDate = parsed;
      } else {
        skippedCount++;
        skippedReasons.push(`Invalid Wealthsimple date: "${dateMatch[1]}"`);
      }
      continue;
    }

    const amtMatch = line.match(standaloneCadRe);
    if (amtMatch) {
      if (!currentDate || blockLines.length === 0) {
        skippedCount++;
        skippedReasons.push(`Skipped orphan Wealthsimple amount: "${line}"`);
        blockLines = [];
        continue;
      }
      finalizeWs(currentDate, blockLines, amtMatch[1], amtMatch[2]);
      blockLines = [];
      continue;
    }

    const inlineMatch = line.match(inlineCadRe);
    if (inlineMatch && currentDate) {
      const descPart = inlineMatch[1].split('\t')[0].trim();
      blockLines.push(descPart);
      finalizeWs(currentDate, blockLines, inlineMatch[2], inlineMatch[3]);
      blockLines = [];
      continue;
    }

    if (!currentDate) {
      if (!WEALTHSIMPLE_NOISE_WORDS.has(line.toLowerCase())) {
        skippedCount++;
        skippedReasons.push(`Wealthsimple text before any date header: "${line.slice(0, 40)}"`);
      }
      continue;
    }

    if (blockLines.length === 0 && WEALTHSIMPLE_NOISE_WORDS.has(line.toLowerCase())) {
      continue;
    }
    blockLines.push(line);
  }

  if (blockLines.length > 0) {
    const nonNoise = blockLines.filter((b) => !WEALTHSIMPLE_NOISE_WORDS.has(b.toLowerCase()));
    if (nonNoise.length > 0) {
      skippedCount++;
      skippedReasons.push(`Incomplete Wealthsimple entry at end: "${nonNoise[0]}"`);
    }
  }

  return { transactions, skippedCount, skippedReasons };
}

/**
 * Parse Wise activity text.
 * Groups transactions by full date lines (<day> <Month> <YYYY>), ignoring blank lines,
 * relative day labels (Yesterday/Today), short day-month headers, and status words.
 * Strict USD filter: only include entries with explicit USD amount.
 * Output columns: Date\tDescription\tUSDAmount
 * @param {string} rawText
 */
function parseWise(rawText) {
  const rawLines = normalizeLines(rawText);
  const tokens = [];
  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (trimmed.includes('\t')) {
      for (const cell of trimmed.split('\t')) {
        const c = cell.trim();
        if (c) tokens.push(c);
      }
    } else {
      tokens.push(trimmed);
    }
  }

  const transactions = [];
  const skippedReasons = [];
  let skippedCount = 0;

  const exactFullDateRe = new RegExp(`^\\d{1,2}\\s+${FULL_MONTH_NAMES_PATTERN}\\s+\\d{4}$`, 'i');
  const dayMonthHeaderRe = new RegExp(`^\\d{1,2}\\s+${FULL_MONTH_NAMES_PATTERN}$`, 'i');
  const fullDateInLineRe = new RegExp(`(\\d{1,2}\\s+${ANY_MONTH_NAMES_PATTERN}\\s+\\d{4})`, 'i');
  const currencyAnyRe = /^[+−-]?\s*[\d,]+(?:\.\d+)?\s+[A-Z]{3}$/i;
  const currencyLineRe = /^([+−-])?\s*([\d,]+(?:\.\d+)?)\s+([A-Z]{3})$/;
  const usdValueRe = /([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)\s*USD\b/i;

  const isIgnoredLine = (line) => {
    const lower = line.toLowerCase();
    return (
      WISE_RELATIVE_HEADERS.has(lower) ||
      WISE_STATUS_WORDS.has(lower) ||
      dayMonthHeaderRe.test(line)
    );
  };

  const hasStandaloneFullDate = tokens.some((token) => exactFullDateRe.test(token));

  if (hasStandaloneFullDate) {
    /** @type {Array<{ dateInfo: NonNullable<ReturnType<typeof buildLocalDate>>, lines: string[] }>} */
    const groupedRecords = [];
    /** @type {{ dateInfo: NonNullable<ReturnType<typeof buildLocalDate>>, lines: string[] } | null} */
    let activeRecord = null;

    for (const line of tokens) {
      if (exactFullDateRe.test(line)) {
        const parsedDate = parseDayMonthYear(line);
        if (parsedDate) {
          activeRecord = { dateInfo: parsedDate, lines: [] };
          groupedRecords.push(activeRecord);
        } else {
          skippedCount++;
          skippedReasons.push(`Invalid Wise date: "${line}"`);
          activeRecord = null;
        }
        continue;
      }

      if (isIgnoredLine(line)) {
        continue;
      }

      if (activeRecord) {
        activeRecord.lines.push(line);
      }
    }

    for (const record of groupedRecords) {
      let usdMatch = null;
      const textLines = [];

      for (const itemLine of record.lines) {
        const lineUsdMatch = itemLine.match(usdValueRe);
        if (lineUsdMatch) {
          if (!usdMatch) {
            usdMatch = lineUsdMatch;
          }
          continue;
        }

        if (currencyAnyRe.test(itemLine)) {
          continue;
        }

        if (!isIgnoredLine(itemLine) && !exactFullDateRe.test(itemLine)) {
          textLines.push(itemLine);
        }
      }

      const merchant = textLines[0] || '';
      if (!merchant) {
        skippedCount++;
        skippedReasons.push(`Incomplete Wise entry on ${record.dateInfo.formatted}`);
        continue;
      }

      if (!usdMatch) {
        skippedCount++;
        skippedReasons.push(
          `Skipped Wise entry without USD amount: "${merchant}" (${record.dateInfo.formatted})`
        );
        continue;
      }

      const numericUsd = Number(usdMatch[1].replace(/,/g, '')).toString();
      transactions.push({
        date: record.dateInfo.formatted,
        dateKey: record.dateInfo.dateKey,
        description: merchant,
        amountDisplay: numericUsd,
        columns: [record.dateInfo.formatted, formatTsvCell(merchant), numericUsd],
        originalIndex: transactions.length,
      });
    }

    return { transactions, skippedCount, skippedReasons };
  }

  // Fallback for Wise pastes where status + date are combined on one line (e.g., "Sent · 4 December 2026")
  /** @type {{ merchantLines: string[], dateInfo: ReturnType<typeof buildLocalDate> | null, currencies: Array<{ sign: string, rawNum: string, code: string }> } | null} */
  let current = null;

  const ensureCurrent = () => {
    if (!current) {
      current = { merchantLines: [], dateInfo: null, currencies: [] };
    }
    return current;
  };

  const flushCurrent = () => {
    if (!current) return;
    const entry = current;
    current = null;

    const merchant = entry.merchantLines.find((m) => !WISE_STATUS_WORDS.has(m.toLowerCase()));
    if (!merchant && !entry.dateInfo && entry.currencies.length === 0) {
      return;
    }

    if (!entry.dateInfo || !merchant) {
      skippedCount++;
      skippedReasons.push(`Incomplete Wise entry${merchant ? ` ("${merchant}")` : ''}`);
      return;
    }

    const usdEntry = entry.currencies.find((c) => c.code === 'USD');
    if (!usdEntry) {
      skippedCount++;
      skippedReasons.push(
        `Skipped Wise entry without USD amount: "${merchant}" (${entry.dateInfo.formatted})`
      );
      return;
    }

    const formattedUsd = Number(usdEntry.rawNum.replace(/,/g, '')).toString();
    const signedUsd =
      usdEntry.sign === '-' || usdEntry.sign === '−' ? `-${formattedUsd}` : formattedUsd;
    transactions.push({
      date: entry.dateInfo.formatted,
      dateKey: entry.dateInfo.dateKey,
      description: merchant,
      amountDisplay: signedUsd,
      columns: [entry.dateInfo.formatted, formatTsvCell(merchant), signedUsd],
      originalIndex: transactions.length,
    });
  };

  for (const token of tokens) {
    if (dayMonthHeaderRe.test(token) || WISE_RELATIVE_HEADERS.has(token.toLowerCase())) {
      if (current && (current.dateInfo || current.currencies.length > 0)) {
        flushCurrent();
      }
      continue;
    }

    const curMatch = token.match(currencyLineRe);
    if (curMatch) {
      const entry = ensureCurrent();
      entry.currencies.push({
        sign: curMatch[1] || '',
        rawNum: curMatch[2],
        code: curMatch[3].toUpperCase(),
      });
      continue;
    }

    const dateMatch = token.match(fullDateInLineRe);
    if (dateMatch) {
      if (current && current.dateInfo && current.currencies.length > 0) {
        flushCurrent();
      }
      const parsedDate = parseDayMonthYear(dateMatch[1]);
      const entry = ensureCurrent();
      if (parsedDate) {
        entry.dateInfo = parsedDate;
      }
      continue;
    }

    if (WISE_STATUS_WORDS.has(token.toLowerCase())) {
      if (current && current.dateInfo && current.currencies.length > 0) {
        flushCurrent();
      }
      continue;
    }

    if (current && (current.dateInfo || current.currencies.length > 0)) {
      flushCurrent();
    }
    const entry = ensureCurrent();
    entry.merchantLines.push(token);
  }

  flushCurrent();

  return { transactions, skippedCount, skippedReasons };
}

/**
 * Apply sort direction to parsed transaction rows.
 * - 'desc' (default): preserves exact raw pasted sequence.
 * - 'asc': performs a direct reversal ([...rows].reverse()) without date re-sorting.
 * @template T
 * @param {T[]} rows
 * @param {'desc' | 'asc'} [sortOrder='desc']
 * @returns {T[]}
 */
export function applySortOrder(rows, sortOrder = 'desc') {
  const list = Array.isArray(rows) ? rows : [];
  if (String(sortOrder).toLowerCase() === 'asc') {
    return [...list].reverse();
  }
  return [...list];
}

const VALID_FORCED_SOURCES = new Set(['td', 'rbc', 'wealthsimple', 'wise']);

/**
 * Main entry point: auto-detect (or force) bank source, parse rows in raw text order,
 * apply sort direction ('desc' raw order vs 'asc' reversed), and output TSV.
 * @param {string} rawText
 * @param {{ sortOrder?: 'desc' | 'asc', forcedSource?: 'auto' | 'td' | 'rbc' | 'wealthsimple' | 'wise' }} [options]
 */
export function parseTransactions(rawText, options = {}) {
  const sortOrder = String(options?.sortOrder || 'desc').toLowerCase() === 'asc' ? 'asc' : 'desc';
  const rawForced = String(options?.forcedSource || 'auto').toLowerCase();
  const forcedSource = VALID_FORCED_SOURCES.has(rawForced) ? rawForced : 'auto';
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    return {
      source: null,
      sourceLabel: null,
      forcedSource,
      sortOrder,
      transactions: [],
      tsv: '',
      warning: null,
      warningLevel: 'none',
      stats: {
        parsedCount: 0,
        skippedCount: 0,
        skippedReasons: [],
      },
    };
  }

  const source =
    forcedSource !== 'auto'
      ? /** @type {'td' | 'rbc' | 'wealthsimple' | 'wise'} */ (forcedSource)
      : detectSource(trimmed);
  if (!source) {
    return {
      source: null,
      sourceLabel: null,
      forcedSource,
      sortOrder,
      transactions: [],
      tsv: '',
      warning:
        'Format not recognized. Paste copied transaction activity directly from TD, RBC, Wealthsimple, or Wise, or choose a bank format above.',
      warningLevel: 'unrecognized',
      stats: {
        parsedCount: 0,
        skippedCount: 0,
        skippedReasons: [],
      },
    };
  }

  let parsed;
  switch (source) {
    case 'td':
      parsed = parseTD(trimmed);
      break;
    case 'rbc':
      parsed = parseRBC(trimmed);
      break;
    case 'wealthsimple':
      parsed = parseWealthsimple(trimmed);
      break;
    case 'wise':
      parsed = parseWise(trimmed);
      break;
  }

  const sourceLabel = formatSourceName(source);

  // Preserve raw appearance order for 'desc', or direct array reversal for 'asc'
  const rawOrdered = [...parsed.transactions].sort(
    (a, b) => a.originalIndex - b.originalIndex
  );
  const ordered = applySortOrder(rawOrdered, sortOrder);

  const tsv = ordered.map((tx) => tx.columns.join('\t')).join('\n');

  let warning = null;
  let warningLevel = 'none';

  if (ordered.length === 0) {
    warningLevel = 'unrecognized';
    warning = `Detected ${sourceLabel}, but no valid transactions could be parsed.${
      source === 'wise'
        ? ' Wise entries must contain an explicit USD amount.'
        : ' Check that complete transaction rows (date, description, and amount) were pasted.'
    }`;
  } else if (parsed.skippedCount > 0) {
    warningLevel = 'partial';
    const noun = parsed.skippedCount === 1 ? 'entry' : 'entries';
    if (source === 'wise') {
      warning = `Parsed ${ordered.length} ${sourceLabel} ${
        ordered.length === 1 ? 'entry' : 'entries'
      }. Skipped ${parsed.skippedCount} ${noun} without an explicit USD amount or complete fields.`;
    } else {
      warning = `Parsed ${ordered.length} ${sourceLabel} ${
        ordered.length === 1 ? 'entry' : 'entries'
      }. Skipped ${parsed.skippedCount} unrecognized or incomplete ${noun}.`;
    }
  }

  return {
    source,
    sourceLabel,
    forcedSource,
    sortOrder,
    transactions: ordered.map(({ originalIndex: _idx, ...rest }) => rest),
    tsv,
    warning,
    warningLevel,
    stats: {
      parsedCount: ordered.length,
      skippedCount: parsed.skippedCount,
      skippedReasons: parsed.skippedReasons,
    },
  };
}
