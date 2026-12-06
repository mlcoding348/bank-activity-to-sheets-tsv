# MASTER_PROJECT_RECORD.md

## Project Identity
- **Project Name:** BankToExcel
- **Purpose:** Chrome Side Panel extension that auto-detects or manually selects pasted transaction activity from **TD**, **RBC**, **Wealthsimple**, and **Wise**, orders output based on raw pasted text (`DESC` default) or direct array reversal (`ASC`), formats output as Google Sheets-ready tab-separated values (TSV) alongside a live preview table, displays warning banners on unrecognized or partially skipped items, and supports one-click clipboard copy.
- **Current Status:** Operational in Chrome Side Panel — Full Project Archive & Handoff Record
- **Intended Destination:** Standalone reference file placed outside the main extension folder (e.g., parent/project root folder), while the extension folder itself contains the runnable extension files.
- **Current Operating Mode:** STANDARD

## Objectives
- **Primary Objective:** Build and maintain **BankToExcel** so raw copied financial activity from TD, RBC, Wealthsimple, and Wise converts cleanly into Google Sheets-ready TSV and a synced table preview inside the Chrome Side Panel.
- **Secondary Objectives:** Provide interactive bank selector toggles (`Auto`, `TD`, `RBC`, `Wealthsimple`, `Wise`), a `DESC` (default raw order) / `ASC` (simple reverse) sort toggle, clear warning banners for unrecognized formats or skipped/incomplete rows, reliable clipboard copying with fallback selection, and in-memory session state while the side panel remains open.
- **Definition of Success:** All four supported bank formats parse accurately into their expected columns, `DESC` preserves raw pasted order by default while `ASC` reverses parsed rows directly (`[...rows].reverse()`), both the TSV output and preview table reflect changes immediately, warning banners surface skipped or unrecognized input, and pasting this `.md` file back into a chat provides complete context of the work and edits.

## Confirmed Requirements & Bank Formatting Specifications

### 1. Side Panel UX, Controls & Session State
- **Extension Name:** `BankToExcel` (Chrome Side Panel via `chrome.sidePanel` and `clipboardWrite` permissions).
- **Bank Selector Toggles:** Interactive controls for `Auto`, `TD`, `RBC`, `Wealthsimple`, and `Wise` (`Auto` by default). Selecting a specific bank forces that bank's parser regardless of auto-detection; `Auto` runs `detectSource(rawText)`.
- **Google Sheets Paste Result Section:**
  - Displays detected/active bank and row/column summary metadata.
  - Provides a **Sort Order toggle** (`DESC` / `ASC`) defaulting to **`DESC`**.
  - Provides a **Copy to Clipboard / Copy TSV** button with visual `"Copied!"` confirmation state and a selection/keyboard copy fallback message if clipboard API access is restricted.
  - Displays both the formatted **TSV output textarea** and a **live preview table** (`#`, `A · Date`, `B · Description`, plus bank-specific columns) synced with the current sort order.
  - Allows manual editing in the output textarea while keeping session state in memory while the side panel is open.
- **Manual Renaming Only:** Do **not** build automatic merchant-renaming rules; preserve source merchant/counterparty text as-is so manual renaming remains with the user.
- **In-Memory Session State & Reset:** Input text, detected/selected bank, sort order, output TSV, and warning messages stay in memory while the side panel is open; clicking **Clear** resets state cleanly (and closing/reopening starts fresh).

### 2. Sort Order Rule (`DESC` Default vs. `ASC` Direct Reversal)
- **Default (`DESC`):** Preserves the exact raw pasted sequence (`rows` in raw appearance order as parsed from the input).
- **Reversed (`ASC`):** Performs a simple direct reversal of the parsed row array (`[...rows].reverse()`) without re-sorting by date comparison.
  - Example: If raw order has `12/3/2026 SNCF Voyageurs` followed by `12/3/2026 MiamMiam`, `DESC` outputs `SNCF Voyageurs` then `MiamMiam`, and `ASC` reverses the array so `MiamMiam` comes before `SNCF Voyageurs`.

