#!/usr/bin/env node
/**
 * monzo-tracker.js
 * Reads Monzo data from the "Personal Account Transactions" tab of Google Sheets
 * and updates finance_tracker.md with current month actuals vs budget.
 * All other tabs (Budget Tracker, House Deposit, etc.) are ignored.
 *
 * Uses curl for HTTP requests to avoid Node.js v24 HTTP/2 negotiation issues.
 * Usage: node scripts/monzo-tracker.js
 */

'use strict';

const { spawnSync } = require('child_process');
const { JWT }       = require('google-auth-library');
const fs            = require('fs');
const path          = require('path');

const SHEET_ID   = '<sheet id>>';
const WORKSPACE  = path.join(__dirname, '..');
const TRACKER    = path.join(WORKSPACE, 'finance_tracker.md');
const SA_PATH    = path.join(WORKSPACE, 'secrets', 'google-service-account.json');

// ─── Ben's budget targets ────────────────────────────────────────────────────
// monzoCategory must match the label in the Budget Tracker tab of Google Sheets
const BUDGET_LINES = [
  { label: 'Bills',           monzoCategory: 'Bills',             budget: 800 },
  { label: 'Travel',          monzoCategory: 'Transport',         budget: 100  },
  { label: 'Entertainment',   monzoCategory: 'Entertainment',     budget: 20   },
  { label: 'Groceries',       monzoCategory: 'Groceries',         budget: 300  },
  { label: 'Health',          monzoCategory: 'Fitness',           budget: 60   },
  // Tracked only — no fixed budget target
  { label: 'Eating Out',      monzoCategory: 'Eating out',        budget: null    },
  { label: 'Shopping',        monzoCategory: 'Shopping',          budget: null    },
  { label: 'General',         monzoCategory: 'General',           budget: null    },
  { label: 'Personal Care',   monzoCategory: 'Personal care',     budget: null    },
  { label: 'Holidays/Travel', monzoCategory: 'Holidays',          budget: null    },
];

// ─── Helpers ─────────────────────────────────────────────────────────────────
const fmtGBP = (n) => `£${Math.abs(n).toFixed(2)}`;
const fmtDelta = (n) => n >= 0 ? `+${fmtGBP(n)}` : `-${fmtGBP(n)}`;

function statusEmoji(budget, actual) {
  if (budget === null) return '📊';
  if (actual === 0)    return '✅';
  const pct = actual / budget;
  if (pct <= 0.90)     return '✅';
  if (pct <= 1.00)     return '⚠️';
  return '🔴';
}

