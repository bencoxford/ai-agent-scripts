#!/usr/bin/env node
/**
 * weekly-report.js
 * Weekly summary email: budget review + health stats + next week's training schedule + grocery list.
 * Sent every Sunday evening to email
 */

'use strict';

const fs    = require('fs');
const path  = require('path');
const https = require('https');
const http  = require('http');
const crypto = require('crypto');

const tls   = require('tls');
const { execSync } = require('child_process');
const { getTrainingPlan } = require('./training-plan');
const { getGroceryList, getWeeklyMeals } = require('./nutrition-plan');

const FINANCE_MD   = path.join(__dirname, '..', 'finance_tracker.md');

// ─── Timezone helpers ────────────────────────────────────────────────────────
// User timezone: ET (UTC-4) until 2026-05-22, then BST (UTC+1) from 2026-05-23.

function getUserTimezone() {
  const now = new Date();
  const bstStart = new Date('2026-05-23T00:00:00Z');
  return now >= bstStart ? 'Europe/London' : 'America/New_York';
}

function localDate(date) {
  const tz = getUserTimezone();
  const d = date instanceof Date ? date : new Date(date);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).formatToParts(d);
  const get = (t) => parts.find(p => p.type === t)?.value;
  return new Date(`${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`);
}
const DEPOSIT_TARGET_5PCT  = 22500;
const DEPOSIT_TARGET_10PCT = 45000;
const GARMIN_DB   = '/home/node/.openclaw/garmin-database/garmin.db';
const EMAIL_TO    = '<REPLACE EMAIL HERE>';
const GMAIL_FROM  = process.env.GMAIL_FROM;
const GMAIL_PASS  = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, '');

// ─── Shared helpers ──────────────────────────────────────────────────────────

// ─── Finance Data (from local markdown) ─────────────────────────────────────

