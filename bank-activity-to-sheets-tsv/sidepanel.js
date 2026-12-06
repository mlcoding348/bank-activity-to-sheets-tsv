import { parseTransactions, formatSourceName } from './parser.js';

const inputTextarea = document.getElementById('input-text');
const outputTextarea = document.getElementById('output-tsv');
const sourceBadge = document.getElementById('source-badge');
const summaryMeta = document.getElementById('summary-meta');
const columnsHint = document.getElementById('columns-hint');
const warningBanner = document.getElementById('warning-banner');
const warningText = document.getElementById('warning-text');
const warningDetails = document.getElementById('warning-details');
const formatBtn = document.getElementById('format-btn');
const clearBtn = document.getElementById('clear-btn');
const bankButtons = Array.from(document.querySelectorAll('[data-bank]'));
const sortDescBtn = document.getElementById('sort-desc-btn');
const sortAscBtn = document.getElementById('sort-asc-btn');
const copyBtn = document.getElementById('copy-btn');
const copyLabel = document.getElementById('copy-label');
const copyIcon = document.getElementById('copy-icon');
const checkIcon = document.getElementById('check-icon');
const copyFallbackMsg = document.getElementById('copy-fallback-msg');
const tablePreviewWrap = document.getElementById('table-preview-wrap');
const resultTableHead = document.getElementById('result-table-head');
const resultTableBody = document.getElementById('result-table-body');

/**
 * In-memory session state while the side panel remains open.
 * Resets cleanly when the side panel closes/reopens or when cleared by the user.
 */
const panelState = {
  rawInput: '',
  forcedSource: 'auto',
  source: null,
  sourceLabel: null,
  sortOrder: 'desc',
  outputTsv: '',
  warning: null,
  warningLevel: 'none',
  copyTimeoutId: null,
};

function getColumnsHintText(source) {
  switch (source) {
    case 'rbc':
      return 'Date · Description · Outflow · Inflow';
    case 'td':
      return 'Date (MMM D, YYYY) · Description · Col 3 · Col 4';
    case 'wealthsimple':
      return 'Date · Description · Signed CAD';
    case 'wise':
      return 'Date · Description · USD';
    default:
      return panelState.sortOrder === 'asc'
        ? 'ASC (reversed) · 3–4 cols'
        : 'DESC (raw order) · 3–4 cols';
  }
}

function updateBankToggleUi() {
  for (const btn of bankButtons) {
    const bank = btn.getAttribute('data-bank');
    btn.setAttribute('aria-pressed', String(bank === panelState.forcedSource));
  }
}

function updateSortToggleUi() {
  const isAsc = panelState.sortOrder === 'asc';
  sortDescBtn.setAttribute('aria-pressed', String(!isAsc));
  sortAscBtn.setAttribute('aria-pressed', String(isAsc));
}

function getPreviewHeaders(source) {
  switch (source) {
    case 'rbc':
      return ['#', 'A · Date', 'B · Description', 'C · Outflow', 'D · Inflow'];
    case 'td':
      return ['#', 'A · Date', 'B · Description', 'C · Col 3', 'D · Col 4'];
    case 'wealthsimple':
    case 'wise':
    default:
      return ['#', 'A · Date', 'B · Description', 'C · Amount'];
  }
}

function unescapeTsvCell(rawCell) {
  const value = String(rawCell ?? '');
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).replace(/""/g, '"');
  }
  return value;
}

