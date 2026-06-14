#!/usr/bin/env node
/**
 * daily-report.js
 * Generates a daily health, fitness, calendar, budget, training and nutrition report.
 * Sends as a WhatsApp voice note + email to email
 */

'use strict';

const fs = require('fs');
const { getTrainingPlan } = require('./training-plan');
const { getNutritionPlan } = require('./nutrition-plan');
const path = require('path');
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const tls = require('tls');
const { execSync } = require('child_process');

const GARMIN_DB = '<path to your Garmin Health database>';
const SA_KEY_PATH = '<path to your service account JSON key>';
const CALENDAR_ID = '<you email>';
const SHEET_ID = '<monzo sheet id>';
const WHATSAPP_TO = '<your number>';
const EMAIL_TO = '<your email>';
const WAV_TO_OPUS = path.join(__dirname, 'wav-to-opus.js');
const KOKORO_URL = process.env.KOKORO_URL || 'http://<kokoro service IP>:7860';
const KOKORO_VOICE = process.env.KOKORO_VOICE || 'af_heart';
const TMP_DIR = '/tmp/ava_tts';
const GW_TOKEN = process.env.OPENCLAW_GATEWAY_TOKEN;
const GMAIL_FROM = process.env.GMAIL_FROM;
const GMAIL_PASS = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, '');

// ─── Google Auth ────────────────────────────────────────────────────────────

function base64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

async function getGoogleToken(scope) {
  const key = JSON.parse(fs.readFileSync(SA_KEY_PATH, 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claim = base64url(Buffer.from(JSON.stringify({
    iss: key.client_email, scope, aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600, iat: now,
  })));
  const sign = crypto.createSign('RSA-SHA256');
  sign.update(header + '.' + claim);
  const sig = base64url(sign.sign(key.private_key));
  const jwt = `${header}.${claim}.${sig}`;
  const body = 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + jwt;
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'oauth2.googleapis.com', path: '/token', method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': body.length }
    }, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(JSON.parse(d).access_token)); });
    req.on('error', reject); req.write(body); req.end();
  });
}

function googleGet(hostname, path, token) {
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname, path, method: 'GET', headers: { Authorization: 'Bearer ' + token } },
      res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(JSON.parse(d))); });
    req.on('error', reject); req.end();
  });
}

// ─── Weather ────────────────────────────────────────────────────────────────

