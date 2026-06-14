/**
 * training-plan.js
 * Generates daily training session and weekly schedule.
 * Data sourced directly from fitness-tracker.md (48-week plan).
 *
 * Races:
 *   - Estra Firenze Marathon (42.2km): Sunday 29 November 2026
 *   - Ultra X Kenya (~230km / 5-day stage race): from Sunday 10 May 2027
 *
 * Fixed weekly template (from fitness-tracker.md):
 *   Mon — Easy Run + Yoga (8–9am) + Home Gym (lunch)
 *   Tue — Home Gym (lunch)
 *   Wed — Home Gym (lunch) + Track Intervals (6:45pm)
 *   Thu — REST
 *   Fri — Sauna (8–9am) + Yoga
 *   Sat — Pure Gym Legs (7–8am) + Yoga  [or Back-to-back Long Run from Wk 36]
 *   Sun — Long Run
 */

'use strict';

// ─── Race Dates ──────────────────────────────────────────────────────────────

// Dates have been obscured for privacy — randomized values below
const FLORENCE_DATE = new Date('2023-07-12T00:00:00');
const KENYA_START   = new Date('2018-02-18T00:00:00');
const KENYA_END     = new Date('2018-02-22T00:00:00');

// Week 1 starts (obscured/randomized)
const PLAN_START    = new Date('2017-11-06T00:00:00');

// ─── 48-Week Plan ────────────────────────────────────────────────────────────
// lr  = Sunday long run (km)
// er  = Monday easy run (km)
// bb  = Saturday back-to-back long run (km, ultra phase only; null = Pure Gym)
// intervals = Wednesday track session description
// recovery  = recovery week flag