### 3. TD Format (`MMM D, YYYY`, Strict 4-Cell Literal Tab Slot Preservation)
- **Output Columns:** Strict 4-column TSV (`Date\tDescription\tCol3\tCol4`), preserving trailing tab slots when column 4 is empty so 4 cells paste cleanly into Google Sheets.
- **Date Format:** Keeps TD's `MMM D, YYYY` format (e.g., `Dec 2, 2026`, `Nov 30, 2026`, `Nov 17, 2026`, `Nov 16, 2026`).
- **Tab Slot Mapping:** Splits tab-delimited lines strictly on `\t` (`line.split('\t')`) without collapsing consecutive tabs or filtering empty cells before checking slot indices:
  - `parts[0]` -> Column 1: Date (`MMM D, YYYY`), trimmed.
  - `parts[1]` -> Column 2: Description, trimmed.
  - `parts[2]` -> Column 3: Trimmed `$...` currency amount if present in slot 2, otherwise `""`.
  - `parts[3]` -> Column 4: Trimmed `$...` currency amount if present in slot 3 (e.g., `$2,396.78` on `CARDINAL PATH I PAY` when slot 2 is empty), otherwise `""`.
  - `parts[4]` and beyond -> Discarded (running balances and `"This row is clickable"`).

### 4. RBC Format (`M/D/YYYY`, Quoted Multi-Line Descriptions & Intentional Blank 3rd Cell)
- **Output Columns:** Strict 4-column TSV (`Date\tDescription\tOutflow\tInflow`) with preview headers `#`, `A · Date`, `B · Description`, `C · Outflow`, `D · Inflow`.
- **Date Format:** `M/D/YYYY` (no leading zeros on month or day, e.g., `12/2/2026`, `11/30/2026`, `11/17/2026`).
- **Descriptions & Amounts:**
  - Multi-line descriptions (such as `e-Transfer received\nDHANUSH KOBAL\nCAjrtEm2` or `Misc Payment\nNSLSC`) are wrapped in double quotes (`"..."`) with internal `\n` preserved so Google Sheets keeps multi-line text inside a single cell (and unquoted cleanly for display inside preview table cells).
  - Negative/outflow amounts (e.g., `-$250.00`, `-$4,298.50`, `-$212.25`, `-$5.00`) go in **Column 3** (`Outflow`) with **Column 4** blank.
  - Positive/inflow amounts (e.g., `$2,300.00`, `$2,150.00`) go in **Column 4** (`Inflow`) while **Column 3** (`Outflow`) is intentionally left blank (`Date\tDescription\t\tInflow`).

### 5. Wealthsimple Format (`M/D/YYYY` + Signed Numeric Amount)
- **Output Columns:** `Date\tDescription\tSignedAmount`.
- **Date Format:** `M/D/YYYY` (no leading zeros on month or day, e.g., `12/1/2026`, `11/10/2026`, `11/1/2026`, `10/19/2026`).
- **Amount Formatting:** Strips `$` and `CAD`, preserves negative signs (including Unicode minus `−` normalized to `-`, e.g., `-13.15`), and strips unnecessary trailing decimal zeros on numbers (e.g., `$0.12 CAD` -> `0.12`, `$0.10 CAD` -> `0.1`).