async function getWeather(location) {
  return new Promise((resolve, reject) => {
    const url = `http://wttr.in/${encodeURIComponent(location)}?format=j1`;
    const parsed = new URL(url);
    http.get({ hostname: parsed.hostname, path: parsed.pathname + parsed.search, headers: { 'User-Agent': 'curl/7.68.0' } }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const json = JSON.parse(d);
          const cur = json.current_condition?.[0];
          const today = json.weather?.[0];
          resolve({
            desc: cur?.weatherDesc?.[0]?.value || 'Unknown',
            tempC: cur?.temp_C,
            feelsC: cur?.FeelsLikeC,
            humidity: cur?.humidity,
            windKph: cur?.windspeedKmph,
            windDir: cur?.winddir16Point,
            maxC: today?.maxtempC,
            minC: today?.mintempC,
          });
        } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

// ─── Garmin Data ─────────────────────────────────────────────────────────────

function getGarminData() {
  const sqlite3 = require('child_process');
  const query = (sql) => {
    try {
      const scriptPath = '/tmp/garmin_query.py';
      const script = `
import sqlite3, json
conn = sqlite3.connect(${JSON.stringify(GARMIN_DB)})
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
  };

  const steps = query("SELECT date(timestamp) as day, SUM(value) as total FROM steps WHERE timestamp >= datetime('now', '-1 days') GROUP BY date(timestamp) ORDER BY day DESC LIMIT 1");
  const hr = query("SELECT MIN(value) as min_hr, MAX(value) as max_hr FROM heart_rate WHERE timestamp >= datetime('now', '-1 days')");
  const battery = query("SELECT MIN(value) as min_bb, MAX(value) as max_bb FROM body_battery WHERE timestamp >= datetime('now', '-1 days')");
  const stress = query("SELECT ROUND(AVG(value),0) as avg_stress FROM stress WHERE timestamp >= datetime('now', '-1 days')");
  const sleep = query("SELECT calendar_date, ROUND(sleep_time_seconds/3600.0,1) as hours, score_overall_value as score, ROUND(deep_sleep_seconds/3600.0,1) as deep, ROUND(rem_sleep_seconds/3600.0,1) as rem, resting_heart_rate as rhr, avg_overnight_hrv as hrv FROM sleep ORDER BY calendar_date DESC LIMIT 1");
  const activity = query("SELECT date(start_ts) as day, activity_type_key as type, ROUND(distance/1000,2) as km, ROUND(duration/60) as mins, average_hr, calories FROM activity ORDER BY start_ts DESC LIMIT 1");
  const vo2 = query("SELECT vo2_max_generic FROM vo2_max ORDER BY date DESC LIMIT 1");

  return { steps: steps[0], hr: hr[0], battery: battery[0], stress: stress[0], sleep: sleep[0], activity: activity[0], vo2: vo2[0] };
}

// ─── Calendar ────────────────────────────────────────────────────────────────

async function getCalendarEvents() {
  const token = await getGoogleToken('https://www.googleapis.com/auth/calendar.readonly');
  // Get events for today in the user's local timezone
  const tz = getUserTimezone();
  const localNow = localDate(new Date());
  const startOfDay = new Date(localNow.getFullYear(), localNow.getMonth(), localNow.getDate(), 0, 0, 0).toISOString();
  const endOfDay = new Date(localNow.getFullYear(), localNow.getMonth(), localNow.getDate(), 23, 59, 59).toISOString();
  const calId = encodeURIComponent(CALENDAR_ID);
  const data = await googleGet('www.googleapis.com',
    `/calendar/v3/calendars/${calId}/events?timeMin=${encodeURIComponent(startOfDay)}&timeMax=${encodeURIComponent(endOfDay)}&singleEvents=true&orderBy=startTime&maxResults=10`,
    token);
  return (data.items || []).map(e => ({
    title: e.summary,
    start: e.start?.dateTime || e.start?.date,
    end: e.end?.dateTime || e.end?.date,
  }));
}

// ─── Word of the Day ───────────────────────────────────────────────────────────────

// ─── Timezone helpers ────────────────────────────────────────────────────────
// Ben is in ET (UTC-4) until 2026-05-22, then BST (UTC+1) from 2026-05-23.

function getUserTimezone() {
  const now = new Date();
  const bstStart = new Date('2026-05-23T00:00:00Z');
  return now >= bstStart ? 'Europe/London' : 'America/New_York';
}

function localDate(date) {
  // Returns a Date adjusted to the user's local wall clock in the correct tz
  const tz = getUserTimezone();
  const d = date instanceof Date ? date : new Date(date);
  // Use Intl to get local parts
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).formatToParts(d);
  const get = (t) => parts.find(p => p.type === t)?.value;
  return new Date(`${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`);
}

// ─── Date Formatting ────────────────────────────────────────────────────────

function ordinal(n) {
  const s = ['th','st','nd','rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function fmtDate(date) {
  const d = localDate(date instanceof Date ? date : new Date(date));
  return `${ordinal(d.getDate())} ${d.toLocaleDateString('en-GB', { month: 'long' })} ${d.getFullYear()}`;
}

function fmtDateLong(date) {
  const tz = getUserTimezone();
  const d = date instanceof Date ? date : new Date(date);
  return d.toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: tz
  });
}

function fmtTime(dateStr) {
  const tz = getUserTimezone();
  return new Date(dateStr).toLocaleTimeString('en-GB', {
    hour: '2-digit', minute: '2-digit', timeZone: tz
  });
}

// Seeded daily random — same word all day, different each day
function dailyRandom(max) {
  const today = new Date();
  const seed = today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
  const x = Math.sin(seed) * 10000;
  return Math.floor((x - Math.floor(x)) * max);
}

async function getWordOfTheDay() {
  // English: use api.dictionaryapi.dev (free, no key)
  const englishWords = [
    'ephemeral','serendipity','melancholy','eloquent','resilience',
    'ineffable','luminous','tenacity','wanderlust','solace',
    'perspicacious','sanguine','ebullient','quixotic','laconic',
    'loquacious','pernicious','ameliorate','idiosyncratic','sagacious',
    'petrichor','sonder','hiraeth','vellichor','kenopsia',
    'propitious','stolid','magnanimous','recalcitrant','indefatigable',
    'equanimity','lassitude','cogitate','ruminate','mnemonic',
  ];
  const spanishWords = [
    { word: 'madrugada', meaning: 'the small hours of the morning (between midnight and dawn)' },
    { word: 'sobremesa', meaning: 'the time spent talking at the table after a meal' },
    { word: 'trasnochar', meaning: 'to stay up all night' },
    { word: 'anteayer', meaning: 'the day before yesterday' },
    { word: 'entrañable', meaning: 'deeply cherished, warm and dear to the heart' },
    { word: 'añoranza', meaning: 'nostalgia, longing for something past' },
    { word: 'chapuza', meaning: 'a botched job, a shoddy piece of work' },
    { word: 'tutear', meaning: 'to address someone informally using "tú"' },
    { word: 'friolero', meaning: 'a person who is very sensitive to cold' },
    { word: 'desvelado', meaning: 'unable to sleep, wide awake at night' },
    { word: 'mariposa', meaning: 'butterfly — also used affectionately' },
    { word: 'crepúsculo', meaning: 'twilight, dusk' },
    { word: 'amistad', meaning: 'friendship' },
    { word: 'embelesar', meaning: 'to captivate, to enchant' },
    { word: 'bochorno', meaning: 'sweltering heat; also embarrassment' },
    { word: 'zozobra', meaning: 'anxiety, worry, a sinking feeling' },
    { word: 'terruño', meaning: 'homeland, native soil' },
    { word: 'remanso', meaning: 'a quiet backwater; a place of peace' },
    { word: 'claroscuro', meaning: 'the contrast of light and dark' },
    { word: 'madeja', meaning: 'a skein of thread; a tangle' },
    { word: 'querencia', meaning: 'a place where one feels safe, a home' },
    { word: 'disparate', meaning: 'nonsense, something absurd' },
    { word: 'perezoso', meaning: 'lazy; also the word for sloth (the animal)' },
    { word: 'alborada', meaning: 'dawn, the break of day' },
    { word: 'duende', meaning: 'a mysterious quality of charm or spirit' },
    { word: 'trashumante', meaning: 'nomadic, wandering between pastures' },
    { word: 'sosiego', meaning: 'calm, tranquility, peace of mind' },
    { word: 'cariño', meaning: 'affection, tenderness, love' },
    { word: 'bullicio', meaning: 'noise and bustle, commotion' },
    { word: 'aguantar', meaning: 'to endure, to put up with something' },
    { word: 'descanso', meaning: 'rest, a break' },
    { word: 'encrucijada', meaning: 'a crossroads, a difficult decision point' },
    { word: 'fulgor', meaning: 'brilliance, radiance, a flash of light' },
    { word: 'melindre', meaning: 'excessive delicacy or fussiness' },
    { word: 'traspiés', meaning: 'a stumble, a slip' },
  ];

  const idx = dailyRandom(Math.min(englishWords.length, spanishWords.length));
  const spanishEntry = spanishWords[idx];
  const englishWord = englishWords[idx];

  // Fetch English definition from free dictionary API
  let englishDef = null;
  try {
    const def = await new Promise((resolve, reject) => {
      https.get(`https://api.dictionaryapi.dev/api/v2/entries/en/${englishWord}`, res => {
        let d = ''; res.on('data', c => d += c);
        res.on('end', () => {
          try {
            const json = JSON.parse(d);
            const meaning = json[0]?.meanings?.[0];
            resolve({
              word: englishWord,
              partOfSpeech: meaning?.partOfSpeech || '',
              definition: meaning?.definitions?.[0]?.definition || '',
              example: meaning?.definitions?.[0]?.example || '',
            });
          } catch { resolve(null); }
        });
      }).on('error', reject);
    });
    englishDef = def;
  } catch (e) {
    englishDef = { word: englishWord, partOfSpeech: '', definition: 'definition unavailable', example: '' };
  }

  return { english: englishDef, spanish: spanishEntry };
}

// ─── Google Fitness OAuth Token ─────────────────────────────────────────────

async function getFitnessToken() {
  const creds = JSON.parse(fs.readFileSync('/home/node/.openclaw/workspace/secrets/google-health-oauth.json', 'utf8'));
  const body = new URLSearchParams({
    client_id: creds.client_id, client_secret: creds.client_secret,
    refresh_token: creds.refresh_token, grant_type: 'refresh_token'
  }).toString();
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'oauth2.googleapis.com', path: '/token', method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) }
    }, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { const t = JSON.parse(d); t.access_token ? resolve(t.access_token) : reject(new Error(t.error)); }); });
    req.on('error', reject); req.write(body); req.end();
  });
}