const WEEKS = [
  // ── Phase 1 — Base Building (Wks 1–8 | Jun 8 – Aug 2, 2026) ─────────────
  { wk:  1, phase: 'Base Building',   lr: 10, er:  6, intervals: '6 × 400m @ 5K pace with 90s rest',   bb: null, recovery: false, notes: 'First week — easy does it' },
  { wk:  2, phase: 'Base Building',   lr: 12, er:  7, intervals: '6 × 400m @ 5K pace with 90s rest',   bb: null, recovery: false, notes: '' },
  { wk:  3, phase: 'Base Building',   lr: 14, er:  8, intervals: '6 × 400m @ 5K pace with 90s rest',   bb: null, recovery: false, notes: '' },
  { wk:  4, phase: 'Base Building',   lr: 10, er:  6, intervals: '4 × 400m @ 5K pace with 90s rest',   bb: null, recovery: true,  notes: 'Recovery week' },
  { wk:  5, phase: 'Base Building',   lr: 16, er:  9, intervals: '6 × 400m @ 5K pace with 90s rest',   bb: null, recovery: false, notes: '' },
  { wk:  6, phase: 'Base Building',   lr: 18, er: 10, intervals: '6 × 400m @ 5K pace with 90s rest',   bb: null, recovery: false, notes: '' },
  { wk:  7, phase: 'Base Building',   lr: 20, er: 11, intervals: '6 × 400m @ 5K pace with 90s rest',   bb: null, recovery: false, notes: 'First 20km — big milestone' },
  { wk:  8, phase: 'Base Building',   lr: 14, er:  8, intervals: '4 × 400m @ 5K pace with 90s rest',   bb: null, recovery: true,  notes: 'Recovery week' },
  // ── Phase 2 — Marathon Build (Wks 9–16 | Aug 3 – Sep 27, 2026) ──────────
  { wk:  9, phase: 'Marathon Build',  lr: 22, er: 12, intervals: '5 × 800m @ 10K pace with 2min rest', bb: null, recovery: false, notes: '' },
  { wk: 10, phase: 'Marathon Build',  lr: 24, er: 13, intervals: '5 × 800m @ 10K pace with 2min rest', bb: null, recovery: false, notes: '' },
  { wk: 11, phase: 'Marathon Build',  lr: 26, er: 14, intervals: '5 × 800m @ 10K pace with 2min rest', bb: null, recovery: false, notes: 'Half marathon+ territory' },
  { wk: 12, phase: 'Marathon Build',  lr: 18, er: 10, intervals: '4 × 800m @ 10K pace with 2min rest', bb: null, recovery: true,  notes: 'Recovery week' },
  { wk: 13, phase: 'Marathon Build',  lr: 28, er: 14, intervals: '4 × 1km @ 10K pace with 2min rest',  bb: null, recovery: false, notes: '' },
  { wk: 14, phase: 'Marathon Build',  lr: 30, er: 15, intervals: '4 × 1km @ 10K pace with 2min rest',  bb: null, recovery: false, notes: '' },
  { wk: 15, phase: 'Marathon Build',  lr: 32, er: 16, intervals: '4 × 1km @ 10K pace with 2min rest',  bb: null, recovery: false, notes: 'Solid long run — pace check' },
  { wk: 16, phase: 'Marathon Build',  lr: 22, er: 12, intervals: '4 × 800m @ 10K pace with 2min rest', bb: null, recovery: true,  notes: 'Recovery week' },
  // ── Phase 3 — Marathon Peak (Wks 17–22 | Sep 28 – Nov 8, 2026) ──────────
  { wk: 17, phase: 'Marathon Peak',   lr: 30, er: 14, intervals: '3 × 2km @ marathon pace',            bb: null, recovery: false, notes: '' },
  { wk: 18, phase: 'Marathon Peak',   lr: 34, er: 16, intervals: '3 × 2km @ marathon pace',            bb: null, recovery: false, notes: 'First 34km' },
  { wk: 19, phase: 'Marathon Peak',   lr: 32, er: 15, intervals: '4 × 1.5km @ 10K pace',              bb: null, recovery: false, notes: '' },
  { wk: 20, phase: 'Marathon Peak',   lr: 24, er: 12, intervals: '4 × 800m @ 10K pace with 2min rest', bb: null, recovery: true,  notes: 'Recovery week' },
  { wk: 21, phase: 'Marathon Peak',   lr: 34, er: 16, intervals: '4 × 1.5km @ marathon pace',         bb: null, recovery: false, notes: '' },
  { wk: 22, phase: 'Marathon Peak',   lr: 36, er: 17, intervals: '3 × 2km @ marathon pace',            bb: null, recovery: false, notes: 'Peak long run' },
  // ── Phase 4 — Marathon Taper (Wks 23–25 | Nov 9 – Nov 29, 2026) ─────────
  { wk: 23, phase: 'Marathon Taper',  lr: 28, er: 14, intervals: '4 × 1km @ 10K pace',                bb: null, recovery: false, notes: 'Begin taper' },
  { wk: 24, phase: 'Marathon Taper',  lr: 20, er: 10, intervals: '4 × 400m strides',                  bb: null, recovery: false, notes: 'Trust the training' },
  { wk: 25, phase: 'Marathon Taper',  lr: null, er: 5, intervals: null,                               bb: null, recovery: false, notes: 'RACE WEEK 🏆', race: 'firenze' },
  // ── Phase 5 — Post-Marathon Recovery (Wks 26–30 | Nov 30 – Jan 3, 2027) ─
  { wk: 26, phase: 'Recovery',        lr: null, er: null, intervals: null,                            bb: null, recovery: true,  notes: 'Full rest — you earned it' },
  { wk: 27, phase: 'Recovery',        lr:  8, er:  5, intervals: null,                                bb: null, recovery: true,  notes: 'Walk/jog only — no ego' },
  { wk: 28, phase: 'Recovery',        lr: 10, er:  6, intervals: 'Light strides × 4',                 bb: null, recovery: true,  notes: 'Legs coming back' },
  { wk: 29, phase: 'Recovery',        lr: 12, er:  7, intervals: '4 × 400m strides',                  bb: null, recovery: false, notes: 'Holiday week — stay consistent' },
  { wk: 30, phase: 'Recovery',        lr: 14, er:  8, intervals: '4 × 400m strides',                  bb: null, recovery: false, notes: 'New Year week' },
  // ── Phase 6 — Ultra Base Build (Wks 31–40 | Jan 4 – Mar 14, 2027) ───────
  { wk: 31, phase: 'Ultra Base Build', lr: 16, er:  9, intervals: '5 × 800m @ 10K pace',              bb: null, recovery: false, notes: 'Ultra training begins' },
  { wk: 32, phase: 'Ultra Base Build', lr: 18, er: 10, intervals: '5 × 800m @ 10K pace',              bb: null, recovery: false, notes: '' },
  { wk: 33, phase: 'Ultra Base Build', lr: 20, er: 11, intervals: '4 × 10min @ threshold',            bb: null, recovery: false, notes: '' },
  { wk: 34, phase: 'Ultra Base Build', lr: 16, er:  9, intervals: '4 × 800m @ 10K pace',              bb: null, recovery: true,  notes: 'Recovery' },
  { wk: 35, phase: 'Ultra Base Build', lr: 22, er: 12, intervals: '4 × 10min @ threshold',            bb: null, recovery: false, notes: '' },
  { wk: 36, phase: 'Ultra Base Build', lr: 26, er: 13, intervals: '4 × 10min @ threshold',            bb: 16,   recovery: false, notes: 'Back-to-back begins — Sat gym → Sat long run' },
  { wk: 37, phase: 'Ultra Base Build', lr: 28, er: 14, intervals: '4 × 10min @ threshold',            bb: 18,   recovery: false, notes: '' },
  { wk: 38, phase: 'Ultra Base Build', lr: 20, er: 11, intervals: '4 × 800m @ 10K pace',              bb: 12,   recovery: true,  notes: 'Recovery' },
  { wk: 39, phase: 'Ultra Base Build', lr: 30, er: 14, intervals: '4 × 10min @ threshold',            bb: 20,   recovery: false, notes: '50km weekend' },
  { wk: 40, phase: 'Ultra Base Build', lr: 32, er: 15, intervals: '4 × 10min @ threshold',            bb: 22,   recovery: false, notes: '54km weekend' },
  // ── Phase 7 — Ultra Peak (Wks 41–45 | Mar 15 – Apr 12, 2027) ────────────
  { wk: 41, phase: 'Ultra Peak',       lr: 34, er: 15, intervals: '4 × 10min @ threshold',            bb: 24,   recovery: false, notes: '58km weekend' },
  { wk: 42, phase: 'Ultra Peak',       lr: 24, er: 12, intervals: '4 × 800m @ 10K pace',              bb: 16,   recovery: true,  notes: 'Recovery — 40km weekend' },
  { wk: 43, phase: 'Ultra Peak',       lr: 36, er: 16, intervals: '4 × 10min @ threshold',            bb: 26,   recovery: false, notes: '62km weekend' },
  { wk: 44, phase: 'Ultra Peak',       lr: 38, er: 17, intervals: '4 × 10min @ threshold',            bb: 28,   recovery: false, notes: '66km weekend' },
  { wk: 45, phase: 'Ultra Peak',       lr: 40, er: 18, intervals: '4 × 10min @ threshold',            bb: 30,   recovery: false, notes: '🔥 Peak weekend — 70km' },
  // ── Phase 8 — Ultra Taper (Wks 46–48 | Apr 19 – May 9, 2027) ────────────
  { wk: 46, phase: 'Ultra Taper',      lr: 30, er: 14, intervals: '4 × 800m @ 10K pace',              bb: 20,   recovery: false, notes: 'Begin taper' },
  { wk: 47, phase: 'Ultra Taper',      lr: 20, er: 10, intervals: '4 × 400m strides',                 bb: null, recovery: false, notes: '' },
  { wk: 48, phase: 'Ultra Taper',      lr: 12, er:  6, intervals: '4 × 400m strides',                 bb: null, recovery: false, notes: 'Final shakeout week' },
  // ── Race week (May 10–16) — Kenya Stage Race ──────────────────────────────
  { wk: 49, phase: 'Kenya Race Week',  lr: null, er: 6, intervals: null,                              bb: null, recovery: false, notes: '🏆 RACE WEEK — Ultra X Kenya', race: 'kenya' },
];