async function getFinanceData() {
  try {
    const text = fs.readFileSync(FINANCE_MD, 'utf8');

    // Parse the first markdown table found in a block of text.
    // Returns array of rows (each row = array of cell strings); rows[0] = header.
    function parseTable(block) {
      const rows = [];
      let inTable = false;
      for (const line of block.split('\n')) {
        const t = line.trim();
        if (t.startsWith('|')) {
          inTable = true;
          const cells = t.split('|').slice(1, -1).map(c => c.trim());
          if (cells.every(c => /^[-: ]+$/.test(c))) continue; // separator
          rows.push(cells);
        } else if (inTable) {
          break;
        }
      }
      return rows;
    }

    // Parse the first table after `marker` in the file.
    function tableAfter(marker) {
      const idx = text.indexOf(marker);
      if (idx === -1) return [];
      return parseTable(text.slice(idx));
    }

    // Convert 2-col table rows (skip header) to a key→value object.
    function kvFromRows(rows) {
      const out = {};
      for (let i = 1; i < rows.length; i++) {
        const key = (rows[i][0] || '').replace(/\*\*/g, '').trim();
        const val = (rows[i][1] || '').replace(/\*\*/g, '').trim();
        if (key) out[key] = val;
      }
      return out;
    }

    // ── Student Loan (Section 2) ──
    const loanRows = tableAfter('## 2. Student Loan');
    const loanData = kvFromRows(loanRows);
    // Normalise balance key (may be "Balance (02/06/2026)" in the markdown)
    if (!loanData['Current Balance'] && !loanData['Balance']) {
      const bKey = Object.keys(loanData).find(k => /balance/i.test(k));
      if (bKey) loanData['Balance'] = loanData[bKey];
    }
    if (!loanData['Balance Date']) {
      const bKey = Object.keys(loanData).find(k => /balance/i.test(k) && /\d{2}\/\d{2}\/\d{4}/.test(k));
      if (bKey) { const m = bKey.match(/\d{2}\/\d{2}\/\d{4}/); if (m) loanData['Balance Date'] = m[0]; }
    }

    // ── ESPP / Income (Section 1) ──
    const incomeRows = tableAfter('## 1. Income & Compensation');
    const incomeKv   = kvFromRows(incomeRows);
    const espptData  = {
      'Monthly Contribution': incomeKv['ESPP Contribution'] || '£545/month (10% of salary)',
      'Discount':             '15% on lowest price',
      'Payout cycle':         'Quarterly → student loan',
      'Gross Salary':         incomeKv['Gross Salary']           || '£70,888/year',
      'Take-Home':            incomeKv['Actual Cash Take-Home']  || '£3,155/month',
    };

    // ── House Deposit (Section 6) ──
    // Use "Running Total" column from the savings log if populated;
    // fall back to the inline summary line written by the Monzo tracker.
    const savingsLogRows = tableAfter('### Savings Log');
    let totalSaved = 0;
    for (let i = 1; i < savingsLogRows.length; i++) {
      const running = parseFloat((savingsLogRows[i][3] || '').replace(/[^0-9.]/g, ''));
      if (!isNaN(running) && running > totalSaved) totalSaved = running;
    }
    const houseSavingsMatch = text.match(/🏠 House savings: \*\*£([\d,]+(?:\.\d+)?)\*\*/);
    if (houseSavingsMatch) totalSaved = parseFloat(houseSavingsMatch[1].replace(/,/g, ''));

    const depositInfo = {
      totalSaved,
      onTrack5pct:  totalSaved >= DEPOSIT_TARGET_5PCT  ? 'Yes ✅' : 'Building',
      onTrack10pct: totalSaved >= DEPOSIT_TARGET_10PCT ? 'Yes ✅' : 'Building',
    };

    // ── Monthly Spending Log (Section 7, most recent month) ──
    const monthMatches = [...text.matchAll(/### (\w+ 202\d)\n/g)];
    let budgetMonth = '';
    let budgetItems = [];
    const categorySpend = {};

    if (monthMatches.length > 0) {
      const last = monthMatches[monthMatches.length - 1];
      budgetMonth = last[1];
      const spendRows = parseTable(text.slice(last.index));
      // spendRows[0] = ['Category', 'Budget', 'Actual', 'Δ', 'Status']
      for (let i = 1; i < spendRows.length; i++) {
        const row = spendRows[i];
        if (!row || !row[0]) continue;
        const category = row[0].replace(/\*\*/g, '').trim();
        if (!category || category === 'Category') continue;
        const budget    = (row[1] || '') === '—' ? 0 : parseFloat((row[1] || '').replace(/[^0-9.]/g, '')) || 0;
        const spent     = (row[2] || '') === '—' ? 0 : parseFloat((row[2] || '').replace(/[^0-9.]/g, '')) || 0;
        const remaining = budget > 0 ? budget - spent : 0;
        const status    = (row[4] || '').trim();
        budgetItems.push({ category, budget, spent, remaining, status });
        if (spent > 0 && !/total/i.test(category)) categorySpend[category] = spent;
      }
    }

    return {
      budgetItems,
      budgetMonth,
      recentTxns: [],   // individual transactions not stored in the markdown
      categorySpend,
      depositInfo,
      espptData,
      loanData: Object.keys(loanData).length > 0 ? loanData : null,
    };
  } catch (e) {
    console.warn('Finance markdown read failed:', e.message);
    return { budgetItems: [], budgetMonth: '', recentTxns: [], categorySpend: {}, depositInfo: {}, espptData: null, loanData: null };
  }
}

// ─── Garmin Weekly Summary ────────────────────────────────────────────────────

function garminQuery(sql) {
  try {
    const scriptPath = '/tmp/garmin_weekly_query.py';
    const script = `
import sqlite3, json
conn = sqlite3.connect('${GARMIN_DB}')
cur = conn.cursor()
cur.execute(${JSON.stringify(sql)})
rows = cur.fetchall()
cols = [d[0] for d in cur.description]
print(json.dumps([dict(zip(cols, r)) for r in rows]))
conn.close()
`;
    fs.writeFileSync(scriptPath, script);
    const result = execSync(`python3 ${scriptPath}`, { encoding: 'utf8' });
    return JSON.parse(result.trim());
  } catch { return []; }
}

function getGarminWeeklySummary() {
  try {
    const rows = garminQuery(`SELECT ROUND(AVG(resting_heart_rate), 1) AS avg_rhr, ROUND(AVG(CAST(avg_overnight_hrv AS FLOAT)), 1) AS avg_hrv, COUNT(*) AS days FROM sleep WHERE calendar_date >= date('now', '-7 days')`);
    const steps = garminQuery(`SELECT SUM(value) AS total_steps FROM steps WHERE timestamp >= datetime('now', '-7 days')`);
    const vo2   = garminQuery(`SELECT vo2_max_generic AS avg_vo2 FROM vo2_max ORDER BY date DESC LIMIT 1`);
    if (!rows.length) return null;
    return { ...rows[0], total_steps: steps[0]?.total_steps, avg_vo2: vo2[0]?.avg_vo2 };
  } catch (e) {
    console.warn('Garmin weekly summary failed:', e.message);
    return null;
  }
}

function getGarminWeeklyActivities() {
  try {
    return garminQuery(`SELECT activity_type_key AS sport, ROUND(SUM(distance/1000.0),1) AS km, ROUND(SUM(duration/60.0),0) AS mins, COUNT(*) AS sessions FROM activity WHERE start_ts >= datetime('now', '-7 days') GROUP BY activity_type_key ORDER BY km DESC`);
  } catch (e) {
    console.warn('Garmin activities failed:', e.message);
    return [];
  }
}

// ─── Send Email ───────────────────────────────────────────────────────────────

function sendEmail(subject, html) {
  return new Promise((resolve, reject) => {
    const nodemailer = (() => { try { return require('nodemailer'); } catch { return null; } })();
    if (!nodemailer) {
      // Fallback: raw SMTP (reuse pattern from daily-report)
      console.warn('nodemailer not found, using raw SMTP stub');
      resolve(); return;
    }
    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: GMAIL_FROM, pass: GMAIL_PASS },
    });
    transporter.sendMail({
      from: `"Ava 🌿" <${GMAIL_FROM}>`,
      to: EMAIL_TO,
      subject,
      html,
    }, (err, info) => {
      if (err) reject(err);
      else resolve(info);
    });
  });
}