function renderResultTable(source, transactions) {
  resultTableHead.innerHTML = '';
  resultTableBody.innerHTML = '';

  if (!Array.isArray(transactions) || transactions.length === 0) {
    tablePreviewWrap.hidden = true;
    return;
  }

  const headers = getPreviewHeaders(source);
  const headFrag = document.createDocumentFragment();
  headers.forEach((label, idx) => {
    const th = document.createElement('th');
    th.scope = 'col';
    if (idx === 0) {
      th.className = 'col-row-num';
    } else if (idx >= 3) {
      th.className = 'col-amount';
    }
    th.textContent = label;
    headFrag.appendChild(th);
  });
  resultTableHead.appendChild(headFrag);

  const dataColumnCount = headers.length - 1;
  const bodyFrag = document.createDocumentFragment();
  transactions.forEach((tx, rowIdx) => {
    const tr = document.createElement('tr');

    const numTd = document.createElement('td');
    numTd.className = 'col-row-num';
    numTd.textContent = String(rowIdx + 1);
    tr.appendChild(numTd);

    const cols = Array.isArray(tx.columns) ? tx.columns : [];
    for (let colIdx = 0; colIdx < dataColumnCount; colIdx++) {
      const td = document.createElement('td');
      if (colIdx === 0) {
        td.className = 'col-date';
      } else if (colIdx === 1) {
        td.className = 'col-desc';
      } else {
        td.className = 'col-amount';
      }
      td.textContent = unescapeTsvCell(cols[colIdx] ?? '');
      tr.appendChild(td);
    }

    bodyFrag.appendChild(tr);
  });
  resultTableBody.appendChild(bodyFrag);
  tablePreviewWrap.hidden = false;
}

function setCopiedFeedback(copied) {
  if (panelState.copyTimeoutId !== null) {
    clearTimeout(panelState.copyTimeoutId);
    panelState.copyTimeoutId = null;
  }

  if (copied) {
    copyBtn.setAttribute('data-copied', 'true');
    copyLabel.textContent = 'Copied!';
    copyIcon.hidden = true;
    checkIcon.hidden = false;
    panelState.copyTimeoutId = setTimeout(() => {
      copyBtn.removeAttribute('data-copied');
      copyLabel.textContent = 'Copy TSV';
      copyIcon.hidden = false;
      checkIcon.hidden = true;
      panelState.copyTimeoutId = null;
    }, 1800);
  } else {
    copyBtn.removeAttribute('data-copied');
    copyLabel.textContent = 'Copy TSV';
    copyIcon.hidden = false;
    checkIcon.hidden = true;
  }
}

function renderState(result) {
  updateBankToggleUi();
  updateSortToggleUi();

  const hasInput = panelState.rawInput.trim().length > 0;
  clearBtn.disabled =
    !hasInput && !panelState.outputTsv && panelState.forcedSource === 'auto';

  if (!hasInput) {
    if (panelState.forcedSource === 'auto') {
      sourceBadge.textContent = 'Waiting for paste';
      sourceBadge.setAttribute('data-state', 'idle');
      columnsHint.textContent = getColumnsHintText(null);
    } else {
      const label = formatSourceName(panelState.forcedSource);
      sourceBadge.textContent = `Selected: ${label}`;
      sourceBadge.setAttribute('data-state', 'detected');
      columnsHint.textContent = getColumnsHintText(panelState.forcedSource);
    }
    summaryMeta.textContent = '0 rows';
    outputTextarea.value = '';
    copyBtn.disabled = true;
    warningBanner.hidden = true;
    warningDetails.hidden = true;
    warningDetails.innerHTML = '';
    copyFallbackMsg.hidden = true;
    renderResultTable(null, []);
    return;
  }

  if (panelState.forcedSource !== 'auto') {
    sourceBadge.textContent = `Selected: ${result.sourceLabel}`;
    sourceBadge.setAttribute('data-state', 'detected');
  } else if (result.sourceLabel) {
    sourceBadge.textContent = `Detected: ${result.sourceLabel}`;
    sourceBadge.setAttribute('data-state', 'detected');
  } else {
    sourceBadge.textContent = 'Unknown format';
    sourceBadge.setAttribute('data-state', 'unknown');
  }

  const rowCount = result.transactions.length;
  const colCount =
    result.source === 'rbc' || result.source === 'td' ? 4 : rowCount > 0 ? 3 : 0;
  summaryMeta.textContent =
    rowCount > 0
      ? `${rowCount} ${rowCount === 1 ? 'row' : 'rows'} · ${colCount} cols · ${panelState.sortOrder.toUpperCase()}`
      : '0 rows';

  columnsHint.textContent = getColumnsHintText(result.source);
  outputTextarea.value = result.tsv;
  panelState.outputTsv = result.tsv;
  copyBtn.disabled = result.tsv.length === 0;
  copyFallbackMsg.hidden = true;
  renderResultTable(result.source, result.transactions);

  if (result.warning) {
    warningBanner.hidden = false;
    warningBanner.setAttribute('data-level', result.warningLevel);
    warningText.textContent = result.warning;

    if (result.stats.skippedReasons.length > 0) {
      warningDetails.innerHTML = '';
      for (const reason of result.stats.skippedReasons.slice(0, 4)) {
        const li = document.createElement('li');
        li.textContent = reason;
        warningDetails.appendChild(li);
      }
      if (result.stats.skippedReasons.length > 4) {
        const li = document.createElement('li');
        li.textContent = `And ${result.stats.skippedReasons.length - 4} more skipped.`;
        warningDetails.appendChild(li);
      }
      warningDetails.hidden = false;
    } else {
      warningDetails.hidden = true;
      warningDetails.innerHTML = '';
    }
  } else {
    warningBanner.hidden = true;
    warningDetails.hidden = true;
    warningDetails.innerHTML = '';
  }
}