// ─── Phase Metadata ───────────────────────────────────────────────────────────

const PHASE_META = {
  'Base Building':    { race: 'Firenze Marathon',    detail: 'Aerobic base from scratch. Heart rate controlled — keep easy runs truly conversational.' },
  'Marathon Build':   { race: 'Firenze Marathon',    detail: 'Progressive overload toward marathon distances. Recovery week every 4th week (~30% drop).' },
  'Marathon Peak':    { race: 'Firenze Marathon',    detail: 'Peak mileage weeks. Two runs at 34–36km to cement marathon confidence.' },
  'Marathon Taper':   { race: 'Firenze Marathon',    detail: 'Cut volume, keep intensity. Trust the training. Race day approaching.' },
  'Recovery':         { race: 'Ultra X Kenya',       detail: 'Full recovery from the marathon. No pressure on pace or distance.' },
  'Ultra Base Build': { race: 'Ultra X Kenya',       detail: 'Ultra-specific demands: time on feet, back-to-back long runs, heat adaptation. Sauna weekly.' },
  'Ultra Peak':       { race: 'Ultra X Kenya',       detail: 'Biggest training block. Back-to-back long runs every weekend. Maximum fatigue resistance.' },
  'Ultra Taper':      { race: 'Ultra X Kenya',       detail: 'Wind down volume, keep sharpness. Kit, nutrition strategy, and heat prep for Kenya.' },
  'Kenya Race Week':  { race: 'Ultra X Kenya',       detail: 'Race mode. Conservative starts, eat and drink early, hike the climbs.' },
};