function sheetsGet(token, range) {
  const encoded = encodeURIComponent(range);
  const url     = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}/values/${encoded}`;
  const result  = spawnSync('curl', [
    '-s', '--max-time', '15', '--http1.1',
    url,
    '-H', `Authorization: Bearer ${token}`,
  ]);
  if (result.status !== 0) throw new Error(`curl failed: ${result.stderr.toString()}`);
  const data = JSON.parse(result.stdout.toString());
  if (data.error) throw new Error(`Sheets API error: ${JSON.stringify(data.error)}`);
  return data.values || [];
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  const sa     = JSON.parse(fs.readFileSync(SA_PATH, 'utf8'));
  const client = new JWT({
    email: sa.client_email,
    key:   sa.private_key,
    scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
  });

  console.log('🔑 Getting auth token...');
  const { token } = await client.getAccessToken();

  const now        = new Date();
  const monthName  = now.toLocaleString('en-GB', { month: 'long' });
  const year       = now.getFullYear();
  const monthLabel = `${monthName} ${year}`;
  const updatedAt  = `${now.toISOString().slice(0, 10)} ${now.toTimeString().slice(0, 5)} UTC`;

  // ── 1. Read Personal transactions tab ───────────────────────────────────────
  // Fetch header row first to identify column letters, then fetch only needed columns.
  // Avoids loading the full A:Z range which can exceed curl/JSON limits at 5000+ rows.
  console.log('📊 Reading Personal Account Transactions header...');
  const TAB = "'Personal Account Transactions'";
  // No MAX_ROWS cap — use open-ended column ranges (e.g. B2:B) to always read
  // the full sheet regardless of how many rows it grows to.

  const headerRow = sheetsGet(token, `${TAB}!A1:Z1`);
  if (!headerRow || headerRow.length === 0) {
    console.error('❌ No header row found in Personal Account Transactions tab');
    process.exit(1);
  }
  const headers = headerRow[0].map(h => (h || '').trim().toLowerCase());
  const colDate = headers.findIndex(h => h === 'date');
  const colCat  = headers.findIndex(h => h.includes('category'));
  const colAmt  = headers.findIndex(h => h === 'amount');

  if (colDate === -1 || colCat === -1 || colAmt === -1) {
    console.error('❌ Could not find required columns. Headers:', headers.join(', '));
    process.exit(1);
  }

  // Convert 0-based column index to A1 column letter(s)
  const colLetter = (idx) => {
    let s = '';
    let n = idx;
    while (n >= 0) { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; }
    return s;
  };

  const dateCol = colLetter(colDate);
  const catCol  = colLetter(colCat);
  const amtCol  = colLetter(colAmt);
  console.log(`   Columns → date:${dateCol}(${colDate}) | category:${catCol}(${colCat}) | amount:${amtCol}(${colAmt})`);

  // Fetch each needed column individually to keep response sizes manageable.
  // Open-ended ranges (e.g. B2:B) avoid hard-coding a MAX_ROWS that could
  // silently truncate data as the sheet grows.
  console.log('📊 Fetching transaction columns...');
  const [dateVals, catVals, amtVals] = [
    sheetsGet(token, `${TAB}!${dateCol}2:${dateCol}`),
    sheetsGet(token, `${TAB}!${catCol}2:${catCol}`),
    sheetsGet(token, `${TAB}!${amtCol}2:${amtCol}`),
  ];

  // Filter to current calendar month and aggregate spending by category
  const curYear  = now.getFullYear();
  const curMonth = now.getMonth() + 1; // 1-based

  const actuals = {};
  let txCount = 0;
  const maxLen = Math.max(dateVals.length, catVals.length, amtVals.length);

  for (let i = 0; i < maxLen; i++) {
    const rawDate = ((dateVals[i] || [])[0] || '').trim();
    const cat     = ((catVals[i]  || [])[0] || '').trim();
    const rawAmt  = ((amtVals[i]  || [])[0] || '').trim();
    if (!rawDate || !cat || !rawAmt) continue;

    // Normalise category to lower-case for matching
    const catNorm = cat.toLowerCase();

    // Parse date — support DD/MM/YYYY and YYYY-MM-DD
    let txYear, txMonth;
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(rawDate)) {
      const parts = rawDate.split('/');
      txYear  = parseInt(parts[2], 10);
      txMonth = parseInt(parts[1], 10);
    } else if (/^\d{4}-\d{2}-\d{2}/.test(rawDate)) {
      txYear  = parseInt(rawDate.slice(0, 4), 10);
      txMonth = parseInt(rawDate.slice(5, 7), 10);
    } else {
      continue; // unrecognised date format — skip
    }
    if (txYear !== curYear || txMonth !== curMonth) continue;

    const amount = parseFloat(rawAmt);
    if (isNaN(amount) || amount >= 0) continue; // skip credits/refunds/zero rows

    // Monzo debits are negative; convert to positive spend
    const spend = Math.abs(amount);
    actuals[catNorm] = (actuals[catNorm] || 0) + spend;
    txCount++;
  }

  console.log(`   Matched ${txCount} debit transactions for ${monthLabel}`);

  // ── 2. Build expenditure table ─────────────────────────────────────────────
  let totalBudget = 0;
  let totalActual = 0;

  const tableLines = BUDGET_LINES.map(({ label, monzoCategory, budget }) => {
    // Case-insensitive match: monzoCategory first, then label
    const actual = actuals[monzoCategory.toLowerCase()] ?? actuals[label.toLowerCase()] ?? 0;
    const delta  = budget !== null ? budget - actual : null;
    const status = statusEmoji(budget, actual);

    if (budget !== null) {
      totalBudget += budget;
      totalActual += actual;
    }

    const budgetCol = budget !== null ? fmtGBP(budget)    : '—';
    const actualCol = actual > 0      ? fmtGBP(actual)    : '—';
    const deltaCol  = (delta !== null && actual > 0) ? fmtDelta(delta) : '—';

    return `| ${label} | ${budgetCol} | ${actualCol} | ${deltaCol} | ${status} |`;
  });

  const totalDelta = totalBudget - totalActual;
  const pctUsed    = totalBudget > 0 ? Math.round((totalActual / totalBudget) * 100) : 0;
  const totalLine  = `| **Total** | **${fmtGBP(totalBudget)}** | **${fmtGBP(totalActual)}** | **${fmtDelta(totalDelta)}** | ${totalActual <= totalBudget ? '✅' : '🔴'} |`;

  // ── 4. Assemble new section 7 ────────────────────────────────────────────
  const spendingSection = [
    '## 7. Monthly Spending Log',
    '',
    '> Auto-updated daily from Monzo data via Google Sheets.',
    `> Last updated: ${updatedAt}`,
    '',
    `### ${monthLabel}`,
    '',
    '| Category | Budget | Actual | Δ | Status |',
    '|---|---|---|---|---|',
    ...tableLines,
    totalLine,
    '',
    '> Status: ✅ Under/on budget · ⚠️ Within 10% over · 🔴 Over budget · 📊 Tracked (no target set)',
  ].join('\n');

  // ── 5. Write to finance_tracker.md ────────────────────────────────────────
  let content = fs.readFileSync(TRACKER, 'utf8');

  // Update header timestamp
  content = content.replace(/_Last updated: .+_/, `_Last updated: ${updatedAt}_`);

  // Replace section 7 (between ## 7. and ## 8.)
  const sec7 = content.indexOf('\n## 7. Monthly Spending Log');
  const sec8 = content.indexOf('\n## 8.', sec7);

  if (sec7 === -1) {
    console.error('❌ Cannot find "## 7. Monthly Spending Log" in finance_tracker.md');
    process.exit(1);
  }

  const before = content.slice(0, sec7 + 1);
  const after  = sec8 !== -1 ? content.slice(sec8) : '';
  content = before + spendingSection + '\n' + after;

  fs.writeFileSync(TRACKER, content);

  // ── 6. Console summary ────────────────────────────────────────────────────
  console.log(`\n✅ finance_tracker.md updated — ${monthLabel}`);
  console.log(`📊 ${pctUsed}% of budget used: ${fmtGBP(totalActual)} / ${fmtGBP(totalBudget)}`);
  if (totalActual <= totalBudget) {
    console.log(`💚 Under budget by ${fmtGBP(totalDelta)}`);
  } else {
    console.log(`🔴 Over budget by ${fmtGBP(Math.abs(totalDelta))}`);
  }
  // Print actuals breakdown
  console.log('\nCategory breakdown:');
  BUDGET_LINES.forEach(({ label, monzoCategory, budget }) => {
    const actual = actuals[monzoCategory.toLowerCase()] ?? actuals[label.toLowerCase()] ?? 0;
    if (actual > 0 || budget !== null) {
      const vs = budget !== null ? ` / ${fmtGBP(budget)}` : ' (tracked)';
      console.log(`  ${label}: ${fmtGBP(actual)}${vs}`);
    }
  });
}

main().catch(err => {
  console.error('❌ monzo-tracker error:', err.message);
  process.exit(1);
});
