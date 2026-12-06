import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, Download, FileSpreadsheet, RotateCcw } from 'lucide-react';
import { parseTransactions, formatSourceName } from '../parser.js';
import { buildZipBlob, textToBytes, type ZipEntry } from './zipBuilder';

import manifestRaw from '../manifest.json?raw';
import backgroundRaw from '../background.js?raw';
import sidepanelHtmlRaw from '../sidepanel.html?raw';
import sidepanelCssRaw from '../sidepanel.css?raw';
import parserRaw from '../parser.js?raw';
import sidepanelJsRaw from '../sidepanel.js?raw';
import parserTestRaw from '../parser.test.js?raw';
import icon16Url from '../icons/icon16.png';
import icon48Url from '../icons/icon48.png';
import icon128Url from '../icons/icon128.png';

type SampleKey = 'td' | 'rbc' | 'wealthsimple' | 'wise' | 'unrecognized';
type BankSourceOption = 'auto' | 'td' | 'rbc' | 'wealthsimple' | 'wise';

const BANK_OPTIONS: Array<{ value: BankSourceOption; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'td', label: 'TD' },
  { value: 'rbc', label: 'RBC' },
  { value: 'wealthsimple', label: 'Wealthsimple' },
  { value: 'wise', label: 'Wise' },
];

const SAMPLES: Record<SampleKey, { label: string; text: string }> = {
  td: {
    label: 'TD',
    text: [
      'Dec 2, 2026\tSEND E-TFR ***Em2\t$2,300.00\t\t$1,452.10\tThis row is clickable',
      'Nov 30, 2026\tMONTHLY ACCOUNT FEE\t$3.95\t\t$3,752.10\tThis row is clickable',
      'Nov 30, 2026\tPLANET FITNESS FEE\t$28.24\t\t$3,756.05\tThis row is clickable',
      'Nov 17, 2026\tCARDINAL PATH I PAY\t\t$2,396.78\t$3,784.29\tThis row is clickable',
      'Nov 16, 2026\tPTS TO: 03306852791\t$10.00\t\t$1,387.51\tThis row is clickable',
    ].join('\n'),
  },
  rbc: {
    label: 'RBC',
    text: [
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
    ].join('\n'),
  },
  wealthsimple: {
    label: 'Wealthsimple',
    text: [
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
    ].join('\n'),
  },
  wise: {
    label: 'Wise',
    text: [
      'Yesterday',
      '5 December 2026',
      'Tim Hortons',
      'Pending',
      '8.50 CAD',
      '6.11 USD',
      '',
      '5 December 2026',
      "EXKi Nature's Kitchen",
      'Completed',
      '5.20 EUR',
      '6.08 USD',
      '',
      '4 December',
      '4 December 2026',
      'Angele Roure',
      'Sent',
      '30 EUR',
      '33.02 USD',
      '',
      '3 December 2026',
      'MiamMiam',
      'Completed',
      '22.50 EUR',
      '26.03 USD',
      '',
      '3 December 2026',
      'SNCF Voyageurs',
      'Completed',
      '3.00 EUR',
      '3.47 USD',
      '',
      '2 December 2026',
      'Uber',
      'Completed',
      '32.40 EUR',
      '37.94 USD',
      '',
      '2 December 2026',
      'Carrefour',
      'Completed',
      '10.00 EUR',
      '11.40 USD',
      '',
      '30 November 2026',
      'Hotel Indigo',
      'Completed',
      '52.10 EUR',
      '60.59 USD',
      '',
      '30 November 2026',
      'Local Bakery',
      'Completed',
      '8.50 EUR',
    ].join('\n'),
  },
  unrecognized: {
    label: 'Unrecognized',
    text: 'Meeting notes from Friday\nOrder office supplies\nTotal items: 4',
  },
};