### 6. Wise Format (`M/D/YYYY` + Explicit `USD` Values Only, Full-Date Grouping)
- **Output Columns:** `Date\tDescription\tUSDAmount`.
- **Block Grouping Rule:** Group lines into transaction records anchored on **full date lines with a 4-digit year** (`<day> <Month> <YYYY>`, e.g., `5 December 2026`, `4 December 2026`, `3 December 2026`, `2 December 2026`, `30 November 2026`), collecting lines until the next full date line rather than splitting on blank lines.
- **Ignored Lines:** Ignore blank lines, relative day labels (`Yesterday`, `Today`), standalone short day-month headers without a year (e.g., `4 December`), status words (`Completed`, `Sent`, `Pending`), and non-USD currency lines (`CAD`, `EUR`, etc.) when extracting the amount.
- **Strict USD Requirement:** Include only entries that contain an explicit `<number> USD` line (e.g., `6.11 USD`, `6.08 USD`, `37.94 USD`, `33.02 USD`, `3.47 USD`, `26.03 USD`, `11.40 USD`, `60.59 USD`). Skip entries lacking an explicit `USD` value and record a warning.
- **Date & Amount Formatting:** Format dates as `M/D/YYYY` (e.g., `12/5/2026`, `11/30/2026`) and format USD numbers without `USD` or `$`, stripping unnecessary trailing decimal zeros (`11.40` -> `11.4`, `60.59` -> `60.59`).

### 7. Warning Banner & Error Handling
- Empty input clears output and hides the warning banner.
- Unrecognized text or zero valid parsed transactions shows a prominent warning banner explaining that the format could not be auto-detected or parsed.
- Partial parsing or skipped non-USD/incomplete entries still outputs valid parsed rows while showing a clear warning and skip details.

## Files Created & Project Structure

### Standalone Reference File (Outside Main Extension Folder)
- `MASTER_PROJECT_RECORD.md` — Master documentation file tracking project requirements, decisions, file inventory, chronological edits, risks, and open questions.

### Main Extension Files (Inside Unpacked Extension Folder)
- `manifest.json` — Extension manifest (v3) naming the extension `"BankToExcel"`, declaring `"sidePanel"` and `"clipboardWrite"` permissions, registering `background.js` as the service worker, configuring `side_panel.default_path: "sidepanel.html"`, and referencing `icons/icon16.png`, `icons/icon48.png`, and `icons/icon128.png`.
- `background.js` — Service worker configuring `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` on install/startup and handling `chrome.action.onClicked` fallback to open the side panel.
- `sidepanel.html` — Side panel markup containing the **BankToExcel** header, **Clear** button, input textarea, detected/status badge, warning banner (`#warning-banner`), **Google Sheets Paste Result** section with `DESC` / `ASC` sort toggle, **Copy to Clipboard** / **Copy TSV** button, TSV output textarea (`#output-tsv`), and preview table container (`#table-preview-wrap` / `#result-table`).
- `sidepanel.css` — Styling for the side panel layout, monospaced/tabular numeric alignment, `DESC` / `ASC` sort toggle states, warning banner states, buttons, and preview table formatting.
- `sidepanel.js` — Side panel controller managing in-memory session state (`panelState`), wiring input/format/clear/sort/copy events, calling `parseTransactions(...)`, rendering warnings and the preview table, and handling clipboard copy with selection fallback.
- `parser.js` — Deterministic local parser and TSV formatter exporting `parseTransactions`, `applySortOrder`, `detectSource`, `buildLocalDate`, `parseMonthDayYear`, `parseDayMonthYear`, `formatPlainNumber`, `formatTsvCell`, and `formatSourceName`.
- `parser.test.js` — Runnable test suite verifying TD 4-cell tab-slot parsing, RBC 4-column quoted multi-line and blank-cell handling, Wealthsimple signed/trimmed amounts, Wise full-date grouping and USD filtering, `DESC` vs. `ASC` array reversal, warning banners, and local date construction.
- `icons/` (referenced in `manifest.json`) — Expected icon assets (`icon16.png`, `icon48.png`, `icon128.png`) inside the unpacked extension directory.
- **Note on Duplicate Files (`sidepanel_2.html`, `sidepanel_2.css`, `sidepanel_2.js`):** Earlier iterations generated `sidepanel_2.*` variants; `manifest.json` points to `sidepanel.html`, so `sidepanel_2.*` files should be removed or consolidated into `sidepanel.*` to avoid confusion.