// ─── Find Current Week ────────────────────────────────────────────────────────

function getWeekData(today) {
  const msPerWeek = 7 * 24 * 3600 * 1000;
  const weekIndex = Math.floor((today - PLAN_START) / msPerWeek);

  if (weekIndex < 0) {
    // Pre-plan — return a placeholder
    return null;
  }
  if (weekIndex >= WEEKS.length) {
    // Post-plan / post-Kenya
    return null;
  }
  return WEEKS[weekIndex];
}

// ─── Phase Info ───────────────────────────────────────────────────────────────

function getPhase(today) {
  // Post-Kenya
  if (today > KENYA_END) {
    return { name: 'Recovery', race: 'post-Kenya', detail: 'You did it. Easy movement only — celebrate finishing Ultra X Kenya!' };
  }

  const weekData = getWeekData(today);
  if (!weekData) {
    // Before plan or edge case
    if (today < PLAN_START) {
      const weeksToStart = Math.round((PLAN_START - today) / (7 * 24 * 3600 * 1000));
      return { name: 'Pre-Plan', race: 'Firenze Marathon', detail: `Training plan starts in ${weeksToStart} week${weeksToStart !== 1 ? 's' : ''} — stay active and rest up!` };
    }
    return { name: 'Recovery', race: 'post-Kenya', detail: 'All done. Rest, recover, and reflect.' };
  }

  const meta = PHASE_META[weekData.phase] || { race: 'Firenze Marathon', detail: '' };
  let detail = meta.detail;
  if (weekData.recovery) detail = `🟡 Recovery week. ${detail}`;
  if (weekData.notes)    detail += weekData.notes && !detail.includes(weekData.notes) ? ` ${weekData.notes}.` : '';

  return { name: weekData.phase, race: meta.race, detail: detail.trim() };
}

// ─── Build Weekly Schedule ────────────────────────────────────────────────────
// Returns a 7-day schedule array. Mon = index 0, Sun = index 6.

