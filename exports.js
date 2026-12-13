/* Cycle with Sam: workout maths and file exports.
   Pure functions from (workout, ftp) to file contents. Runs in the browser (window.Exports)
   and in node (globalThis.Exports). The FIT encoder needs Garmin's SDK passed in as `sdk`
   ({ Encoder, Profile }): from the CDN in the browser, from tools/node_modules in node. */
(function (root) {
  'use strict';

  const STEADY_BAND = 0.025; // ±2.5% FTP around a steady target, so the device does not nag at 1 W off

  /* Walk the step tree into a flat list of { d, p:[from,to], c, t } in ride order. */
  function flatten(steps) {
    const out = [];
    for (const s of steps || []) {
      if (s.repeat) for (let i = 0; i < s.repeat; i++) out.push(...flatten(s.steps));
      else out.push(s);
    }
    return out;
  }

  const totalSeconds = (w) => flatten(w.steps).reduce((a, s) => a + s.d, 0);

  /* Normalised power as a fraction of FTP, IF and TSS. 1-second samples, 30 s rolling mean, 4th-power mean. */
  function stats(w) {
    const flat = flatten(w.steps);
    if (!flat.length) return { seconds: (w.minutes || 0) * 60, np: 0, if: 0, tss: 0, avg: 0 };
    const series = [];
    for (const s of flat) for (let i = 0; i < s.d; i++) series.push(s.p[0] + (s.p[1] - s.p[0]) * (i + 0.5) / s.d);
    const n = series.length;
    let sum4 = 0, run = 0, count = 0, avg = 0;
    for (let i = 0; i < n; i++) {
      avg += series[i];
      run += series[i];
      if (i >= 30) run -= series[i - 30];
      if (i >= 29) { sum4 += Math.pow(run / 30, 4); count++; }
    }
    const np = count ? Math.pow(sum4 / count, 0.25) : avg / n;
    const hours = n / 3600;
    return { seconds: n, np, if: np, tss: Math.round(hours * np * np * 100), avg: avg / n };
  }

  const zoneOf = (frac, zones) => {
    for (const z of zones) if (frac <= z.hi + 1e-9) return z;
    return zones[zones.length - 1];
  };

  const label = (t, fallback) => String(t || fallback || 'Step').slice(0, 15);
  const cadMid = (c) => (c == null ? null : Array.isArray(c) ? Math.round((c[0] + c[1]) / 2) : c);
  const cadText = (c) => (c == null ? '' : Array.isArray(c) ? `${c[0]}-${c[1]} rpm` : `${c} rpm`);

  /* Watt range a step asks for: ramps span from..to, steady steps get the band. */
  function wattRange(p, ftp) {
    if (p[0] !== p[1]) return [Math.round(Math.min(p[0], p[1]) * ftp), Math.round(Math.max(p[0], p[1]) * ftp)];
    return [Math.round(Math.max(0, p[0] - STEADY_BAND) * ftp), Math.round((p[0] + STEADY_BAND) * ftp)];
  }

  /* ---------- riding without power ---------- */
  const HR_MIN_SECONDS = 60; // heart rate lags: under a minute it can't show the effort
  const HR_FLOOR = 40; // FIT heart-rate low for "under X bpm" steps (a low of 0 would encode as 100, read as 100% of max)
  const testEffort = (s, test) => !!test && Math.max(...s.p) > 1; // a test's hard efforts are paced by feel
  /* Heart-rate range [lo, hi] in bpm for a step, from the zones' hr fractions (lo 0 = "under hi"),
     or null when the step should go by feel: zones 6-7, efforts under a minute, a test's hard efforts. */
  function hrRange(s, zones, lthr, test) {
    const a = zoneOf(Math.min(...s.p), zones), b = zoneOf(Math.max(...s.p), zones);
    if (!a.hr || !b.hr || s.d < HR_MIN_SECONDS || testEffort(s, test)) return null;
    return [Math.round(a.hr[0] * lthr), Math.round(b.hr[1] * lthr)];
  }
  const rpeShort = (z) => (z.rpe[0] === z.rpe[1] ? `${z.rpe[0]}/10` : `${z.rpe[0]}-${z.rpe[1]}/10`);
  /* A device step name that carries the cue, 15 chars at most: "Easy 2-3/10", "Sprint 10/10". */
  function effortName(s, zones, test) {
    if (testEffort(s, test)) return label(s.t);
    const tail = ' ' + rpeShort(zoneOf((s.p[0] + s.p[1]) / 2, zones));
    const words = String(s.t || 'Ride').split(/\s+/);
    while (words.length > 1 && (words.join(' ') + tail).length > 15) words.pop();
    return words.join(' ').slice(0, 15 - tail.length) + tail;
  }

  /* ---------- FIT (Garmin) ---------- */
  // opts: none for power targets; { mode: 'hr', lthr, zones } for heart rate; { mode: 'feel', zones } for open steps named with the effort.
  function toFIT(w, ftp, sdk, opts) {
    const mode = (opts && opts.mode) || 'power', test = w.type === 'test';
    const { Encoder, Profile } = sdk;
    const enc = new Encoder();
    const steps = [];
    const flatAll = flatten(w.steps);
    const first = flatAll[0], last = flatAll[flatAll.length - 1];
    const intensityOf = (s, inRepeat) => {
      if (s === first && s.p[1] >= s.p[0] && !inRepeat && flatAll.length > 1) return 'warmup';
      if (s === last && s.p[1] <= s.p[0] && !inRepeat && flatAll.length > 1) return 'cooldown';
      if (inRepeat && Math.max(...s.p) < 0.6) return 'recovery';
      return Math.max(...s.p) < 0.56 ? 'rest' : 'active';
    };
    const emit = (list, inRepeat) => {
      for (const s of list) {
        if (s.repeat) {
          const startIndex = steps.length;
          emit(s.steps, true);
          steps.push({ durationType: 'repeatUntilStepsCmplt', durationValue: startIndex, targetValue: s.repeat });
        } else {
          const step = { wktStepName: label(s.t), durationType: 'time', durationValue: s.d * 1000 /* ms */, intensity: intensityOf(s, inRepeat) };
          const hr = mode === 'hr' && hrRange(s, opts.zones, opts.lthr, test);
          if (mode === 'power') {
            const [lo, hi] = wattRange(s.p, ftp);
            // targetValue 0 = custom range; +1000 = watts, not % FTP
            Object.assign(step, { targetType: 'power', targetValue: 0, customTargetValueLow: lo + 1000, customTargetValueHigh: hi + 1000 });
          } else if (hr) {
            // FIT workout_hr: 0-100 is % of max heart rate, above 100 is bpm + 100
            Object.assign(step, { targetType: 'heartRate', targetValue: 0, customTargetValueLow: Math.max(hr[0], HR_FLOOR) + 100, customTargetValueHigh: hr[1] + 100 });
          } else Object.assign(step, { targetType: 'open', wktStepName: effortName(s, opts.zones, test) });
          if (s.c != null) step.notes = cadText(s.c);
          steps.push(step);
        }
      }
    };
    emit(w.steps, false);
    const now = new Date();
    enc.onMesg(Profile.MesgNum.FILE_ID, { type: 'workout', manufacturer: 'development', product: 0, serialNumber: 8, timeCreated: now });
    enc.onMesg(Profile.MesgNum.WORKOUT, { wktName: String(w.name).slice(0, 40), sport: 'cycling', subSport: 'generic', numValidSteps: steps.length });
    steps.forEach((s, i) => enc.onMesg(Profile.MesgNum.WORKOUT_STEP, { messageIndex: i, ...s }));
    return enc.close(); // Uint8Array
  }

  /* ---------- ZWO (Zwift, TrainingPeaks import, Rouvy) ---------- */
  const xml = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]));
  const f2 = (x) => (Math.round(x * 1000) / 1000).toString();

  function toZWO(w) {
    const lines = [];
    const flatAll = flatten(w.steps);
    const cad = (c) => (c != null ? ` Cadence="${cadMid(c)}"` : '');
    const text = (t) => (t ? `\n      <textevent timeoffset="0" message="${xml(t)}"/>\n    ` : '');
    const one = (s) => {
      const isRamp = s.p[0] !== s.p[1];
      if (!isRamp) return `<SteadyState Duration="${s.d}" Power="${f2(s.p[0])}"${cad(s.c)}>${text(s.t)}</SteadyState>`;
      const tag = s === flatAll[0] ? 'Warmup' : s === flatAll[flatAll.length - 1] ? 'Cooldown' : 'Ramp';
      // ZWO ramps: PowerLow is the start value, PowerHigh the end value (also for Cooldown)
      return `<${tag} Duration="${s.d}" PowerLow="${f2(s.p[0])}" PowerHigh="${f2(s.p[1])}"${cad(s.c)}/>`;
    };
    const walk = (list) => {
      for (const s of list) {
        if (s.repeat) {
          const [on, off] = s.steps;
          const simple = s.steps.length === 2 && !on.repeat && !off.repeat && on.p[0] === on.p[1] && off.p[0] === off.p[1];
          if (simple) {
            lines.push(`<IntervalsT Repeat="${s.repeat}" OnDuration="${on.d}" OffDuration="${off.d}" OnPower="${f2(on.p[0])}" OffPower="${f2(off.p[0])}"` +
              (on.c != null ? ` Cadence="${cadMid(on.c)}"` : '') + (off.c != null ? ` CadenceResting="${cadMid(off.c)}"` : '') + '/>');
          } else for (let i = 0; i < s.repeat; i++) walk(s.steps);
        } else lines.push(one(s));
      }
    };
    walk(w.steps);
    return `<?xml version="1.0" encoding="UTF-8"?>
<workout_file>
  <author>Cycling with Sam</author>
  <name>${xml(w.name)}</name>
  <description>${xml(w.summary || '')}</description>
  <sportType>bike</sportType>
  <tags><tag name="CycleWithSam"/></tags>
  <workout>
    ${lines.join('\n    ')}
  </workout>
</workout_file>
`;
  }

  /* ---------- MRC (% FTP) and ERG (watts) ---------- */
  function courseFile(w, ftp, watts) {
    const flat = flatten(w.steps);
    const rows = [];
    let t = 0;
    const v = (p) => (watts ? Math.round(p * ftp) : Math.round(p * 100));
    for (const s of flat) {
      rows.push(`${(t / 60).toFixed(2)}\t${v(s.p[0])}`);
      t += s.d;
      rows.push(`${(t / 60).toFixed(2)}\t${v(s.p[1])}`);
    }
    const head = ['[COURSE HEADER]', 'VERSION = 2', 'UNITS = ENGLISH', `DESCRIPTION = ${w.name.replace(/[\r\n]/g, ' ')}`,
      `FILE NAME = ${w.name.replace(/[\r\n]/g, ' ')}`];
    if (watts) head.push(`FTP = ${Math.round(ftp)}`);
    head.push(watts ? 'MINUTES WATTS' : 'MINUTES PERCENT', '[END COURSE HEADER]', '[COURSE DATA]');
    return head.concat(rows, ['[END COURSE DATA]', '']).join('\r\n');
  }
  const toMRC = (w) => courseFile(w, 0, false);
  const toERG = (w, ftp) => courseFile(w, ftp, true);

  /* ---------- ICS calendar for a whole plan ---------- */
  // plan: COURSE.plans[x]; start: Date (a Monday, local); workouts: COURSE.workouts; ftp for watts in the description
  // aim(step, workout), optional: the target text for a step (heart rate or effort); watts when absent
  function toICS(plan, start, workouts, ftp, title, aim) {
    const pad = (n) => String(n).padStart(2, '0');
    const ymd = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
    const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    const fold = (line) => { // RFC 5545: 75 octets per line
      const bytes = new TextEncoder().encode(line);
      if (bytes.length <= 75) return line;
      const parts = []; let cur = '', len = 0;
      for (const ch of line) {
        const l = new TextEncoder().encode(ch).length;
        if (len + l > (parts.length ? 74 : 75)) { parts.push(cur); cur = ''; len = 0; }
        cur += ch; len += l;
      }
      parts.push(cur);
      return parts.join('\r\n ');
    };
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Cycling with Sam//Cycle with Sam//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${esc(title || 'Cycle with Sam')}`];
    plan.weeks.forEach((wk, wi) => wk.days.forEach((day, di) => {
      if (!day.w || !workouts[day.w]) return;
      const w = workouts[day.w];
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + wi * 7 + di);
      const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
      const st = stats(w);
      const mins = Math.round(st.seconds / 60);
      const desc = [w.summary, '', `${mins} min` + (w.type !== 'strength' ? ` · TSS ${st.tss} · IF ${st.if.toFixed(2)}` : ''),
        day.opt ? 'Optional session.' : '', '', w.purpose || '',
        ...flatten(w.steps).length ? ['', 'Steps:', ...describeSteps(w.steps, ftp, '', aim && ((s) => aim(s, w)))] : [],
        ...(w.exercises || []).map((e) => `${e.name}: ${e.sets} × ${e.reps ? e.reps + ' reps' : e.seconds + ' s'}`)].filter((x, i, a) => !(x === '' && a[i - 1] === ''));
      out.push('BEGIN:VEVENT', `UID:cws-${ymd(date)}-${day.w}@cyclingwithsam`, `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${ymd(date)}`, `DTEND;VALUE=DATE:${ymd(next)}`,
        `SUMMARY:${esc((day.opt ? '(Optional) ' : '') + w.name + ` · ${mins} min`)}`,
        `DESCRIPTION:${esc(desc.join('\n').trim())}`, 'TRANSP:TRANSPARENT', 'END:VEVENT');
    }));
    out.push('END:VCALENDAR', '');
    return out.map(fold).join('\r\n');
  }

  /* Plain-text step list, repeats grouped: used by the calendar. */
  function describeSteps(steps, ftp, indent = '', aim = null) {
    const out = [];
    const fmt = (sec) => (sec % 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : `${sec / 60} min`);
    for (const s of steps) {
      if (s.repeat) { out.push(`${indent}${s.repeat} ×`); out.push(...describeSteps(s.steps, ftp, indent + '   ', aim)); continue; }
      const w = aim ? aim(s) : s.p[0] === s.p[1] ? `${Math.round(s.p[0] * ftp)} W` : `${Math.round(s.p[0] * ftp)}→${Math.round(s.p[1] * ftp)} W`;
      out.push(`${indent}${fmt(s.d)} ${s.t || ''} ${w}${s.c != null ? ' @ ' + cadText(s.c) : ''}`.replace(/\s+/g, ' ').trimEnd());
    }
    return out;
  }

  /* Rest day. Saturday and Sunday stay put (the long ride is a weekend thing); Monday to Friday are rearranged so the
     rest falls on the rider's day, moving as few sessions as possible, and only into weeks that pass the training rules:
     no two key sessions on consecutive days, no key session the day after a long ride, no VO2 max or test the day
     before a long ride, and an easy day (or rest) before a test. Softer rules cost points, so the best order avoids
     them when it can: leg strength the day before a key session, and any key session the day before a long ride.
     A rest day that breaks a hard rule in any week of a plan isn't offered for that plan. */
  const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const KEY_TYPES = new Set(['test', 'tempo', 'sweetspot', 'threshold', 'vo2', 'anaerobic', 'sprint']);
  const MAX_TYPES = new Set(['test', 'vo2', 'anaerobic']);
  const LEG_STRENGTH = new Set(['str-legs-25', 'str-body-20']);
  const dayTags = (workouts) => {
    const w = (d) => d && d.w ? workouts[d.w] : null;
    const isKey = (d) => !!(w(d) && KEY_TYPES.has(w(d).type));
    // a long ride: 2.5 hours or more, or any long ride with tempo blocks
    const isLong = (d) => !!(w(d) && w(d).type === 'endurance' && (/^long-/.test(d.w) || totalSeconds(w(d)) >= 150 * 60));
    return { w, isKey, isLong };
  };
  function hardBreaks(days, prevSun, workouts) { // days: Mon..Sun; how many hard rules the week breaks
    const { w, isKey, isLong } = dayTags(workouts);
    const seq = [prevSun, ...days];
    let n = 0;
    for (let i = 1; i < seq.length; i++) {
      const a = seq[i - 1], b = seq[i];
      if (isKey(a) && isKey(b)) n++;
      if (isLong(a) && isKey(b)) n++;
      if (isLong(b) && w(a) && MAX_TYPES.has(w(a).type)) n++;
      if (b && w(b) && w(b).type === 'test' && a && w(a) && (isKey(a) || w(a).type === 'strength' || totalSeconds(w(a)) > 75 * 60)) n++;
    }
    return n;
  }
  const weekOk = (days, prevSun, workouts) => !hardBreaks(days, prevSun, workouts);
  function softCost(days, prevSun, workouts) { // rules to avoid when an order allows it
    const { isKey, isLong } = dayTags(workouts);
    const seq = [prevSun, ...days];
    let cost = 0;
    for (let i = 1; i < seq.length; i++) {
      const a = seq[i - 1], b = seq[i];
      if (isKey(b) && a && LEG_STRENGTH.has(a.w)) cost += 10;
      if (isKey(a) && isLong(b)) cost += 10;
    }
    return cost;
  }
  function permutations(xs) {
    if (xs.length < 2) return [xs];
    return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
  }
  function arrangeWeek(days, rest, prevSun, workouts) { // returns the rearranged week, or null if no order passes
    const ri = WEEKDAYS.indexOf(rest);
    if (ri < 0 || days.length !== 7 || !days[ri].w) return weekOk(days, prevSun, workouts) || ri < 0 ? days : null;
    const tagged = days.map((d, i) => ({ ...d, src: i })); // src: the day's slot in the Monday-rest plan, so done marks follow the session
    let best = null, bestCost = Infinity;
    for (const perm of permutations(tagged.slice(0, 5))) {
      if (perm[ri].w) continue;
      const wk = [...perm.map((d, i) => ({ ...d, day: WEEKDAYS[i] })), tagged[5], tagged[6]];
      if (!weekOk(wk, prevSun, workouts)) continue;
      const moved = perm.filter((d, i) => d.src !== i).length;
      const mondayKey = wk[0].w && KEY_TYPES.has(workouts[wk[0].w].type) ? 2 : 0; // after a weekend of riding, Monday is better easy
      const restBeforeTest = wk.some((d, i) => i && d.w && workouts[d.w].type === 'test' && wk[i - 1].w && !days[i - 1].w) ? 2 : 0; // keep a rest the plan put before a test
      const cost = moved + mondayKey + restBeforeTest + softCost(wk, prevSun, workouts);
      if (cost < bestCost) { best = wk; bestCost = cost; }
    }
    return best;
  }
  function arrangePlan(plan, rest, workouts) { // the plan with every week rearranged, or null if the rest day doesn't fit
    if (!rest || rest === 'Mon') return plan;
    const weeks = [];
    for (let i = 0; i < plan.weeks.length; i++) {
      const days = arrangeWeek(plan.weeks[i].days, rest, i ? weeks[i - 1].days[6] : null, workouts);
      if (!days) return null;
      weeks.push({ ...plan.weeks[i], days });
    }
    return { ...plan, weeks };
  }
  const restDays = (plan, workouts) => WEEKDAYS.filter((r) => arrangePlan(plan, r, workouts));

  /* Training days. The rider ticks the days they can train: a 7-bit mask, bit 0 = Monday. Each week's sessions go onto
     ticked days only, in the order that breaks the fewest rules above (the hard ones first), then puts the week's longest
     endurance ride on the last weekend day ticked (or before a day off when no weekend day is), keeps the openers as close
     before the test as the days allow, avoids a key session the day after last week's 90-minute-plus ride, and keeps
     sessions near their written day. Ticked days left over are rest. A plan needs as many days as its busiest week has sessions. */
  const DAYS7 = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const daysNeeded = (plan) => Math.max(...plan.weeks.map((wk) => wk.days.filter((d) => d.w).length));
  const planDays = (plan) => plan.weeks.reduce((m, wk) => wk.days.reduce((m2, d, i) => (d.w ? m2 | (1 << i) : m2), m), 0); // days a plan uses
  const dayCount = (mask) => DAYS7.filter((_, i) => mask & (1 << i)).length;
  function arrangeDaysWeek(days, mask, prevSun, workouts) {
    const tagged = days.map((d, i) => ({ ...d, src: d.src != null ? d.src : i }));
    const sessions = tagged.filter((d) => d.w), spare = tagged.filter((d) => !d.w).map((d) => d.src);
    const slots = DAYS7.map((_, i) => i).filter((i) => mask & (1 << i));
    const weekend = slots.filter((i) => i >= 5).pop();
    const endu = sessions.filter((d) => workouts[d.w].type === 'endurance' && !/^openers/.test(d.w)); // openers are taper, never the long ride
    const prevLong = !!(prevSun && prevSun.w && workouts[prevSun.w] && totalSeconds(workouts[prevSun.w]) >= 90 * 60);
    const longest = endu.length ? endu.reduce((a, b) => (totalSeconds(workouts[b.w]) > totalSeconds(workouts[a.w]) ? b : a)) : null;
    let best = null, bestCost = Infinity;
    for (const perm of permutations([...sessions, ...Array(slots.length - sessions.length).fill(null)])) {
      const wk = DAYS7.map((day) => ({ day, w: null }));
      perm.forEach((d, j) => { if (d) wk[slots[j]] = { ...d, day: DAYS7[slots[j]] }; });
      const li = longest ? wk.findIndex((d) => d.src === longest.src && d.w) : -1;
      const longCost = li < 0 ? 0 : weekend != null ? (li === weekend ? 0 : 5) : (li < 6 && wk[li + 1].w ? 3 : 0);
      const shift = wk.reduce((n, d, i) => n + (d.w ? Math.abs(i - d.src) : 0), 0);
      const ti = wk.findIndex((d) => d.w && workouts[d.w].type === 'test'), oi = wk.findIndex((d) => d.w && /^openers/.test(d.w));
      const openCost = ti < 0 || oi < 0 ? 0 : oi > ti ? 1000 : 20 * (ti - oi - 1); // openers before the test, the closer the better
      const mondayKey = prevLong && wk[0].w && KEY_TYPES.has(workouts[wk[0].w].type) ? 100 : 0; // after a long Sunday, Monday is better easy
      const cost = 1000 * hardBreaks(wk, prevSun, workouts) + openCost + mondayKey + softCost(wk, prevSun, workouts) + longCost + shift;
      if (cost < bestCost) { best = wk; bestCost = cost; }
    }
    best.forEach((d) => { if (!d.w) d.src = spare.shift(); }); // rest days take the free slots, so every src stays unique
    return best;
  }
  function arrangeDays(plan, mask, workouts) { // the plan on the rider's days, or null if too few are ticked
    if (dayCount(mask) < daysNeeded(plan)) return null;
    const weeks = [];
    for (let i = 0; i < plan.weeks.length; i++) weeks.push({ ...plan.weeks[i], days: arrangeDaysWeek(plan.weeks[i].days, mask, i ? weeks[i - 1].days[6] : null, workouts) });
    return { ...plan, weeks };
  }

  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'workout';

  root.Exports = { flatten, totalSeconds, stats, zoneOf, wattRange, hrRange, effortName, testEffort, HR_FLOOR, toFIT, toZWO, toMRC, toERG, toICS, describeSteps, slug, arrangePlan, restDays, weekOk, softCost, WEEKDAYS, DAYS7, arrangeDays, daysNeeded, planDays, dayCount, cadText, STEADY_BAND };
})(typeof window !== 'undefined' ? window : globalThis);
