// =====================================================================
// checkin.js — STEP 7: the Check-in page.
//   Type a name / phone / member number and tap the person,
//   OR scan their QR code (handheld scanner, or the camera button).
// The big green / amber / red result comes from the database function
// "check_in", so the rules can't be bypassed from the screen:
//   - needs an active package that covers today (and this branch)
//   - uses up one visit on visit packs
//   - a second scan within an hour says "already checked in" (no 2nd visit used)
//   - owner/admin can "Let in anyway" (recorded as an override)
// Who can do what (Step 2 rules): owner, admin, front desk. Trainers: no.
// =====================================================================
(() => {
  'use strict';
  if (!window.Gym) return;
  const G = window.Gym;
  const { db, state, esc, toast, dbError, openModal, closeModal, todayMV, fmtDate, formatPhone, memberStatus, statusBadge } = G;

  const $ = (sel) => document.querySelector(sel);
  const isAdmin = () => ['owner', 'admin'].includes(state.me?.role);

  let members = [];      // everyone, with enough info to show a status badge
  let branches = [];
  let branchId = '';
  let photoUrls = {};    // member id -> temporary photo link
  let busy = false;

  // ---------- small helpers ----------
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const avatar = (m, size = 44) => photoUrls[m.id]
    ? `<img class="avatar" src="${esc(photoUrls[m.id])}" alt="" width="${size}" height="${size}" style="width:${size}px;height:${size}px">`
    : `<span class="avatar" style="width:${size}px;height:${size}px;font-size:${Math.round(size / 2.6)}px">${esc(initials(m.full_name))}</span>`;
  const timeMV = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Indian/Maldives' });
  const store = {   // remembers the chosen branch on this device (fine if the browser blocks it)
    get: () => { try { return localStorage.getItem('gym.branch') || ''; } catch (e) { return ''; } },
    set: (v) => { try { localStorage.setItem('gym.branch', v); } catch (e) { /* ignore */ } }
  };
  const buzz = (pattern) => { try { navigator.vibrate?.(pattern); } catch (e) { /* ignore */ } };

  async function photoFor(m) {
    if (!m?.photo_url || photoUrls[m.id]) return;
    const { data } = await db.storage.from('member-photos').createSignedUrl(m.photo_url, 3600);
    if (data?.signedUrl) photoUrls[m.id] = data.signedUrl;
  }

  // ---------- load data ----------
  async function loadMembers() {
    const { data, error } = await db.from('members')
      .select('id, member_no, full_name, phone, photo_url, memberships(start_date, end_date, visits_left, status)')
      .order('full_name').limit(2000);
    if (error) throw error;
    members = (data || []).map((m) => ({ ...m, st: memberStatus(m.memberships) }));
  }

  // =====================================================================
  // THE PAGE
  // =====================================================================
  G.page('checkin', async (main) => {
    main.innerHTML = `
      <div class="head"><div><h1>Check-in</h1><p class="sub" id="c-sub">Loading…</p></div></div>
      <div class="card">
        <label id="c-branch-wrap">Branch <select id="c-branch"></select></label>
        <label style="margin-top:10px">Scan a QR code, or search by name, phone or member number
          <input type="search" id="c-q" placeholder="Start typing…" autocomplete="off" autocapitalize="off" spellcheck="false">
        </label>
        <div class="toolbar" style="margin-top:10px"><button class="ghost" id="c-cam" type="button">Scan with camera</button></div>
        <div id="c-matches"></div>
      </div>
      <div id="c-result"></div>
      <div class="card"><h2>Today’s check-ins</h2><div id="c-recent"><div class="empty">Loading…</div></div></div>`;

    try {
      const [b] = await Promise.all([
        db.from('branches').select('id, name').order('name'),
        loadMembers()
      ]);
      if (b.error) throw b.error;
      branches = b.data || [];
    } catch (err) {
      main.querySelector('#c-recent').innerHTML = `<p class="error">${esc(dbError(err))}</p>`; return;
    }
    if (!branches.length) { main.querySelector('#c-recent').innerHTML = '<p class="error">Add a branch in Setup first.</p>'; return; }

    // branch picker (hidden when there is only one branch)
    const saved = store.get();
    branchId = branches.some((x) => x.id === saved) ? saved : branches[0].id;
    const sel = main.querySelector('#c-branch');
    sel.innerHTML = branches.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
    sel.value = branchId;
    sel.addEventListener('change', () => { branchId = sel.value; store.set(branchId); main.querySelector('#c-q').focus(); });
    main.querySelector('#c-branch-wrap').hidden = branches.length < 2;

    const q = main.querySelector('#c-q');
    q.addEventListener('input', drawMatches);
    q.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const v = q.value.trim(); if (!v) return;
      if (/^GYM-/i.test(v)) { q.value = ''; drawMatches(); run({ code: v }); return; }   // a handheld scanner "types" the code + Enter
      const found = findMatches(v);
      if (found.length === 1) { q.value = ''; drawMatches(); run({ member: found[0].id }); }
      else toast(found.length ? 'Tap the person you want in the list.' : 'No member matches.');
    });
    main.querySelector('#c-matches').addEventListener('click', (e) => {
      const a = e.target.closest('a[data-id]'); if (!a) return;
      e.preventDefault(); q.value = ''; drawMatches(); run({ member: a.dataset.id });
    });
    main.querySelector('#c-cam').addEventListener('click', openCamera);
    main.querySelector('#c-result').addEventListener('click', onResultClick);

    q.focus();
    loadRecent();
  });

  // ---------- search ----------
  function findMatches(text) {
    const q = text.trim().toLowerCase(), qd = q.replace(/[^\d]/g, '');
    if (!q) return [];
    return members.filter((m) => m.full_name.toLowerCase().includes(q) || m.member_no.toLowerCase().includes(q) ||
      (qd.length >= 3 && String(m.phone).replace(/[^\d]/g, '').includes(qd)));
  }
  function drawMatches() {
    const box = $('#c-matches'); if (!box) return;
    const text = $('#c-q').value;
    if (!text.trim() || /^GYM-/i.test(text.trim())) { box.innerHTML = ''; return; }
    const list = findMatches(text);
    if (!list.length) { box.innerHTML = '<div class="empty">No member matches.</div>'; return; }
    box.innerHTML = `<ul class="mlist" style="margin-top:8px">${list.slice(0, 6).map((m) => `
      <li><a href="#" data-id="${esc(m.id)}">
        ${avatar(m)}
        <span class="m-main"><b>${esc(m.full_name)}</b><span class="sub">${esc(m.member_no)} · <span class="nw">${esc(formatPhone(m.phone))}</span></span></span>
        <span class="m-side">${statusBadge(m.st)}<span class="sub">${esc(m.st.detail || '')}</span></span>
      </a></li>`).join('')}</ul>
      ${list.length > 6 ? `<p class="sub" style="text-align:center">Showing 6 of ${list.length}. Type more to narrow down.</p>` : ''}`;
  }

  // =====================================================================
  // DO THE CHECK-IN (asks the database)
  // =====================================================================
  async function run({ member = null, code = null, override = false }) {
    if (busy) return;
    if (!branchId) { toast('Choose a branch first.'); return; }
    busy = true;
    try {
      const { data, error } = await db.rpc('check_in', { p_member: member, p_code: code, p_branch: branchId, p_override: override });
      if (error) throw error;
      await showResult(data);
      loadRecent();
      loadMembers().then(drawMatches).catch(() => {});   // visits left may have changed
    } catch (err) {
      const m = String(err?.message || '');
      toast(/^(Your role|Only the owner|Choose a branch)/.test(m) ? m : dbError(err));
    } finally { busy = false; }
  }

  // =====================================================================
  // THE BIG RESULT
  // =====================================================================
  async function showResult(r) {
    const box = $('#c-result'); if (!box) return;
    const colour = { allowed: 'var(--green)', already: 'var(--amber)', refused: 'var(--red)', unknown: 'var(--red)' }[r.status] || 'var(--red)';
    const title = { allowed: r.overridden ? 'LET IN (OVERRIDE)' : 'ALLOWED', already: 'ALREADY CHECKED IN', refused: 'REFUSED', unknown: 'NOT RECOGNISED' }[r.status] || 'CHECK';
    const m = r.member;
    if (m) { const full = members.find((x) => x.id === m.id) || m; try { await photoFor(full); } catch (e) { /* no photo is fine */ } }

    // plan + time left
    let detail = '';
    if (r.plan) {
      const bits = [esc(r.plan)];
      if (r.days_left != null && r.days_left >= 0) bits.push(r.days_left === 0 ? 'ends today' : `${r.days_left} day${r.days_left === 1 ? '' : 's'} left`);
      if (r.visits_left != null) bits.push(`${r.visits_left} visit${r.visits_left === 1 ? '' : 's'} left`);
      detail = bits.join(' · ');
    }
    const soon = r.status === 'allowed' && !r.overridden &&
      ((r.days_left != null && r.days_left <= (state.reminderDays || 7)) || (r.visits_left != null && r.visits_left <= 2));

    box.innerHTML = `
      <div class="card" style="border:3px solid ${colour};margin:16px 0">
        <div class="big" style="color:${colour};font-size:clamp(30px,8vw,48px)">${esc(title)}</div>
        ${m ? `<div style="display:flex;gap:14px;align-items:center;margin:14px 0">
            ${avatar({ id: m.id, full_name: m.full_name, photo_url: m.photo_url }, 72)}
            <div><h2 style="font-size:26px">${esc(m.full_name)}</h2><p class="sub">${esc(m.member_no)}</p>${detail ? `<p style="margin:6px 0 0">${detail}</p>` : ''}</div>
          </div>` : ''}
        ${r.status === 'already' ? `<p>Checked in at <b>${esc(timeMV(r.checked_in_at))}</b>. No extra visit was used.</p>` : ''}
        ${r.status === 'refused' || r.status === 'unknown' ? `<p class="error" style="font-size:17px">${esc(r.reason || '')}</p>` : ''}
        ${r.overridden ? `<p class="note">Recorded as an override by ${esc(state.me?.name || 'you')}. The reason it was refused: ${esc(r.reason || '')}</p>` : ''}
        ${soon ? '<p class="note">Package ending soon. Remind them to renew.</p>' : ''}
        ${r.waiver_missing ? '<p class="note">No signed rules &amp; health declaration on file yet.</p>' : ''}
        <div class="row-btns" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px">
          <button class="primary" data-act="next">Next person</button>
          ${r.status === 'refused' && m ? `<a class="btn" href="#sales/new/${esc(m.id)}">Sell package</a>` : ''}
          ${r.status === 'refused' && m && r.can_override ? `<button class="ghost" data-act="override" data-id="${esc(m.id)}" data-name="${esc(m.full_name)}" data-reason="${esc(r.reason || '')}">Let in anyway</button>` : ''}
        </div>
      </div>`;
    box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    buzz(r.status === 'allowed' ? 80 : [150, 80, 150]);
  }

  function onResultClick(e) {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    if (b.dataset.act === 'next') { $('#c-result').innerHTML = ''; $('#c-q').focus(); }
    if (b.dataset.act === 'override') {
      openModal({
        title: 'Let in anyway?',
        submitLabel: 'Let in anyway',
        body: `<p><b>${esc(b.dataset.name)}</b> was refused:</p><p class="error">${esc(b.dataset.reason)}</p>
               <p class="sub">If you continue, this is recorded as an override under your name.</p>`,
        onSubmit: async () => { await run({ member: b.dataset.id, override: true }); }
      });
    }
  }

  // ---------- today's list ----------
  async function loadRecent() {
    const { data, error } = await db.from('check_ins')
      .select('id, allowed, refuse_reason, method, checked_in_at, members(full_name, member_no)')
      .gte('checked_in_at', todayMV() + 'T00:00:00+05:00')
      .order('checked_in_at', { ascending: false }).limit(100);
    const box = $('#c-recent'); if (!box) return;
    if (error) { box.innerHTML = `<p class="error">${esc(dbError(error))}</p>`; return; }
    const rows = data || [];
    const ok = rows.filter((r) => r.allowed).length;
    $('#c-sub').textContent = `${ok} check-in${ok === 1 ? '' : 's'} today${rows.length > ok ? ` · ${rows.length - ok} refused` : ''}`;
    box.innerHTML = rows.length ? `<div class="table-wrap"><table><thead><tr><th>Time</th><th>Member</th><th>Result</th></tr></thead><tbody>
      ${rows.slice(0, 20).map((r) => `<tr>
        <td class="nw">${esc(timeMV(r.checked_in_at))}</td>
        <td>${esc(r.members?.full_name || '—')}<br><span class="sub">${esc(r.members?.member_no || '')}</span></td>
        <td>${statusBadge(r.allowed ? { key: 'active', label: r.method === 'override' ? 'Override' : 'Allowed' } : { key: 'expired', label: 'Refused' })}
          ${r.refuse_reason ? `<br><span class="sub">${esc(r.refuse_reason)}</span>` : ''}</td></tr>`).join('')}
      </tbody></table></div>${rows.length > 20 ? `<p class="sub" style="text-align:center">Showing the latest 20 of ${rows.length}.</p>` : ''}`
      : '<div class="empty">Nobody has checked in yet today.</div>';
  }

  // =====================================================================
  // CAMERA SCANNER
  // Uses the phone's built-in QR reader when it has one, otherwise a small
  // reader library (jsQR) that is loaded only when you press the button.
  // =====================================================================
  let jsqrLoading = null;
  function loadJsQR() {
    if (window.jsQR) return Promise.resolve();
    jsqrLoading ||= new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
      s.onload = resolve; s.onerror = () => { jsqrLoading = null; reject(new Error('Could not load the QR reader')); };
      document.head.appendChild(s);
    });
    return jsqrLoading;
  }

  async function openCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      toast('The camera isn’t available here. Use a handheld scanner, or search by name.'); return;
    }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); }
    catch (err) { toast('Could not open the camera. Allow camera access in your browser, then try again.'); return; }

    const form = openModal({
      title: 'Scan QR code',
      submitLabel: 'Close',
      body: `<video id="c-video" playsinline muted style="width:100%;border-radius:10px;background:#000;max-height:60vh"></video>
             <p class="sub">Hold the member’s QR code in front of the camera.</p>`,
      onSubmit: () => {}   // pressing Close just closes it
    });
    const overlay = form.closest('.overlay');
    const video = form.querySelector('#c-video');
    const stop = () => stream.getTracks().forEach((t) => t.stop());

    try {
      video.srcObject = stream; await video.play();
      const native = 'BarcodeDetector' in window ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;
      if (!native) await loadJsQR();
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });

      const tick = async () => {
        if (overlay.hidden) { stop(); return; }          // the pop-up was closed
        let text = null;
        try {
          if (native) { text = (await native.detect(video))[0]?.rawValue || null; }
          else if (video.videoWidth) {
            const w = 480, h = Math.round(480 * video.videoHeight / video.videoWidth);
            canvas.width = w; canvas.height = h;
            ctx.drawImage(video, 0, 0, w, h);
            text = window.jsQR(ctx.getImageData(0, 0, w, h).data, w, h)?.data || null;
          }
        } catch (e) { /* try again on the next tick */ }
        if (text) { stop(); closeModal(); run({ code: text }); return; }
        setTimeout(tick, 200);
      };
      tick();
    } catch (err) {
      stop(); closeModal();
      toast('The QR reader could not start. Use a handheld scanner, or search by name.');
    }
  }
})();