function fitnessPost(path, payload, token) {
  return new Promise((resolve, reject) => {
    const b = JSON.stringify(payload);
    const req = https.request({
      hostname: 'www.googleapis.com', path, method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(b) }
    }, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(JSON.parse(d))); });
    req.on('error', reject); req.write(b); req.end();
  });
}

// ─── RingConn Sleep via Google Fitness API ───────────────────────────────────

async function getRingConnSleep() {
  try {
    const token = await getFitnessToken();
    const now = Date.now();
    const start = now - (24 * 3600 * 1000); // last 24 hours

    // Try RingConn source first, fall back to merged (which includes Garmin)
    const sources = [
      'raw:com.google.sleep.segment:com.gdjztech.ringconn:health_platform',
      'derived:com.google.sleep.segment:com.google.android.gms:merged',
    ];

    for (const dataSourceId of sources) {
      const data = await fitnessPost('/fitness/v1/users/me/dataset:aggregate', {
        aggregateBy: [{ dataSourceId }],
        startTimeMillis: start,
        endTimeMillis: now,
        bucketByTime: { durationMillis: 86400000 }
      }, token);

      const points = data.bucket?.flatMap(b => b.dataset?.flatMap(d => d.point || []) || []) || [];
      if (points.length === 0) continue;

      // Stage values: 1=Awake, 2=Sleep, 3=Out of bed, 4=Light, 5=Deep, 6=REM
      let totalMs = 0, deepMs = 0, remMs = 0, lightMs = 0;
      for (const p of points) {
        const stage = p.value?.[0]?.intVal;
        const dur = (parseInt(p.endTimeNanos) - parseInt(p.startTimeNanos)) / 1e6;
        if ([2,4,5,6].includes(stage)) totalMs += dur;
        if (stage === 5) deepMs += dur;
        if (stage === 6) remMs += dur;
        if (stage === 4) lightMs += dur;
      }

      const hours = v => Math.round((v / 3600000) * 10) / 10;
      const source = dataSourceId.includes('ringconn') ? 'RingConn' : 'Garmin (via Fit)';
      console.log(`Sleep source: ${source} — ${hours(totalMs)}h total`);

      return {
        source,
        hours: hours(totalMs),
        deep: hours(deepMs),
        rem: hours(remMs),
        light: hours(lightMs),
        score: null, // not available via Fitness API
        rhr: null,
        hrv: null,
      };
    }
    return null;
  } catch (e) {
    console.warn('RingConn/Fitness sleep fetch failed:', e.message);
    return null;
  }
}

// ─── Budget ──────────────────────────────────────────────────────────────────
// Reads actual vs budget data from finance_tracker.md Section 7
// (kept current by monzo-tracker.js which runs daily at 07:00).

const FINANCE_TRACKER = path.join(__dirname, '..', 'finance_tracker.md');

async function getBudgetData() {
  try {
    const content = fs.readFileSync(FINANCE_TRACKER, 'utf8');
    // Find Section 7 table
    const sec7Start = content.indexOf('\n## 7. Monthly Spending Log');
    const sec8Start = content.indexOf('\n## 8.', sec7Start);
    const section = sec7Start !== -1
      ? content.slice(sec7Start, sec8Start !== -1 ? sec8Start : undefined)
      : '';

    const rows = [];
    for (const line of section.split('\n')) {
      // Match data rows: | Category | Budget | Actual | Δ | Status |
      // Skip header, separator, and total row
      if (!line.startsWith('|') || line.includes('---') || line.includes('Category') || line.includes('**Total**')) continue;
      const cols = line.split('|').map(c => c.trim()).filter(c => c !== '');
      if (cols.length < 4) continue;
      const [category, budgetStr, actualStr, deltaStr] = cols;
      if (!category) continue;

      const budget  = budgetStr === '—' ? null : parseFloat(budgetStr.replace(/[^0-9.]/g, '')) || 0;
      const actual  = actualStr === '—' ? 0    : parseFloat(actualStr.replace(/[^0-9.]/g, '')) || 0;
      const remaining = budget !== null ? budget - actual : null;
      rows.push({ category, budget: budget ?? 0, spent: actual, remaining: remaining ?? 0, status: '' });
    }

    // Append a TOTAL row (budgeted categories only)
    const budgeted = rows.filter(r => r.budget > 0);
    if (budgeted.length > 0) {
      const totalBudget  = budgeted.reduce((s, r) => s + r.budget, 0);
      const totalSpent   = budgeted.reduce((s, r) => s + r.spent, 0);
      rows.push({ category: 'TOTAL', budget: totalBudget, spent: totalSpent, remaining: totalBudget - totalSpent, status: '' });
    }

    return rows;
  } catch (e) {
    console.warn('⚠️ Could not read budget data from finance_tracker.md:', e.message);
    return [];
  }
}

