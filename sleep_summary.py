#!/usr/bin/env python3
"""
Sleep Summary — Health Connect SQLite export
Merges fragmented sessions by "sleep date" (night starting at 12:00 noon).
Produces a per-night breakdown + overall stats.

Stage type mapping (Health Connect SleepStageType):
  1 = Awake (in bed)
  2 = Sleeping (generic / unknown)
  4 = Light sleep
  5 = Deep sleep
  6 = REM sleep
"""

import sqlite3
import argparse
from datetime import datetime, timezone, timedelta
from collections import defaultdict

DB_PATH = "/home/node/.openclaw/HealthConnect/extracted/health_connect_export.db"

# ─── Timezone offset ─────────────────────────────────────────────────────────
# Automatically pick the right offset based on today's date:
#   ET (UTC-4)  until 2026-05-22
#   BST (UTC+1) from  2026-05-23 onward (Ben moves back to London)
_today = datetime.utcnow().date()
_bst_start = __import__('datetime').date(2026, 5, 23)
DEFAULT_OFFSET_HOURS = 1 if _today >= _bst_start else -4

parser = argparse.ArgumentParser(description='Sleep summary from Health Connect export')
parser.add_argument('--tz-offset', type=float, default=DEFAULT_OFFSET_HOURS,
                    help=f'UTC offset in hours for display (default: {DEFAULT_OFFSET_HOURS})')
args, _ = parser.parse_known_args()
DISPLAY_OFFSET_MS = int(args.tz_offset * 3600 * 1000)
print(f'🕐 Using UTC{args.tz_offset:+.0f} for display times')

STAGE_NAMES = {
    1: "Awake",
    2: "Generic",
    4: "Light",
    5: "Deep",
    6: "REM",
}

def ms_to_hm(ms):
    if ms <= 0:
        return "  --  "
    total_min = int(ms / 60000)
    h, m = divmod(total_min, 60)
    return f"{h}h {m:02d}m"

def ts_to_local(ms, offset_ms):
    # Prefer DISPLAY_OFFSET_MS override; fall back to embedded offset if non-zero
    effective_offset = DISPLAY_OFFSET_MS if DISPLAY_OFFSET_MS != 0 or offset_ms == 0 else offset_ms
    dt = datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(milliseconds=ms + effective_offset)
    return dt.replace(tzinfo=None)

def sleep_date_key(local_dt):
    """
    Assign a sleep 'date' key: noon-to-noon.
    A session starting before noon belongs to the previous calendar day.
    This groups late-night + early-morning as one night.
    """
    if local_dt.hour < 12:
        d = local_dt.date() - timedelta(days=1)
    else:
        d = local_dt.date()
    return d