function processInput(rawText) {
  panelState.rawInput = rawText;
  const result = parseTransactions(rawText, {
    sortOrder: panelState.sortOrder,
    forcedSource: panelState.forcedSource,
  });
  panelState.source = result.source;
  panelState.sourceLabel = result.sourceLabel;
  panelState.warning = result.warning;
  panelState.warningLevel = result.warningLevel;
  setCopiedFeedback(false);
  renderState(result);
}

function setForcedSource(nextBank) {
  const valid =
    nextBank === 'td' ||
    nextBank === 'rbc' ||
    nextBank === 'wealthsimple' ||
    nextBank === 'wise'
      ? nextBank
      : 'auto';
  if (panelState.forcedSource === valid) return;
  panelState.forcedSource = valid;
  processInput(panelState.rawInput);
}

function setSortOrder(nextOrder) {
  const normalized = nextOrder === 'asc' ? 'asc' : 'desc';
  if (panelState.sortOrder === normalized) return;
  panelState.sortOrder = normalized;
  processInput(panelState.rawInput);
}

async function copyOutputToClipboard() {
  const textToCopy = outputTextarea.value;
  if (!textToCopy) return;

  copyFallbackMsg.hidden = true;

  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedFeedback(true);
      return;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  try {
    outputTextarea.focus();
    outputTextarea.select();
    outputTextarea.setSelectionRange(0, textToCopy.length);
    const ok = document.execCommand('copy');
    if (ok) {
      setCopiedFeedback(true);
      return;
    }
  } catch {
    // Fall through to manual copy notice
  }

  outputTextarea.focus();
  outputTextarea.select();
  copyFallbackMsg.textContent =
    'Clipboard access is restricted. Output is selected — press Ctrl+C (or Cmd+C) to copy.';
  copyFallbackMsg.hidden = false;
}

inputTextarea.addEventListener('input', () => {
  processInput(inputTextarea.value);
});

formatBtn.addEventListener('click', () => {
  processInput(inputTextarea.value);
});

for (const btn of bankButtons) {
  btn.addEventListener('click', () => {
    setForcedSource(btn.getAttribute('data-bank'));
  });
}

sortDescBtn.addEventListener('click', () => {
  setSortOrder('desc');
});

sortAscBtn.addEventListener('click', () => {
  setSortOrder('asc');
});

outputTextarea.addEventListener('input', () => {
  panelState.outputTsv = outputTextarea.value;
  copyBtn.disabled = outputTextarea.value.length === 0;
  if (outputTextarea.value.trim().length === 0) {
    renderResultTable(null, []);
  }
  clearBtn.disabled =
    inputTextarea.value.trim().length === 0 &&
    outputTextarea.value.length === 0 &&
    panelState.forcedSource === 'auto';
  setCopiedFeedback(false);
});

clearBtn.addEventListener('click', () => {
  inputTextarea.value = '';
  outputTextarea.value = '';
  panelState.forcedSource = 'auto';
  panelState.sortOrder = 'desc';
  processInput('');
  inputTextarea.focus();
});

copyBtn.addEventListener('click', () => {
  copyOutputToClipboard();
});

// Ensure clean initial state when side panel opens
processInput('');