// ─── Build Report Text ───────────────────────────────────────────────────────

function buildReport(garmin, events, budget, weather, includeWeather = true, includeBudget = true, ringSleep = null, words = null, training = null, nutrition = null, todos = null) {
  const today = fmtDateLong(new Date());
  const lines = [];

  lines.push(`Good morning Ben! Here's your daily report for ${today}.`);
  lines.push('');

  // Weather
  if (includeWeather && weather) {
    const { london } = weather;
    if (london) {
      lines.push(`London weather: ${london.desc}. Temperature ${london.tempC} degrees Celsius, feels like ${london.feelsC} degrees. High of ${london.maxC}, low of ${london.minC}. Wind ${london.windKph} kilometers per hour from the ${london.windDir}. Humidity ${london.humidity} percent.`);
    }
    lines.push('');
  }

  // Word of the day
  if (words) {
    lines.push('Word of the day:');
    if (words.english) {
      const e = words.english;
      lines.push(`English: ${e.word}${e.partOfSpeech ? ', ' + e.partOfSpeech : ''}. ${e.definition}${e.example ? ' Example: ' + e.example : ''}`);
    }
    if (words.spanish) {
      const s = words.spanish;
      lines.push(`Spanish: ${s.word} — ${s.meaning}.`);
    }
    lines.push('');
  }

  // Calendar — today's events
  if (events.length > 0) {
    lines.push("Today's calendar:");
    for (const e of events) {
      const isAllDay = !e.start.includes('T');
      if (isAllDay) {
        lines.push(`  - ${e.title} (all day)`);
      } else {
        const startTime = fmtTime(e.start);
        const endTime = e.end && e.end.includes('T') ? ' until ' + fmtTime(e.end) : '';
        lines.push(`  - ${e.title} at ${startTime}${endTime}`);
      }
    }
  } else {
    lines.push('No events on the calendar today.');
  }

  lines.push('');

  // Todos
  if (todos && todos.length > 0) {
    lines.push("Your to-do list:");
    for (const t of todos) {
      lines.push(`  - ${t}`);
    }
    lines.push('');
  }

  // Health summary
  lines.push('Health summary:');

  // Sleep — prefer RingConn via Fitness API, fall back to Garmin
  const sleepData = ringSleep || garmin.sleep;
  const sleepSource = ringSleep ? ringSleep.source : 'Garmin';
  if (sleepData) {
    const s = sleepData;
    const scoreStr = s.score ? ` with a score of ${s.score}` : '';
    const rhrStr = s.rhr ? ` Resting heart rate ${s.rhr} beats per minute.` : '';
    const hrvStr = s.hrv ? ` HRV ${s.hrv}.` : '';
    lines.push(`Sleep (${sleepSource}): ${s.hours} hours last night${scoreStr}. Deep sleep ${s.deep} hours, REM ${s.rem} hours.${rhrStr}${hrvStr}`);
  } else {
    lines.push('Sleep: No data recorded.');
  }

  // Steps
  if (garmin.steps) {
    lines.push(`Steps: ${Number(garmin.steps.total).toLocaleString()} steps yesterday.`);
  }

  // Heart rate & battery
  if (garmin.hr) {
    lines.push(`Heart rate: ${garmin.hr.min_hr} to ${garmin.hr.max_hr} beats per minute yesterday.`);
  }
  if (garmin.battery) {
    lines.push(`Body battery: peaked at ${garmin.battery.max_bb}, dropped to ${garmin.battery.min_bb}.`);
  }
  if (garmin.stress) {
    lines.push(`Average stress level: ${garmin.stress.avg_stress} out of 100.`);
  }

  // VO2 max
  if (garmin.vo2) {
    lines.push(`VO2 Max: ${garmin.vo2.vo2_max_generic} — excellent fitness level.`);
  }

  // Last activity
  if (garmin.activity) {
    const a = garmin.activity;
    lines.push(`Last activity: ${a.type} on ${a.day} — ${a.km} kilometers in ${a.mins} minutes, average heart rate ${a.average_hr} beats per minute, ${a.calories} calories.`);
  }

  lines.push('');

  // Budget (excluded from voice note)
  if (includeBudget && budget.length > 0) {
    lines.push('Budget tracker for this month:');
    for (const b of budget) {
      lines.push(`  - ${b.category}: £${b.spent} spent of £${b.budget} budget — £${b.remaining} remaining ${b.status}`);
    }
    lines.push('');
  }

  // Training plan
  if (training) {
    lines.push('Training today:');
    lines.push(`  Phase: ${training.phase.name} — ${training.phase.detail}`);
    lines.push(`  Today's session: ${training.today.label}. ${training.today.detail}`);
    if (training.countdown.florenceWeeks) lines.push(`  Firenze Marathon in ${training.countdown.florenceWeeks} weeks.`);
    if (training.countdown.kenyaWeeks)    lines.push(`  Ultra X Kenya in ${training.countdown.kenyaWeeks} weeks.`);
    lines.push('');
  }

  // Nutrition plan
  if (nutrition) {
    lines.push('Nutrition for today:');
    lines.push(`  Focus: ${nutrition.macros.focus}`);
    lines.push(`  Breakfast: ${nutrition.meals.breakfast}`);
    lines.push(`  Lunch: ${nutrition.meals.lunch}`);
    lines.push(`  Dinner: ${nutrition.meals.dinner}`);
    if (nutrition.meals.preWorkout && nutrition.meals.preWorkout !== 'N/A — rest or yoga day') {
      lines.push(`  Pre-workout: ${nutrition.meals.preWorkout}`);
    }
    lines.push(`  Hydration: ${nutrition.hydration}`);
    lines.push('');
  }

  lines.push('Have a great day!');

  return lines.join('\n');
}

