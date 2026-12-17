/* Cycle with Sam: the app. Reads window.COURSE (course.js, else course.sample.js) and renders by hash route. */
(function () {
  'use strict';

  const CDN = {
    fit: 'https://cdn.jsdelivr.net/npm/@garmin/fitsdk@21.223.0/+esm',
    zip: 'https://cdn.jsdelivr.net/npm/fflate@0.8.2/+esm',
  };
  // The public site (data-live on <html>) has no demo unlock: premium is a waitlist until payment exists.
  const LIVE = document.documentElement.hasAttribute('data-live');
  // Counting, public site only: GoatCounter (no cookies, nothing personal), on the account Fuel Finder uses, so every path starts /train/.
  let gcQueue = [];
  const tally = (path, event) => {
    if (!LIVE) return;
    const hit = { path: `/train/${path}`, title: event ? path : document.title, event: !!event };
    if (gcQueue) gcQueue.push(hit); else window.goatcounter.count(hit);
  };
  if (LIVE) {
    window.goatcounter = { no_onload: true }; // pages are counted per route by tally(), not once on load
    const gc = document.createElement('script');
    gc.async = true; gc.src = 'https://gc.zgo.at/count.js'; gc.dataset.goatcounter = 'https://lourencom.goatcounter.com/count';
    gc.onload = () => { const q = gcQueue; gcQueue = null; q.forEach((h) => window.goatcounter.count(h)); };
    document.head.append(gc);
  }
  // Clicks out to the TrainingPeaks store plans: the link opens a new tab, so this page is still here to send the count.
  document.addEventListener('click', (e) => { const a = e.target.closest?.('a[data-tp]'); if (a) tally(`trainingpeaks-${a.dataset.tp}`, true); });
  // Brevo's form: the public site only, so test sign-ups in the artifact stay out of the list.
  // Stripe Payment Links (€19, paid once). Live stays empty until Stripe is activated for real payments: the live site keeps the waiting list till then.
  const CHECKOUT = { live: 'https://buy.stripe.com/5kQ14peBW2wie6m9mPeME00', test: 'https://buy.stripe.com/test_00wcN7crM4fz6Yc3Ks3Nm02' };
  const ON_LIVE_HOST = location.hostname === 'train.fuelfinder.fit';
  const CHECKOUT_URL = LIVE ? (ON_LIVE_HOST ? CHECKOUT.live : CHECKOUT.test) : '';
  // shortcut: the session id from Stripe's return address isn't checked with Stripe (no server), so like the rest of premium this is honour-system in the browser; add a small server check if people start faking it.
  const okPurchase = (id) => /^cs_(live|test)_[A-Za-z0-9]+$/.test(id || '') && !(ON_LIVE_HOST && !id.startsWith('cs_live_'));
  const SIGNUP_ENDPOINT = LIVE ? 'https://0fbd131e.sibforms.com/serve/MUIFAElaLlogJ4QuHias0w97xVa9SotFLfia2D-IcLr78rNMqHiTu9J2y0CIQZcbfUPUiLeRkVdkD-JGqIYBgqYD-vqlqXzz0AwRl4rFDw9gFB-owSfiGi-F88rNaYqF2nS7ll0gw3IVbWOzJ0khKZ0Cl3KctwFpPiWp67H3S13Y-60SgcKUSDsQfGJfZpePbuh4g5RWDCuuVHS42A==?isAjax=1' : ''; // Brevo form: adds the rider to list #3, whose automation sends the welcome email
  const E = window.Exports;
  const DAY = 86400000;
  let C; // the course

  /* ---------- storage ---------- */
  const KEY = 'si8.v1'; // old key kept on purpose: renaming it would wipe riders' saved progress
  const store = {
    get() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } },
    set(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode: keep in memory */ } },
  };
  let S = store.get();
  const save = () => store.set(S);

  /* ---------- plan link ---------- */
  // The rider's setup in the address (?p=mid&m=hr&h=163&s=2026-12-14), so their plan opens on any device. Numbers and a date only: never the email.
  const LINK_KEYS = { p: 'plan', m: 'mode', f: 'ftp', h: 'lthr', w: 'weight', s: 'start', r: 'rest', d: 'days', k: 'purchase' };
  // Premium (k) goes only in the buyer's own Premium link, so a plan link shared with friends never gives it away (user, 14 Dec 2026).
  const planLink = (withPremium = false) => {
    const q = new URLSearchParams();
    Object.entries(LINK_KEYS).forEach(([k, n]) => { if (S[n] && (k !== 'k' || withPremium)) q.set(k, S[n]); });
    return `${location.href.split(/[?#]/)[0]}?${q}#course`;
  };
  function readPlanLink() { // returns true when the address carried a plan; values are checked, as anyone can edit a link
    const q = new URLSearchParams(location.search);
    if (!q.has('p')) { // a buyer's link from before they set up a plan: carry Premium only
      if (okPurchase(q.get('k'))) { S.purchase = q.get('k'); save(); history.replaceState(null, '', location.pathname + (location.hash || '#premium')); }
      return false;
    }
    const num = (k, lo, hi) => { const n = +q.get(k); return n >= lo && n <= hi ? n : 0; };
    const st = q.get('s') || '';
    // Same plan already in this browser (an email button, say): keep the rider's newer numbers, like a week 1 test result.
    // The emailed link is the plan at sign-up; a rider who edited since keeps their edits unless they choose the link's plan.
    if (S.configured && ((S.plan === q.get('p') && S.start === st) || confirm('This link holds the plan from when you signed up, and the plan saved here has changed since.\n\nOK keeps the plan saved here. Cancel loads the plan in the link.'))) {
      Object.assign(S, { verified: true, purchase: okPurchase(q.get('k')) ? q.get('k') : S.purchase });
      save();
      history.replaceState(null, '', location.pathname + (location.hash || '#course'));
      return true;
    }
    const p = C.plans[q.get('p')] ? q.get('p') : S.plan, d = +q.get('d'); // d: training days, a 7-bit mask (Mon = 1); old links have none
    Object.assign(S, {
      plan: p, days: d >= 1 && d <= 127 && C.plans[p] && E.dayCount(d) >= E.daysNeeded(C.plans[p]) ? d : '',
      mode: ['power', 'hr', 'feel'].includes(q.get('m')) ? q.get('m') : 'power',
      ftp: num('f', 50, 600), lthr: num('h', 100, 220), weight: num('w', 35, 160),
      start: /^\d{4}-\d{2}-\d{2}$/.test(st) ? st : S.start, rest: E.WEEKDAYS.includes(q.get('r')) ? q.get('r') : '', purchase: okPurchase(q.get('k')) ? q.get('k') : S.purchase, configured: true, verified: true,
    });
    save();
    history.replaceState(null, '', location.pathname + (location.hash || '#course'));
    return true;
  }

  /* ---------- small helpers ---------- */
  const $ = (sel, el = document) => el.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const safeId = (s) => String(s).replace(/[^A-Za-z0-9-]/g, '');
  const pad = (n) => String(n).padStart(2, '0');
  const dur = (sec) => {
    sec = Math.round(sec);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    if (h) return `${h}:${pad(m)}${s ? ':' + pad(s) : ''}`;
    return s ? `${m}:${pad(s)}` : `${m} min`;
  };
  const hm = (sec) => { const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60); return h ? `${h} h ${pad(m)}` : `${m} min`; };
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const FULL_DAY = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtDate = (d, withDow = true) => `${withDow ? DOW[d.getDay()] + ' ' : ''}${d.getDate()} ${MON[d.getMonth()]}`;
  const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
  const today = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
  const nextMonday = () => { const t = today(); return new Date(t.getFullYear(), t.getMonth(), t.getDate() + (((8 - t.getDay()) % 7) || 7)); };
  const sameDay = (a, b) => a.getTime() === b.getTime();

  const ICON = {
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    down: '<path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19.5h14"/>',
    link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
    lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="1.5"/><path d="M8.5 10.5V8a3.5 3.5 0 017 0v2.5"/>',
    right: '<path d="M5 12h14m0 0l-5.5-5.5M19 12l-5.5 5.5"/>',
    left: '<path d="M19 12H5m0 0l5.5-5.5M5 12l5.5 5.5"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6"/>',
    moon: '<path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"/>',
    indoor: '<path d="M3.5 11L12 4l8.5 7M6 9.5V20h12V9.5"/><path d="M9.5 20v-5h5v5"/>',
    outdoor: '<path d="M2.5 19.5l6.5-11 4 6.5 2.5-3.5 6 8z"/><circle cx="17" cy="6" r="1.8"/>',
    cal: '<rect x="4" y="5.5" width="16" height="14.5" rx="1.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
    zip: '<path d="M6 3.5h8l4 4V20.5H6z"/><path d="M14 3.5v4h4M10.5 7h1.5M10.5 10h1.5M10.5 13h1.5M10 16h3v3h-3z"/>',
  };
  const icon = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;

  /* ---------- the rider's numbers ---------- */
  const planKeys = () => ['low', 'mid', 'high'].filter((k) => C.plans[k]);
  const planKey = () => (C.plans[S.plan] ? S.plan : (C.plans.mid ? 'mid' : planKeys()[0]));
  // The plan on the rider's ticked training days (exports.js arrangeDays). Riders without ticked days (old links) keep the
  // older rest-day layout (arrangePlan), where Monday rest is the plan as written.
  const arranged = {};
  const restPlan = (k) => E.arrangePlan(C.plans[k], S.rest, C.workouts) || C.plans[k];
  const plan = () => {
    const k = `${planKey()}:${S.days || S.rest || 'Mon'}`;
    return arranged[k] || (arranged[k] = (S.days && E.arrangeDays(C.plans[planKey()], S.days, C.workouts)) || restPlan(planKey()));
  };
  const ftp = () => Math.max(50, Math.round(+S.ftp || (S.weight ? 2.5 * S.weight : 0) || 200));
  const ftpIsEstimate = () => !S.ftp;
  const lthr = () => (+S.lthr > 0 ? Math.round(+S.lthr) : null);
  // What the rider rides with: 'power', 'hr' or 'feel'. Riders saved before modes existed rode with power.
  const mode = () => (S.mode === 'hr' || S.mode === 'feel' ? S.mode : 'power');
  const HR_PLACEHOLDER = 165;
  const hrBase = () => lthr() || (mode() === 'hr' ? HR_PLACEHOLDER : null); // heart rate the targets use
  const start = () => parseDate(S.start) || nextMonday();
  const configured = () => !!S.configured;
  const dateOf = (wi, di) => { const s = start(); return new Date(s.getFullYear(), s.getMonth(), s.getDate() + wi * 7 + di); };
  const currentWeek = () => {
    const n = Math.floor(Math.round((today() - start()) / DAY) / 7) + 1; // round: days around a clock change aren't 24 h
    return Math.min(Math.max(n, 1), plan().weeks.length);
  };
  const isPremium = () => !!S.purchase || (!LIVE && !!S.premium);
  // Device files are premium only (user, 13 Dec 2026): free riders use the plan in the browser.

  const TYPE = {
    recovery: ['Recovery', 'z1'], endurance: ['Endurance', 'z2'], tempo: ['Tempo', 'z3'], sweetspot: ['Sweet spot', 'z4'],
    threshold: ['Threshold', 'z4'], vo2: ['VO2 max', 'z5'], anaerobic: ['Anaerobic', 'z6'], sprint: ['Sprint', 'z7'],
    test: ['FTP test', 'red'], strength: ['Strength', 'ink-3'],
  };
  const typeName = (t) => (t === 'test' && mode() !== 'power' ? 'Test' : (TYPE[t] || [t || 'Session'])[0]);
  const typeColor = (t) => `var(--${(TYPE[t] || [0, 'ink-3'])[1]})`;
  const zoneVar = (z) => `var(--${safeId(z.id)}, var(--ink-3))`;
  const zoneFor = (frac) => E.zoneOf(frac, C.zones);
  const statsCache = new Map();
  const stats = (w) => { if (!statsCache.has(w)) statsCache.set(w, E.stats(w)); return statsCache.get(w); };
  const watts = (p) => Math.round(p * ftp());
  const targetW = (p) => (p[0] === p[1] ? `${watts(p[0])}` : `${watts(p[0])}–${watts(p[1])}`);
  const targetPct = (p) => (p[0] === p[1] ? `${Math.round(p[0] * 100)}%` : `${Math.round(p[0] * 100)}–${Math.round(p[1] * 100)}%`);
  const cadence = (c) => (c == null ? '' : Array.isArray(c) ? `${c[0]}–${c[1]}` : `${c}`);
  const mid = (p) => (p[0] + p[1]) / 2;
  const rpeTxt = (z) => (z.rpe[0] === z.rpe[1] ? `${z.rpe[0]}/10` : `${z.rpe[0]}–${z.rpe[1]}/10`);
  const bpm = (r) => (r[0] ? `${r[0]}–${r[1]}` : `under ${r[1]}`);
  const hrOf = (s, test) => (hrBase() ? E.hrRange(s, C.zones, hrBase(), test) : null);
  // The target for one step in the rider's mode: watts, a heart-rate range, or effort out of 10.
  function aim(s, test) {
    const m = mode();
    if (m === 'power') return `${targetW(s.p)} W`;
    const r = m === 'hr' && hrOf(s, test);
    if (r) return `${bpm(r)} bpm`;
    const pre = m === 'hr' ? 'By feel: ' : '';
    if (E.testEffort(s, test)) return 'By feel';
    const z = zoneFor(mid(s.p));
    return z.hr ? `${pre}${rpeTxt(z)}` : `${pre}${pre ? 'all-out' : 'All-out'}, ${rpeTxt(z)}`;
  }
  // Session notes give heart rate as "69 to 83% of threshold"; add bpm when the threshold heart rate is known.
  const hrNote = (t) => {
    const L = hrBase();
    if (!L) return t;
    return t.replace(/(under |about )?(\d+)(?: to (\d+))?% of threshold/g, (m, pre, a, b, i) =>
      (/heart rate[^.]*$/i.test(t.slice(0, i)) ? `${m} (${pre || ''}${Math.round(a / 100 * L)}${b ? ` to ${Math.round(b / 100 * L)}` : ''} bpm)` : m));
  };
  // Indoor and outdoor notes: bpm added, RPE and ERG explained the first time each appears on the page.
  const sessionNotes = (texts) => {
    let rpe = false, erg = false;
    return texts.map((t) => {
      if (!t) return t;
      t = hrNote(t);
      if (!rpe) t = t.replace(/\bRPE \d+(?: to \d+)?/, (m, i) => { rpe = true; return t[i - 1] === '(' ? `${m}, effort out of 10` : `${m} (effort out of 10)`; });
      if (!erg) t = t.replace(/\bERG( mode)?\b/, () => { erg = true; return 'ERG mode (where the trainer sets the resistance for you)'; });
      return t;
    });
  };

  function weekLoad(wk) {
    let tss = 0, sec = 0, n = 0;
    for (const d of wk.days) {
      const w = d.w && C.workouts[d.w];
      if (!w || d.opt) continue;
      const st = stats(w); tss += st.tss; sec += st.seconds; n++;
    }
    return { tss, sec, n };
  }
  const doneKey = (wi, di) => { const d = plan().weeks[wi].days[di]; return `${planKey()}:${wi}:${d && d.src != null ? d.src : di}`; };
  const isDone = (wi, di) => !!(S.done && S.done[doneKey(wi, di)]);
  function progress() {
    let total = 0, done = 0;
    const perWeek = plan().weeks.map((wk, wi) => {
      let t = 0, d = 0;
      wk.days.forEach((day, di) => { if (day.w && !day.opt) { t++; if (isDone(wi, di)) d++; } });
      total += t; done += d;
      return t ? d / t : 0;
    });
    return { total, done, perWeek };
  }

  /* ---------- charts ---------- */
  // Interval profile: blocks in a stretched SVG, labels in HTML so text never scales.
  function profileChart(w, { mini = false } = {}) {
    const flat = E.flatten(w.steps);
    if (!flat.length) return '';
    const T = flat.reduce((a, s) => a + s.d, 0);
    const maxP = Math.max(...flat.flatMap((s) => s.p));
    const top = mini ? Math.max(1.3, maxP) : chartTop(maxP);
    const H = 1000, Y = (p) => H - (p / top) * H;
    let t = 0;
    const blocks = flat.map((s, i) => {
      const x0 = t, x1 = t + s.d; t = x1;
      const z = zoneFor((s.p[0] + s.p[1]) / 2);
      return `<path class="blk" data-i="${i}" style="--i:${Math.min(i, 40)}" fill="${zoneVar(z)}" stroke="${zoneVar(z)}" stroke-width="0.6" vector-effect="non-scaling-stroke" d="M${x0} ${H}L${x0} ${Y(s.p[0]).toFixed(1)}L${x1} ${Y(s.p[1]).toFixed(1)}L${x1} ${H}Z"/>`;
    }).join('');
    const svg = `<svg class="blocks" viewBox="0 0 ${T} ${H}" preserveAspectRatio="none" aria-hidden="true">${blocks}</svg>`;
    if (mini) return `<svg viewBox="0 0 ${T} ${H}" preserveAspectRatio="none" aria-hidden="true">${blocks.replace(/ class="blk"[^>]*?style="[^"]*"/g, '')}</svg>`;

    // The shape is the plan in every mode; only the labels change. % of FTP means nothing without power.
    const m = mode(), grid = [];
    for (let p = 0.25; p < top + 0.001; p += 0.25) {
      if (Math.abs(p - 1) < 0.001) continue;
      grid.push(`<div class="gl" style="top:${((1 - p / top) * 100).toFixed(2)}%">${m === 'power' ? `<span>${Math.round(p * 100)}%</span>` : ''}</div>`);
    }
    const thr = m === 'power' ? `<span>FTP</span><em>${ftp()} W</em>` : `<em>Threshold, ${m === 'hr' ? `${hrBase()} bpm` : rpeTxt(zoneFor(1))}</em>`;
    grid.push(`<div class="gl ftp" style="top:${((1 - 1 / top) * 100).toFixed(2)}%">${thr}</div>`);
    const mins = T / 60;
    const stepMin = [5, 10, 15, 20, 30, 60].find((m) => mins / m <= 8) || 60;
    const ticks = [];
    for (let m = 0, k = 0; m <= mins + 0.01; m += stepMin, k++) ticks.push(`<span class="xt${k % 2 ? ' odd' : ''}${m * 60 > T * 0.97 ? ' end' : ''}" style="left:${((m * 60) / T * 100).toFixed(2)}%">${m === 0 ? '0' : m >= 60 ? hmShort(m) : m + "'"}</span>`);
    const desc = `Interval profile: ${flat.length} steps over ${hm(T)}${m === 'power' ? `, highest target ${Math.round(maxP * 100)}% of FTP` : ''}.`;
    return `<div class="chart" role="img" aria-label="${esc(desc)}" data-chart>${grid.join('')}${svg}<div class="base"></div>${ticks.join('')}<div class="chart-tip" hidden></div></div>`;
  }
  const chartTop = (maxP) => Math.max(1.25, Math.ceil((maxP + 0.1) * 4) / 4);
  const hmShort = (m) => `${Math.floor(m / 60)}h${m % 60 ? pad(m % 60) : ''}`;

  function bindChart(root, w) {
    const el = $('[data-chart]', root);
    if (!el) return;
    const flat = E.flatten(w.steps), tip = $('.chart-tip', el);
    el.addEventListener('mousemove', (e) => {
      const b = e.target.closest('.blk');
      if (!b) { tip.hidden = true; return; }
      const s = flat[+b.dataset.i], r = el.getBoundingClientRect();
      tip.textContent = `${s.t || 'Step'} · ${dur(s.d)} · ${aim(s, w.type === 'test')}`;
      tip.style.left = `${Math.min(Math.max(e.clientX - r.left, 80), r.width - 80)}px`;
      tip.style.top = `${e.clientY - r.top}px`;
      tip.hidden = false;
    });
    el.addEventListener('mouseleave', () => { tip.hidden = true; });
  }

  function loadChart(sel, { link = true } = {}) {
    const weeks = plan().weeks;
    const loads = weeks.map(weekLoad);
    const max = Math.max(...loads.map((l) => l.tss), 1);
    const now = configured() ? currentWeek() : 0;
    const cols = loads.map((l, i) => {
      const tag = link ? 'a' : 'div';
      const attrs = link ? ` href="#week-${i + 1}" aria-label="Week ${i + 1}: ${l.tss} TSS, ${hm(l.sec)}"` : '';
      return `<${tag} class="lc-col${i + 1 === sel ? ' sel' : ''}${i + 1 === now ? ' now' : ''}"${attrs}>
        <span class="lc-v">${l.tss}</span>
        <span class="lc-b"><i style="height:${(l.tss / max * 100).toFixed(1)}%"></i></span>
        <span class="lc-w">${i + 1}</span>
        <span class="lc-p">${esc(weeks[i].focus || '')}</span>
        <span class="lc-h">${hm(l.sec)}</span>
      </${tag}>`;
    }).join('');
    return `<div class="lc${link ? '' : ' static'}" style="--n:${weeks.length}">${cols}</div>`;
  }

  /* ---------- downloads ---------- */
  let fitSdk, fflate;
  const loadFit = () => (fitSdk ||= import(CDN.fit));
  const loadZip = () => (fflate ||= import(CDN.zip));

  async function zipBlob(files) { // files: { name: Uint8Array|string }
    const { zipSync, strToU8 } = await loadZip();
    const input = {};
    for (const [n, v] of Object.entries(files)) input[n] = typeof v === 'string' ? strToU8(v) : v;
    return new Blob([zipSync(input, { level: 6 })], { type: 'application/zip' });
  }

  // One save path for every file. In a claude.ai artifact it uses the downloads capability; elsewhere an <a download>.
  async function saveFile(filename, blob) {
    if (window.claude && typeof window.claude.use === 'function') {
      let d = null;
      try { d = await window.claude.use('downloads'); } catch { d = null; }
      if (d) {
        const attempt = async (name, b) => {
          try { return await d.save({ filename: name, data: b }); }
          catch (e) {
            // The contract takes a Blob; if a host ever refuses one, hand it the bytes instead.
            if (e && (e.code === 'bad_request' || e.code === 'transform_error')) return d.save({ filename: name, data: new Uint8Array(await b.arrayBuffer()) });
            throw e;
          }
        };
        try { await attempt(filename, blob); return 'saved'; }
        catch (e) {
          // Device formats (.fit .zwo .mrc .erg) are not on the artifact allowlist: deliver them inside a .zip instead.
          if (e && e.code === 'rejected_extension' && !/\.zip$/i.test(filename)) {
            const z = await zipBlob({ [filename]: new Uint8Array(await blob.arrayBuffer()) });
            await attempt(filename.replace(/\.[^.]+$/, '') + '.zip', z);
            return 'zipped';
          }
          throw e;
        }
      }
    }
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: filename, rel: 'noopener' });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return 'saved';
  }

  function saveError(e) {
    const code = e && e.code;
    if (code === 'declined') return 'No problem: nothing was saved.';
    if (code === 'rate_limited') return 'A save prompt is already open. Finish that one, then try again.';
    if (code === 'host_unavailable') return 'This app can\'t save files. Open the course in a browser on a computer to download it.';
    if (code === 'too_large') return 'That file is too large to save here.';
    if (e && /import|fetch|module/i.test(String(e.message))) return 'The export tools didn\'t load. Check your connection and try again.';
    return 'This file couldn\'t be saved here. Try again, or open the course on its own page.';
  }

  const fileBase = (w) => `cws-${E.slug(w.name)}`;
  // .FIT follows the rider's mode; .ZWO .MRC .ERG drive a smart trainer, which works in power.
  const fitOpts = () => (mode() === 'power' ? undefined : { mode: mode(), lthr: hrBase(), zones: C.zones });
  async function buildFile(w, fmt) {
    if (fmt === 'fit') return [`${fileBase(w)}.fit`, new Blob([E.toFIT(w, ftp(), await loadFit(), fitOpts())], { type: 'application/octet-stream' })];
    if (fmt === 'zwo') return [`${fileBase(w)}.zwo`, new Blob([E.toZWO(w)], { type: 'application/xml' })];
    if (fmt === 'mrc') return [`${fileBase(w)}.mrc`, new Blob([E.toMRC(w)], { type: 'text/plain' })];
    if (fmt === 'erg') return [`${fileBase(w)}.erg`, new Blob([E.toERG(w, ftp())], { type: 'text/plain' })];
    throw new Error('unknown format');
  }
  // The whole plan as a printable page: the browser's Save as PDF turns it into the rider's PDF (riders with a plan only).
  function printPlan() {
    const pl = plan(), m = mode(), f = ftp(), L = hrBase(), site = location.href.split(/[?#]/)[0];
    const target = (z, i) => {
      const last = i === C.zones.length - 1;
      if (m === 'power') return last ? `${lowW(i)}+ W` : `${lowW(i)}–${Math.round(z.hi * f)} W`;
      if (m === 'hr' && z.hr && L) return z.hr[0] ? `${Math.round(z.hr[0] * L)}–${Math.round(z.hr[1] * L)} bpm` : `under ${Math.round(z.hr[1] * L)} bpm`;
      return `effort ${rpeTxt(z)}`;
    };
    const zones = C.zones.map((z, i) => `<tr><th><i style="background:${zoneVar(z)}"></i>${esc(z.id.toUpperCase())} ${esc(z.name)}</th><td>${target(z, i)}</td><td>${esc(z.feel || '')}</td></tr>`).join('');
    const weeks = pl.weeks.map((wk, wi) => {
      const load = weekLoad(wk), test = wk.days.find((d) => d.w && C.workouts[d.w] && C.workouts[d.w].type === 'test');
      const note = String(wk.note || '').replace(/\b(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b/, (x) => (test ? `${FULL_DAY[test.day] || test.day}` : x));
      const rows = wk.days.map((d, di) => {
        const date = dateOf(wi, di), w = d.w && C.workouts[d.w], when = `${DOW[date.getDay()]} ${date.getDate()} ${MON[date.getMonth()]}`;
        if (!w) return `<tr class="pp-rest"><th>${when}</th><td>Rest. Off the bike.</td><td></td></tr>`;
        const steps = E.flatten(w.steps).length ? stepLine(w.steps, w.type === 'test') : '';
        return `<tr><th>${when}</th><td><a href="${site}#workout-${safeId(d.w)}">${esc(w.name)}</a><span class="pp-meta">${esc(typeName(w.type))}${d.opt ? ' · optional' : ''} · ${hm(stats(w).seconds)}</span>
          <p class="pp-why">${md(w.purpose || w.summary || '')}</p>
          ${steps ? `<p class="pp-steps">${steps}</p>` : ''}</td><td class="pp-box" aria-label="Done"></td></tr>`;
      }).join('');
      return `<section class="pp-week"><h2>Week ${wi + 1} · ${esc(String(wk.title || '').replace(/^Week \d+:\s*/, ''))}</h2>
        <p class="pp-sum">${hm(load.sec)} riding · ${load.n} sessions · ${fmtDate(dateOf(wi, 0), false)} – ${fmtDate(dateOf(wi, 6), false)}</p>
        <p class="pp-note">${md(note)}</p><table class="pp-days">${rows}</table></section>`;
    }).join('');
    return `<header class="pp-cover"><p class="pp-brand">Cycle with Sam</p><h1>Your eight weeks</h1>
      <p>${[esc(PLAN_NAME[planKey()] || ''), esc(pl.label.toLowerCase()), numbersLine(), `starts ${fmtDate(start())}`].filter(Boolean).join(' · ')}</p>
      <p>This PDF is a backup to keep or print, and you can tick each session as you ride it. Your plan works best online, with the lessons, every session in full and your progress saved. Open it here: <a href="${esc(planLink())}">${esc(site.replace(/^https?:\/\//, ''))}</a></p></header>
      <section class="pp-zones"><h2>Your zones</h2><table>${zones}</table></section>${weeks}`;
  }
  // One session's steps on one line, repeats kept together: "10 min Warm up 113–175 W · 3 × (12 min Tempo 208 W, 4 min Easy 138 W)".
  function stepLine(steps, test, sep = ' · ') {
    const len = (sec) => (sec % 60 ? `${Math.floor(sec / 60)}:${pad(sec % 60)}` : `${sec / 60} min`);
    return steps.map((s) => (s.repeat ? `<b>${s.repeat} ×</b> (${stepLine(s.steps, test, ', ')})`
      : esc(`${len(s.d)} ${s.t || ''} ${aim(s, test)}${s.c != null ? ` @ ${E.cadText(s.c)}` : ''}`.replace(/\s+/g, ' ').trim()))).join(sep);
  }
  function savePdf() {
    let pp = document.getElementById('printPlan');
    if (!pp) { pp = document.createElement('div'); pp.id = 'printPlan'; document.body.append(pp); }
    pp.innerHTML = printPlan();
    const title = document.title;
    document.title = `Cycle with Sam - ${PLAN_NAME[planKey()] || 'your'} plan`; // the browser names the PDF after the page title
    document.documentElement.classList.add('pp-on');
    addEventListener('afterprint', () => { document.documentElement.classList.remove('pp-on'); document.title = title; }, { once: true });
    tally('pdf', true);
    print();
  }
  function buildICS() {
    return new Blob([E.toICS(plan(), start(), C.workouts, ftp(), `${C.meta.title} · ${plan().label}`, mode() === 'power' ? null : (s, w) => aim(s, w.type === 'test'))], { type: 'text/calendar' });
  }
  async function buildZip(wis) { // the given weeks, all four formats, one folder per format
    const sdk = await loadFit(), files = {};
    for (const wi of wis) plan().weeks[wi].days.forEach((d, di) => {
      const w = d.w && C.workouts[d.w];
      if (!w || !E.flatten(w.steps).length) return;
      const n = `w${wi + 1}-${pad(di + 1)}-${d.day.toLowerCase()}-${E.slug(w.name)}`;
      files[`garmin-fit/${n}.fit`] = E.toFIT(w, ftp(), sdk, fitOpts());
      files[`zwift-zwo/${n}.zwo`] = E.toZWO(w);
      files[`mrc/${n}.mrc`] = E.toMRC(w);
      files[`erg/${n}.erg`] = E.toERG(w, ftp());
    });
    return zipBlob(files);
  }

  async function runExport(btn, msgEl, job) {
    if (!isPremium()) {
      msgEl.innerHTML = `${icon('lock')} Device files are part of Premium. <a href="#premium">See what's included</a>${CHECKOUT_URL ? '' : LIVE ? ', and leave your email to hear when it\'s on sale' : ', or leave your email there to preview them'}.`;
      msgEl.hidden = false; msgEl.querySelector('svg').style.cssText = 'width:14px;height:14px;display:inline;vertical-align:-2px';
      return;
    }
    btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    try {
      const [name, blob] = await job();
      const how = await saveFile(name, blob);
      msgEl.hidden = true;
      toast(how === 'zipped' ? `Saved ${name} inside a .zip. Unzip it, then follow the steps for your device.` : `Saved ${name}`);
    } catch (e) {
      console.warn('export failed', e);
      msgEl.textContent = saveError(e); msgEl.hidden = false;
    } finally { btn.disabled = false; btn.removeAttribute('aria-busy'); }
  }

  /* ---------- sign-ups ---------- */
  // Kept in this browser first; then, where they exist, the artifact's db (signups/<user id>) and the owner's endpoint.
  // Never in the URL, the console or a file name. Called only from a form submit.
  const validEmail = (v) => v.length <= 254 && /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(v);
  const within = (p) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('timeout')), 10000); })]).finally(() => clearTimeout(t)); };
  async function saveSignup({ email, source, plan, mode, news }) {
    const sources = [...new Set([...((S.signup && S.signup.sources) || []), source])];
    const doc = { email, source, sources, plan, mode, news: !!news, at: new Date().toISOString() };
    S.signup = { ...doc, sent: (S.signup && S.signup.sent) || [] };
    save();
    const sent = [];
    if (SIGNUP_ENDPOINT) {
      try {
        // START goes as dd-mm-yyyy: the Brevo form rejects the whole sign-up on any other date format.
        const body = new URLSearchParams({ EMAIL: email, PLAN: plan, MODE: mode, NEWS: news ? 'yes' : 'no', REST: S.days ? 'Custom' : S.rest || 'Mon', START: S.start ? S.start.split('-').reverse().join('-') : '', LINK: planLink(), email_address_check: '', locale: 'en' });
        const r = await within(fetch(SIGNUP_ENDPOINT, { method: 'POST', body }));
        if (r.ok && (await r.json()).success) sent.push('brevo');
      } catch { /* offline or refused: the email stays in this browser */ }
    }
    try {
      if (window.claude && typeof window.claude.use === 'function') {
        const [db, user] = await within(Promise.all([window.claude.use('db'), window.claude.use('user')]));
        const id = db && user && typeof user.id === 'function' ? await within(user.id()) : null;
        if (id) {
          const ref = db.doc(`signups/${id}`);
          const snap = await within(ref.get()); // read first: a second sign-up keeps the earlier sources
          const prev = snap.exists ? snap.data() : null;
          await within(ref.set({ ...doc, sources: [...new Set([...((prev && prev.sources) || []), ...sources])] }));
          sent.push('claude');
        }
      }
    } catch { /* no db here, or it said no: the email stays in this browser only */ }
    S.signup.sent = [...new Set([...S.signup.sent, ...sent])];
    S.signup.failed = !!SIGNUP_ENDPOINT && !sent.includes('brevo'); // no confirm email is coming: the check-email page says so
    save();
    return sent;
  }
  const emailBox = (id) => `<div class="inputs"><div class="input input-wide"><label for="${id}">Email</label><div class="box"><input id="${id}" name="email" type="email" autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false" maxlength="254" required value="${esc((S.signup && S.signup.email) || '')}" placeholder="name@example.com"></div></div></div>`;

  let toastT;
  function toast(text) {
    const t = $('#toast');
    t.textContent = text; t.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3800);
  }

  /* ---------- shared bits ---------- */
  const premBadge = () => (isPremium() ? '' : `<span class="badge">${icon('lock')}Premium</span>`);
  const zoneKey = (w) => {
    const used = new Set(E.flatten(w.steps).map((s) => zoneFor((s.p[0] + s.p[1]) / 2).id));
    return `<div class="zone-key">${C.zones.filter((z) => used.has(z.id)).map((z) => `<span><i class="swatch" style="--c:${zoneVar(z)}"></i>${esc(z.name)}</span>`).join('')}</div>`;
  };
  const numbersLine = () => (mode() === 'feel' ? 'Riding by feel'
    : mode() === 'hr' ? `Threshold heart rate ${hrBase()} bpm${lthr() ? '' : ' (placeholder until your test)'}`
    : `${ftp()} W FTP${ftpIsEstimate() ? ' (estimate)' : ''}`);
  const hoursLabel = (k) => esc(C.plans[k].label);
  const PLAN_NAME = { low: 'Low hours', mid: 'Mid hours', high: 'High hours' };
  const TP_PLAN = { low: 722279, mid: 722278, high: 722280 }; // TrainingPeaks store plan ids (STORES.md)

  /* ================= views ================= */

  // A plan's week 1 in numbers: rides, off-bike sessions, and each day's riding time (for the little week shape).
  function weekShape(k) {
    const days = C.plans[k].weeks[0].days.map((d) => (d.w && !d.opt && C.workouts[d.w]) || null);
    const rides = days.filter((w) => w && w.type !== 'strength').length, off = days.filter((w) => w && w.type === 'strength');
    return { rides, off, secs: days.map((w) => (w && w.type !== 'strength' ? stats(w).seconds : 0)), strength: days.map((w) => !!w && w.type === 'strength') };
  }
  const offWord = (off) => (!off.length ? '' : off.length === 1 ? ` + ${off[0].minutes || 15} min ${esc(off[0].name.replace(/\s*\d+$/, '').toLowerCase())}` : ` + ${off.length} off-bike`);

  function viewHome() {
    const keys = planKeys(), weeks = plan().weeks;
    const hw = Object.entries(C.workouts).find(([k]) => k === 'tempo-2x20') || Object.entries(C.workouts).find(([, w]) => w.type === 'tempo' && w.purpose && w.steps?.length);
    const hst = hw && stats(hw[1]);
    const shapes = Object.fromEntries(keys.map((k) => [k, weekShape(k)]));
    const top = Math.max(...keys.flatMap((k) => shapes[k].secs), 1);
    const plans = keys.map((k) => {
      const pl = C.plans[k], sh = shapes[k];
      return `<li class="pl">
        <p class="pl-name">${PLAN_NAME[k]}</p>
        <p class="pl-h">${pl.hours.join('–')}<small> h a week</small></p>
        <div class="pl-week" aria-hidden="true">${sh.secs.map((x, i) => `<span${sh.strength[i] ? ' class="s"' : ''}><i style="height:${sh.strength[i] ? 8 : (x / top * 100).toFixed(1)}%"></i><b>${'MTWTFSS'[i]}</b></span>`).join('')}</div>
        <p class="pl-n">${sh.rides} rides${offWord(sh.off)}</p>
      </li>`;
    }).join('');
    // Phase band under the load chart: the test, the build blocks, the easy week, the retest.
    const phase = (w, i) => (i === 0 ? 'Test' : i === weeks.length - 1 ? 'Retest' : /recover|easy/i.test(w.focus || '') ? 'Easy' : 'Build');
    const band = [];
    weeks.forEach((w, i) => { const p = phase(w, i); if (band.length && band[band.length - 1].p === p) band[band.length - 1].n++; else band.push({ p, n: 1 }); });
    const tick = `<span class="tick" role="img" aria-label="Included">${icon('check')}</span>`;
    const row = (what, prem = tick) => `<tr><th scope="row">${what}</th><td><span class="sr">Not included</span></td><td>${prem}</td></tr>`;
    return `
    <section class="hero">
      <div class="hero-copy">
        <h1>A training plan that explains itself</h1>
        <p class="lede">Eight weeks of structured cycling. Every session tells you what it's for.</p>
        <p class="hero-note">No power meter needed: ride by heart rate or feel.</p>
        <div class="hero-cta">
          <a class="btn btn-primary" href="#setup">Start free ${icon('right')}</a>
          <button class="btn btn-line" type="button" id="toOptions">Compare free and premium</button>
        </div>
      </div>
    </section>

    <section class="sec"><div class="wrap">
      <div class="sec-stack"><h2 class="h-md">Three plans, by the hours you have</h2><p>For amateur road riders, new to structured training or not.</p></div>
      <ul class="plans">${plans}</ul>
    </div></section>

    <section class="sec"><div class="wrap arc">
      <div class="arc-copy">
        <h2 class="h-md">Test, build, retest</h2>
        <p>Week 1's test sets every target. Most of your riding is easy, week 4 eases off, and week ${weeks.length} tapers into the retest.</p>
        <ul class="gets">
          <li><b>${Object.keys(C.workouts).length}</b><span>workouts, each with why and how to ride it indoors or out</span></li>
          <li><b>${C.lessons.length}</b><span>lessons, one a week, about ${Math.round(C.lessons.reduce((a, l) => a + (+l.minutes || 0), 0) / C.lessons.length)} minutes each</span></li>
          <li><b>3</b><span>ways to ride: power, heart rate or feel</span></li>
        </ul>
      </div>
      <figure class="panel arc-fig">
        <div class="panel-head"><h3>Training load by week</h3><span class="muted">${esc(plan().label)} · TSS</span></div>
        ${loadChart(0, { link: false })}
        <div class="lc-band" style="--n:${weeks.length}">${band.map((x) => `<span style="grid-column:span ${x.n}">${x.p}</span>`).join('')}</div>
      </figure>
    </div></section>

    <section class="sec" id="options"><div class="wrap">
      <div class="sec-stack"><h2 class="h-md">Free or premium</h2><p>The same course. Premium gives you every session as files to load into intervals.icu, TrainingPeaks, Zwift or your Garmin, and on to whatever you ride with.</p></div>
      <table class="cmp">
        <thead><tr><td></td><th scope="col">Free</th><th scope="col">Premium</th></tr></thead>
        <tbody>
          <tr class="both"><th scope="row">Every plan, workout and lesson, in your watts, heart rate or effort</th><td colspan="2">Both</td></tr>
          ${row('<b>.FIT</b> for Garmin Edge and Forerunner')}
          ${row('<b>.ZWO</b> for Zwift and TrainingPeaks')}
          ${row('<b>.MRC</b> and <b>.ERG</b> for TrainerRoad, Rouvy and intervals.icu')}
          ${row('Whole plan as a calendar, any week in one download')}
          ${row('One-tap sending to intervals.icu', '<span class="soon">Coming soon</span>')}
        </tbody>
      </table>
      <div class="cmp-go"><a class="btn btn-primary" href="#setup">Start free ${icon('right')}</a><a class="btn btn-ink" href="#premium">See premium</a></div>
    </div></section>

    <section class="sec" id="trainingpeaks"><div class="wrap">
      <div class="sec-stack"><h2 class="h-md">Already on TrainingPeaks?</h2><p>The same plan is in the TrainingPeaks store. Buy it there and every session lands straight in your TrainingPeaks calendar, then syncs to your Garmin, Wahoo or Zwift. It works with a free TrainingPeaks account. $19.99, paid once.</p></div>
      <div class="cmp-go">${keys.map((k) => `<a class="btn btn-line" data-tp="${k}" href="https://www.trainingpeaks.com/training-plans/cycling/tp-${TP_PLAN[k]}" target="_blank" rel="noopener">${PLAN_NAME[k]}, ${C.plans[k].hours.join('–')} h a week ${icon('right')}</a>`).join('')}</div>
    </div></section>
      ${hw ? `<section class="sec"><div class="wrap">
      <div class="sec-stack"><h2 class="h-md">What a session looks like</h2><p>Every session comes with its why. Here's one from the build weeks.</p></div>
      <figure class="hero-shot sample">
        <div class="hs-head"><p class="hs-name">${esc(hw[1].name)}</p><p class="hs-meta"><i class="swatch" style="--c:${typeColor(hw[1].type)}"></i>${esc(typeName(hw[1].type))} · ${hm(hst.seconds)}</p></div>
        ${profileChart(hw[1])}
        <figcaption class="hs-why"><p class="who">Why this session</p><p class="q">${md(hw[1].purpose)}</p>
          <a class="link-arrow" href="#workout-${safeId(hw[0])}">See the whole session ${icon('right')}</a></figcaption>
      </figure>
    </div></section>` : ''}
`;
  }

  function viewSetup() {
    const k = planKey();
    const st = S.start || isoDate(nextMonday());
    const unknown = !!S.configured && !S.ftp;
    const m = mode(), hrUnknown = !!S.configured && m === 'hr' && !lthr();
    const modes = [['power', 'Power meter or smart trainer', 'Targets in watts'], ['hr', 'Heart-rate strap', 'Targets in beats per minute'], ['feel', 'Neither: I\'ll go by feel', 'Targets as effort out of 10']]
      .map(([v, n, d]) => `<label class="plan-opt"><input type="radio" name="mode" value="${v}" ${v === m ? 'checked' : ''}><span class="po-name">${n}</span><span class="po-hours">${d}</span></label>`).join('');
    const box = (id, label, val, ph, unit, extra = '') => `<div class="input"><label for="${id}">${label}</label><div class="box"><input id="${id}" type="number" inputmode="numeric" ${extra} value="${esc(val || '')}" placeholder="${ph}"><span class="unit">${unit}</span></div></div>`;
    const opts = ['low', 'mid', 'high'].map((p) => {
      const pl = C.plans[p], sh = pl && weekShape(p);
      return `<label class="plan-opt">
        <input type="radio" name="plan" value="${p}" ${p === k ? 'checked' : ''} ${pl ? '' : 'disabled'}>
        <span class="po-name">${PLAN_NAME[p]}</span>
        <span class="po-hours">${pl ? esc(pl.label) : 'Not in this sample'}</span>
        ${pl ? `<span class="po-meta">${sh.rides} rides${offWord(sh.off)}</span>` : ''}
      </label>`;
    }).join('');
    return `<div class="wrap">
      <header class="page-head"><h1 class="h-lg">Set up your eight weeks</h1>${configured() ? '' : `<p style="margin-top:16px"><a class="link-arrow" href="#week-1">Not sure yet? See an example week ${icon('right')}</a></p>`}</header>
      <div class="setup">
        <form class="setup-form" id="setupForm" novalidate>
          <fieldset class="field-group">
            <legend>What do you ride with?</legend>
            <div class="plan-opts">${modes}</div>
          </fieldset>

          <fieldset class="field-group">
            <legend>How much time do you have?</legend>
            <p class="field-help">Pick what you've ridden in a normal week lately, or at most an hour more.</p>
            <div class="plan-opts">${opts}</div>
          </fieldset>

          <fieldset class="field-group" data-for="power">
            <legend>Your FTP</legend>
            <p class="field-help">Roughly the power you can hold for an hour. A figure from Zwift, Garmin or intervals.icu is fine.</p>
            <div class="inputs">
              <div class="input" id="ftpWrap"><label for="ftp">FTP</label><div class="box"><input id="ftp" name="ftp" type="number" inputmode="numeric" min="50" max="600" value="${esc(S.ftp || '')}" placeholder="250"><span class="unit">W</span></div></div>
              <div class="input"><label for="lthr">Threshold heart rate (optional)</label><div class="box"><input id="lthr" name="lthr" type="number" inputmode="numeric" min="100" max="220" value="${esc(S.lthr || '')}" placeholder="165"><span class="unit">bpm</span></div></div>
            </div>
            <label class="check"><input type="checkbox" id="unknown" ${unknown ? 'checked' : ''}> I don't know: I'll test in week 1</label>
            <div class="estimate" id="estimate" ${unknown ? '' : 'hidden'}>
              <div class="inputs"><div class="input"><label for="weight">Your weight</label><div class="box"><input id="weight" name="weight" type="number" inputmode="decimal" min="35" max="160" value="${esc(S.weight || '')}" placeholder="72"><span class="unit">kg</span></div></div>
              <p id="estOut" style="flex:1;min-width:220px"></p></div>
            </div>
          </fieldset>

          <fieldset class="field-group" data-for="hr">
            <legend>Your threshold heart rate</legend>
            <p class="field-help">Roughly the highest average you could hold for an hour. A figure from Garmin or intervals.icu is fine.</p>
            <div class="inputs">${box('hrT', 'Threshold heart rate', S.lthr, HR_PLACEHOLDER, 'bpm', 'min="100" max="220"')}</div>
            <label class="check"><input type="checkbox" id="hrUnknown" ${hrUnknown ? 'checked' : ''}> I don't know: I'll test in week 1</label>
            <div class="estimate" id="hrEst" ${hrUnknown ? '' : 'hidden'}>
              <div class="inputs">${box('hr20', 'Recent hard 20-minute average (optional)', '', 175, 'bpm', 'min="100" max="230"')}
              <p id="hrEstOut" style="flex:1;min-width:220px"></p></div>
            </div>
          </fieldset>

          <fieldset class="field-group">
            <legend>Which days can you train?</legend>
            <p class="field-help">Sessions only go on the days you pick. The long ride goes on your last weekend day.</p>
            <div class="plan-opts day-opts">${E.DAYS7.map((d, i) => `<button type="button" class="plan-opt" data-day="${i}" aria-pressed="false"><span class="po-name">${d}</span></button>`).join('')}</div>
            <p class="day-key" aria-hidden="true"><span><i class="dk-on"></i>I can train</span><span><i></i>Rest day</span></p>
            <p class="field-note" id="daysHint" aria-live="polite"></p>
          </fieldset>

          <fieldset class="field-group">
            <legend>When do you start?</legend>
            <p class="field-help">A Monday keeps the days in line with the calendar.</p>
            <div class="inputs"><div class="input"><label for="start">Start date</label><div class="box"><input id="start" name="start" type="date" value="${esc(st)}"></div></div></div>
          </fieldset>

          <fieldset class="field-group">
            <legend>Your email</legend>
            <p class="field-help">Your plan is free. We'll email you when your week starts and when there's something worth knowing.</p>
            ${emailBox('email')}
            <label class="check"><input type="checkbox" id="news" ${S.signup && S.signup.news ? 'checked' : ''}> Get new plans first, with a subscriber discount</label>
            <p class="field-note">We email you about this course, and about new plans only if you tick the box. Unsubscribe any time.</p>
          </fieldset>

          <button class="btn btn-primary" type="submit">Build my plan ${icon('right')}</button>
          <p class="form-err" id="formErr" role="alert"></p>
        </form>
        <aside class="setup-aside">
          <p class="aside-line">Every target comes from your numbers. Guessing? The week 1 test sets them properly.</p>
        </aside>
      </div>
    </div>`;
  }

  function bindSetup(root) {
    const f = $('#setupForm', root), unk = $('#unknown', root), est = $('#estimate', root), out = $('#estOut', root);
    const ftpIn = $('#ftp', root), wIn = $('#weight', root);
    const hrIn = $('#hrT', root), hrUnk = $('#hrUnknown', root), hr20 = $('#hr20', root), emailIn = $('#email', root);
    const pickedMode = () => (f.querySelector('input[name=mode]:checked') || {}).value || 'power';
    const upd = () => {
      root.querySelectorAll('[data-for]').forEach((x) => { x.hidden = x.dataset.for !== pickedMode(); });
      est.hidden = !unk.checked;
      ftpIn.disabled = unk.checked;
      const kg = +wIn.value;
      out.textContent = kg >= 35 ? `Placeholder FTP: ${Math.round(2.5 * kg)} W (2.5 W per kg). Your week 1 test replaces it.` : 'Enter your weight for a placeholder FTP of 2.5 W per kg until you test.';
      $('#hrEst', root).hidden = !hrUnk.checked;
      hrIn.disabled = hrUnk.checked;
      const h = Math.round(+hr20.value * 0.95);
      $('#hrEstOut', root).textContent = h >= 100 && h <= 220 ? `Threshold heart rate: ${h} bpm (95% of it). Your week 1 test checks it.` : `Until you test, targets use ${HR_PLACEHOLDER} bpm, labelled as a placeholder.`;
    };
    // Training days: start from the rider's saved days, or the days their plan uses as written, until they tick something.
    const pickedPlan = () => (f.querySelector('input[name=plan]:checked') || {}).value || planKey();
    const usual = (p) => E.planDays(restPlan(p));
    const need = (p) => E.daysNeeded(C.plans[p]);
    let days = 0, touched = false;
    const updDays = () => {
      const p = pickedPlan();
      if (!touched) days = S.days && E.dayCount(S.days) >= need(p) ? S.days : usual(p);
      root.querySelectorAll('[data-day]').forEach((b) => b.setAttribute('aria-pressed', String(!!(days & (1 << b.dataset.day)))));
      const short = need(p) - E.dayCount(days);
      $('#daysHint', root).textContent = short > 0 ? `This plan has ${need(p)} sessions a week, so pick ${short} more day${short > 1 ? 's' : ''}${p === 'low' || !C.plans.low ? '' : `, or choose ${PLAN_NAME.low} for ${need('low')}`}.` : '';
      f.querySelector('button[type=submit]').disabled = short > 0;
    };
    root.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => { touched = true; days ^= 1 << b.dataset.day; updDays(); }));
    f.addEventListener('change', updDays);
    f.addEventListener('change', upd); f.addEventListener('input', upd); upd(); updDays();
    emailIn.addEventListener('input', () => emailIn.removeAttribute('aria-invalid'));
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const err = $('#formErr', root), m = pickedMode();
      const p = (f.querySelector('input[name=plan]:checked') || {}).value;
      const ftpV = Math.round(+ftpIn.value), kg = +wIn.value, l = Math.round(+$('#lthr', root).value), d = parseDate($('#start', root).value);
      const hrV = Math.round(+hrIn.value), hrEst = hr20.value ? Math.round(+hr20.value * 0.95) : 0, email = emailIn.value.trim();
      if (!p) return (err.textContent = 'Choose a plan.');
      if (m === 'power') {
        if (!unk.checked && !(ftpV >= 50 && ftpV <= 600)) { ftpIn.focus(); return (err.textContent = 'Enter an FTP between 50 and 600 W, or tick "I don\'t know".'); }
        if (unk.checked && !(kg >= 35 && kg <= 160)) { wIn.focus(); return (err.textContent = 'Enter your weight in kg (35 to 160) for the placeholder.'); }
        if ($('#lthr', root).value && !(l >= 100 && l <= 220)) return (err.textContent = 'Threshold heart rate should be between 100 and 220 bpm, or left empty.');
      }
      if (m === 'hr') {
        if (!hrUnk.checked && !(hrV >= 100 && hrV <= 220)) { hrIn.focus(); return (err.textContent = 'Enter a threshold heart rate between 100 and 220 bpm, or tick "I don\'t know".'); }
        if (hrUnk.checked && hr20.value && !(hrEst >= 100 && hrEst <= 220)) { hr20.focus(); return (err.textContent = 'That 20-minute heart rate looks off. Enter it in beats per minute, or leave it empty.'); }
      }
      if (!d) return (err.textContent = 'Pick a start date.');
      if (!validEmail(email)) { emailIn.setAttribute('aria-invalid', 'true'); emailIn.focus(); return (err.textContent = 'Enter your email address, like name@example.com.'); }
      const nums = m === 'power' ? { ftp: unk.checked ? 0 : ftpV, weight: unk.checked ? kg : (S.weight || 0), lthr: l || 0 }
        : m === 'hr' ? { lthr: hrUnk.checked ? hrEst : hrV } : {};
      if (E.dayCount(days) < need(p)) return (err.textContent = `Pick at least ${need(p)} days you can train.`);
      const usualDays = days === usual(p); // unchanged: keep the layout the rider already had, rest day included
      // On the public site the plan opens only once the email is confirmed. Riders from before the gate (verified unset) stay open.
      const open = !LIVE || !!S.purchase || S.verified === true || (S.verified === undefined && configured());
      // Already confirmed with this email: posting again would only make Brevo send another confirm email.
      const resave = S.verified === true && (!S.signup || String(S.signup.email || '').toLowerCase() === email.toLowerCase()); // no signup here: a device opened from the rider's plan link
      Object.assign(S, { mode: m, plan: p, ...nums, start: isoDate(d), days: usualDays ? '' : days, rest: usualDays ? S.rest || '' : '', configured: true, verified: LIVE ? open : S.verified });
      save();
      if (!resave) {
        saveSignup({ email, source: 'free', plan: p, mode: m, news: $('#news', root).checked }).then(() => { if (locked()) render(true); }); // in the background
        tally('signup', true);
      }
      location.hash = `#week-${currentWeek()}`;
      toast(resave ? 'Plan updated.' : open ? 'You\'re in. Your plan is ready.' : 'Nearly there. Confirm your email to unlock weeks 2 to 8.');
    });
  }

  function viewWeek(n) {
    const pl = plan();
    n = Math.min(Math.max(n || currentWeek(), 1), pl.weeks.length);
    S.lastWeek = n; save();
    const wi = n - 1, wk = pl.weeks[wi], load = weekLoad(wk), pr = progress();
    // The week notes name the test day as written ("on Tuesday"); name the day it sits on now.
    const test = wk.days.find((d) => d.w && C.workouts[d.w] && C.workouts[d.w].type === 'test');
    const note = String(wk.note || '').replace(/\b(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b/, (x) => (test ? `${FULL_DAY[test.day] || test.day}` : x));
    const now = configured() ? currentWeek() : 0, t = today();
    const lesson = C.lessons.find((l) => l.week === n);
    const shut = n > 1 && !hasPlan(); // week 1 is open to all; later sessions need the email
    const weeksNav = pl.weeks.map((w, i) => {
      const done = pr.perWeek[i];
      return `<a href="#week-${i + 1}" ${i === wi ? 'aria-current="true"' : ''} class="${i + 1 === now ? 'is-now' : ''}" aria-label="Week ${i + 1}, ${esc(w.focus || '')}${i + 1 === now ? ', this week' : ''}">
        <span class="wn">${i + 1}</span><span class="wp">${esc(w.focus || '')}</span>${done ? `<span class="wd">${Math.round(done * 100)}%</span>` : ''}</a>`;
    }).join('');
    const days = wk.days.map((d, di) => {
      const date = dateOf(wi, di), w = d.w && C.workouts[d.w], done = isDone(wi, di);
      const head = `<div class="day-date"><b>${esc(DOW[date.getDay()])}</b><span>${date.getDate()} ${MON[date.getMonth()]}</span></div>`;
      const tick = `<button type="button" class="day-tick" data-done="${wi}:${di}" aria-pressed="${done}" aria-label="${done ? 'Done' : 'Mark done'}: ${esc(DOW[date.getDay()])}">${icon('check')}</button>`;
      const cls = `day${sameDay(date, t) ? ' is-today' : ''}${done ? ' is-done' : ''}`;
      if (!w) return `<div class="${cls} is-rest"><div class="day-top">${head}</div><div class="day-body"><p class="day-rest">Rest</p><p>Off the bike. Sleep, eat, walk.</p></div></div>`;
      const st = stats(w), flat = E.flatten(w.steps);
      return `<div class="${cls}"><div class="day-top">${head}${tick}</div><div class="day-body">
        <span class="day-type"><i class="swatch" style="--c:${typeColor(w.type)}"></i>${esc(typeName(w.type))}${d.opt ? ' · optional' : ''}</span>
        <a class="day-name" href="#workout-${safeId(d.w)}">${esc(w.name)}</a>
        ${flat.length ? `<div class="day-mini">${profileChart(w, { mini: true })}</div>` : ''}
        <div class="day-stats"><span><b>${hm(st.seconds)}</b></span></div>
      </div></div>`;
    }).join('');

    return `<div class="wrap">
      <header class="page-head" style="padding-bottom:0">
        <div class="dash-top">
          <div class="dash-meta">
            <h1 class="dash-h">Your ${pl.weeks.length === 8 ? 'eight' : pl.weeks.length} weeks</h1>
            <p class="dash-sub">${[esc(PLAN_NAME[planKey()] || ''), esc(pl.label.toLowerCase()), numbersLine(), mode() === 'power' && lthr() ? `threshold heart rate ${lthr()} bpm` : '', `starts ${fmtDate(start())}`].filter(Boolean).join(' · ')}</p>
          </div>
          <div class="dash-acts">${hasPlan() && configured() ? `<button class="btn btn-line btn-sm" type="button" id="savePdf" title="A copy to keep or print. Your plan works best here.">${icon('down')}PDF backup</button>` : ''}${LIVE && configured() && !locked() ? `<button class="btn btn-line btn-sm" type="button" id="copyLink">${icon('link')}Copy plan link</button>` : ''}<a class="btn btn-line btn-sm" href="#setup">Edit plan</a></div>
        </div>
        ${hasPlan() && configured() && matchMedia('(pointer: coarse)').matches ? '<p class="a2hs">Tip: tap Share, then Add to Home Screen, and your plan opens from an icon like an app.</p>' : ''}
        ${locked() ? confirmBanner()
          : !configured() ? `<div class="notice notice-cta"><span><b>This is an example week</b> (${esc(pl.label.toLowerCase())}, 200 W FTP). Make it yours: your numbers, your training days, all eight weeks. Free.</span><a class="btn btn-primary btn-sm" href="#setup">Make this mine ${icon('right')}</a></div>`
          : mode() === 'feel' ? ''
          : mode() === 'hr' ? (lthr() ? '' : `<div class="notice notice-form"><span>Heart rates use a placeholder of ${HR_PLACEHOLDER} bpm. Rode the week 1 test? Enter your result.</span>${resultForm(false)}</div>`)
          : !ftpIsEstimate() ? ''
          : lthr() ? `<div class="notice"><span>Watts here are an estimate from your weight. The heart-rate column on each session is your guide, set from your threshold heart rate of ${lthr()} bpm.</span></div>`
          : `<div class="notice notice-form"><span>Targets use a placeholder FTP of ${ftp()} W. Rode the week 1 test? Enter your result.</span>${resultForm(false)}</div>`}
        <nav class="weeks" aria-label="Weeks">${weeksNav}</nav>
      </header>

      <section class="week-head">
        <div class="wh-title">
          <h2>${esc(String(wk.title || `Week ${n}`).replace(/^Week \d+:\s*/, ''))}</h2>
          <p class="week-sum"><span><b>${hm(load.sec)}</b> riding</span><span><b>${load.n}</b> sessions</span><span>${fmtDate(dateOf(wi, 0), false)} – ${fmtDate(dateOf(wi, 6), false)}</span></p>
        </div>
        <p class="wh-note">${md(note)}</p>
      </section>

      ${shut ? `<div class="veil"><div class="days" id="days" inert>${days}</div>${gateCard('the sessions', `Week 1 is open. Weeks 2 to ${pl.weeks.length}, every lesson and your plan as a PDF open once you add your email. It's free.`)}</div>`
      : `<div class="days" id="days">${days}</div>`}
      <p class="days-note">Days can move to fit your week. Keep an easy day before the test, and a group ride can stand in for the long ride.</p>

      <div class="dash-grid">
        <section class="dash-load panel" aria-labelledby="loadH">
          <div class="panel-head"><h3 id="loadH">Training load</h3><span class="muted">Weekly load (TSS), optional sessions left out</span></div>
          ${loadChart(n)}
          <p class="fig-cap">TSS (training stress score) counts time and effort together: an hour at ${mode() === 'power' ? 'your FTP' : 'threshold'} scores 100.</p>
        </section>
        <div class="dash-side">
          <section class="panel" aria-labelledby="progH">
            <div class="panel-head"><h3 id="progH">Progress</h3></div>
            <p class="progress-num">${pr.done}<small>of ${pr.total} sessions done</small></p>
            <div class="progress-weeks" aria-hidden="true">${pr.perWeek.map((f) => `<span><i style="width:${(f * 100).toFixed(0)}%"></i></span>`).join('')}</div>
          </section>
          ${lesson ? `<a class="lesson-card" href="#lesson-${safeId(lesson.id)}">
            <h3>${esc(lesson.title)}</h3>
            <span class="lc-k">This week's lesson · ${esc(lesson.minutes)} min read</span>
            <p>${esc(lesson.summary)}</p>
            <span class="link-arrow">${hasPlan() ? 'Read it' : 'Free with your email'} ${icon('right')}</span></a>` : ''}
        </div>
      </div>
    </div>`;
  }

  // Mark done / undo, from the week grid or a workout page. Bound per button: <main> outlives renders.
  function bindDone(root) {
    root.querySelectorAll('[data-done]').forEach((b) => b.addEventListener('click', () => {
      const [wi, di] = b.dataset.done.split(':').map(Number);
      S.done = S.done || {};
      const k = doneKey(wi, di);
      if (S.done[k]) delete S.done[k]; else S.done[k] = Date.now();
      save();
      const y = scrollY;
      render(true);
      scrollTo(0, y);
      const again = document.querySelector(`[data-done="${wi}:${di}"]`);
      if (again) again.focus();
    }));
  }

  const bindWeek = (root) => {
    bindDone(root); bindResult(root);
    if ($('#resend', root)) bindCheckEmail(root);
    $('#savePdf', root)?.addEventListener('click', savePdf);
    bindCopy(root);
  };
  function bindCopy(root) {
    const copy = (id, link, done, ask) => $(id, root)?.addEventListener('click', async () => {
      const url = link();
      try { await navigator.clipboard.writeText(url); toast(done); } catch { prompt(ask, url); }
    });
    copy('#copyLink', () => planLink(), 'Plan link copied. Open it on any device to get your plan.', 'Your plan link. Copy it, then open it on any device:');
    copy('#copyPremium', () => planLink(true), 'Premium link copied. Open it on your other devices, and keep it to yourself.', 'Your Premium link. Open it on your other devices, and keep it to yourself:');
  }

  // After the test: power gives FTP, heart rate gives threshold heart rate, by feel the rider notes a time on the test road.
  function resultForm(ramp, showNow, week = 1) {
    const m = mode();
    if (m !== 'power' && ramp) return `<p class="ex-note">The ramp test needs power. Without it, ride the ${C.workouts['ftp-test-20'] ? '<a href="#workout-ftp-test-20">20-minute test</a>' : '20-minute test'}.</p>`;
    const road = S.road || {};
    const fields = m === 'feel'
      ? `<div class="input"><label for="rT">Your time on the test road (optional)</label><div class="box"><input id="rT" type="text" inputmode="numeric" maxlength="8" value="${esc(road[week] || '')}" placeholder="21:30"><span class="unit">min</span></div></div>`
      : `${m === 'power' ? `<div class="input"><label for="rP">${ramp ? 'Best 1-minute power' : '20-minute average power'}</label><div class="box"><input id="rP" type="number" inputmode="numeric" min="50" max="900" placeholder="${ramp ? 300 : 230}"><span class="unit">W</span></div></div>` : ''}
        ${ramp ? '' : `<div class="input"><label for="rH">20-minute average heart rate${m === 'power' ? ' (no power meter)' : ''}</label><div class="box"><input id="rH" type="number" inputmode="numeric" min="100" max="230" placeholder="172"><span class="unit">bpm</span></div></div>`}`;
    const note = m === 'feel' ? `Minutes and seconds, like 21:30. In week 8, ride the same road in similar wind and compare.${Object.keys(road).length ? ` Saved: ${Object.entries(road).map(([k, v]) => `week ${esc(k)}, ${esc(v)}`).join('; ')}.` : ''}`
      : m === 'hr' ? `Your threshold heart rate is 95% of it. Every target updates.${showNow ? ` Set now: ${numbersLine()}.` : ''}`
      : `${ramp ? 'Your FTP is 75% of it.' : 'Fill in one or both. Your FTP is 95% of the power; your threshold heart rate is 95% of the heart rate.'} Every target updates.${showNow ? ` Set now: ${numbersLine()}${lthr() ? `, threshold heart rate ${lthr()} bpm` : ''}.` : ''}`;
    return `<form class="result-form" id="resultForm" data-k="${ramp ? 0.75 : 0.95}" data-week="${week}" novalidate>
      <div class="inputs">${fields}
        <button class="btn btn-ink" type="submit">Save result</button>
      </div>
      <p class="field-note">${note}</p>
      <p class="form-err" role="alert"></p>
    </form>`;
  }
  function bindResult(root) {
    const f = $('#resultForm', root);
    if (!f) return;
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const pIn = $('#rP', f), hIn = $('#rH', f), tIn = $('#rT', f), err = $('.form-err', f);
      if (tIn) {
        const v = tIn.value.trim();
        if (!/^\d{1,3}(:[0-5]\d)?$/.test(v)) { tIn.focus(); return (err.textContent = 'Enter your time as minutes and seconds, like 21:30.'); }
        S.road = { ...(S.road || {}), [f.dataset.week]: v };
        save(); render(true);
        return toast(`Saved: week ${f.dataset.week}, ${v}.`);
      }
      const ftpV = pIn && pIn.value ? Math.round(+pIn.value * +f.dataset.k) : 0, l = hIn && hIn.value ? Math.round(+hIn.value * 0.95) : 0;
      if (!ftpV && !l) return (err.textContent = !pIn ? 'Enter your 20-minute average heart rate.' : hIn ? 'Enter your power, your heart rate, or both.' : 'Enter your best 1-minute power.');
      if (ftpV && !(ftpV >= 50 && ftpV <= 600)) { pIn.focus(); return (err.textContent = 'That power looks off. Enter it in watts.'); }
      if (l && !(l >= 100 && l <= 220)) { hIn.focus(); return (err.textContent = 'That heart rate looks off. Enter your average for the 20 minutes in beats per minute.'); }
      if (ftpV) S.ftp = ftpV;
      if (l) S.lthr = l;
      save(); render(true);
      toast(`Saved: ${[ftpV && `FTP ${ftpV} W`, l && `threshold heart rate ${l} bpm`].filter(Boolean).join(' and ')}. Every target has updated.`);
    });
  }

  function occurrences(id) {
    const out = [];
    plan().weeks.forEach((wk, wi) => wk.days.forEach((d, di) => { if (d.w === id) out.push({ wi, di, opt: d.opt }); }));
    return out;
  }

  const durWord = (sec) => (sec < 60 ? `${sec} s` : sec % 60 ? `${Math.floor(sec / 60)}:${pad(sec % 60)}` : sec >= 3600 ? hm(sec) : `${sec / 60} min`);
  const timeCell = (sec) => (sec >= 3600 ? hm(sec) : dur(sec));
  const NUM = ['', 'once', 'twice', 'three times', 'four times', 'five times', 'six times', 'seven times', 'eight times', 'nine times', 'ten times'];
  const lcLabel = (t) => (/^.[a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
  const sameStep = (a, b) => a.d === b.d && a.p[0] === b.p[0] && a.p[1] === b.p[1];
  const span = (xs, unit = '') => { const lo = Math.min(...xs), hi = Math.max(...xs); return lo === hi ? `${lo}${unit}` : `${lo}–${hi}${unit}`; };

  // A repeat block in words: "4 × 10 min" / "1:30 under at 252 W, 1 min over at 278 W, four times; 5 min easy between".
  const aimIn = (x, test) => {
    if (mode() === 'power') return `at ${targetW(x.p)} W`;
    const t = aim(x, test).replace(/^By feel: /, '');
    return t === 'By feel' ? 'hard and even' : /^all-out/i.test(t) ? t.toLowerCase() : `at ${t}`;
  };
  function describeRepeat(s, test) {
    const inner = E.flatten(s.steps);
    const easy = (x) => Math.max(...x.p) < 0.6;
    const tail = inner.length > 1 && easy(inner[inner.length - 1]) && !easy(inner[0]) ? inner[inner.length - 1] : null;
    const work = tail ? inner.slice(0, -1) : inner;
    let k = work.length;
    for (let i = 1; i < work.length; i++) if (work.length % i === 0 && work.every((x, j) => sameStep(x, work[j % i]))) { k = i; break; }
    const times = work.length / k;
    const desc = work.slice(0, k).map((x) => `${durWord(x.d)}${x.t ? ' ' + esc(lcLabel(x.t)) : ''} ${aimIn(x, test)}`).join(', ')
      + (times > 1 ? `, ${NUM[times] || times + ' times'}` : '')
      + (tail ? `; ${durWord(tail.d)} ${esc(lcLabel(tail.t || 'easy'))} between` : '');
    return { head: `${s.repeat} × ${durWord(work.reduce((a, x) => a + x.d, 0))}`, desc, work, sec: E.totalSeconds({ steps: [s] }) };
  }

  function stepRows(steps, expanded, test) {
    const rows = [], m = mode(), showHr = m === 'power' && lthr();
    let n = 0;
    const zc = (s) => {
      const z = zoneFor(mid(s.p));
      return `<span class="zc"><i class="swatch" style="--c:${zoneVar(z)}"></i>${esc(z.id.toUpperCase())}</span>`;
    };
    const feel = (s) => (m === 'feel' ? `<span class="desc">${esc(zoneFor(mid(s.p)).feel || '')}</span>` : ''); // by feel, how it feels sits under the step
    const hrCell = (s) => { const r = hrOf(s, test); return r ? bpm(r) : '–'; };
    // One table row; s is the step whose zone and heart rate the row shows (the hardest one for a group).
    const tr = (cls, name, time, s, pct, watts, cad) => {
      n++;
      return `<tr${cls}><td class="idx hide-sm">${n}</td><td>${name}${feel(s)}</td><td class="r">${time}</td>${m === 'power' ? `<td class="r hide-sm">${pct}</td><td class="r w">${watts} W</td>` : `<td class="r w">${aim(s, test)}</td>`}${showHr ? `<td class="r hr">${hrCell(s)}</td>` : ''}<td class="r hide-sm cad">${cad}</td><td${showHr ? ' class="hide-sm"' : ''}>${zc(s)}</td></tr>`;
    };
    const row = (s) => tr('', `${esc(s.t || 'Step')}${s.c != null ? `<span class="muted show-sm">${cadence(s.c)} rpm</span>` : ''}`, dur(s.d), s, targetPct(s.p), targetW(s.p), s.c != null ? cadence(s.c) : '–');
    // One row for a group of steps: the work steps give the targets, sec the time.
    const group = (head, desc, work, sec) => {
      const ps = work.flatMap((x) => x.p), cads = work.flatMap((x) => (x.c == null ? [] : [].concat(x.c)));
      const hardest = work.reduce((a, x) => (Math.max(...x.p) > Math.max(...a.p) ? x : a));
      return tr(' class="grp"', `<b>${head}</b><span class="desc">${desc}</span>`, timeCell(sec), hardest, span(ps.map((p) => Math.round(p * 100)), '%'), span(ps.map(watts)), cads.length ? span(cads) : '–');
    };
    if (expanded) { E.flatten(steps).forEach((s) => rows.push(row(s))); return rows.join(''); }
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (s.repeat) { const r = describeRepeat(s, test); rows.push(group(r.head, r.desc, r.work, r.sec)); continue; }
      // A run of four or more equal-length steady steps under one name (a ramp test) reads as one line.
      const word = String(s.t || '').split(' ')[0];
      let j = i;
      while (j + 1 < steps.length && !steps[j + 1].repeat && steps[j + 1].d === s.d && steps[j + 1].p[0] === steps[j + 1].p[1] && String(steps[j + 1].t || '').split(' ')[0] === word) j++;
      if (word && s.p[0] === s.p[1] && j - i >= 3) {
        const run = steps.slice(i, j + 1);
        rows.push(group(`${run.length} × ${durWord(s.d)}`, `${esc(word)}, ${m === 'power' ? `${watts(run[0].p[0])} to ${watts(run[run.length - 1].p[0])} W` : 'a little harder each step'}`, run, run.reduce((a, x) => a + x.d, 0)));
        i = j; continue;
      }
      rows.push(row(s));
    }
    return rows.join('');
  }

  // The four device files for one workout, as buttons (workout page and the premium example).
  const FILE_FOR = {
    power: { fit: 'Garmin Edge and Forerunner, intervals.icu', zwo: 'Zwift, TrainingPeaks, Rouvy', mrc: 'TrainerRoad, Rouvy, intervals.icu', erg: 'Same apps, in absolute watts' },
    hr: { fit: 'Garmin, with heart-rate targets', zwo: 'Smart trainer: Zwift, TrainingPeaks', mrc: 'Smart trainer: TrainerRoad, Rouvy', erg: 'Smart trainer, in watts' },
    feel: { fit: 'Garmin, with effort out of 10', zwo: 'Smart trainer: Zwift, TrainingPeaks', mrc: 'Smart trainer: TrainerRoad, Rouvy', erg: 'Smart trainer, in watts' },
  };
  const filesNote = () => (mode() === 'power' ? `Built for ${ftp()} W.`
    : `The .FIT ${mode() === 'hr' ? `has heart-rate targets for ${hrBase()} bpm${lthr() ? '' : ' (placeholder)'}` : 'names each step with its effort out of 10'}. .ZWO, .MRC and .ERG are for a smart trainer, which works in power.`);
  const fileButtons = () => `<div class="ex-btns">
    ${[['fit', '.FIT'], ['zwo', '.ZWO'], ['mrc', '.MRC'], ['erg', '.ERG']].map(([f, x]) => [f, x, FILE_FOR[mode()][f]])
      .map(([f, x, d]) => `<button type="button" class="ex-btn" data-fmt="${f}"><span class="ext">${x}</span><span class="for">${d}</span><span class="ico">${isPremium() ? icon('down') : icon('lock')}</span></button>`).join('')}
  </div>`;

  function viewWorkout(id) {
    const w = C.workouts[id];
    if (!w) return viewMissing('That session isn\'t in the course.');
    const st = stats(w), flat = E.flatten(w.steps), occ = occurrences(id);
    const back = occ.length ? occ[0].wi + 1 : S.lastWeek || 1;
    const when = occ.slice(0, 4).map((o) => `Week ${o.wi + 1} · ${fmtDate(dateOf(o.wi, o.di))}${o.opt ? ' (optional)' : ''}`).join('<br>');
    const isStrength = !flat.length;
    // The occurrence the done button marks: the week the rider came from, else the next one not done.
    const pick = occ.find((o) => o.wi + 1 === S.lastWeek) || occ.find((o) => !isDone(o.wi, o.di) && dateOf(o.wi, o.di) >= today()) || occ[0];
    const pd = pick && isDone(pick.wi, pick.di);
    const doneBtn = pick ? `<button type="button" class="btn btn-sm ${pd ? 'btn-ink' : 'btn-line'}" data-done="${pick.wi}:${pick.di}" aria-pressed="${pd}">${icon('check')}${pd ? 'Done' : 'Mark done'}: week ${pick.wi + 1}, ${fmtDate(dateOf(pick.wi, pick.di))}</button>` : '';
    const hasCad = flat.some((s) => s.c != null);
    const m = mode(), test = w.type === 'test', showHr = m === 'power' && lthr();
    const [indoor, outdoor] = sessionNotes([w.indoor, w.outdoor]);
    const how = [indoor && `<div><h3>${icon('indoor')}Indoors</h3><p>${md(indoor)}</p></div>`, outdoor && `<div><h3>${icon('outdoor')}Outdoors</h3><p>${md(outdoor)}</p></div>`];
    if (test && m !== 'power') how.reverse(); // without power the test is ridden outside: lead with that
    const tblNote = m === 'feel' ? 'Effort out of 10: 1 is barely pedalling, 10 is flat out.'
      : m === 'hr' ? `Heart rate in bpm, from ${lthr() ? `your threshold heart rate of ${lthr()}` : `a placeholder of ${HR_PLACEHOLDER} until your test`}. Heart rate can't keep up with efforts under a minute or in zones 6 and 7: ride those by feel.`
      : `${ftpIsEstimate() && lthr() ? `Watts are an estimate (${ftp()} W FTP from your weight), so ride by heart rate.` : `Watts from ${ftp()} W FTP${ftpIsEstimate() ? ' (a placeholder until you test)' : ''}.`}${lthr() ? ` Heart rate from ${lthr()} bpm threshold.` : ''}`;
    return `<div class="wrap">
      <header class="page-head">
        <nav class="crumbs" aria-label="Breadcrumb"><a href="#week-${S.lastWeek || back}">${icon('left').replace('<svg', '<svg style="width:14px;height:14px;margin-right:6px"')}Week ${S.lastWeek || back}</a></nav>
        <div class="wo-head">
          <div class="wo-title">
            <h1>${esc(w.name)}</h1>
            <p class="wo-type"><i class="swatch" style="--c:${typeColor(w.type)}"></i>${esc(typeName(w.type))}${isStrength ? ` · ${hm(st.seconds)} · ${(w.exercises || []).length} exercises` : ''}${w.type === 'sweetspot' ? ': just under threshold, about 88 to 94% of your FTP' : ''}</p>
            <p class="lede">${esc(w.summary || '')}</p>
          </div>
          <div class="wo-when">${when ? `<p>${when}</p>` : ''}${doneBtn}</div>
        </div>
        ${isStrength ? '' : `<dl class="specs">
          <div><dt>Time</dt><dd>${hm(st.seconds)}</dd></div>
          <div><dt>Load (TSS)</dt><dd>${st.tss}</dd></div>
          ${m === 'power' ? `<div><dt>IF</dt><dd>${st.if.toFixed(2)}</dd></div>
          <div><dt>NP</dt><dd>${watts(st.np)}<small>W</small></dd></div>
          <div><dt>Average</dt><dd>${watts(st.avg)}<small>W</small></dd></div>` : ''}
        </dl>
        <p class="specs-note">${m === 'power' ? 'TSS: an hour at FTP scores 100. IF: 1.00 is threshold. NP: the steady power that costs the same.' : 'Load (TSS): an hour at threshold scores 100.'}</p>
        <div class="profile">${profileChart(w)}${zoneKey(w)}</div>`}
      </header>

      <div class="wo-grid">
        <div class="wo-main">
          <section class="wo-sec wo-why"><h2>Why this session</h2><p>${md(w.purpose || '')}</p></section>
          ${test && m !== 'power' && !/ramp/i.test(w.name) ? `<section class="wo-sec"><h2>The test ${m === 'hr' ? 'by heart rate' : 'by feel'}</h2><ol class="steps">
            <li><span>Pick a road you can ride hard for 20 minutes without stopping: a steady climb, or a flat road with no junctions.</span></li>
            <li><span>Warm up as below, then ride the 20 minutes as hard as you can hold evenly, 8 to 9 out of 10.${m === 'hr' ? ' Don\'t chase a number.' : ''}</span></li>
            <li><span>${m === 'hr' ? 'Your threshold heart rate is 95% of your average heart rate for the 20 minutes. Enter the average below.' : 'Note your time to a fixed landmark, or the distance. In week 8, ride the same road in similar wind and compare.'}</span></li></ol></section>` : ''}
          ${test ? `<section class="wo-sec"><h2>${m === 'feel' ? 'Rode the test? Note your time.' : 'Rode the test? Enter your result.'}</h2>${resultForm(/ramp/i.test(w.name), true, pick ? pick.wi + 1 : 1)}</section>` : ''}
          ${isStrength ? `<section class="wo-sec"><h2>The exercises</h2><ol class="ex-list">${(w.exercises || []).map((x) => `<li><h3>${esc(x.name)}</h3><span class="dose">${esc(x.sets)} × ${x.reps ? esc(x.reps) + ' reps' : esc(x.seconds) + ' s'}</span><p>${esc(x.how || '')}</p></li>`).join('')}</ol>
            <p class="ex-note">Not for the bike computer. It's on your plan calendar (Premium .ics).</p></section>` : `
          <section class="wo-sec">
            <div class="tbl-tools"><h2 style="font-size:1.6rem">The steps</h2>
              <div class="seg" role="group" aria-label="Repeats"><button type="button" data-exp="0" aria-pressed="true">Grouped</button><button type="button" data-exp="1" aria-pressed="false">Every step</button></div></div>
            <div class="tbl-wrap"><table class="steps-tbl${hasCad ? '' : ' no-cad'}">
              <thead><tr><th class="hide-sm">#</th><th>Step</th><th class="r">Time</th>${m === 'power' ? '<th class="r hide-sm">% FTP</th><th class="r">Watts</th>' : `<th class="r">${m === 'hr' ? 'Heart rate' : 'Effort'}</th>`}${showHr ? '<th class="r">Heart rate</th>' : ''}<th class="r hide-sm cad">Cadence</th><th${showHr ? ' class="hide-sm"' : ''}>Zone</th></tr></thead>
              <tbody id="stepBody">${stepRows(w.steps, false, test)}</tbody>
            </table></div>
            <p class="ex-note">${tblNote}${hasCad ? ' Cadence in rpm.' : ''}</p>
          </section>`}
          ${indoor || outdoor ? `<section class="wo-sec"><h2>How to ride it</h2><div class="two">${how.filter(Boolean).join('')}</div></section>` : ''}
        </div>
        ${isStrength ? '' : `<aside class="wo-side">
          <section class="export" aria-labelledby="exH">
            <h2 id="exH">Send to your device ${premBadge()}</h2>
            <p>${filesNote()}</p>
            ${fileButtons()}
            <p class="ex-msg" id="exMsg" hidden></p>
            <p class="ex-note"><a class="link-44" href="${isPremium() ? '#premium-load' : '#premium'}">How to load each file</a></p>
          </section>
        </aside>`}
      </div>
    </div>`;
  }

  function bindWorkout(root, id) {
    const w = C.workouts[id];
    if (!w) return;
    bindChart(root, w);
    root.querySelectorAll('[data-exp]').forEach((b) => b.addEventListener('click', () => {
      root.querySelectorAll('[data-exp]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      $('#stepBody', root).innerHTML = stepRows(w.steps, b.dataset.exp === '1', w.type === 'test');
    }));
    bindFiles(root, w);
    bindDone(root);
    bindResult(root);
  }
  function bindFiles(root, w) {
    const msg = $('#exMsg', root);
    root.querySelectorAll('[data-fmt]').forEach((b) => b.addEventListener('click', () => runExport(b, msg, () => buildFile(w, b.dataset.fmt))));
  }

  function viewLesson(id) {
    const ls = [...C.lessons].sort((a, b) => a.week - b.week);
    const i = ls.findIndex((l) => l.id === id);
    if (i < 0) return viewMissing('That lesson isn\'t in the course.');
    const l = ls[i], prev = ls[i - 1], next = ls[i + 1];
    let fig = false;
    const zoneOfItem = (x) => { const m = /^\*\*(Z\d)\b/i.exec(x); return m && C.zones.find((z) => z.id.toLowerCase() === m[1].toLowerCase()); };
    const words = (b) => [].concat(Object.values(b)[0]).join(' ').replace(/\*\*/g, '').split(/\s+/).filter(Boolean).length;
    const deepMin = (bs) => Math.max(1, Math.round(bs.reduce((a, b) => a + words(b), 0) / 200));
    const block = (b) => {
      if (b.more) return `<details class="deeper"><summary><span class="dt">${esc(b.more)}</span><span class="dm">${deepMin(b.body || [])} min</span></summary><div class="deeper-body">${(b.body || []).map(block).join('')}</div></details>`;
      if (b.h) {
        const h = `<h2>${esc(b.h)}</h2>`;
        if (fig || !/\bzones\b/i.test(b.h) || !C.zones.length) return h;
        fig = true;
        const at = mode() === 'feel' ? 'The seven zones by effort out of 10' : mode() === 'hr' ? `Your zones at ${hrBase()} bpm${lthr() ? '' : ' (placeholder)'}` : `Your zones at ${ftp()} W${ftpIsEstimate() ? ' (placeholder)' : ''}`;
        return `${h}<figure class="lz">${zoneBar()}<figcaption>${at}. <a href="#zones">See them in full</a></figcaption></figure>`;
      }
      if (b.p) return `<p>${md(b.p)}</p>`;
      if (b.list) {
        const zs = b.list.map(zoneOfItem);
        if (zs.every(Boolean)) return `<ul class="zlist">${b.list.map((x, j) => `<li><i class="swatch" style="--c:${zoneVar(zs[j])}"></i><span>${md(x)}</span></li>`).join('')}</ul>`;
        return `<ul>${b.list.map((x) => `<li>${md(x)}</li>`).join('')}</ul>`;
      }
      if (b.steps) return `<ol class="steps">${b.steps.map((x) => `<li><span>${md(x)}</span></li>`).join('')}</ol>`;
      if (b.sam) return `<aside class="tip"><div><p class="who">Sam's tip</p><p>${md(b.sam)}</p></div></aside>`;
      if (b.note) return `<p class="note"><b>Note.</b> ${md(b.note)}</p>`;
      return '';
    };
    const body = (l.body || []).map(block).join('');
    const deeper = (l.body || []).filter((b) => b.more).flatMap((b) => b.body || []);
    return `<article class="lesson">
      <header class="lesson-head">
        <nav class="crumbs" aria-label="Breadcrumb"><a href="#week-${l.week}">${icon('left').replace('<svg', '<svg style="width:14px;height:14px;margin-right:6px"')}Week ${l.week}</a></nav>
        <h1>${esc(l.title)}</h1>
        <p class="lesson-k"><b>Lesson ${i + 1} of ${ls.length}</b><span>Week ${l.week}</span><span>${esc(l.minutes)} min read${deeper.length ? ` + ${deepMin(deeper)} min deeper` : ''}</span></p>
        <p class="stand">${md(l.summary || '')}</p>
      </header>
      ${!hasPlan() ? `<div class="veil"><div class="lbody" inert>${(l.body || []).slice(0, 3).map(block).join('')}</div>${gateCard('this lesson', 'Every lesson and all eight weeks of sessions open once you add your email. It\'s free.')}</div>`
      : `<div class="lbody">${body}</div>
      ${(l.takeaways || []).length ? `<section class="takeaways"><h2>Take away</h2><ol>${l.takeaways.map((t) => `<li><span>${md(t)}</span></li>`).join('')}</ol></section>` : ''}
      <nav class="pager" aria-label="Lessons">
        ${prev ? `<a href="#lesson-${safeId(prev.id)}"><span class="pk">Previous · week ${prev.week}</span><span class="pt">${esc(prev.title)}</span></a>` : '<span></span>'}
        ${next ? `<a class="next" href="#lesson-${safeId(next.id)}"><span class="pk">Next · week ${next.week}</span><span class="pt">${esc(next.title)}</span></a>` : ''}
      </nav>`}
    </article>`;
  }

  // Zone floors start 1 W above the zone below, so the watt bands meet without gaps.
  const lowW = (i) => (i ? Math.round(C.zones[i - 1].hi * ftp()) + 1 : Math.round(C.zones[0].lo * ftp()));
  function zoneBar() {
    const shown = C.zones.map((z) => ({ z, w: Math.max(0, Math.min(z.hi, 1.6) - Math.min(z.lo, 1.6)) }));
    const tot = shown.reduce((a, s) => a + s.w, 0) || 1;
    const m = mode(), L = hrBase();
    const lab = (z, i) => (m === 'feel' ? `${z.rpe[0]}<small>/10</small>` : m === 'hr' ? (z.hr && z.hr[0] ? `${Math.round(z.hr[0] * L)}<small> bpm</small>` : i ? '' : '0') : i ? `${lowW(i)}<small> W</small>` : '0');
    return `<div class="zone-bar" aria-hidden="true">${shown.map(({ z, w }, i) => `<div style="--c:${zoneVar(z)};width:${(w / tot * 100).toFixed(2)}%"><span>${lab(z, i)}</span></div>`).join('')}</div>`;
  }

  function viewZones() {
    const f = ftp(), m = mode(), L = m === 'power' ? lthr() : hrBase();
    const rows = C.zones.map((z, i) => {
      const last = i === C.zones.length - 1;
      const wv = last ? `${lowW(i)}+ W` : `${lowW(i)}–${Math.round(z.hi * f)} W`;
      const pct = last ? `Over ${Math.round(C.zones[i - 1] ? C.zones[i - 1].hi * 100 : z.lo * 100)}%` : `${Math.round(z.lo * 100)}–${Math.round(z.hi * 100)}%`;
      const hr = z.hr && L ? (z.hr[1] >= 1.06 && last ? `${Math.round(z.hr[0] * L)}+` : z.hr[0] ? `${Math.round(z.hr[0] * L)}–${Math.round(z.hr[1] * L)}` : `Under ${Math.round(z.hr[1] * L)}`) + ' bpm' : z.hr ? (L ? '' : `${Math.round(z.hr[0] * 100)}–${Math.round(z.hr[1] * 100)}% of threshold`) : '';
      const rpe = z.rpe ? (z.rpe[0] === z.rpe[1] ? z.rpe[0] : `${z.rpe[0]}–${z.rpe[1]}`) : '–';
      return `<div class="zcard" style="--c:${zoneVar(z)}" hidden>
        <div class="zc-head">${m === 'power' ? '<b class="zc-w" data-w></b>' : ''}<span class="zc-z"><i class="sw"></i>${esc(z.id.toUpperCase())} ${esc(z.name)}</span></div>
        <p class="zc-feel">${esc(z.feel || '')}</p>
        <dl class="zc-stats">
          ${m === 'power' ? `<div><dt>Power</dt><dd>${wv}<small>${pct} FTP</small></dd></div>` : ''}
          ${m !== 'feel' ? `<div><dt>Heart rate</dt><dd>${hr || (m === 'hr' ? 'By feel: all-out' : 'Too short to show')}</dd></div>` : ''}
          <div><dt>Effort</dt><dd>${rpe}<small>out of 10</small></dd></div>
        </dl>
      </div>`;
    }).join('');
    const from = m === 'feel' ? ' Ride them by how they feel.'
      : m === 'hr' ? ` Worked out from a threshold heart rate of ${L} bpm${lthr() ? '' : ' (placeholder until your test)'}.`
      : ` Worked out from ${f} W${ftpIsEstimate() ? ' (placeholder)' : ''}${L ? ` and a threshold heart rate of ${L} bpm` : ''}.`;
    const hrIn = `<div class="input"><label for="zl">Threshold heart rate</label><div class="box"><input id="zl" type="number" inputmode="numeric" min="100" max="220" value="${lthr() || ''}" placeholder="${HR_PLACEHOLDER}"><span class="unit">bpm</span></div></div>`;
    return `<div class="wrap zones-wrap">
      <header class="page-head"><h1 class="h-lg">Your training zones</h1><p class="lede" style="margin-top:16px">Seven bands of effort, from barely pedalling to everything you have.${from}</p></header>
      ${m === 'feel' ? '' : `<form class="zones-inputs" id="zForm">
        ${m === 'power' ? `<div class="input"><label for="zf">FTP</label><div class="box"><input id="zf" type="number" inputmode="numeric" min="50" max="600" value="${S.ftp || ''}" placeholder="${f}"><span class="unit">W</span></div></div>` : ''}
        ${hrIn}
        <button class="btn btn-ink" type="submit">Update zones</button>
      </form>`}
      <div class="zfeel">
        <p class="zfeel-hint">Move along the bar to explore each zone</p>
        <div class="zfeel-track">${zoneBar()}<input type="range" id="zRange" min="${C.zones[0].lo}" max="1.6" step="0.005" value="0.65" aria-label="Effort, from easy to all-out"></div>
      </div>
      <div class="zcards" aria-live="polite">${rows}</div>
      ${configured() ? '' : `<div class="cta-card"><p>Ride these zones in eight weeks of sessions built around your days.</p><a class="btn btn-primary" href="#setup">Get your free plan ${icon('right')}</a></div>`}
      ${m === 'power' && !L ? '<p class="ex-note">Add your threshold heart rate to see these in beats per minute. The FTP test gives a good estimate: take 95% of your average heart rate for the 20 minutes.</p>' : ''}
      ${m === 'hr' && !lthr() ? `<p class="ex-note">${HR_PLACEHOLDER} bpm is a placeholder until your test: take 95% of your average heart rate for the 20 minutes.</p>` : ''}
    </div>`;
  }
  function bindZones(root) {
    // The marker follows the mouse (or a drag, or the arrow keys); only the zone under it shows.
    const r = $('#zRange', root), m = mode();
    const segs = root.querySelectorAll('.zfeel .zone-bar > div'), cards = root.querySelectorAll('.zcard');
    const show = () => {
      const v = +r.value, i = C.zones.findIndex((z) => v < z.hi), k = i < 0 ? C.zones.length - 1 : i, w = Math.round(v * ftp());
      r.setAttribute('aria-valuetext', `${m === 'power' ? `${w} watts, ` : ''}${C.zones[k].name}`);
      segs.forEach((s, j) => s.classList.toggle('off', j !== k));
      cards.forEach((c, j) => { if (c.hidden !== (j !== k)) c.hidden = j !== k; });
      const wEl = cards[k].querySelector('[data-w]');
      if (wEl) wEl.textContent = `${w} W`;
    };
    r.addEventListener('input', show);
    r.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return; // touch drags the native slider
      const b = r.getBoundingClientRect(), f = Math.min(Math.max((e.clientX - b.left) / b.width, 0), 1);
      r.value = +r.min + f * (r.max - r.min); show();
    });
    show();
    const form = $('#zForm', root);
    if (!form) return;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const zf = $('#zf', root), f = zf ? Math.round(+zf.value) : 0, l = Math.round(+$('#zl', root).value);
      if (f >= 50 && f <= 600) S.ftp = f;
      if (l >= 100 && l <= 220) S.lthr = l; else if (!$('#zl', root).value) S.lthr = 0;
      save(); render(true); toast('Zones updated');
    });
  }

  // The premium example: the over-unders if the course has them, else the first interval session with repeats.
  // Loading steps per platform: shown only with premium on, one platform at a time.
  const PLATFORMS = [
    { id: 'icu', name: 'intervals.icu', files: '.FIT .ZWO .MRC .ERG', main: true, use: 'Free. Import the files once; it sends the next seven days on to Garmin, Wahoo, COROS or Zwift', body: `<ol>
            <li>Open your workout library and make a folder for the course.</li>
            <li>Import the files into it (several at once is fine), then drag sessions onto your calendar.</li>
            <li>In Settings, connect your Garmin, Wahoo, COROS or Zwift account and turn on uploading planned workouts. The next seven days go out on their own and update when you move a session.</li></ol>` },
    { id: 'tp', name: 'TrainingPeaks', files: '.ZWO', main: true, use: 'Import the .ZWO files; it syncs them on to Garmin, Wahoo, Zwift and more. Planning ahead needs TrainingPeaks Premium: a free account sends one day at a time', body: `<ol>
            <li>In the Workout Library, use the menu next to a folder and choose Import Workout.</li>
            <li>Select the .ZWO files. .ZWO is the only format TrainingPeaks imports there.</li>
            <li>Drag a session onto your calendar.</li>
            <li>In Settings, Apps &amp; Devices, connect your device and turn on planned workout sync.</li></ol>
            <p>A free TrainingPeaks account can't put workouts on future dates: you'd add each session on the day. Premium (or its free trial) plans the whole block.</p>
            <p>Ramps become small steps on import.</p>
            <p>Rather skip the importing? The same plan is in the <a href="#trainingpeaks">TrainingPeaks store</a>: every session goes onto your calendar on its date, even on a free account.</p>` },
    { id: 'garmin', name: 'Garmin Edge', files: '.FIT', use: 'Copy over USB; it shows under Training, Workouts', body: `<ol>
            <li>Connect the Edge to your computer with its USB cable.</li>
            <li>Copy the .FIT file into the <code>Garmin/NewFiles</code> folder.</li>
            <li>Eject and unplug. The Edge files it on restart; find it under Training, Workouts.</li></ol>
            <p>On a Mac, newer Edge models connect as MTP devices and don't show up in Finder. A free MTP app such as OpenMTP gets you to the folder.</p>` },
    { id: 'zwift', name: 'Zwift', files: '.ZWO', use: 'Custom Workouts, synced across your devices', body: `<ol>
            <li>On a Mac or PC, open <code>Documents/Zwift/Workouts/</code> and the folder named with your Zwift ID (all digits).</li>
            <li>Copy the .ZWO files in.</li>
            <li>In Zwift, choose Workouts, then Custom Workouts.</li></ol>
            <p>On Windows, the Zwift icon in the taskbar tray opens the right folder; newer installs may keep it under <code>AppData\\Local\\Zwift</code>. Files added on a computer sync to Zwift on your other devices.</p>` },
    { id: 'trainerroad', name: 'TrainerRoad', files: '.MRC .ERG', use: 'Workout Creator', body: `<ol>
            <li>Open Workout Creator.</li>
            <li>Drop the .MRC or .ERG file onto the workout list and name it.</li></ol>` },
    { id: 'rouvy', name: 'Rouvy', files: '.ZWO .MRC .ERG', use: 'Workouts section', body: `<ol>
            <li>Import the file in Rouvy's workouts section. .ZWO keeps cadence targets; .MRC and .ERG carry power only.</li></ol>` },
  ];
  const pfId = () => (PLATFORMS.some((x) => x.id === S.platform) ? S.platform : 'icu');

  function viewPremium() {
    const wk = Math.min(S.lastWeek || currentWeek(), plan().weeks.length);
    const m = mode(), builtFor = m === 'power' ? `${ftp()} W` : m === 'hr' ? `${hrBase()} bpm` : '';
    return `<div class="wrap">
      <header class="page-head">
        <h1 class="h-lg prem-h">Every session, on the device you ride with</h1>
        <p class="lede" style="margin-top:18px">Into intervals.icu or TrainingPeaks, and from there to your bike computer, watch or trainer app. Built for your numbers.</p>
      </header>

      <section class="prem-bulk">
        <h2 class="h-md">Your plan, ready to download</h2>
        ${!configured() && isPremium() ? `<p class="sub">Set up your plan first, so the files carry your numbers, training days and start date.</p>
        <div class="bulk"><a class="btn btn-ink" href="#setup">Set up your plan ${icon('right')}</a></div>` : `<p class="sub">Built from your plan and start date${builtFor ? `, for ${builtFor}` : ''}. Each zip holds every session in all four formats; the calendar puts them on their dates.</p>
        <div class="bulk">
          <button class="btn btn-ink" type="button" id="dlAll">${icon('zip')}Whole plan, ${plan().weeks.length} weeks (.zip) ${premBadge()}</button>
          <button class="btn btn-line" type="button" id="dlWeek">${icon('zip')}Week ${wk} only (.zip) ${premBadge()}</button>
          <button class="btn btn-line" type="button" id="dlCal">${icon('cal')}Whole plan calendar (.ics) ${premBadge()}</button>
        </div>`}
        <p class="ex-msg" id="bulkMsg" hidden></p>
        <div class="prem-join">
          ${S.purchase ? `<div class="row"><p>Premium is yours: every session, on any device. Paid once, nothing more to pay. To use it on another device, open your Premium link there. It's just for you: share your plan link from the Course page instead, which leaves Premium out.</p><button class="btn btn-line btn-sm" type="button" id="copyPremium">${icon('link')}Copy Premium link</button></div>`
          : isPremium() ? `<div class="row"><p>Preview is on in this browser. Nothing was bought: premium isn't on sale yet.</p><button class="btn btn-line btn-sm" type="button" id="premOff">Turn preview off</button></div>`
          : CHECKOUT_URL ? `<div class="row"><p>Paid once, no subscription.</p><a class="btn btn-ink" href="${CHECKOUT_URL}">Buy Premium, €19 + VAT</a></div>`
          : LIVE && S.waitlist ? `<div class="row"><p>You're on the list. We'll email you the €12 founding price when premium goes on sale.</p></div>`
          : `<div class="row"><p>${LIVE ? '€19 + VAT, paid once, no subscription. On sale soon: join the list for the €12 founding price.' : 'Premium isn\'t on sale yet. Try it in this browser, free.'}</p><button class="btn btn-ink" type="button" id="premOpen">${LIVE ? 'Get the founding price' : 'Get premium'}</button></div>
          <form id="premForm" novalidate hidden>
            <p class="field-help">${LIVE ? 'Leave your email and we\'ll send you the €12 price when premium goes on sale.' : 'Leave your email and we\'ll tell you first when it\'s on sale. The preview unlocks now.'}</p>
            <div class="inputs">${emailBox('pEmail').replace(/^<div class="inputs">|<\/div>$/g, '')}<button class="btn btn-ink" type="submit">${LIVE ? 'Join the list' : 'Unlock the preview'}</button></div>
            <p class="field-note">No payment, nothing charged. We only use your email for this course. Unsubscribe any time.</p>
            <p class="form-err" role="alert"></p>
          </form>`}
        </div>
      </section>


      <section class="sec">
        <div class="sec-stack"><h2 class="h-md">Works with the app you already train in</h2><p>One download, many ways in. The easiest: put the plan into intervals.icu or TrainingPeaks and they send each session on to your bike computer, watch or trainer app. Or load the files straight in. Your device doesn't decide whether this works for you.</p></div>
        <ul class="fmt-list">
          ${PLATFORMS.filter((x) => x.main).map((x) => `<li><span class="fx">${esc(x.name)}</span><span class="fn">${x.files}</span><span class="fw">${x.use}</span></li>`).join('')}
        </ul>
        <h3 class="h-sm">Or load it straight in</h3>
        <ul class="fmt-list sub-list">
          ${PLATFORMS.filter((x) => !x.main).map((x) => `<li><span class="fx">${esc(x.name)}</span><span class="fn">${x.files}</span><span class="fw">${x.use}</span></li>`).join('')}
          <li><span class="fx">Calendars</span><span class="fn">.ICS</span><span class="fw">Apple, Google and Outlook: every session on its date, steps included</span></li>
        </ul>
        <p class="pf-note">Device not named here? If it syncs with intervals.icu or TrainingPeaks, the sessions reach it. If it syncs with neither, we can't promise it works yet.</p>
        <p class="pf-note">Final Surge only takes workouts built in its own builder or bought from its plan store, so it can't import these files. On Final Surge? Load the sessions straight onto your Garmin or into Zwift, or run free intervals.icu alongside it.</p>
        <p class="pf-note">One-tap sending to intervals.icu: <span class="soon">Coming soon</span>. On TrainingPeaks? <a href="#trainingpeaks">The same plan is in its store</a>, straight onto your calendar.</p>
        ${isPremium() ? `<div class="pf-setup" id="load">
          <h3 class="h-sm"><label for="pfSel">Set up your platform</label></h3>
          <div class="pf-sel"><select id="pfSel">${PLATFORMS.map((x) => `<option value="${x.id}"${x.id === pfId() ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
          ${PLATFORMS.map((x) => `<div class="pf" data-pf-panel="${x.id}"${x.id === pfId() ? '' : ' hidden'}><h3>${esc(x.name)} <span class="pf-files">${x.files}</span></h3>${x.body}</div>`).join('')}
          <p class="pf-note">Steps checked against each platform's own help pages and forums, December 2026. Menus move; if one has, the file still works.</p>
        </div>` : ''}
      </section>
    </div>`;
  }
  function bindPremium(root) {
    const sel = $('#pfSel', root);
    if (sel) sel.addEventListener('change', () => {
      S.platform = sel.value; save();
      root.querySelectorAll('[data-pf-panel]').forEach((x) => { x.hidden = x.dataset.pfPanel !== S.platform; });
    });
    const off = $('#premOff', root), open = $('#premOpen', root), pf = $('#premForm', root);
    if (off) off.addEventListener('click', () => { S.premium = false; save(); render(true); toast('Premium preview off'); });
    if (open) open.addEventListener('click', () => { pf.hidden = false; open.closest('.row').hidden = true; $('#pEmail', pf).focus(); });
    if (pf) {
      const em = $('#pEmail', pf);
      em.addEventListener('input', () => em.removeAttribute('aria-invalid'));
      pf.addEventListener('submit', (e) => {
        e.preventDefault();
        const email = em.value.trim();
        if (!validEmail(email)) { em.setAttribute('aria-invalid', 'true'); em.focus(); $('.form-err', pf).textContent = 'Enter your email address, like name@example.com.'; return; }
        if (LIVE) S.waitlist = true; else S.premium = true;
        save();
        saveSignup({ email, source: 'premium', plan: planKey(), mode: mode(), news: !!(S.signup && S.signup.news) }); // in the background
        render(true);
        toast(LIVE ? 'You\'re on the list. Check your inbox to confirm your email.' : 'You\'re in. The premium preview is on in this browser.');
      });
    }
    const msg = $('#bulkMsg', root), wk = Math.min(S.lastWeek || currentWeek(), plan().weeks.length);
    bindCopy(root);
    $('#dlAll', root)?.addEventListener('click', (e) => runExport(e.currentTarget, msg, async () => [`cycle-with-sam-${planKey()}-plan.zip`, await buildZip(plan().weeks.map((_, i) => i))]));
    $('#dlWeek', root)?.addEventListener('click', (e) => runExport(e.currentTarget, msg, async () => [`cycle-with-sam-week-${wk}.zip`, await buildZip([wk - 1])]));
    $('#dlCal', root)?.addEventListener('click', (e) => runExport(e.currentTarget, msg, async () => [`cycle-with-sam-${planKey()}.ics`, buildICS()]));
  }

  // Shown instead of the plan until the rider clicks the link in Brevo's confirmation email.
  const locked = () => LIVE && S.verified === false && !S.purchase; // buyers are never held behind the confirm click
  // Week 1 is open to everyone; weeks 2-8 need an email, then the confirmation click. Riders from before the gate (verified unset) stay open.
  const hasPlan = () => !LIVE || !!S.purchase || S.verified === true || (S.verified === undefined && configured());
  // The card over blurred content for riders who haven't given (or confirmed) their email.
  function gateCard(what, pitch) {
    const em = S.signup && S.signup.email;
    return `<div class="veil-card"><div><h3>${locked() ? 'Confirm your email to see ' : 'Add your email to see '}${what}</h3>
      <p>${locked() ? `We sent a link to ${em ? `<b>${esc(em)}</b>` : 'your email'}. Click it and everything opens.` : pitch}</p>
      <a class="btn btn-primary" href="#setup">${locked() ? 'Change email' : `Add your email ${icon('right')}`}</a></div></div>`;
  }
  function confirmBanner() {
    const em = S.signup && S.signup.email, who = em ? `<b>${esc(em)}</b>` : 'your email', failed = S.signup && S.signup.failed;
    return `<div class="notice notice-confirm"><span>${failed ? `We couldn't send the link to ${who}. Check the address, or try again in a minute.` : `Check your inbox: we sent a link to ${who}. Click it to unlock weeks 2 to 8. Not there? Look in spam or promotions.`}</span>
      <span class="nc-acts"><button class="btn btn-ink btn-sm" type="button" id="resend">${failed ? 'Try again' : 'Send it again'}</button><a class="btn btn-line btn-sm" href="#setup">Change email</a></span></div>`;
  }
  function bindCheckEmail(root) {
    $('#resend', root).addEventListener('click', async (e) => {
      const su = S.signup;
      if (!su || !su.email) { location.hash = '#setup'; return; }
      e.currentTarget.disabled = true;
      const sent = await saveSignup({ email: su.email, source: 'free', plan: S.plan, mode: mode(), news: su.news });
      render(true);
      toast(S.signup.failed ? 'That didn\'t go through. Try again in a minute.' : 'Sent. Check your inbox.');
    });
  }

  function viewMissing(text) {
    return `<div class="wrap"><header class="page-head lost"><h1 class="h-lg">Not found</h1><p class="lede" style="margin-top:16px">${esc(text || 'That page isn\'t here.')}</p><p style="margin-top:24px"><a class="btn btn-ink" href="#course">Go to the course</a></p></header></div>`;
  }

  const MAIL = '<a href="mailto:sam@fuelfinder.fit">sam@fuelfinder.fit</a>';

  function viewPrivacy() {
    return `<div class="wrap"><article class="prose privacy">
      <header class="page-head"><h1 class="h-lg">Privacy</h1><p class="lede" style="margin-top:16px">What we keep, where, and how to get rid of it. Short, because we keep very little.</p></header>
      <h2>On your device</h2>
      <p>Your plan, numbers, start date, test results and ticked sessions are saved in your browser, on your phone or computer. Clearing your browser data deletes them there. Test results and ticked sessions stay in your browser.</p>
      <p>Your plan link carries your plan, numbers, training days and start date in the address, so it opens your plan on any device. It doesn't carry Premium or your email. If you bought Premium, your Premium link (on the Premium page) also carries the code that unlocks it, so keep that one to yourself. Anyone you send it to sees those numbers.</p>
      <h2>Your email</h2>
      <p>When you sign up, your email goes to Brevo, the service that sends our emails. You're added only after you click the link in the confirmation email. With your email we keep your plan, how you ride (power, heart rate or feel), your training days, your start date, your plan link and whether you ticked the box for news. The plan link holds your numbers (FTP, threshold heart rate, weight) as they were at sign-up, so our emails can open your plan.</p>
      <p>We use it to send you the course emails, from sam@fuelfinder.fit, one a week, timed from the start date you chose. We send news about new plans and offers only if you ticked the box. We never sell or share your email.</p>
      <p>Every email has an unsubscribe link. To see what we hold, correct it or have everything deleted, email ${MAIL} or reply to any of our emails.</p>
      <h2>If you buy Premium</h2>
      <p>Stripe handles the payment. We never see your card details. Stripe tells us your email, your country, what you paid and the receipt, and we keep those records as long as tax law requires. In your browser we keep only the checkout reference that unlocks Premium.</p>
      <h2>The services this site uses</h2>
      <p>The site is hosted on GitHub Pages, which, like any web host, sees your IP address when you visit. Device files are built in your browser using a code library from the jsDelivr network, loaded only when you download one. Emails go through Brevo and payments through Stripe. Each has its own privacy policy.</p>
      <p>We count visits with GoatCounter: which pages are opened, and when someone signs up or confirms their email. It uses no cookies and keeps nothing that identifies you. No ad trackers.</p>
      <h2>Who looks after your data</h2>
      <p>The person named on <a href="#about">Who runs this site</a>. If you think we have handled your data wrongly, tell us first at ${MAIL}. You can also complain to the Spanish data protection agency (AEPD) or the one in your own country.</p>
      <p class="muted">Updated 14 December 2026. See also the <a href="#terms">Terms</a>.</p>
    </article></div>`;
  }

  function viewAbout() {
    return `<div class="wrap"><article class="prose privacy">
      <header class="page-head"><h1 class="h-lg">Who runs this site</h1><p class="lede" style="margin-top:16px">Who is behind Cycle with Sam, and how to reach us.</p></header>
      <h2>Who</h2>
      <p>Cycle with Sam is run by Lourenço Maia, an individual based in Madrid, Spain.</p>
      <!-- TODO: postal address / NIF before selling -->
      <h2>Contact</h2>
      <p>Email ${MAIL}. It reaches Lourenço directly.</p>
      <h2>What this site is</h2>
      <p>An eight-week cycling course for amateur road riders, from the Cycling with Sam videos. The course is free in your browser. Premium adds every session as device files, paid once.</p>
      <h2>About Sam</h2>
      <p>Sam is a cartoon character, not a real person and not a coach. Nothing here is medical advice.</p>
      <h2>The small print</h2>
      <p>How we handle your email: <a href="#privacy">Privacy</a>. The rules for using the site and buying Premium: <a href="#terms">Terms</a>.</p>
    </article></div>`;
  }

  function viewTerms() {
    return `<div class="wrap"><article class="prose privacy">
      <header class="page-head"><h1 class="h-lg">Terms</h1><p class="lede" style="margin-top:16px">The rules for using this site and buying Premium, in plain words.</p></header>
      <h2>Who you're dealing with</h2>
      <p>Cycle with Sam is run, and Premium is sold, by Lourenço Maia, an individual based in Madrid, Spain. In these terms, "we" and "us" mean Lourenço Maia. Contact: ${MAIL}.</p>
      <!-- TODO: postal address / NIF before selling -->
      <h2>The free course</h2>
      <p>The eight-week course is free to use in your browser. To open your plan you confirm your email, and we then send you one email a week. You can stop them at any time with the unsubscribe link.</p>
      <p>Use the course for your own training. You can share your plan link with friends; it doesn't include Premium. Your Premium link is for you only. Please don't copy, sell or republish the course.</p>
      <h2>Premium</h2>
      <p>Premium gives you every session of your plan as device files (.FIT, .ZWO, .MRC and .ERG) and a calendar file, ready to load into intervals.icu, TrainingPeaks, your bike computer, watch or trainer app.</p>
      <p>We may sometimes offer a discount code.</p>
      <p>Premium costs €19 plus VAT where it applies, paid once. There is no subscription and nothing renews. You see the full price, with tax, at checkout before you pay.</p>
      <p>Stripe handles the payment and sends your receipt. If the checkout names Stripe as the seller, Stripe sells Premium to you for us and its checkout terms cover the payment.</p>
      <p>Premium unlocks in your browser as soon as you pay, and you can download the files straight away. Your Premium link, on the Premium page, carries it to your other devices, so keep it and don't share it. If you lose access, email us with your receipt and we'll sort it out.</p>
      <h2>Cancelling and refunds</h2>
      <p>EU law normally gives you 14 days to cancel an online purchase. For digital content delivered straight away, that right ends once delivery starts, if you agreed to it. By buying Premium you ask for it to be delivered immediately, and you accept that you lose the right to cancel once you start a download.</p>
      <p>Even so, if Premium isn't working for you, email ${MAIL} within 14 days of buying and we'll refund you in full.</p>
      <p>If a file is faulty, tell us and we'll fix it or refund you. That is your legal right, and nothing on this page takes it away.</p>
      <h2>Your health and safety</h2>
      <p>The course is general training information. It isn't medical advice and it isn't tailored to you. Check with a doctor before you start, especially if you have a health condition, are new to hard exercise or are coming back from illness or injury.</p>
      <p>Stop if you feel pain, dizziness or chest discomfort. Outdoors, ride only where it is safe, follow the traffic laws and wear a helmet. You decide how hard you ride.</p>
      <h2>Sam and the content</h2>
      <p>The course, the workouts, the text, the pictures and the character Sam belong to us. You may use them for your own training. Don't copy, sell or republish them without asking us first.</p>
      <h2>Our liability</h2>
      <p>We work hard to get the plans and files right, but we can't promise they suit every rider, device or app. The free course is offered as it is.</p>
      <p>Nothing here limits our liability where the law doesn't allow it, such as for death or injury caused by our negligence, for fraud, or for your rights as a consumer. Beyond that, we aren't liable for losses we couldn't reasonably foresee, and our liability for Premium is limited to what you paid for it.</p>
      <h2>The law</h2>
      <p>These terms are governed by Spanish law. If you live in another EU country, you keep the protection of your own country's consumer law, and you can bring a claim in its courts.</p>
      <h2>Changes</h2>
      <p>We may update these terms when the site changes. The date below shows the latest version. A purchase is covered by the terms in place on the day you bought.</p>
      <h2>Contact</h2>
      <p>Questions, refunds or problems: ${MAIL}.</p>
      <p class="muted">Updated 14 December 2026.</p>
    </article></div>`;
  }

  /* ---------- router ---------- */
  function route() {
    const h = (location.hash || '#home').slice(1);
    const i = h.indexOf('-');
    const name = i < 0 ? h : h.slice(0, i), arg = i < 0 ? '' : h.slice(i + 1);
    return { name: name || 'home', arg };
  }

  // Blocks fade up as they scroll into view, once each (home page only; off for reduced motion).
  let revealIO;
  function reveal(root) {
    revealIO?.disconnect();
    if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const els = [...root.querySelectorAll('.hero-copy > *, .sec > .wrap > :not(.plans), .plans > li')];
    // a block coming into view also shows every block above it, so a jump down the page leaves no gaps
    revealIO = new IntersectionObserver((es) => es.forEach((e) => {
      if (!e.isIntersecting) return;
      els.slice(0, els.indexOf(e.target) + 1).forEach((el) => { el.classList.add('in'); revealIO.unobserve(el); });
    }), { rootMargin: '0px 0px -8% 0px' });
    els.forEach((el) => {
      el.style.setProperty('--d', `${Math.min([...el.parentNode.children].indexOf(el), 4) * 90}ms`);
      el.classList.add('reveal');
      revealIO.observe(el);
    });
  }

  let lastView = '';
  function render(keep) {
    const { name, arg } = route();
    const main = $('#main');
    let html, bind, nav = '', title = '';
    const view = name === 'course' && !configured() ? 'setup' : name === 'trainingpeaks' ? 'home' : name; // Course is the funnel: no plan yet opens set-up; #trainingpeaks is a link target on home
    switch (view) {
      case 'home': html = viewHome(); bind = (r) => { $('#toOptions', r).addEventListener('click', () => $('#options').scrollIntoView()); const hw = $('.hero-shot .link-arrow', r); if (hw) bindChart(r, C.workouts[hw.hash.slice(9)]); }; break;
      case 'setup': html = viewSetup(); bind = bindSetup; nav = 'course'; title = 'Set up'; break;
      case 'course': html = viewWeek(currentWeek()); bind = bindWeek; nav = 'course'; title = 'Course'; break;
      case 'week': html = viewWeek(parseInt(arg, 10)); bind = bindWeek; nav = 'course'; title = `Week ${parseInt(arg, 10) || ''}`; break;
      case 'workout': html = viewWorkout(arg); bind = (r) => bindWorkout(r, arg); nav = 'course'; title = (C.workouts[arg] || {}).name; break;
      case 'lesson': html = viewLesson(arg); nav = 'course'; title = (C.lessons.find((l) => l.id === arg) || {}).title; break;
      case 'zones': html = viewZones(); bind = bindZones; nav = 'zones'; title = 'Zones'; break;
      case 'premium': html = viewPremium(); bind = bindPremium; nav = 'premium'; title = 'Premium'; break;
      case 'privacy': html = viewPrivacy(); title = 'Privacy'; break;
      case 'about': html = viewAbout(); title = 'Who runs this site'; break;
      case 'terms': html = viewTerms(); title = 'Terms'; break;
      default: html = viewMissing(); title = 'Not found';
    }
    main.innerHTML = html;
    if (bind) bind(main);
    if (view === 'home') reveal(main); else revealIO?.disconnect();
    document.querySelectorAll('[data-nav]').forEach((a) => (a.dataset.nav === nav ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
    document.title = title ? `${title} · ${C.meta.title}` : `${C.meta.title} · ${C.meta.subtitle}`;
    const weekToWeek = view === 'week' && (lastView === 'week' || lastView === 'course'); // the week strip: stay where you are
    lastView = view;
    if (weekToWeek && !keep) $('.weeks [aria-current]', main)?.focus({ preventScroll: true });
    else if (!keep) { scrollTo(0, 0); main.focus({ preventScroll: true }); }
    if (!keep || keep === 'first') tally(view === 'week' ? `week-${parseInt(arg, 10) || ''}` : view);
    if (name === 'premium' && arg) document.getElementById(arg)?.scrollIntoView();
    if (name === 'trainingpeaks') requestAnimationFrame(() => document.getElementById('trainingpeaks')?.scrollIntoView());
  }

  /* ---------- theme ---------- */
  function applyTheme() {
    const dark = S.theme ? S.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    if (S.theme) document.documentElement.dataset.theme = S.theme; else delete document.documentElement.dataset.theme;
    const b = $('#themeBtn');
    b.innerHTML = icon(dark ? 'sun' : 'moon');
    b.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
  }

  /* ---------- boot ---------- */
  function readConfirmed() { // Brevo's confirmation link lands on ?confirmed=1
    if (!new URLSearchParams(location.search).has('confirmed')) return false;
    if (S.verified === false) { S.verified = true; save(); }
    // confirmed on another device (say, the phone's mail app): no plan here yet, the welcome email carries it
    history.replaceState(null, '', location.pathname + (configured() ? location.hash : '#home'));
    return true;
  }

  function readPurchase() { // Stripe sends buyers back to ?paid=<checkout session id>#premium
    const id = new URLSearchParams(location.search).get('paid');
    if (!okPurchase(id)) return false;
    S.purchase = id; save();
    history.replaceState(null, '', location.pathname + '#premium');
    return true;
  }

  function boot() {
    C = window.COURSE;
    if (!C || !C.plans || !C.workouts) { $('#main').innerHTML = viewMissing('The course data didn\'t load.'); return; }
    C.zones = C.zones || []; C.lessons = C.lessons || [];
    applyTheme();
    $('#themeBtn').addEventListener('click', () => {
      const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
      S.theme = dark ? 'light' : 'dark'; save(); applyTheme();
    });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
    addEventListener('hashchange', () => render());
    $('.skip')?.addEventListener('click', (e) => { e.preventDefault(); $('#main').focus(); });
    const fromLink = readPlanLink(), bought = readPurchase(), confirmed = readConfirmed();
    tally('visit', true); // one per page load, whatever page it lands on: the dashboard's visitor count
    if (confirmed && !S.confirmCounted) { S.confirmCounted = true; save(); tally('confirmed', true); } // once per device, not per click on the email link
    if (fromLink) tally('plan-link', true); if (bought) tally('premium-bought', true);
    render('first'); // keeps the scroll like render(true), but counts the landing page
    if (bought) toast('Premium is on. Thank you!'); else if (confirmed) toast(configured() ? 'Email confirmed. Your plan is open.' : 'Email confirmed. Open your plan from the welcome email we just sent.'); else if (fromLink) toast('Your plan is loaded on this device.');
  }

  if (window.COURSE) boot();
  else { // course.js missing: fall back to the sample
    const s = document.createElement('script');
    s.src = 'course.sample.js';
    s.onload = boot;
    s.onerror = () => { $('#main').innerHTML = '<div class="wrap"><p class="page-head">The course data didn\'t load.</p></div>'; };
    document.head.appendChild(s);
  }

  // exposed for the screenshot script and debugging
  // window.SI8 keeps the old name: tools/shots.mjs and any saved snippets call it.
  window.SI8 = { saveFile, buildFile: (id, f) => buildFile(C.workouts[id], f), state: () => S, planLink };
})();