def main():
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()

    cur.execute("""
        SELECT row_id, start_time, start_zone_offset, end_time, end_zone_offset
        FROM sleep_session_record_table
        ORDER BY start_time
    """)
    sessions = cur.fetchall()

    cur.execute("""
        SELECT parent_key, stage_start_time, stage_end_time, stage_type
        FROM sleep_stages_table
        ORDER BY parent_key, stage_start_time
    """)
    raw_stages = cur.fetchall()
    conn.close()

    stages_by_session = defaultdict(list)
    for parent_key, s_start, s_end, stype in raw_stages:
        stages_by_session[parent_key].append((s_start, s_end, stype))

    # --- Merge sessions by sleep date ---
    # night_data[date] = {start_ms, end_ms, awake, light, deep, rem, generic, offset}
    night_data = defaultdict(lambda: {
        'start_ms': None, 'end_ms': None,
        'awake': 0, 'light': 0, 'deep': 0, 'rem': 0, 'generic': 0,
        'offset': 0,
    })

    for row_id, start_ms, start_off, end_ms, end_off in sessions:
        local_start = ts_to_local(start_ms, start_off)
        night = sleep_date_key(local_start)
        nd = night_data[night]

        if nd['start_ms'] is None or start_ms < nd['start_ms']:
            nd['start_ms'] = start_ms
            nd['offset'] = start_off
        if nd['end_ms'] is None or end_ms > nd['end_ms']:
            nd['end_ms'] = end_ms

        for s_start, s_end, stype in stages_by_session.get(row_id, []):
            duration = s_end - s_start
            if stype == 1: nd['awake'] += duration
            elif stype == 2: nd['generic'] += duration
            elif stype == 4: nd['light'] += duration
            elif stype == 5: nd['deep'] += duration
            elif stype == 6: nd['rem'] += duration

    # --- Print per-night table ---
    print("=" * 84)
    print(f"{'DATE':<12} {'BEDTIME':<9} {'WAKE':<9} {'IN BED':>7} {'AWAKE':>7} {'LIGHT':>7} {'DEEP':>7} {'REM':>7}")
    print("=" * 84)

    totals = defaultdict(int)
    night_count = 0
    week_buckets = defaultdict(lambda: defaultdict(int))
    week_night_count = defaultdict(int)

    for night in sorted(night_data):
        nd = night_data[night]
        if nd['start_ms'] is None:
            continue

        local_start = ts_to_local(nd['start_ms'], nd['offset'])
        local_end   = ts_to_local(nd['end_ms'],   nd['offset'])
        in_bed_ms   = nd['end_ms'] - nd['start_ms']

        print(
            f"{str(night):<12} "
            f"{local_start.strftime('%H:%M'):<9} "
            f"{local_end.strftime('%H:%M'):<9} "
            f"{ms_to_hm(in_bed_ms):>7} "
            f"{ms_to_hm(nd['awake']):>7} "
            f"{ms_to_hm(nd['light']):>7} "
            f"{ms_to_hm(nd['deep']):>7} "
            f"{ms_to_hm(nd['rem']):>7}"
        )

        totals['in_bed']  += in_bed_ms
        totals['awake']   += nd['awake']
        totals['light']   += nd['light']
        totals['deep']    += nd['deep']
        totals['rem']     += nd['rem']
        totals['generic'] += nd['generic']
        night_count += 1

        wk_start = night - timedelta(days=night.weekday())
        wk = str(wk_start)
        week_buckets[wk]['in_bed']  += in_bed_ms
        week_buckets[wk]['awake']   += nd['awake']
        week_buckets[wk]['light']   += nd['light']
        week_buckets[wk]['deep']    += nd['deep']
        week_buckets[wk]['rem']     += nd['rem']
        week_night_count[wk] += 1

    # --- Overall averages ---
    print("=" * 84)
    avg = lambda k: totals[k] // night_count if night_count else 0

    print(f"\n📊 OVERALL AVERAGES  ({night_count} nights)\n")
    print(f"  Time in bed  : {ms_to_hm(avg('in_bed'))}")
    print(f"  Awake        : {ms_to_hm(avg('awake'))}")
    print(f"  Light sleep  : {ms_to_hm(avg('light'))}")
    print(f"  Deep sleep   : {ms_to_hm(avg('deep'))}")
    print(f"  REM          : {ms_to_hm(avg('rem'))}")
    if totals['generic']:
        print(f"  Generic/unknown: {ms_to_hm(avg('generic'))} (no stage data)")

    total_all = totals['in_bed']
    if total_all:
        print(f"\n  Stage breakdown (% of time in bed):")
        for k, label in [('awake','Awake'), ('light','Light'), ('deep','Deep'), ('rem','REM')]:
            pct = totals[k] / total_all * 100
            bar = '█' * int(pct / 2)
            print(f"    {label:<8}: {pct:5.1f}%  {bar}")
        if totals['generic']:
            pct = totals['generic'] / total_all * 100
            print(f"    {'Generic':<8}: {pct:5.1f}%  (no breakdown)")

    # --- Weekly averages ---
    print(f"\n📅 WEEKLY AVERAGES\n")
    print(f"{'WEEK OF':<12} {'NIGHTS':>6} {'AVG IN BED':>11} {'AVG DEEP':>10} {'AVG REM':>10} {'AVG AWAKE':>11}")
    print("-" * 62)
    for wk in sorted(week_buckets):
        n = week_night_count[wk]
        wb = week_buckets[wk]
        print(
            f"{wk:<12} {n:>6} "
            f"{ms_to_hm(wb['in_bed']//n):>11} "
            f"{ms_to_hm(wb['deep']//n):>10} "
            f"{ms_to_hm(wb['rem']//n):>10} "
            f"{ms_to_hm(wb['awake']//n):>11}"
        )

if __name__ == "__main__":
    main()