function buildWeekSchedule(today, weekData) {
  // Find the Monday of the week containing today
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));

  const dayNames = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];

  // ── Special: Firenze race week (wk 25) ──────────────────────────────────
  if (weekData && weekData.race === 'firenze') {
    const raceWeek = [
      { type: 'rest',     label: 'REST',                     detail: 'Rest day. Carb-load begins. Legs up.' },
      { type: 'run-easy', label: 'Easy Shakeout — 5km',      detail: '5km very easy. Light strides at the end. Keep it short.' },
      { type: 'rest',     label: 'REST — No Intervals',      detail: 'No track today. Full rest or gentle walk.' },
      { type: 'rest',     label: 'REST',         detail: 'Rest day. Stay off your feet where possible.' },
      { type: 'yoga',     label: 'Sauna + Light Yoga Only',  detail: 'Sauna as normal. Light yoga only — no intensity. Hydrate well.' },
      { type: 'rest',     label: 'REST — Travel to Florence',detail: 'Rest. Travel day to Florence. Arrive early, walk the course area gently.' },
      { type: 'run-long', label: '🏆 FIRENZE MARATHON — 42.2km', detail: 'Race day! Trust your training. Start conservative, run your own race, enjoy Florence.' },
    ];
    return raceWeek.map((s, i) => {
      const date = new Date(monday);
      date.setDate(monday.getDate() + i);
      return { dayName: dayNames[i], date: date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), isToday: date.toDateString() === today.toDateString(), ...s };
    });
  }

  // ── Special: Kenya race week (wk 49) ────────────────────────────────────
  if (weekData && weekData.race === 'kenya') {
    const raceWeek = [
      { type: 'run-easy', label: 'Easy Shakeout — 6km',      detail: '6km very easy. Shake out the legs.' },
      { type: 'rest',     label: 'REST — Kit Check',          detail: 'Full REST. Final kit check and pack. No running.' },
      { type: 'rest',     label: 'REST — No Intervals',       detail: 'Rest. Double-check nutrition plan and mandatory kit.' },
      { type: 'rest',     label: 'REST (travel prep)',detail: 'Rest. Confirm travel, final briefings.' },
      { type: 'yoga',     label: 'Sauna + Yoga + Travel',     detail: 'Final sauna. Light yoga. Travel to Kenya.' },
      { type: 'rest',     label: 'REST — Pre-race',           detail: 'Rest. Race briefing. Early night.' },
      { type: 'run-long', label: '🏆 ULTRA X KENYA — Stage 1', detail: 'Race day 1! Conservative start. Eat early. Hike climbs. ~40–50km.' },
    ];
    return raceWeek.map((s, i) => {
      const date = new Date(monday);
      date.setDate(monday.getDate() + i);
      return { dayName: dayNames[i], date: date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), isToday: date.toDateString() === today.toDateString(), ...s };
    });
  }

  // ── Standard week template ────────────────────────────────────────────────
  const wr = weekData || {};
  const lr = wr.lr != null ? `${wr.lr}km` : 'Easy run';
  const er = wr.er != null ? `${wr.er}km` : 'Easy run';
  const bb = wr.bb != null ? `${wr.bb}km` : null;
  const intv = wr.intervals || 'Track session';
  const isRecovery = wr.recovery || false;

  const template = [
    // Monday — Easy Run + Yoga + Home Gym
    {
      type: 'run-easy',
      label: `Easy Run — ${er}`,
      detail: `${er} easy aerobic run. Conversational pace — if you can\'t hold a conversation, slow down.${isRecovery ? ' Recovery week: keep it easy.' : ''} Plus: Yoga (8–9am) and Home Gym at lunch (core, glutes, posterior chain).`,
    },
    // Tuesday — Home Gym
    {
      type: 'gym',
      label: 'Home Gym',
      detail: 'Lunchtime strength: core (planks, dead bugs), glutes (hip thrusts, banded work), posterior chain (Romanian deadlifts). 30–45 min.',
    },
    // Wednesday — Home Gym + Track Intervals
    {
      type: wr.intervals ? 'run-intervals' : 'rest',
      label: wr.intervals ? `Track Intervals — ${intv}` : 'REST (no intervals this week)',
      detail: wr.intervals
        ? `Home Gym at lunch. Then track session at 6:45pm: ${intv}. Warm up 2km easy, cool down 2km easy.${isRecovery ? ' Keep intensity controlled — recovery week.' : ''}`
        : 'Home Gym at lunch. No track session this week — recovery priority.',
    },
    // Thursday — REST
    {
      type: 'rest',
      label: 'REST',
      detail: 'Full rest day. Stay off your feet where possible. This rest is part of the training.',
    },
    // Friday — Sauna + Yoga
    {
      type: 'yoga',
      label: 'Sauna + Yoga',
      detail: 'Sauna 8–9am (heat adaptation for Kenya — consistency here is gold). Yoga after. Focus on hip flexors, hamstrings, IT band.',
    },
    // Saturday — Pure Gym or Back-to-back
    bb
      ? {
          type: 'run-long',
          label: `Back-to-Back Long Run — ${bb}`,
          detail: `${bb} Saturday back-to-back run (ultra prep). Easy effort on tired legs from the week. Hydrate and fuel well. Yoga after. Tomorrow: ${lr} long run.`,
        }
      : {
          type: 'gym',
          label: 'Pure Gym — Legs Focus + Yoga',
          detail: 'Pure Gym 7–8am: leg press, hack squat, leg extension, leg curl, calf raises (heavy), adductor/abductor. Then yoga.',
        },
    // Sunday — Long Run
    {
      type: 'run-long',
      label: wr.lr != null ? `Long Run — ${lr}` : 'REST / Easy Run',
      detail: wr.lr != null
        ? `${lr} long run at easy pace. ${wr.lr >= 20 ? 'Carry gels/nutrition — take one every 40–45min from 16km+. ' : ''}${wr.bb != null ? 'Second day of back-to-back weekend — embrace the tired legs.' : ''}${wr.notes ? ' ' + wr.notes + '.' : ''}`
        : 'Full rest or very easy walk/jog. Your body needs this.',
    },
  ];

  return template.map((session, i) => {
    const date = new Date(monday);
    date.setDate(monday.getDate() + i);
    return {
      dayName: dayNames[i],
      date: date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
      isToday: date.toDateString() === today.toDateString(),
      type: session.type,
      label: session.label,
      detail: session.detail,
    };
  });
}