function buildEmailHtml(garmin, events, budget, weather, ringSleep = null, words = null, training = null, nutrition = null, todos = null) {
  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  const css = `
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f5f5f5; margin: 0; padding: 20px; }
    .wrapper { max-width: 620px; margin: auto; }
    .header { background: linear-gradient(135deg, #2d6a4f, #52b788); color: white; border-radius: 12px 12px 0 0; padding: 28px 32px; }
    .header h1 { margin: 0 0 4px; font-size: 24px; }
    .header p { margin: 0; opacity: 0.85; font-size: 14px; }
    .card { background: white; margin-top: 12px; border-radius: 12px; overflow: hidden; box-shadow: 0 1px 4px rgba(0,0,0,0.08); }
    .card-title { font-size: 13px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #6b7280; padding: 16px 20px 8px; border-bottom: 1px solid #f3f4f6; }
    .card-body { padding: 16px 20px; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    th { text-align: left; color: #9ca3af; font-weight: 600; font-size: 12px; padding: 6px 8px; border-bottom: 1px solid #f3f4f6; }
    td { padding: 8px 8px; border-bottom: 1px solid #f9fafb; color: #374151; vertical-align: middle; }
    tr:last-child td { border-bottom: none; }
    .stat-grid { display: grid; grid-template-columns: 1fr 1fr 1fr 1fr; gap: 10px; }
    .stat { background: #f9fafb; border-radius: 8px; padding: 12px 14px; }
    .stat-label { font-size: 11px; color: #9ca3af; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 4px; }
    .stat-value { font-size: 20px; font-weight: 700; color: #111827; }
    .stat-unit { font-size: 12px; color: #6b7280; margin-left: 2px; }
    .weather-row { display: flex; gap: 16px; }
    .weather-city { flex: 1; background: #f9fafb; border-radius: 8px; padding: 14px 16px; }
    .weather-city h3 { margin: 0 0 6px; font-size: 14px; color: #374151; }
    .weather-temp { font-size: 28px; font-weight: 700; color: #111827; margin: 4px 0; }
    .weather-desc { font-size: 13px; color: #6b7280; }
    .weather-detail { font-size: 12px; color: #9ca3af; margin-top: 6px; }
    .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
    .pill-green { background: #d1fae5; color: #065f46; }
    .pill-yellow { background: #fef3c7; color: #92400e; }
    .pill-red { background: #fee2e2; color: #991b1b; }
    .event-row { display: flex; align-items: center; gap: 12px; padding: 8px 0; border-bottom: 1px solid #f3f4f6; }
    .event-row:last-child { border-bottom: none; }
    .event-time { font-size: 12px; color: #6b7280; min-width: 70px; }
    .event-title { font-size: 14px; color: #111827; font-weight: 500; }
    .footer { text-align: center; font-size: 12px; color: #9ca3af; padding: 20px; }
    .progress-bar { height: 6px; background: #f3f4f6; border-radius: 3px; overflow: hidden; margin-top: 4px; }
    .progress-fill { height: 100%; border-radius: 3px; }
  `;

  // Weather section
  function weatherCard(w, city, flag) {
    if (!w) return `<div class="weather-city"><h3>${flag} ${city}</h3><p style="color:#9ca3af">No data</p></div>`;
    return `
      <div class="weather-city">
        <h3>${flag} ${city}</h3>
        <div class="weather-temp">${w.tempC}°C</div>
        <div class="weather-desc">${w.desc}</div>
        <div class="weather-detail">Feels like ${w.feelsC}°C &nbsp;·&nbsp; High ${w.maxC}° Low ${w.minC}°</div>
        <div class="weather-detail">💨 ${w.windKph} km/h ${w.windDir} &nbsp;·&nbsp; 💧 ${w.humidity}%</div>
      </div>`;
  }

  const weatherSection = `
    <div class="card">
      <div class="card-title">🌤 Weather</div>
      <div class="card-body">
        <div class="weather-row">
          ${weatherCard(weather.london, 'London', '🇬🇧')}
        </div>
      </div>
    </div>`;

  // Calendar section
  const calRows = events.length === 0
    ? `<p style="color:#9ca3af;font-size:14px;margin:0">No events today.</p>`
    : events.map(e => {
        const isAllDay = !e.start.includes('T');
        const timeStr = isAllDay ? 'All day' : fmtTime(e.start)
          + (e.end && e.end.includes('T') ? ' – ' + fmtTime(e.end) : '');
        return `<div class="event-row"><span class="event-time">${timeStr}</span><span class="event-title">${e.title}</span></div>`;
      }).join('');

  const calSection = `
    <div class="card">
      <div class="card-title">📅 Today's Calendar</div>
      <div class="card-body">${calRows}</div>
    </div>`;

  // Health stats grid
  const s = ringSleep || garmin.sleep;
  const sleepSource = ringSleep ? ringSleep.source : 'Garmin';
  const a = garmin.activity;
  const healthStats = [
    s ? { label: `Sleep (${sleepSource})`, value: s.hours, unit: 'hrs', sub: `${s.score ? 'Score ' + s.score + ' · ' : ''}Deep ${s.deep}h REM ${s.rem}h` } : null,
    s && s.rhr ? { label: 'Resting HR / HRV', value: s.rhr, unit: 'bpm', sub: `HRV ${s.hrv || 'N/A'}` } : null,
    garmin.steps ? { label: 'Steps', value: Number(garmin.steps.total).toLocaleString(), unit: '', sub: 'yesterday' } : null,
    garmin.hr ? { label: 'Heart Rate', value: `${garmin.hr.min_hr}–${garmin.hr.max_hr}`, unit: 'bpm', sub: 'yesterday range' } : null,
    garmin.battery ? { label: 'Body Battery', value: `${garmin.battery.min_bb}–${garmin.battery.max_bb}`, unit: '', sub: 'low – peak' } : null,
    garmin.stress ? { label: 'Stress', value: garmin.stress.avg_stress, unit: '/100', sub: 'daily avg' } : null,
    garmin.vo2 ? { label: 'VO2 Max', value: garmin.vo2.vo2_max_generic, unit: '', sub: 'excellent' } : null,
  ].filter(Boolean);

  // Build rows of 4 stats each using a table (CSS grid not reliable in email clients)
  const statCells = healthStats.map(st => `
    <td width="25%" style="padding:8px;vertical-align:top">
      <div style="background:#f9fafb;border-radius:8px;padding:12px 10px;">
        <div style="font-size:10px;color:#9ca3af;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:4px">${st.label}</div>
        <div style="font-size:18px;font-weight:700;color:#111827">${st.value}<span style="font-size:11px;color:#6b7280;margin-left:2px">${st.unit}</span></div>
        <div style="font-size:11px;color:#9ca3af;margin-top:2px">${st.sub}</div>
      </div>
    </td>`);

  // Chunk into rows of 4
  const rows = [];
  for (let i = 0; i < statCells.length; i += 4) {
    const chunk = statCells.slice(i, i + 4);
    // Pad to 4 cells
    while (chunk.length < 4) chunk.push('<td width="25%"></td>');
    rows.push(`<tr>${chunk.join('')}</tr>`);
  }
  const statsHtml = `<table width="100%" cellpadding="0" cellspacing="0" border="0">${rows.join('')}</table>`;

  const activityHtml = a ? `
    <div style="margin-top:16px;background:#f0fdf4;border-radius:8px;padding:14px 16px">
      <div style="font-size:11px;color:#6b7280;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:6px">Last Activity · ${a.day}</div>
      <div style="font-size:15px;font-weight:600;color:#111827;text-transform:capitalize">${a.type.replace(/_/g,' ')}</div>
      <div style="display:flex;gap:20px;margin-top:8px;font-size:13px;color:#374151">
        <span>📍 ${a.km} km</span>
        <span>⏱ ${a.mins} min</span>
        <span>❤️ ${a.average_hr} bpm avg</span>
        <span>🔥 ${a.calories} kcal</span>
      </div>
    </div>` : '';

  const healthSection = `
    <div class="card">
      <div class="card-title">💚 Health Summary</div>
      <div class="card-body">
        <div class="stat-grid">${statsHtml}</div>
        ${activityHtml}
      </div>
    </div>`;

  // Budget section
  const budgetRows = budget.map(b => {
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
          <div style="font-size:13px">£${b.remaining.toFixed(2)}</div>
          ${!isTotal ? `<div class="progress-bar"><div class="progress-fill" style="width:${pct}%;background:${barColor}"></div></div>` : ''}
        </td>
        <td><span class="pill ${pillClass}">${pct}%</span></td>
      </tr>`;
  }).join('');

  const budgetSection = budget.length > 0 ? `
    <div class="card">
      <div class="card-title">💰 Budget Tracker — This Month</div>
      <div class="card-body" style="padding:0">
        <table>
          <thead><tr><th>Category</th><th>Spent</th><th>Budget</th><th>Remaining</th><th>Used</th></tr></thead>
          <tbody>${budgetRows}</tbody>
        </table>
      </div>
    </div>` : '';

  const wordsSection = words ? `
  <div class="card">
    <div class="card-title">📚 Word of the Day</div>
    <div class="card-body">
      <table width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr>
          <td width="50%" style="padding:8px;vertical-align:top">
            <div style="background:#f9fafb;border-radius:8px;padding:14px 16px">
              <div style="font-size:10px;color:#9ca3af;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:6px">🇬🇧 English</div>
              <div style="font-size:20px;font-weight:700;color:#111827">${words.english?.word || ''}</div>
              <div style="font-size:12px;color:#6b7280;font-style:italic;margin:2px 0 6px">${words.english?.partOfSpeech || ''}</div>
              <div style="font-size:13px;color:#374151">${words.english?.definition || ''}</div>
              ${words.english?.example ? `<div style="font-size:12px;color:#9ca3af;margin-top:6px;font-style:italic">"${words.english.example}"</div>` : ''}
            </div>
          </td>
          <td width="50%" style="padding:8px;vertical-align:top">
            <div style="background:#f9fafb;border-radius:8px;padding:14px 16px">
              <div style="font-size:10px;color:#9ca3af;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:6px">🇪🇸 Spanish</div>
              <div style="font-size:20px;font-weight:700;color:#111827">${words.spanish?.word || ''}</div>
              <div style="font-size:13px;color:#374151;margin-top:6px">${words.spanish?.meaning || ''}</div>
            </div>
          </td>
        </tr>
      </table>
    </div>
  </div>` : '';

  const todosSection = (todos && todos.length > 0) ? `
  <div class="card">
    <div class="card-title">✅ To-Do List</div>
    <div class="card-body">
      ${todos.map(t => `<div style="padding:7px 0;border-bottom:1px solid #f3f4f6;font-size:14px;color:#374151">☐ ${t}</div>`).join('')}
    </div>
  </div>` : '';

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Daily Report</title>
<style>${css}</style></head>
<body>
<div class="wrapper">
  <div class="header">
    <h1>🌿 Good morning, Ben!</h1>
    <p>${today}</p>
  </div>
  ${weatherSection}
  ${wordsSection}
  ${calSection}
  ${todosSection}
  ${healthSection}
  ${budgetSection}
  ${training ? `
  <div class="card">
    <div class="card-title">🏃 Training Today</div>
    <div class="card-body">
      <div style="background:#f0fdf4;border-radius:8px;padding:14px 16px;margin-bottom:12px">
        <div style="font-size:11px;color:#6b7280;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:4px">Phase · ${training.phase.race}</div>
        <div style="font-size:16px;font-weight:700;color:#111827">${training.phase.name}</div>
        <div style="font-size:13px;color:#374151;margin-top:4px">${training.phase.detail}</div>
      </div>
      <div style="background:#ecfdf5;border-radius:8px;padding:14px 16px;margin-bottom:12px">
        <div style="font-size:11px;color:#6b7280;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:4px">Today · ${training.today.dayName}</div>
        <div style="font-size:16px;font-weight:700;color:#065f46">${training.today.label}</div>
        <div style="font-size:13px;color:#374151;margin-top:4px">${training.today.detail}</div>
      </div>
      <table width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:13px">
        ${training.week.map(d => `
        <tr style="${d.isToday ? 'background:#f0fdf4;font-weight:600' : ''}">
          <td style="padding:6px 8px;color:#6b7280;width:90px">${d.dayName}</td>
          <td style="padding:6px 8px;color:#9ca3af;width:60px">${d.date}</td>
          <td style="padding:6px 8px;color:#111827">${d.label}</td>
        </tr>`).join('')}
      </table>
      ${(training.countdown.florenceWeeks || training.countdown.kenyaWeeks) ? `
      <div style="margin-top:12px;display:flex;gap:10px">
        ${training.countdown.florenceWeeks ? `<div style="background:#fef3c7;border-radius:8px;padding:10px 14px;flex:1;text-align:center"><div style="font-size:20px;font-weight:700;color:#92400e">${training.countdown.florenceWeeks}</div><div style="font-size:11px;color:#b45309">weeks to Firenze</div></div>` : ''}
        ${training.countdown.kenyaWeeks ? `<div style="background:#dbeafe;border-radius:8px;padding:10px 14px;flex:1;text-align:center"><div style="font-size:20px;font-weight:700;color:#1e40af">${training.countdown.kenyaWeeks}</div><div style="font-size:11px;color:#3b82f6">weeks to Ultra X Kenya</div></div>` : ''}
      </div>` : ''}
    </div>
  </div>` : ''}

  ${nutrition ? `
  <div class="card">
    <div class="card-title">🥗 Nutrition Today</div>
    <div class="card-body">
      <div style="background:#f9fafb;border-radius:8px;padding:12px 14px;margin-bottom:12px;font-size:13px;color:#374151">
        <strong>Focus:</strong> ${nutrition.macros.focus}
      </div>
      <table width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr><td style="padding:6px 8px;color:#9ca3af;font-size:12px;width:110px">🌅 Breakfast</td><td style="padding:6px 8px;font-size:13px;color:#111827">${nutrition.meals.breakfast}</td></tr>
        <tr style="background:#f9fafb"><td style="padding:6px 8px;color:#9ca3af;font-size:12px">🥙 Lunch</td><td style="padding:6px 8px;font-size:13px;color:#111827">${nutrition.meals.lunch}</td></tr>
        <tr><td style="padding:6px 8px;color:#9ca3af;font-size:12px">🍽 Dinner</td><td style="padding:6px 8px;font-size:13px;color:#111827">${nutrition.meals.dinner}</td></tr>
        ${nutrition.meals.preWorkout && nutrition.meals.preWorkout !== 'N/A — rest or yoga day' ? `<tr style="background:#f9fafb"><td style="padding:6px 8px;color:#9ca3af;font-size:12px">⚡ Pre-WO</td><td style="padding:6px 8px;font-size:13px;color:#111827">${nutrition.meals.preWorkout}</td></tr>` : ''}
        ${nutrition.meals.postWorkout && nutrition.meals.postWorkout !== 'N/A' ? `<tr><td style="padding:6px 8px;color:#9ca3af;font-size:12px">💪 Post-WO</td><td style="padding:6px 8px;font-size:13px;color:#111827">${nutrition.meals.postWorkout}</td></tr>` : ''}
        <tr style="background:#f9fafb"><td style="padding:6px 8px;color:#9ca3af;font-size:12px">💧 Hydration</td><td style="padding:6px 8px;font-size:13px;color:#111827">${nutrition.hydration}</td></tr>
      </table>
      <div style="margin-top:10px;background:#eff6ff;border-radius:6px;padding:10px 12px;font-size:12px;color:#1e40af">
        🏁 Race fuelling: ${nutrition.raceFuelling}
      </div>
    </div>
  </div>` : ''}

  <div class="footer">Sent by Ava · OpenClaw</div>
</div>
</body></html>`;
}

// ─── Send WhatsApp Voice Note ─────────────────────────────────────────────────

async function sendVoiceNote(text) {
  fs.mkdirSync(TMP_DIR, { recursive: true });

  // Generate WAV via Kokoro
  const sessionHash = 'ava_' + crypto.randomBytes(6).toString('hex');
  const textJson = JSON.stringify(text);

  const joinBody = JSON.stringify({ data: [KOKORO_VOICE, text, 'wav', 1], fn_index: 3, trigger_id: 27, session_hash: sessionHash });
  const joinResp = await new Promise((resolve, reject) => {
    const req = http.request({ hostname: new URL(KOKORO_URL).hostname, port: new URL(KOKORO_URL).port || 7860,
      path: '/gradio_api/queue/join', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(joinBody) }
    }, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(JSON.parse(d))); });
    req.on('error', reject); req.write(joinBody); req.end();
  });

  const mediaUrl = await new Promise((resolve, reject) => {
    const req = http.request({ hostname: new URL(KOKORO_URL).hostname, port: new URL(KOKORO_URL).port || 7860,
      path: `/gradio_api/queue/data?session_hash=${sessionHash}`, method: 'GET',
      headers: { Accept: 'text/event-stream' }
    }, res => {
      let buffer = '';
      res.on('data', chunk => {
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          try {
            const d = JSON.parse(line.slice(5).trim());
            if (d.msg === 'process_completed') resolve(d.output.data[0].url);
            if (d.msg === 'error') reject(new Error('Kokoro error'));
          } catch {}
        }
      });
    });
    req.on('error', reject); req.end();
    setTimeout(() => reject(new Error('TTS timeout')), 60000);
  });

  // Download WAV
  const ts = Date.now();
  const wavPath = `${TMP_DIR}/report_${ts}.wav`;
  await new Promise((resolve, reject) => {
    const file = fs.createWriteStream(wavPath);
    http.get(mediaUrl, res => { res.pipe(file); file.on('finish', resolve); }).on('error', reject);
  });

  // Convert to Opus
  const opusPath = `${TMP_DIR}/report_${ts}.opus`;
  execSync(`node ${WAV_TO_OPUS} ${wavPath} ${opusPath}`);

  // Send via gateway
  const WebSocket = require('/app/node_modules/ws');
  await new Promise((resolve, reject) => {
    const ws = new WebSocket('ws://127.0.0.1:18789', { headers: { Origin: 'http://127.0.0.1:18789' } });
    let rc = 0;
    const pending = new Map();
    function req(m, p) {
      const id = 'r' + (++rc);
      return new Promise((res, rej) => {
        pending.set(id, { res, rej });
        ws.send(JSON.stringify({ type: 'req', id, method: m, params: p }));
      });
    }
    ws.on('error', reject);
    ws.on('message', async raw => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'event' && msg.event === 'connect.challenge') {
        ws.send(JSON.stringify({ type: 'req', id: 'c1', method: 'connect', params: {
          minProtocol: 3, maxProtocol: 3,
          client: { id: 'openclaw-control-ui', version: '2026.4.10', platform: 'linux', mode: 'webchat' },
          role: 'operator', scopes: ['operator.read', 'operator.write', 'operator.admin'],
          caps: [], commands: [], permissions: {}, auth: { token: GW_TOKEN }, locale: 'en-US', userAgent: 'ava-report/1.0',
        }}));
        return;
      }
      if (msg.type === 'res' && msg.id === 'c1') {
        if (!msg.ok) { ws.close(); reject(new Error('Connect failed')); return; }
        try {
          await req('send', { channel: 'whatsapp', to: WHATSAPP_TO, mediaUrl: 'file://' + opusPath, idempotencyKey: crypto.randomUUID() });
          resolve();
        } catch (e) { reject(e); } finally { ws.close(); }
        return;
      }
      if (msg.type === 'res') {
        const p = pending.get(msg.id);
        if (p) { pending.delete(msg.id); msg.ok !== false ? p.res(msg.payload) : p.rej(new Error(JSON.stringify(msg.error))); }
      }
    });
    setTimeout(() => { ws.close(); reject(new Error('Gateway timeout')); }, 20000);
  });

  console.log('✅ Voice note sent');
}

