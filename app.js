// =====================================================================
// app.js — the app's brain.
//   1. Connects to Supabase (your database).
//   2. Shows the login screen, or the app if you're already logged in.
//   3. Asks the database "who am I?" and builds the menu for that role.
//   4. Switches pages when you tap the menu (the part after # in the address).
// Pages that aren't built yet show which step will add them.
// =====================================================================
(() => {
  'use strict';

  // ---------- small helpers ----------
  const $ = (sel) => document.querySelector(sel);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const show = (id) => ['boot', 'login', 'app'].forEach((x) => { $('#' + x).hidden = x !== id; });
  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }
  // Today's date in the Maldives, e.g. "2026-12-07"
  const todayMV = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Indian/Maldives' }).format(new Date());

  // ---------- connect to the database ----------
  if (!window.supabase || !window.GYM_CONFIG) {
    document.getElementById('boot').textContent = 'Could not load the app. Check your internet connection and refresh.';
    return;
  }
  const db = window.supabase.createClient(GYM_CONFIG.supabaseUrl, GYM_CONFIG.supabaseKey);

  // Everything the app knows about the person logged in
  const state = { me: null, gymName: 'Gym' };

  // ---------- roles and their menus ----------
  const ROLE_NAMES = { owner: 'Owner', admin: 'Administrator', staff: 'Front desk', trainer: 'Trainer', member: 'Member' };

  // [page id, label, icon]
  const DESK_MENU = [
    ['today', 'Today', 'home'], ['checkin', 'Check-in', 'door'], ['members', 'Members', 'people'],
    ['sales', 'Sales', 'cash'], ['classes', 'Classes', 'calendar']
  ];
  const MENUS = {
    owner:   [...DESK_MENU, ['reports', 'Reports', 'chart'], ['setup', 'Setup', 'gear']],
    admin:   [...DESK_MENU, ['reports', 'Reports', 'chart'], ['setup', 'Setup', 'gear']],
    staff:   DESK_MENU,
    trainer: [['today', 'Today', 'home'], ['classes', 'My classes', 'calendar'], ['members', 'Members', 'people']],
    member:  [['today', 'My membership', 'home'], ['book', 'Book a class', 'calendar'], ['pass', 'My pass', 'qr'], ['history', 'Payments', 'cash']]
  };

  // Pages built in later steps register themselves here (see setup.js)
  const PAGES = {};

  // Which build step adds each page
  const COMING = {
    checkin: [7, 'Check people in by search or QR scan, with clear allow/refuse reasons.'],
    sales:   [6, 'Sell and renew packages, take payments, print receipts, cash-up.'],
    classes: [8, 'Weekly timetable, bookings, waitlists and attendance.'],
    reports: [10, 'Revenue, attendance, expiring members and exports.'],
    book:    [9, 'See the timetable and book or cancel your place.'],
    pass:    [9, 'Your QR code to show at the door.'],
    history: [9, 'Your payments and receipts.']
  };

  const ICONS = {
    home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    door: '<path d="M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17M4 21h16M14 12h.01"/>',
    people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.8c2 .7 3.2 2.5 3.6 5.2"/>',
    cash: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
    qr: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3M21 14v7h-4M14 21h.01"/>'
  };
  const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

  // =====================================================================
  // LOGIN
  // =====================================================================
  function friendlyError(err) {
    const m = String(err?.message || err || '');
    if (/invalid login credentials/i.test(m)) return 'Wrong email or password. Check them and try again.';
    if (/email not confirmed/i.test(m)) return 'This login hasn’t been confirmed yet. Ask the owner to confirm it in Supabase.';
    if (/fetch|network|failed to fetch/i.test(m)) return 'Can’t reach the server. Check your internet connection.';
    if (/rate limit|too many/i.test(m)) return 'Too many attempts. Wait a minute and try again.';
    if (/isn\u2019t linked/.test(m)) return m;
    if (/different from the old password|same_password/i.test(m)) return 'The new password must be different from your current one.';
    if (/weak|at least \d+ characters|password should/i.test(m)) return 'That password is too weak. Use at least 8 characters with letters and numbers.';
    if (/reauthenticat/i.test(m)) return 'For safety, log out and log in again, then change your password straight away.';
    return 'Something went wrong: ' + m;
  }

  $('#pw-toggle').addEventListener('click', () => {
    const p = $('#login-password'), showing = p.type === 'text';
    p.type = showing ? 'password' : 'text';
    $('#pw-toggle').textContent = showing ? 'Show' : 'Hide';
  });

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#login-email').value.trim(), password = $('#login-password').value;
    const errBox = $('#login-error');
    errBox.hidden = true;
    if (!email || !password) { errBox.textContent = 'Enter your email and password.'; errBox.hidden = false; return; }
    const btn = $('#login-btn'); btn.disabled = true; btn.textContent = 'Logging in…';
    try {
      const { error } = await db.auth.signInWithPassword({ email, password });
      if (error) throw error;
      $('#login-password').value = '';
      await enterApp();
    } catch (err) {
      errBox.textContent = friendlyError(err); errBox.hidden = false;
    } finally {
      btn.disabled = false; btn.textContent = 'Log in';
    }
  });

  $('#logout').addEventListener('click', async () => {
    await db.auth.signOut();
    state.me = null;
    location.hash = '';
    showLogin();
  });

  function showLogin() {
    $('#login-gym').textContent = state.gymName !== 'Gym' ? state.gymName : 'Gym Management';
    show('login');
    setTimeout(() => $('#login-email').focus(), 50);
  }

  // =====================================================================
  // AFTER LOGIN: who am I, and what's my menu?
  // =====================================================================
  async function enterApp() {
    const { data: me, error } = await db.rpc('whoami');
    if (error) throw error;
    state.me = me || {};
    if (!state.me.role) {
      await db.auth.signOut();
      throw new Error('Your login works, but it isn’t linked to a staff or member profile yet. Ask the owner to link it.');
    }
    await loadGymName();
    $('#who-name').textContent = state.me.name || '';
    $('#who-role').textContent = ROLE_NAMES[state.me.role] || state.me.role;
    $('#nav').innerHTML = MENUS[state.me.role].map(([id, label, ic]) =>
      `<a href="#${id}" data-page="${id}">${icon(ic)}<span>${esc(label)}</span></a>`).join('');
    show('app');
    route();
  }

  async function loadGymName() {
    const { data: s } = await db.from('settings').select('gym_name, reminder_days').maybeSingle();
    state.gymName = s?.gym_name || 'Gym';
    state.reminderDays = s?.reminder_days || 7;
    $('#gym-name').textContent = state.gymName;
    document.title = state.gymName;
  }

  // =====================================================================
  // PAGES
  // =====================================================================
  function route() {
    if (!state.me) return;
    const menu = MENUS[state.me.role];
    // "#members/abc" -> page "members", detail "abc"
    let [page, ...rest] = location.hash.slice(1).split('/');
    const detail = decodeURIComponent(rest.join('/'));
    if (!menu.some(([id]) => id === page)) page = 'today';   // unknown or not allowed -> Today
    document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.page === page));
    const label = menu.find(([id]) => id === page)[1];
    const main = $('#page');
    if (page === 'today') state.me.role === 'member' ? renderMemberHome(main) : renderToday(main);
    else if (PAGES[page]) PAGES[page](main, detail);
    else renderComing(main, label, page);
    main.focus({ preventScroll: true });
  }
  window.addEventListener('hashchange', route);

  function renderComing(main, label, page) {
    const [step, what] = COMING[page] || [0, ''];
    main.innerHTML = `<div class="card soon"><div class="sub">Coming in Step ${step}</div><div class="big">${esc(label)}</div><p class="sub">${esc(what)}</p></div>`;
  }

  // Count rows this login is allowed to see (the security rules decide)
  async function countRows(table, filter) {
    let q = db.from(table).select('*', { count: 'exact', head: true });
    if (filter) q = filter(q);
    const { count, error } = await q;
    if (error) return { error: error.message };
    return { count: count ?? 0 };
  }

  async function renderToday(main) {
    const role = state.me.role;
    main.innerHTML = `
      <div class="head"><div><h1>Today</h1><p class="sub">${esc(new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Indian/Maldives' }))}</p></div></div>
      <div class="grid" id="kpis"><div class="card kpi"><span class="lab">Loading…</span></div></div>
      <div class="stack">
        <section class="card"><h2>System check</h2><p class="sub">Proves this login is connected and sees only what its role allows.</p><ul class="checks" id="checks"></ul></section>
      </div>`;

    const start = todayMV();
    const [members, checkins, payments] = await Promise.all([
      countRows('members'),
      countRows('check_ins', (q) => q.gte('checked_in_at', start + 'T00:00:00+05:00')),
      countRows('payments')
    ]);
    if (!$('#kpis')) return; // user moved to another page meanwhile

    const k = [['Members', members], ['Visits today', checkins]];
    if (role !== 'trainer') k.push([role === 'staff' ? 'Payments today' : 'Payments recorded', payments]);
    $('#kpis').innerHTML = k.map(([l, r]) =>
      `<div class="card kpi"><span class="lab">${esc(l)}</span><span class="big">${r.error ? '—' : esc(r.count)}</span></div>`).join('');

    const checks = [
      [true, `Connected to the database`],
      [true, `Logged in as ${state.me.name} (${ROLE_NAMES[role]})`],
      [!members.error, members.error ? `Can't read members: ${members.error}` : `Can read the member list`]
    ];
    if (role === 'staff') checks.push([!payments.error, `Payments: sees only today's (${payments.count ?? 0}), never revenue history`]);
    if (role === 'trainer') checks.push([payments.count === 0, payments.count === 0 ? 'Payments are hidden from trainers' : 'Warning: this trainer can see payments']);
    if (role === 'owner' || role === 'admin') checks.push([!payments.error, `Sees all payments (${payments.count ?? 0} so far)`]);
    $('#checks').innerHTML = checks.map(([ok, text]) =>
      `<li><span class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '!'}</span><span>${esc(text)}</span></li>`).join('');
  }

  function renderMemberHome(main) {
    main.innerHTML = `
      <div class="head"><div><h1>Hello, ${esc(state.me.name)}</h1><p class="sub">Welcome to ${esc(state.gymName)}</p></div></div>
      <div class="card soon"><div class="sub">Coming in Step 9</div><div class="big">My membership</div>
      <p class="sub">Your package, days left, QR pass and class bookings will appear here.</p></div>`;
  }

  // =====================================================================
  // POP-UP FORMS (used by every page: "Add package", "Edit branch"...)
  //   openModal({ title, body, submitLabel, onSubmit(form) })
  //   onSubmit may return false (or throw) to keep the pop-up open.
  // =====================================================================
  const modalEl = document.createElement('div');
  modalEl.className = 'overlay'; modalEl.hidden = true;
  modalEl.innerHTML = `<form class="dialog" novalidate><h2 class="d-title"></h2><div class="d-body"></div>
    <p class="error d-error" role="alert" hidden></p>
    <div class="d-actions"><button type="button" class="ghost d-cancel">Cancel</button><button class="primary d-ok">Save</button></div></form>`;
  document.body.appendChild(modalEl);
  let modalSubmit = null;
  function openModal({ title, body, submitLabel = 'Save', onSubmit }) {
    modalEl.querySelector('.d-title').textContent = title;
    modalEl.querySelector('.d-body').innerHTML = body;
    modalEl.querySelector('.d-ok').textContent = submitLabel;
    modalEl.querySelector('.d-error').hidden = true;
    modalSubmit = onSubmit;
    modalEl.hidden = false;
    setTimeout(() => modalEl.querySelector('.d-body input, .d-body select, .d-body textarea')?.focus(), 30);
    return modalEl.querySelector('form');
  }
  function closeModal() { modalEl.hidden = true; modalSubmit = null; }
  function modalError(msg) { const e = modalEl.querySelector('.d-error'); e.textContent = msg; e.hidden = false; }
  modalEl.querySelector('.d-cancel').addEventListener('click', closeModal);
  modalEl.addEventListener('click', (e) => { if (e.target === modalEl) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modalEl.hidden) closeModal(); });
  modalEl.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!modalSubmit) return;
    const ok = modalEl.querySelector('.d-ok'); ok.disabled = true;
    try { if ((await modalSubmit(e.target)) !== false) closeModal(); }
    catch (err) { modalError(dbError(err)); }
    finally { ok.disabled = false; }
  });

  // Turn database error codes into plain words
  function dbError(err) {
    const code = err?.code, m = String(err?.message || err || '');
    if (code === '23505') return 'That name is already used. Choose a different one.';
    if (code === '23503') return 'This is still in use elsewhere, so it can\u2019t be removed. Switch it off instead.';
    if (code === '42501' || /row-level security/i.test(m)) return 'Your role isn\u2019t allowed to do this.';
    if (code === '23514') return 'One of the values isn\u2019t allowed. Check the form.';
    return friendlyError(err);
  }

  // Money in rufiyaa: 600 -> "MVR 600", 99.5 -> "MVR 99.50"
  const money = (n) => 'MVR ' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });

  // ---------- membership status (used by Members, Check-in, Sales...) ----------
  // Looks at all of a member's packages and answers: Active / Ending soon /
  // Expired / Frozen / Starts later / No package, plus days or visits left.
  const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  function memberStatus(memberships) {
    const today = todayMV();
    const list = (memberships || []).filter((m) => m.status !== 'cancelled');
    if (!list.length) return { key: 'none', label: 'No package' };
    const live = list.filter((m) => m.start_date <= today && (!m.end_date || m.end_date >= today) &&
                                    (m.visits_left == null || m.visits_left > 0));
    if (live.length) {
      const m = live.sort((a, b) => String(b.end_date || '9999').localeCompare(String(a.end_date || '9999')))[0];
      if (m.status === 'frozen') return { key: 'frozen', label: 'Frozen', m };
      const left = m.end_date ? daysBetween(today, m.end_date) : null;
      const detail = m.visits_left != null ? `${m.visits_left} visit${m.visits_left === 1 ? '' : 's'} left`
                   : left === 0 ? 'ends today' : `${left} day${left === 1 ? '' : 's'} left`;
      const soon = (left != null && left <= state.reminderDays) || (m.visits_left != null && m.visits_left <= 2);
      return { key: soon ? 'ending' : 'active', label: soon ? 'Ending soon' : 'Active', detail, m };
    }
    const future = list.filter((m) => m.start_date > today).sort((a, b) => a.start_date.localeCompare(b.start_date))[0];
    if (future) return { key: 'upcoming', label: 'Starts later', detail: 'starts ' + fmtDate(future.start_date), m: future };
    const last = list.sort((a, b) => String(b.end_date || '').localeCompare(String(a.end_date || '')))[0];
    const ago = last.end_date ? daysBetween(last.end_date, today) : null;
    return { key: 'expired', label: 'Expired', detail: ago != null ? `ended ${ago} day${ago === 1 ? '' : 's'} ago` : 'no visits left', m: last };
  }
  const statusBadge = (st) => `<span class="badge st-${st.key}">${esc(st.label)}</span>`;
  const fmtDate = (d) => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '\u2014';

  // ---------- phone numbers ----------
  // Accepts "7771234", "777 1234", "+960 777 1234", "9607771234" -> "+9607771234".
  // Foreign numbers must start with "+" and their country code.
  function normalizePhone(raw) {
    const t = String(raw || '').trim();
    const digits = t.replace(/[^\d]/g, '');
    if (!digits) return null;
    if (t.startsWith('+')) return '+' + digits;
    if (digits.length === 7) return '+960' + digits;
    if (digits.length === 10 && digits.startsWith('960')) return '+' + digits;
    return null;
  }
  const formatPhone = (p) => { const m = String(p || '').match(/^\+960(\d{3})(\d{4})$/); return m ? `+960 ${m[1]} ${m[2]}` : (p || ''); };
  const whatsappLink = (p) => 'https://wa.me/' + String(p || '').replace(/[^\d]/g, '');

  // The shared toolkit other files (setup.js, members.js...) use
  window.Gym = {
    db, state, esc, toast, money, dbError, openModal, closeModal, modalError, ROLE_NAMES,
    todayMV, fmtDate, memberStatus, statusBadge, normalizePhone, formatPhone, whatsappLink,
    page: (id, render) => { PAGES[id] = render; },
    loadGymName,
    refresh: () => route()
  };

  // =====================================================================
  // PASSWORDS: change your own, or set a new one from a reset email
  // =====================================================================
  function passwordForm(recovering) {
    openModal({
      title: recovering ? 'Set a new password' : 'Change your password',
      submitLabel: 'Save password',
      body: `${recovering ? '<p class="note">You opened a password-reset link. Choose a new password to finish.</p>' : ''}
        <label>New password<input type="password" name="pw1" autocomplete="new-password" required minlength="8"></label>
        <label>Type it again<input type="password" name="pw2" autocomplete="new-password" required></label>
        <p class="field-hint">At least 8 characters. Mix letters and numbers. Don\u2019t reuse a password from another site.</p>`,
      onSubmit: async (f) => {
        const pw = f.pw1.value;
        if (pw.length < 8) { modalError('Use at least 8 characters.'); return false; }
        if (!/[a-z]/i.test(pw) || !/\d/.test(pw)) { modalError('Use both letters and numbers.'); return false; }
        if (pw !== f.pw2.value) { modalError('The two passwords don\u2019t match.'); return false; }
        const { error } = await db.auth.updateUser({ password: pw });
        if (error) throw error;
        toast('Password changed. Use the new one next time you log in.');
      }
    });
  }
  $('#account').addEventListener('click', () => passwordForm(false));

  $('#forgot').addEventListener('click', async () => {
    const email = $('#login-email').value.trim(), box = $('#login-error');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      box.textContent = 'Type your email address above first, then press \u201cForgot your password?\u201d again.'; box.hidden = false; return;
    }
    const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    if (error) { box.textContent = friendlyError(error); box.hidden = false; return; }
    box.hidden = true;
    toast('If that email has a login, a reset link is on its way. Check your inbox (and spam).');
  });

  // =====================================================================
  // START-UP
  // =====================================================================
  function updateOnline() { $('#offline').hidden = navigator.onLine; }
  window.addEventListener('online', updateOnline);
  window.addEventListener('offline', updateOnline);
  updateOnline();

  // If the login expires or you log out in another tab, go back to the login screen
  let recovering = false;
  db.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT' && state.me) { state.me = null; showLogin(); }
    if (event === 'PASSWORD_RECOVERY') recovering = true;   // arrived from a reset email
  });

  (async () => {
    try {
      const { data: { session } } = await db.auth.getSession();
      if (session) {
        await enterApp();
        if (recovering) { recovering = false; passwordForm(true); }
      } else showLogin();
    } catch (err) {
      showLogin();
      const box = $('#login-error'); box.textContent = friendlyError(err); box.hidden = false;
    }
  })();
})();