// ─── Public API ───────────────────────────────────────────────────────────────

function getTrainingPlan(today = new Date()) {
  const phase    = getPhase(today);
  const weekData = getWeekData(today);
  const week     = buildWeekSchedule(today, weekData);
  const todaySlot = week.find(d => d.isToday) || week[0];

  const weeksToFlorence = Math.round((FLORENCE_DATE - today) / (7 * 24 * 3600 * 1000));
  const weeksToKenya    = Math.round((KENYA_START   - today) / (7 * 24 * 3600 * 1000));

  // Long run target for this week
  let longRunTarget = 'Easy';
  if (weekData) {
    if (weekData.lr != null) longRunTarget = `${weekData.lr}km`;
    if (weekData.bb != null) longRunTarget = `${weekData.bb}km Sat + ${weekData.lr}km Sun (${weekData.bb + weekData.lr}km weekend)`;
  }

  return {
    phase,
    today: todaySlot,
    week,
    weekData,
    longRunTarget,
    countdown: {
      florenceWeeks: weeksToFlorence > 0 ? weeksToFlorence : null,
      kenyaWeeks:    weeksToKenya    > 0 ? weeksToKenya    : null,
    },
  };
}

module.exports = { getTrainingPlan, FLORENCE_DATE, KENYA_START };

// ─── Self-test ────────────────────────────────────────────────────────────────
if (require.main === module) {
  const plan = getTrainingPlan(new Date());
  console.log('\n🏃 Training Plan\n');
  console.log('Phase:    ', plan.phase.name, '→', plan.phase.race);
  console.log('Detail:   ', plan.phase.detail);
  if (plan.weekData) {
    console.log('Week:     ', plan.weekData.wk, plan.weekData.recovery ? '🟡 RECOVERY' : '');
    console.log('Long run: ', plan.longRunTarget);
  }
  console.log('\nToday:', plan.today.dayName, '—', plan.today.label);
  console.log('       ', plan.today.detail);
  console.log('\nThis week:');
  plan.week.forEach(d => {
    const marker = d.isToday ? ' ◀ TODAY' : '';
    console.log(`  ${d.dayName.padEnd(10)} ${d.date.padEnd(8)} ${d.label}${marker}`);
  });
  console.log('\nCountdown:');
  if (plan.countdown.florenceWeeks) console.log(`  Firenze Marathon: ${plan.countdown.florenceWeeks} weeks`);
  if (plan.countdown.kenyaWeeks)    console.log(`  Ultra X Kenya:    ${plan.countdown.kenyaWeeks} weeks`);
}