## Chronological Edits & Troubleshooting Log
1. **Initial BankToExcel Extension Build:** Created the Chrome Side Panel extension supporting **TD**, **RBC**, **Wealthsimple**, and **Wise** TSV formatting, live auto-detection, warning banners, clipboard copy, `DESC` / `ASC` sorting, and in-memory session state.
2. **Wise Sample & Blank-Line Fragmentation Fix:** Diagnosed why Wise input with `Yesterday`, `Pending` / `Completed` / `Sent`, `CAD` / `EUR` lines, and `<number> USD` lines triggered `"Parsed 3 Wise entries. Skipped 10 entries..."`—splitting on blank lines fractured each transaction block. Updated Wise parsing to group records by full `<day> <Month> <YYYY>` date lines, ignore `Yesterday`/short headers/status lines, keep only explicit `<number> USD` entries (`M/D/YYYY\tDescription\tUSDAmount`), and strip trailing decimal zeros (`11.40` -> `11.4`).
3. **Merchant Naming Policy:** Confirmed no automatic merchant renaming rules (e.g., `Uber` stays `Uber` rather than auto-renaming to `Uber(travel)`); manual edits remain with the user.
4. **Raw-Text Ordering & `DESC` (Default) / `ASC` (Simple Reverse) Toggle:** Confirmed output ordering is based on the raw pasted text (`DESC` by default) and switching to `ASC` performs a simple array reversal (`[...rows].reverse()`), including inverting same-day entries (`SNCF Voyageurs` / `MiamMiam`).
5. **Project Naming & Terminology Cleanup:** Renamed the extension to **BankToExcel** and removed unnecessary `"Manifest V3"` jargon from project prompts and documentation.
6. **Side Panel vs. AI Studio Preview Clarification & Bank Toggles:** Addressed the difference between AI Studio's web preview and Chrome's Side Panel (`manifest.json` -> `sidepanel.html`), flagged duplicate `sidepanel_2.*` files and `icons/` asset requirements, and specified interactive bank selector toggles (`Auto`, `TD`, `RBC`, `Wealthsimple`, `Wise`) plus scrollable side panel layout so **Google Sheets Paste Result** is always accessible.
7. **Live Preview Table Addition:** Added a live preview table (`#`, `A · Date`, `B · Description`, `C · Outflow`, `D · Inflow` for RBC, with matching column layouts for TD, Wealthsimple, and Wise) synced with the `DESC` / `ASC` sort toggle and TSV output.
8. **Standalone Documentation Outside Extension Folder:** Created this comprehensive `MASTER_PROJECT_RECORD.md` designed to live outside the main extension folder as a complete project record.

## Decisions
- **Standalone Project Record Outside Extension Folder:** Keep `MASTER_PROJECT_RECORD.md` outside the unpacked extension folder so Chrome loads only extension files while project history lives in a single reference file.
- **Raw Order (`DESC` Default) + Direct Reversal (`ASC`):** Keep `DESC` as raw pasted sequence and implement `ASC` as `[...rows].reverse()`.
- **Full-Date Wise Block Grouping + Explicit `USD` Only:** Group Wise items by `<day> <Month> <YYYY>` lines, ignore relative labels/statuses/non-USD lines, and emit only entries with an explicit `USD` value.
- **No Automatic Merchant Renaming:** Preserve raw source descriptions and let the user perform manual edits.

## Risks and Limitations
- **Missing `icons/` Files in Unpacked Folder:** If `icons/icon16.png`, `icons/icon48.png`, or `icons/icon128.png` are missing when loading unpacked in Chrome, Chrome will report missing icon errors until those files exist or are removed from `manifest.json`.
- **Duplicate `sidepanel_2.*` Files:** Having both `sidepanel.*` and `sidepanel_2.*` can cause edits to land in the unused file; keep `sidepanel.html`, `sidepanel.css`, and `sidepanel.js` as the active side panel files.
- **Local Calendar Dates:** Always build dates via `new Date(year, month - 1, day)` rather than UTC date strings to prevent timezone day shifts.

## Open Questions
- Any additional edge-case samples from TD, RBC, Wealthsimple, or Wise that arise in daily use.