function parseTsvToGrid(tsv: string): string[][] {
  if (!tsv) return [];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < tsv.length; i++) {
    const ch = tsv[i];
    if (inQuotes) {
      if (ch === '"') {
        if (tsv[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === '\t') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function getColumnHeaders(source: string | null): string[] {
  if (source === 'rbc') {
    return ['A · Date', 'B · Description', 'C · Outflow', 'D · Inflow'];
  }
  if (source === 'td') {
    return ['A · Date', 'B · Description', 'C · Col 3', 'D · Col 4'];
  }
  return ['A · Date', 'B · Description', 'C · Amount'];
}

export default function App() {
  const [rawInput, setRawInput] = useState<string>(SAMPLES.rbc.text);
  const [forcedSource, setForcedSource] = useState<BankSourceOption>('auto');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [editedOutput, setEditedOutput] = useState<string | null>(null);
  const [activeSample, setActiveSample] = useState<SampleKey | null>('rbc');
  const [copied, setCopied] = useState(false);
  const [copyFallback, setCopyFallback] = useState<string | null>(null);
  const [downloadingZip, setDownloadingZip] = useState(false);

  const outputRef = useRef<HTMLTextAreaElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const parsed = useMemo(
    () => parseTransactions(rawInput, { sortOrder, forcedSource }),
    [rawInput, sortOrder, forcedSource]
  );
  const currentTsv = editedOutput !== null ? editedOutput : parsed.tsv;
  const sheetRows = useMemo(() => parseTsvToGrid(currentTsv), [currentTsv]);
  const effectiveSource = parsed.source ?? (forcedSource !== 'auto' ? forcedSource : null);
  const columnHeaders = useMemo(() => getColumnHeaders(effectiveSource), [effectiveSource]);

  const handleInputChange = (nextText: string, sampleKey: SampleKey | null = null) => {
    setRawInput(nextText);
    setEditedOutput(null);
    setActiveSample(sampleKey);
    setCopied(false);
    setCopyFallback(null);
  };

  const handleForcedSourceChange = (nextSource: BankSourceOption) => {
    if (forcedSource === nextSource) return;
    setForcedSource(nextSource);
    setEditedOutput(null);
    setCopied(false);
    setCopyFallback(null);
  };

  const handleSortOrderChange = (nextOrder: 'desc' | 'asc') => {
    if (sortOrder === nextOrder) return;
    setSortOrder(nextOrder);
    setEditedOutput(null);
    setCopied(false);
    setCopyFallback(null);
  };

  const handleClear = () => {
    setRawInput('');
    setForcedSource('auto');
    setSortOrder('desc');
    setEditedOutput(null);
    setActiveSample(null);
    setCopied(false);
    setCopyFallback(null);
  };

  const handleFormat = () => {
    setEditedOutput(null);
    setCopied(false);
    setCopyFallback(null);
  };

  const triggerCopiedState = () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    setCopied(true);
    setCopyFallback(null);
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1800);
  };

  const handleCopy = async () => {
    if (!currentTsv) return;
    setCopyFallback(null);

    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(currentTsv);
        triggerCopiedState();
        return;
      }
    } catch {
      // Fallback below
    }

    const el = outputRef.current;
    if (el) {
      try {
        el.focus();
        el.select();
        el.setSelectionRange(0, currentTsv.length);
        if (document.execCommand('copy')) {
          triggerCopiedState();
          return;
        }
      } catch {
        // Fallback message below
      }
      el.focus();
      el.select();
    }

    setCopyFallback('Clipboard access restricted. Output is selected — press Ctrl+C or Cmd+C.');
  };

  const handleDownloadExtension = async () => {
    setDownloadingZip(true);
    try {
      const entries: ZipEntry[] = [
        { name: 'manifest.json', data: textToBytes(manifestRaw) },
        { name: 'background.js', data: textToBytes(backgroundRaw) },
        { name: 'sidepanel.html', data: textToBytes(sidepanelHtmlRaw) },
        { name: 'sidepanel.css', data: textToBytes(sidepanelCssRaw) },
        { name: 'parser.js', data: textToBytes(parserRaw) },
        { name: 'sidepanel.js', data: textToBytes(sidepanelJsRaw) },
        { name: 'parser.test.js', data: textToBytes(parserTestRaw) },
      ];

      const iconAssets: Array<[number, string]> = [
        [16, icon16Url],
        [48, icon48Url],
        [128, icon128Url],
      ];

      for (const [size, iconUrl] of iconAssets) {
        const res = await fetch(iconUrl);
        if (res.ok) {
          const buf = await res.arrayBuffer();
          entries.push({ name: `icons/icon${size}.png`, data: new Uint8Array(buf) });
        }
      }

      const blob = buildZipBlob(entries);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'banktoexcel-extension.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setDownloadingZip(false);
    }
  };

  const hasInput = rawInput.trim().length > 0;
  const colCount =
    parsed.source === 'rbc' || parsed.source === 'td'
      ? 4
      : parsed.transactions.length > 0
        ? 3
        : 0;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 py-3.5 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            BankToExcel
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#sidepanel-preview" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Side Panel
            </a>
            <a href="#sheets-preview" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Sheets Grid
            </a>
            <a href="#install-guide" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Chrome Setup
            </a>
          </nav>

          <button
            type="button"
            onClick={handleDownloadExtension}
            disabled={downloadingZip}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{downloadingZip ? 'Packaging...' : 'Download Extension'}</span>
          </button>
        </div>
      </header>

      <main id="top" className="flex-1 max-w-7xl w-full mx-auto px-6 py-6 flex flex-col gap-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 text-balance">
              BankToExcel
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Chrome Side Panel extension · Auto-detects TD, RBC, Wealthsimple, and Wise · Toggle DESC / ASC order and copy TSV for Google Sheets
            </p>
          </div>

          <div
            className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start sm:self-auto"
            role="group"
            aria-label="Load sample bank activity"
          >
            {(Object.keys(SAMPLES) as SampleKey[]).map((key) => {
              const active = activeSample === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleInputChange(SAMPLES[key].text, key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {SAMPLES[key].label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Live Chrome Side Panel Simulator (360px-400px fidelity) */}
          <section
            id="sidepanel-preview"
            className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden"
          >
            <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">
                Chrome Side Panel Preview
              </span>
              <span className="text-xs text-slate-500 font-mono">sidepanel.html</span>
            </div>

            <div className="p-4 flex flex-col gap-3 bg-slate-50">
              <div className="flex flex-col gap-2 pb-2.5 border-b border-slate-200">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold text-slate-900">BankToExcel</h2>
                  <button
                    type="button"
                    onClick={handleClear}
                    disabled={!hasInput && !currentTsv && forcedSource === 'auto'}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-white border border-slate-300 rounded text-slate-700 hover:bg-slate-100 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Clear</span>
                  </button>
                </div>

                <div
                  className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-md"
                  role="group"
                  aria-label="Bank format"
                >
                  {BANK_OPTIONS.map((option) => {
                    const active = forcedSource === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => handleForcedSourceChange(option.value)}
                        aria-pressed={active}
                        className={`flex-1 px-2 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer whitespace-nowrap text-center ${
                          active
                            ? 'bg-white text-teal-800 border border-slate-200 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900 border border-transparent'
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="sim-input" className="text-xs font-semibold text-slate-900">
                    Raw activity text
                  </label>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${
                      forcedSource !== 'auto'
                        ? 'bg-teal-50 border-teal-200 text-teal-800'
                        : !hasInput
                          ? 'bg-slate-100 border-slate-200 text-slate-600'
                          : parsed.sourceLabel
                            ? 'bg-teal-50 border-teal-200 text-teal-800'
                            : 'bg-red-50 border-red-200 text-red-800'
                    }`}
                  >
                    {forcedSource !== 'auto'
                      ? `Selected: ${formatSourceName(forcedSource)}`
                      : !hasInput
                        ? 'Waiting for paste'
                        : parsed.sourceLabel
                          ? `Detected: ${parsed.sourceLabel}`
                          : 'Unknown format'}
                  </span>
                </div>

                <textarea
                  id="sim-input"
                  value={rawInput}
                  onChange={(e) => handleInputChange(e.target.value, null)}
                  rows={7}
                  spellCheck={false}
                  placeholder="Paste copied transaction activity from TD, RBC, Wealthsimple, or Wise..."
                  className="w-full font-mono text-xs leading-relaxed bg-white border border-slate-300 rounded-md p-2.5 text-slate-900 focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15 resize-y"
                />

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={handleFormat}
                    className="px-2.5 py-1 text-xs font-medium bg-white border border-slate-300 rounded text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                  >
                    Format
                  </button>
                  <span className="text-xs text-slate-500 font-mono">
                    {parsed.transactions.length > 0
                      ? `${parsed.transactions.length} ${parsed.transactions.length === 1 ? 'row' : 'rows'} · ${colCount} cols`
                      : '0 rows'}
                  </span>
                </div>
              </div>

              {parsed.warning && (
                <div
                  role="alert"
                  className={`flex items-start gap-2.5 p-2.5 rounded-md border text-xs ${
                    parsed.warningLevel === 'unrecognized'
                      ? 'bg-red-50 border-red-200 text-red-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium leading-snug">{parsed.warning}</p>
                    {parsed.stats.skippedReasons.length > 0 && (
                      <ul className="mt-1 list-disc pl-4 space-y-0.5 text-[11px] opacity-90">
                        {parsed.stats.skippedReasons.slice(0, 3).map((reason, idx) => (
                          <li key={idx}>{reason}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-2">
                <div className="flex flex-col gap-2 p-2.5 bg-white border border-slate-200 rounded-md">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="sim-output" className="text-xs font-semibold text-slate-900 whitespace-nowrap">
                      Google Sheets Paste Result
                    </label>
                    <span className="text-[11px] text-slate-500 truncate">
                      {effectiveSource === 'rbc'
                        ? 'Date · Description · Outflow · Inflow'
                        : effectiveSource === 'td'
                          ? 'Date (MMM D, YYYY) · Description · Col 3 · Col 4'
                          : effectiveSource === 'wealthsimple'
                            ? 'Date · Description · Signed CAD'
                            : effectiveSource === 'wise'
                              ? 'Date · Description · USD'
                              : `${sortOrder.toUpperCase()} · M/D/YYYY`}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <div
                      className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md shrink-0"
                      role="group"
                      aria-label="Sort order"
                    >
                      <button
                        type="button"
                        onClick={() => handleSortOrderChange('desc')}
                        aria-pressed={sortOrder === 'desc'}
                        className={`px-2.5 py-1.5 text-[11px] font-mono font-semibold rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          sortOrder === 'desc'
                            ? 'bg-white text-teal-800 border border-slate-200 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900 border border-transparent'
                        }`}
                      >
                        DESC
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSortOrderChange('asc')}
                        aria-pressed={sortOrder === 'asc'}
                        className={`px-2.5 py-1.5 text-[11px] font-mono font-semibold rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          sortOrder === 'asc'
                            ? 'bg-white text-teal-800 border border-slate-200 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900 border border-transparent'
                        }`}
                      >
                        ASC
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleCopy}
                      disabled={!currentTsv}
                      className={`flex-1 min-h-[36px] inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-md text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
                        copied ? 'bg-emerald-700' : 'bg-teal-700 hover:bg-teal-800'
                      }`}
                    >
                      {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      <span>{copied ? 'Copied!' : 'Copy TSV'}</span>
                    </button>
                  </div>

                  {copyFallback && (
                    <p className="text-xs text-amber-800">{copyFallback}</p>
                  )}
                </div>

                <textarea
                  id="sim-output"
                  ref={outputRef}
                  value={currentTsv}
                  onChange={(e) => {
                    setEditedOutput(e.target.value);
                    setCopied(false);
                  }}
                  rows={7}
                  spellCheck={false}
                  placeholder="Formatted tab-separated output will appear here..."
                  className="w-full font-mono text-xs leading-relaxed bg-white border border-slate-300 rounded-md p-2.5 text-slate-900 whitespace-pre overflow-x-auto focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15 resize-y"
                />
              </div>
            </div>
          </section>

          {/* Right Column: Google Sheets Paste Grid Preview & Chrome Install Guide */}
          <div className="lg:col-span-7 flex flex-col gap-6">
            <section
              id="sheets-preview"
              className="bg-white border border-slate-200 rounded-lg overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileSpreadsheet className="w-4 h-4 text-teal-700 shrink-0" />
                  <h2 className="text-sm font-semibold text-slate-900 whitespace-nowrap">
                    Google Sheets Paste Result
                  </h2>
                  <span className="text-xs text-slate-500 font-mono whitespace-nowrap">
                    {parsed.sourceLabel ? `${parsed.sourceLabel} · ` : ''}
                    {sheetRows.length} {sheetRows.length === 1 ? 'row' : 'rows'}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div
                    className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md"
                    role="group"
                    aria-label="Google Sheets sort order"
                  >
                    <button
                      type="button"
                      onClick={() => handleSortOrderChange('desc')}
                      aria-pressed={sortOrder === 'desc'}
                      className={`px-2.5 py-1 text-xs font-mono font-semibold rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        sortOrder === 'desc'
                          ? 'bg-white text-teal-800 border border-slate-200 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 border border-transparent'
                      }`}
                    >
                      DESC
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSortOrderChange('asc')}
                      aria-pressed={sortOrder === 'asc'}
                      className={`px-2.5 py-1 text-xs font-mono font-semibold rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        sortOrder === 'asc'
                          ? 'bg-white text-teal-800 border border-slate-200 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 border border-transparent'
                      }`}
                    >
                      ASC
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleCopy}
                    disabled={!currentTsv}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed ${
                      copied ? 'bg-emerald-700' : 'bg-teal-700 hover:bg-teal-800'
                    }`}
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'Copied!' : 'Copy TSV'}</span>
                  </button>
                </div>
              </div>

              {sheetRows.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <p className="text-sm font-medium text-slate-700">
                    No spreadsheet rows to preview
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Paste valid TD, RBC, Wealthsimple, or Wise activity in the Side Panel preview or choose a sample above.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="w-10 px-3 py-2 text-center font-mono font-medium border-r border-slate-200">
                          #
                        </th>
                        {columnHeaders.map((header) => (
                          <th
                            key={header}
                            className="px-3 py-2 text-left font-semibold border-r border-slate-200 last:border-r-0 whitespace-nowrap"
                          >
                            {header}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {sheetRows.map((cells, rowIndex) => (
                        <tr key={rowIndex} className="hover:bg-slate-50/80 align-top">
                          <td className="px-3 py-2 text-center font-mono text-slate-400 bg-slate-50/50 border-r border-slate-200">
                            {rowIndex + 1}
                          </td>
                          {columnHeaders.map((_, colIdx) => {
                            const val = cells[colIdx] ?? '';
                            const isNumericCol = colIdx >= 2;
                            return (
                              <td
                                key={colIdx}
                                className={`px-3 py-2 border-r border-slate-200 last:border-r-0 font-mono ${
                                  isNumericCol
                                    ? 'text-right whitespace-nowrap'
                                    : colIdx === 0
                                      ? 'whitespace-nowrap text-slate-700'
                                      : 'whitespace-pre-line text-slate-900'
                                }`}
                              >
                                {val === '' ? (
                                  <span className="text-slate-300 select-none" aria-label="Empty cell">
                                    —
                                  </span>
                                ) : (
                                  val
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section
              id="install-guide"
              className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col gap-4"
            >
              <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  Load Unpacked Chrome Extension (Manifest V3)
                </h2>
                <span className="text-xs text-slate-500">Zero external network calls</span>
              </div>

              <ol className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-slate-600">
                <li className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="font-semibold text-slate-900">1. Get Extension Folder</p>
                  <p className="mt-1 leading-relaxed">
                    Click Download Extension above and unzip it, or use this project root folder directly.
                  </p>
                </li>
                <li className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="font-semibold text-slate-900">2. Open Chrome Extensions</p>
                  <p className="mt-1 leading-relaxed">
                    Visit <span className="font-mono text-slate-800">chrome://extensions</span>, turn on Developer mode, and click Load unpacked.
                  </p>
                </li>
                <li className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="font-semibold text-slate-900">3. Open Side Panel</p>
                  <p className="mt-1 leading-relaxed">
                    Click the extension toolbar icon next to your Google Sheets tab to open the Side Panel.
                  </p>
                </li>
              </ol>

              <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono pt-1">
                <span>manifest.json</span>
                <span aria-hidden="true">·</span>
                <span>background.js</span>
                <span aria-hidden="true">·</span>
                <span>sidepanel.html</span>
                <span aria-hidden="true">·</span>
                <span>sidepanel.css</span>
                <span aria-hidden="true">·</span>
                <span>sidepanel.js</span>
                <span aria-hidden="true">·</span>
                <span>parser.js</span>
                <span aria-hidden="true">·</span>
                <span>parser.test.js</span>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