// ─── Cooking Suggestions ────────────────────────────────────────────────────

function getCookingSuggestions() {
  const jsonPath = path.join(__dirname, '..', 'cooking-suggestions.json');
  try {
    if (fs.existsSync(jsonPath)) {
      return JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    }
  } catch (e) {
    console.warn('cooking-suggestions.json read failed:', e.message);
  }
  return null;
}

// ─── Build Weekly HTML Email ──────────────────────────────────────────────────

function buildWeeklyHtml(budget, garminSummary, activities, trainingNextWeek, grocery, financeData = {}, weeklyMeals = []) {
  const today   = localDate(new Date());
  const tz      = getUserTimezone();
  const weekStr = today.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

  // Next Monday
  const nextMonday = new Date(today);
  nextMonday.setDate(today.getDate() + (7 - ((today.getDay() + 6) % 7)));

  const css = `
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f5f5f5; margin: 0; padding: 20px; }
    .wrapper { max-width: 640px; margin: auto; }
    .header { background: linear-gradient(135deg, #1e3a5f, #2563eb); color: white; border-radius: 12px 12px 0 0; padding: 28px 32px; }
    .header h1 { margin: 0 0 4px; font-size: 24px; }
    .header p { margin: 0; opacity: 0.85; font-size: 14px; }
    .card { background: white; margin-top: 12px; border-radius: 12px; overflow: hidden; box-shadow: 0 1px 4px rgba(0,0,0,0.08); }
    .card-title { font-size: 13px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #6b7280; padding: 16px 20px 8px; border-bottom: 1px solid #f3f4f6; }
    .card-body { padding: 16px 20px; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    th { text-align: left; color: #9ca3af; font-weight: 600; font-size: 12px; padding: 6px 8px; border-bottom: 1px solid #f3f4f6; }
    td { padding: 8px; border-bottom: 1px solid #f9fafb; color: #374151; }
    tr:last-child td { border-bottom: none; }
    .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
    .pill-green { background: #d1fae5; color: #065f46; }
    .pill-yellow { background: #fef3c7; color: #92400e; }
    .pill-red { background: #fee2e2; color: #991b1b; }
    .progress-bar { height: 6px; background: #f3f4f6; border-radius: 3px; overflow: hidden; margin-top: 4px; }
    .progress-fill { height: 100%; border-radius: 3px; }
    .grocery-col { vertical-align: top; width: 50%; padding: 8px; }
    .grocery-section { margin-bottom: 16px; }
    .grocery-section h4 { margin: 0 0 6px; font-size: 13px; color: #374151; font-weight: 600; }
    .grocery-section ul { margin: 0; padding-left: 18px; font-size: 13px; color: #374151; line-height: 1.8; }
    .footer { text-align: center; font-size: 12px; color: #9ca3af; padding: 20px; }
  `;

  // ── Finance section ──
  const { budgetMonth, recentTxns = [], categorySpend = {}, depositInfo = {}, espptData, loanData } = financeData || {};

  // Budget table
  const budgetTableRows = budget.map(b => {
    const pct = b.budget > 0 ? Math.min(100, Math.round((b.spent / b.budget) * 100)) : 0;
    const isTotal = b.category === 'TOTAL';
    const barColor = pct > 90 ? '#ef4444' : pct > 70 ? '#f59e0b' : '#10b981';
    const pillClass = pct > 90 ? 'pill-red' : pct > 70 ? 'pill-yellow' : 'pill-green';
    return `
      <tr style="${isTotal ? 'font-weight:700;background:#f9fafb' : ''}">
        <td>${b.category}</td>
        <td>£${b.spent.toFixed(2)}</td>
        <td>£${b.budget.toFixed(2)}</td>
        <td>
          <div>£${b.remaining.toFixed(2)}</div>
          ${!isTotal ? `<div class="progress-bar"><div class="progress-fill" style="width:${pct}%;background:${barColor}"></div></div>` : ''}
        </td>
        <td><span class="pill ${pillClass}">${pct}%</span></td>
      </tr>`;
  }).join('');

  // Weekly spending by category
  const categoryEntries = Object.entries(categorySpend).sort((a, b) => b[1] - a[1]);
  const weeklyTotalSpend = categoryEntries.reduce((s, [, v]) => s + v, 0);
  const categoryRows = categoryEntries.map(([cat, amt]) => `
    <tr><td>${cat}</td><td>£${amt.toFixed(2)}</td><td style="color:#9ca3af;font-size:12px">${weeklyTotalSpend > 0 ? Math.round((amt/weeklyTotalSpend)*100) : 0}%</td></tr>`
  ).join('');

  // Recent transactions (top 8 by spend)
  const txnTableRows = recentTxns.slice(0, 8).map(t => `
    <tr>
      <td style="color:#9ca3af;font-size:12px">${t.date}</td>
      <td>${t.emoji} ${t.name}</td>
      <td style="font-size:12px;color:#6b7280">${t.category}</td>
      <td style="color:#ef4444;font-weight:600">£${Math.abs(t.amount).toFixed(2)}</td>
    </tr>`
  ).join('');

  // House deposit progress
  const saved = depositInfo.totalSaved || 0;
  const pct5  = Math.min(100, Math.round((saved / DEPOSIT_TARGET_5PCT) * 100));
  const pct10 = Math.min(100, Math.round((saved / DEPOSIT_TARGET_10PCT) * 100));
  // ── ESPP section ──
  const espptKvRows = espptData ? Object.entries(espptData).map(([k, v]) => `
    <tr><td style="color:#374151">${k}</td><td style="font-weight:600">${v}</td></tr>`).join('') : '';

  const espptSection = `
    <div class="card" style="margin-top:12px">
      <div class="card-title">📈 ESPP Tracker</div>
      <div class="card-body">
        <div style="display:flex;gap:10px;margin-bottom:12px">
          <div style="flex:1;background:#f0fdf4;border-radius:8px;padding:12px;text-align:center">
            <div style="font-size:10px;color:#9ca3af;text-transform:uppercase">Monthly Contribution</div>
            <div style="font-size:22px;font-weight:700;color:#111827">£545</div>
            <div style="font-size:11px;color:#6b7280">10% of salary</div>
          </div>
          <div style="flex:1;background:#eff6ff;border-radius:8px;padding:12px;text-align:center">
            <div style="font-size:10px;color:#9ca3af;text-transform:uppercase">Discount</div>
            <div style="font-size:22px;font-weight:700;color:#2563eb">15%</div>
            <div style="font-size:11px;color:#6b7280">on lowest price</div>
          </div>
          <div style="flex:1;background:#faf5ff;border-radius:8px;padding:12px;text-align:center">
            <div style="font-size:10px;color:#9ca3af;text-transform:uppercase">Payout</div>
            <div style="font-size:22px;font-weight:700;color:#7c3aed">Q</div>
            <div style="font-size:11px;color:#6b7280">Quarterly → loan</div>
          </div>
        </div>
        ${espptKvRows ? `
        <table>
          <thead><tr><th>Item</th><th>Value</th></tr></thead>
          <tbody>${espptKvRows}</tbody>
        </table>` : '<div style="font-size:12px;color:#9ca3af;padding:4px 0">Live ESPP data not available — add an \'ESPP Tracker\' tab to your sheet to track period contributions and payouts.</div>'}
        <div style="margin-top:14px;border-top:1px solid #f3f4f6;padding-top:12px">
          <div style="font-size:12px;font-weight:600;color:#374151;margin-bottom:6px">RSU / TBRSU Vesting Schedule</div>
          <table>
            <thead><tr><th>Vest Date</th><th>Amount (pre-tax)</th><th>Action</th></tr></thead>
            <tbody>
              <tr><td>March 2027</td><td style="font-weight:600">£5,080</td><td style="font-size:12px;color:#6b7280">Net proceeds → student loan</td></tr>
              <tr><td>March 2028</td><td style="font-weight:600">£3,327</td><td style="font-size:12px;color:#6b7280">Net proceeds → student loan</td></tr>
              <tr><td>March 2029</td><td style="font-weight:600">£3,327</td><td style="font-size:12px;color:#6b7280">Net proceeds → student loan</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>`;

  // ── Student Loan section ──
  const loanBalance = loanData?.['Current Balance'] || loanData?.['Balance'] || '£42,849.99';
  const loanBalanceDate = loanData?.['Balance Date'] || loanData?.['As of'] || '02/06/2026';
  const loanNextPayment = loanData?.['Next Payment'] || loanData?.['Next Payment Date'] || '';
  const loanTotalPaidYear = loanData?.['Total Paid This Year'] || loanData?.['Paid This Year'] || '';
  const loanBalanceNum = parseFloat(String(loanBalance).replace(/[^0-9.]/g, '')) || 42849.99;
  // Progress: rough estimate — started ~£49k, target £0 by 2031
  const loanStart = 49000;
  const loanPctPaid = Math.min(100, Math.round(((loanStart - loanBalanceNum) / loanStart) * 100));
  const loanKvRows = loanData ? Object.entries(loanData).map(([k, v]) => `
    <tr><td style="color:#374151">${k}</td><td style="font-weight:600">${v}</td></tr>`).join('') : '';

  const loanSection = `
    <div class="card" style="margin-top:12px">
      <div class="card-title">🎓 Student Loan</div>
      <div class="card-body">
        <div style="display:flex;gap:10px;margin-bottom:12px">
          <div style="flex:2;background:#fef2f2;border-radius:8px;padding:14px 16px">
            <div style="font-size:10px;color:#9ca3af;text-transform:uppercase">Current Balance</div>
            <div style="font-size:28px;font-weight:700;color:#991b1b">${loanBalance}</div>
            <div style="font-size:11px;color:#6b7280">as of ${loanBalanceDate}</div>
          </div>
          <div style="flex:1;background:#f9fafb;border-radius:8px;padding:14px 16px">
            <div style="font-size:10px;color:#9ca3af;text-transform:uppercase">Plan</div>
            <div style="font-size:16px;font-weight:700;color:#374151">Plan 2</div>
            <div style="font-size:11px;color:#6b7280">Write-off: Apr 2052</div>
            <div style="font-size:11px;color:#10b981;margin-top:4px">Target payoff: ~2031</div>
          </div>
        </div>
        <div style="margin-bottom:12px">
          <div style="display:flex;justify-content:space-between;font-size:12px;color:#6b7280;margin-bottom:4px">
            <span>Progress to payoff (~2031 target)</span>
            <span>${loanPctPaid}% paid down</span>
          </div>
          <div class="progress-bar" style="height:10px"><div class="progress-fill" style="width:${loanPctPaid}%;background:#ef4444"></div></div>
        </div>
        <div style="margin-bottom:12px">
          <div style="font-size:12px;font-weight:600;color:#374151;margin-bottom:6px">Monthly Payments</div>
          <table>
            <thead><tr><th>Type</th><th>Amount</th><th>Notes</th></tr></thead>
            <tbody>
              <tr><td>Payroll deduction</td><td style="font-weight:600">£262/mo</td><td style="font-size:12px;color:#6b7280">Automatic, every month</td></tr>
              <tr><td>Extra repayment</td><td style="font-weight:600">£400/mo</td><td style="font-size:12px;color:#ef4444">Jun–Aug 2026 only</td></tr>
              <tr><td>ESPP proceeds</td><td style="font-weight:600">~£2,350/qtr</td><td style="font-size:12px;color:#6b7280">Quarterly lump sum</td></tr>
            </tbody>
          </table>
        </div>
        ${loanKvRows ? `
        <div style="border-top:1px solid #f3f4f6;padding-top:12px">
          <div style="font-size:12px;font-weight:600;color:#374151;margin-bottom:6px">Live Tracker Data</div>
          <table><thead><tr><th>Item</th><th>Value</th></tr></thead><tbody>${loanKvRows}</tbody></table>
        </div>` : '<div style="font-size:12px;color:#9ca3af;padding:4px 0">Add a \'Student Loan\' tab to your sheet to track live balance and payment history.</div>'}
        ${loanNextPayment ? `<div style="margin-top:10px;font-size:12px;color:#374151">📅 Next payment: <strong>${loanNextPayment}</strong></div>` : ''}
        ${loanTotalPaidYear ? `<div style="margin-top:4px;font-size:12px;color:#374151">✅ Total paid this year: <strong>${loanTotalPaidYear}</strong></div>` : ''}
      </div>
    </div>`;

  const depositSection = saved > 0 ? `
    <div class="card" style="margin-top:12px">
      <div class="card-title">🏠 House Deposit Progress</div>
      <div class="card-body">
        <div style="display:flex;gap:12px;margin-bottom:16px">
          <div style="flex:1;background:#f0fdf4;border-radius:8px;padding:12px;text-align:center">
            <div style="font-size:10px;color:#9ca3af;text-transform:uppercase">Total Saved</div>
            <div style="font-size:24px;font-weight:700;color:#111827">£${saved.toLocaleString()}</div>
          </div>
          <div style="flex:1;background:#eff6ff;border-radius:8px;padding:12px;text-align:center">
            <div style="font-size:10px;color:#9ca3af;text-transform:uppercase">5% Target (£25k)</div>
            <div style="font-size:24px;font-weight:700;color:#2563eb">${pct5}%</div>
            <div style="font-size:11px;color:#6b7280">${depositInfo.onTrack5pct ? 'On track: ' + depositInfo.onTrack5pct : ''}</div>
          </div>
          <div style="flex:1;background:#faf5ff;border-radius:8px;padding:12px;text-align:center">
            <div style="font-size:10px;color:#9ca3af;text-transform:uppercase">10% Target (£50k)</div>
            <div style="font-size:24px;font-weight:700;color:#7c3aed">${pct10}%</div>
            <div style="font-size:11px;color:#6b7280">${depositInfo.onTrack10pct ? 'On track: ' + depositInfo.onTrack10pct : ''}</div>
          </div>
        </div>
        <div style="margin-bottom:8px">
          <div style="font-size:12px;color:#6b7280;margin-bottom:4px">Progress to 5% deposit</div>
          <div class="progress-bar" style="height:10px"><div class="progress-fill" style="width:${pct5}%;background:#10b981"></div></div>
        </div>
        <div>
          <div style="font-size:12px;color:#6b7280;margin-bottom:4px">Progress to 10% deposit</div>
          <div class="progress-bar" style="height:10px"><div class="progress-fill" style="width:${pct10}%;background:#7c3aed"></div></div>
        </div>
      </div>
    </div>` : '';

  const budgetSection = (budget.length > 0 || recentTxns.length > 0) ? `
    <div class="card">
      <div class="card-title">💰 Finances — ${budgetMonth || 'This Month'}</div>
      <div class="card-body" style="padding:0">
        ${budget.length > 0 ? `
        <div style="padding:12px 20px 0;font-size:12px;font-weight:600;color:#374151">Monthly Budget</div>
        <table>
          <thead><tr><th>Category</th><th>Spent</th><th>Budget</th><th>Remaining</th><th>Used</th></tr></thead>
          <tbody>${budgetTableRows}</tbody>
        </table>` : ''}
        ${categoryEntries.length > 0 ? `
        <div style="padding:12px 20px 0;border-top:1px solid #f3f4f6;font-size:12px;font-weight:600;color:#374151">This Week — Spend by Category</div>
        <div style="padding:4px 20px 8px;font-size:11px;color:#9ca3af">Total: £${weeklyTotalSpend.toFixed(2)}</div>
        <table>
          <thead><tr><th>Category</th><th>Spent</th><th>Share</th></tr></thead>
          <tbody>${categoryRows}</tbody>
        </table>` : ''}
        ${txnTableRows ? `
        <div style="padding:12px 20px 0;border-top:1px solid #f3f4f6;font-size:12px;font-weight:600;color:#374151">This Week — Top Transactions</div>
        <table>
          <thead><tr><th>Date</th><th>Merchant</th><th>Category</th><th>Amount</th></tr></thead>
          <tbody>${txnTableRows}</tbody>
        </table>` : ''}
      </div>
    </div>
    ${depositSection}
    ${espptSection}
    ${loanSection}` : `${espptSection}${loanSection}`;

  // ── Health section ──
  const healthSection = garminSummary ? `
    <div class="card">
      <div class="card-title">💚 Health — This Week</div>
      <div class="card-body">
        <table width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr>
            ${garminSummary.avg_rhr ? `<td width="25%" style="padding:8px;vertical-align:top"><div style="background:#f9fafb;border-radius:8px;padding:12px 10px;text-align:center"><div style="font-size:10px;color:#9ca3af;text-transform:uppercase">Avg RHR</div><div style="font-size:22px;font-weight:700;color:#111827">${garminSummary.avg_rhr}</div><div style="font-size:11px;color:#9ca3af">bpm</div></div></td>` : ''}
            ${garminSummary.avg_hrv ? `<td width="25%" style="padding:8px;vertical-align:top"><div style="background:#f9fafb;border-radius:8px;padding:12px 10px;text-align:center"><div style="font-size:10px;color:#9ca3af;text-transform:uppercase">Avg HRV</div><div style="font-size:22px;font-weight:700;color:#111827">${garminSummary.avg_hrv}</div><div style="font-size:11px;color:#9ca3af">ms</div></div></td>` : ''}
            ${garminSummary.avg_vo2 ? `<td width="25%" style="padding:8px;vertical-align:top"><div style="background:#f9fafb;border-radius:8px;padding:12px 10px;text-align:center"><div style="font-size:10px;color:#9ca3af;text-transform:uppercase">VO2 Max</div><div style="font-size:22px;font-weight:700;color:#111827">${garminSummary.avg_vo2}</div><div style="font-size:11px;color:#9ca3af">avg</div></div></td>` : ''}
            ${garminSummary.total_steps ? `<td width="25%" style="padding:8px;vertical-align:top"><div style="background:#f9fafb;border-radius:8px;padding:12px 10px;text-align:center"><div style="font-size:10px;color:#9ca3af;text-transform:uppercase">Total Steps</div><div style="font-size:22px;font-weight:700;color:#111827">${Number(garminSummary.total_steps).toLocaleString()}</div><div style="font-size:11px;color:#9ca3af">this week</div></div></td>` : ''}
          </tr>
        </table>
        ${activities.length > 0 ? `
        <div style="margin-top:12px">
          <div style="font-size:12px;color:#9ca3af;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:8px">Activities this week</div>
          <table>
            <thead><tr><th>Sport</th><th>Distance</th><th>Time</th><th>Sessions</th></tr></thead>
            <tbody>
              ${activities.map(a => `<tr><td style="text-transform:capitalize">${a.sport?.replace(/_/g,' ') || 'Unknown'}</td><td>${a.km || 0} km</td><td>${a.mins || 0} min</td><td>${a.sessions}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>` : ''}
      </div>
    </div>` : '';

  // ── Training next week ──
  const { phase, countdown } = trainingNextWeek;
  const trainingSection = `
    <div class="card">
      <div class="card-title">🏃 Training Plan — Next Week</div>
      <div class="card-body">
        <div style="background:#f0fdf4;border-radius:8px;padding:12px 14px;margin-bottom:12px">
          <div style="font-size:12px;color:#6b7280">Phase: <strong>${phase.name}</strong> · ${phase.race}</div>
          <div style="font-size:13px;color:#374151;margin-top:4px">${phase.detail}</div>
        </div>
        <table>
          <thead><tr><th>Day</th><th>Date</th><th>Session</th><th>Detail</th></tr></thead>
          <tbody>
            ${trainingNextWeek.week.map(d => `
            <tr>
              <td style="font-weight:600">${d.dayName}</td>
              <td style="color:#9ca3af">${d.date}</td>
              <td>${d.label}</td>
              <td style="font-size:12px;color:#6b7280">${d.detail}</td>
            </tr>`).join('')}
          </tbody>
        </table>
        ${(countdown.florenceWeeks || countdown.kenyaWeeks) ? `
        <div style="display:flex;gap:10px;margin-top:14px">
          ${countdown.florenceWeeks ? `<div style="background:#fef3c7;border-radius:8px;padding:12px 16px;flex:1;text-align:center"><div style="font-size:24px;font-weight:700;color:#92400e">${countdown.florenceWeeks}</div><div style="font-size:12px;color:#b45309">weeks to 🇮🇹 Firenze Marathon</div></div>` : ''}
          ${countdown.kenyaWeeks ? `<div style="background:#dbeafe;border-radius:8px;padding:12px 16px;flex:1;text-align:center"><div style="font-size:24px;font-weight:700;color:#1e40af">${countdown.kenyaWeeks}</div><div style="font-size:12px;color:#3b82f6">weeks to 🇰🇪 Ultra X Kenya</div></div>` : ''}
        </div>` : ''}
      </div>
    </div>`;

  // ── Meal plan + Grocery list (combined card) ──
  function groceryCol(title, items) {
    return `<div class="grocery-section"><h4>${title}</h4><ul>${items.map(i => `<li>${i}</li>`).join('')}</ul></div>`;
  }

  const mealPlanSection = '';

  const grocerySection = `
    <div class="card">
      <div class="card-title">🍽️ Meal Plan &amp; 🛒 Groceries — Next Week</div>
      <div class="card-body" style="padding:0">
        ${weeklyMeals.length > 0 ? `
        <div style="padding:12px 20px 0;font-size:12px;font-weight:600;color:#374151">Monday–Sunday Meals</div>
        <div style="overflow-x:auto">
          <table style="min-width:580px">
            <thead><tr><th>Day</th><th>Date</th><th>🍳 Breakfast</th><th>🥗 Lunch</th><th>🍽️ Dinner</th></tr></thead>
            <tbody>
              ${weeklyMeals.map(d => `
              <tr>
                <td style="font-weight:600;white-space:nowrap">${d.dayName}</td>
                <td style="color:#9ca3af;white-space:nowrap">${d.date}</td>
                <td style="font-size:13px">${d.breakfast}</td>
                <td style="font-size:13px">${d.lunch}</td>
                <td style="font-size:13px">${d.dinner}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div style="margin:12px 20px 0;border-top:2px solid #f3f4f6"></div>` : ''}
        <div style="padding:12px 20px 0;font-size:12px;font-weight:600;color:#374151">Weekly Grocery List</div>
        <div class="card-body">
          <table width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td class="grocery-col">
                ${groceryCol('🥩 Protein', grocery.protein)}
                ${groceryCol('🌾 Carbs', grocery.carbs)}
              </td>
              <td class="grocery-col">
                ${groceryCol('🥑 Fats & Nuts', grocery.fatsAndNuts)}
                ${groceryCol('🥦 Fruit & Veg', grocery.fruitsAndVeg)}
              </td>
            </tr>
            <tr>
              <td class="grocery-col" colspan="2">
                ${groceryCol('🥫 Store Cupboard', grocery.storecupboard)}
                ${groceryCol('⚡ Sports Nutrition', grocery.sportsNutrition)}
              </td>
            </tr>
          </table>
        </div>
      </div>
    </div>`;

  // ── Cooking suggestions ──
  const cookingSuggestions = getCookingSuggestions();
  const cookingSection = cookingSuggestions?.dishes?.length > 0 ? `
    <div class="card">
      <div class="card-title">🍳 This Week: Cook & Learn</div>
      <div class="card-body">
        ${cookingSuggestions.dishes.map((d, i) => `
        <div style="${i > 0 ? 'margin-top:18px;padding-top:18px;border-top:1px solid #f3f4f6;' : ''}">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">
            <span style="font-size:22px">${d.emoji || '🍲'}</span>
            <div>
              <div style="font-size:15px;font-weight:700;color:#111827">${d.name}</div>
              <div style="font-size:12px;color:#9ca3af">${d.cuisine || ''}</div>
            </div>
          </div>
          <p style="font-size:13px;color:#374151;margin:0 0 6px">${d.description}</p>
          ${d.skill ? `<div style="background:#f0fdf4;border-radius:6px;padding:8px 10px;font-size:12px;color:#065f46;"><strong>🎯 Skill:</strong> ${d.skill}</div>` : ''}
          ${d.tip ? `<div style="margin-top:6px;background:#fef3c7;border-radius:6px;padding:8px 10px;font-size:12px;color:#92400e;"><strong>💡 Tip:</strong> ${d.tip}</div>` : ''}
        </div>`).join('')}
        ${cookingSuggestions.generatedAt ? `<div style="margin-top:14px;font-size:11px;color:#9ca3af;text-align:right">Generated: ${cookingSuggestions.generatedAt}</div>` : ''}
      </div>
    </div>` : '';

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Weekly Report</title>
<style>${css}</style></head>
<body>
<div class="wrapper">
  <div class="header">
    <h1>📋 Weekly Summary</h1>
    <p>Week of ${weekStr}</p>
  </div>
  ${budgetSection}
  ${healthSection ? healthSection : ''}
  ${trainingSection}
  ${cookingSection}
  ${grocerySection}
  <div class="footer">Sent by Ava 🌿 · OpenClaw</div>
</div>
</body></html>`;
}

// ─── Send Email (mirrors daily-report.js SMTP pattern) ──────────────────────

function sendEmailRaw(subject, html) {
  return new Promise((resolve, reject) => {
    const email = [
      `From: Ava <${GMAIL_FROM}>`, `To: ${EMAIL_TO}`, `Subject: ${subject}`,
      `Date: ${new Date().toUTCString()}`, `MIME-Version: 1.0`,
      `Content-Type: text/html; charset=utf-8`, ``,
      html, ``,
    ].join('\r\n');

    const auth = Buffer.from(`\0${GMAIL_FROM}\0${GMAIL_PASS}`).toString('base64');
    const socket = tls.connect({ host: 'smtp.gmail.com', port: 465 }, () => {
      let step = 0;
      const steps = [
        () => socket.write('EHLO localhost\r\n'),
        () => socket.write(`AUTH PLAIN ${auth}\r\n`),
        () => socket.write(`MAIL FROM:<${GMAIL_FROM}>\r\n`),
        () => socket.write(`RCPT TO:<${EMAIL_TO}>\r\n`),
        () => socket.write('DATA\r\n'),
        () => socket.write(email + '\r\n.\r\n'),
        () => { socket.write('QUIT\r\n'); resolve(); },
      ];
      socket.on('data', data => {
        const code = parseInt(data.toString().slice(0, 3));
        if (code >= 400) { reject(new Error('SMTP: ' + data.toString().trim())); socket.destroy(); return; }
        if (steps[step]) steps[step++]();
      });
      socket.on('error', reject);
    });
    socket.on('error', reject);
    setTimeout(() => { socket.destroy(); reject(new Error('SMTP timeout')); }, 15000);
  });
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log('📋 Generating weekly report...');

  const today    = localDate(new Date()); // user's local date (ET or BST)

  // Next week = start from next Monday
  const nextMonday = new Date(today);
  nextMonday.setDate(today.getDate() + (7 - ((today.getDay() + 6) % 7)));

  const [financeData, garminSummary, activities] = await Promise.all([
    getFinanceData(),
    Promise.resolve(getGarminWeeklySummary()),
    Promise.resolve(getGarminWeeklyActivities()),
  ]);
  const budget = financeData.budgetItems;

  const trainingNextWeek = getTrainingPlan(nextMonday);
  const grocery          = getGroceryList(nextMonday);
  const weeklyMeals      = getWeeklyMeals(nextMonday);

  const html = buildWeeklyHtml(budget, garminSummary, activities, trainingNextWeek, grocery, financeData, weeklyMeals);

  const weekStr = today.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
  const subject = `📋 Weekly Summary — w/e ${weekStr}`;

  console.log(`📧 Sending weekly summary to ${EMAIL_TO}...`);

  // Try raw SMTP (same pattern as daily-report.js)
  try {
    await sendEmailRaw(subject, html);
    console.log('✅ Weekly report sent');
  } catch (e) {
    console.error('Weekly report email failed:', e.message);
    process.exit(1);
  }
}

main().catch(err => { console.error('Fatal:', err.message); process.exit(1); });