// ─── Send Email ───────────────────────────────────────────────────────────────

function sendEmail(subject, text, html) {
  return new Promise((resolve, reject) => {
    const email = [
      `From: Ava <${GMAIL_FROM}>`, `To: ${EMAIL_TO}`, `Subject: ${subject}`,
      `Date: ${new Date().toUTCString()}`, `MIME-Version: 1.0`,
      `Content-Type: multipart/alternative; boundary="boundary_daily"`, ``,
      `--boundary_daily`, `Content-Type: text/plain; charset=utf-8`, ``, text, ``,
      `--boundary_daily`, `Content-Type: text/html; charset=utf-8`, ``, html, ``,
      `--boundary_daily--`,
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
  console.log('🌿 Generating daily report...');

  const today = localDate(new Date()); // user's local date (ET or BST)

  const [garmin, events, londonWeather, ringSleep, words] = await Promise.all([
    Promise.resolve(getGarminData()),
    getCalendarEvents(),
    getWeather('London').catch(e => { console.warn('London weather failed:', e.message); return null; }),
    getRingConnSleep(),
    getWordOfTheDay().catch(e => { console.warn('Word of the day failed:', e.message); return null; }),
  ]);

  const weather = { london: londonWeather };
  const todoRaw = fs.existsSync('/home/node/.openclaw/obsidianvault/Ben\'sNotes/todo.md')
    ? fs.readFileSync('/home/node/.openclaw/obsidianvault/Ben\'sNotes/todo.md', 'utf8')
    : '';
  const todos = todoRaw.split('\n')
    .filter(l => l.trim().startsWith('- [ ]'))
    .map(l => l.replace(/^- \[ \]\s*/, '').trim())
    .filter(Boolean);
  const sleepSource = ringSleep ? ringSleep.source : 'Garmin';
  console.log(`💤 Sleep source: ${sleepSource}`);
  if (words) console.log(`📚 Words: EN=${words.english?.word} ES=${words.spanish?.word}`);

  // Training + Nutrition plans
  const training  = getTrainingPlan(today);
  const nutrition = getNutritionPlan(today);
  console.log(`🏃 Training phase: ${training.phase.name} — today: ${training.today.label}`);

  const budget = []; // Budget tracking is in the weekly report, not daily

  // Voice note: weather + calendar + health + training + nutrition (no budget)
  const voiceText = buildReport(garmin, events, budget, weather, true, false, ringSleep, words, training, nutrition, todos);

  // Email: daily report (no budget — that's in the weekly report)
  const fullText = buildReport(garmin, events, budget, weather, true, false, ringSleep, words, training, nutrition, todos);
  const reportHtml = buildEmailHtml(garmin, events, budget, weather, ringSleep, words, training, nutrition, todos);
  const todayStr = fmtDate(today);

  console.log('📊 Report generated:\n' + fullText);

  // Send voice note (no budget)
  // TTS disabled — re-enable when Kokoro server has enough memory
  const TTS_ENABLED = false;
  if (TTS_ENABLED) {
    console.log('🎙️ Sending voice note...');
    try {
      await sendVoiceNote(voiceText);
    } catch (e) {
      console.error('Voice note failed:', e.message);
    }
  } else {
    console.log('🎙️ TTS disabled — skipping voice note');
  }

  // Send email (full report with budget)
  console.log('📧 Sending email...');
  try {
    await sendEmail(`🌿 Daily Report — ${todayStr}`, fullText, reportHtml);
    console.log('✅ Email sent');
  } catch (e) {
    console.error('Email failed:', e.message);
  }

  console.log('✅ Daily report complete!');
}

main().catch(err => { console.error('Fatal:', err.message); process.exit(1); });