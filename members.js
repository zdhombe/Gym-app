// =====================================================================
// members.js — STEP 5: the Members page.
//   #members         -> searchable list with status filters
//   #members/<id>    -> one member's profile: details, QR pass, history
//   Add / Edit       -> pop-up form with photo (camera on phones/tablets)
// Who can do what is enforced by the database (Step 2 rules):
//   owner, admin, staff: add and edit  |  trainer: look only
//   owner + admin: see ID numbers and health notes  |  owner: delete
// =====================================================================
(() => {
  'use strict';
  if (!window.Gym) return;
  const G = window.Gym;
  const { db, esc, toast, dbError, openModal, modalError, fmtDate, memberStatus, statusBadge, formatPhone, whatsappLink } = G;

  const role = () => G.state.me?.role;
  const canEdit = () => ['owner', 'admin', 'staff'].includes(role());
  const isAdmin = () => ['owner', 'admin'].includes(role());

  let list = [];          // members shown on the list page
  let photoUrls = {};     // member id -> temporary photo link
  let filter = 'all';
  let search = '';

  const FILTERS = [['all', 'All'], ['active', 'Active'], ['ending', 'Ending soon'], ['expired', 'Expired'], ['none', 'No package']];
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const avatar = (m, size = 44) => photoUrls[m.id]
    ? `<img class="avatar" src="${esc(photoUrls[m.id])}" alt="" width="${size}" height="${size}" style="width:${size}px;height:${size}px">`
    : `<span class="avatar" style="width:${size}px;height:${size}px;font-size:${Math.round(size / 2.6)}px">${esc(initials(m.full_name))}</span>`;
  const age = (dob) => { if (!dob) return ''; const d = new Date(dob), n = new Date(); let a = n.getFullYear() - d.getFullYear(); if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) a--; return a; };

  // Temporary (1-hour) links to private photos
  async function loadPhotos(members) {
    const paths = members.filter((m) => m.photo_url && !photoUrls[m.id]).map((m) => m.photo_url);
    if (!paths.length) return;
    const { data } = await db.storage.from('member-photos').createSignedUrls(paths, 3600);
    (data || []).forEach((r) => {
      const m = members.find((x) => x.photo_url === r.path);
      if (m && r.signedUrl) photoUrls[m.id] = r.signedUrl;
    });
  }

  G.page('members', (main, detail) => (detail ? showProfile(main, detail) : showList(main)));

  // =====================================================================
  // LIST
  // =====================================================================
  async function showList(main) {
    main.innerHTML = `
      <div class="head"><div><h1>Members</h1><p class="sub" id="m-count">Loading…</p></div>
        ${canEdit() ? '<button class="primary" id="m-add">+ Add member</button>' : ''}</div>
      <div class="toolbar"><input type="search" id="m-search" placeholder="Search name, phone or member number" value="${esc(search)}" autocomplete="off" style="flex:1 1 260px"></div>
      <div class="tabs" id="m-filters"></div>
      <div class="card" style="padding:6px 12px"><div id="m-list"><div class="empty">Loading…</div></div></div>`;
    main.querySelector('#m-add')?.addEventListener('click', () => memberForm());
    main.querySelector('#m-search').addEventListener('input', (e) => { search = e.target.value; drawList(); });
    main.querySelector('#m-filters').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-f]'); if (!b) return; filter = b.dataset.f; drawList();
    });
    const { data, error } = await db.from('members')
      .select('id, member_no, full_name, phone, photo_url, created_at, memberships(start_date, end_date, visits_left, status, plans(name))')
      .order('full_name');
    if (error) { main.querySelector('#m-list').innerHTML = `<p class="error">${esc(dbError(error))}</p>`; return; }
    list = (data || []).map((m) => ({ ...m, st: memberStatus(m.memberships) }));
    drawList();
    await loadPhotos(list);
    drawList();
  }

  function drawList() {
    const box = document.getElementById('m-list'); if (!box) return;
    const counts = { all: list.length };
    list.forEach((m) => { const k = m.st.key === 'frozen' || m.st.key === 'upcoming' ? 'active' : m.st.key; counts[k] = (counts[k] || 0) + 1; });
    document.getElementById('m-count').textContent = `${list.length} member${list.length === 1 ? '' : 's'}`;
    document.getElementById('m-filters').innerHTML = FILTERS.map(([k, l]) =>
      `<button data-f="${k}" class="${filter === k ? 'on' : ''}">${l} (${counts[k] || 0})</button>`).join('');

    const q = search.trim().toLowerCase(), qd = q.replace(/[^\d]/g, '');
    const rows = list.filter((m) => {
      const k = m.st.key === 'frozen' || m.st.key === 'upcoming' ? 'active' : m.st.key;
      if (filter !== 'all' && k !== filter) return false;
      if (!q) return true;
      return m.full_name.toLowerCase().includes(q) || m.member_no.toLowerCase().includes(q) ||
             (qd.length >= 3 && String(m.phone).replace(/[^\d]/g, '').includes(qd));
    });
    if (!list.length) {
      box.innerHTML = `<div class="empty">No members yet.${canEdit() ? ' Press “+ Add member” to add your first.' : ''}</div>`; return;
    }
    if (!rows.length) { box.innerHTML = '<div class="empty">No members match.</div>'; return; }
    box.innerHTML = `<ul class="mlist">${rows.slice(0, 300).map((m) => `
      <li><a href="#members/${esc(m.id)}">
        ${avatar(m)}
        <span class="m-main"><b>${esc(m.full_name)}</b><span class="sub">${esc(m.member_no)} · <span class="nw">${esc(formatPhone(m.phone))}</span></span></span>
        <span class="m-side">${statusBadge(m.st)}<span class="sub">${esc(m.st.m?.plans?.name || '')}${m.st.detail ? ' · ' + esc(m.st.detail) : ''}</span></span>
      </a></li>`).join('')}</ul>
      ${rows.length > 300 ? `<p class="sub" style="text-align:center">Showing 300 of ${rows.length}. Search to narrow down.</p>` : ''}`;
  }

  // =====================================================================
  // PROFILE
  // =====================================================================
  async function showProfile(main, id) {
    main.innerHTML = '<div class="empty">Loading…</div>';
    const [m, cred, visits, priv, branches] = await Promise.all([
      db.from('members').select('*, memberships(*, plans(name))').eq('id', id).maybeSingle(),
      db.from('access_credentials').select('code, issued_at').eq('member_id', id).eq('kind', 'qr').eq('active', true).maybeSingle(),
      db.from('check_ins').select('checked_in_at, allowed, method').eq('member_id', id).order('checked_in_at', { ascending: false }).limit(10),
      isAdmin() ? db.from('member_private').select('*').eq('member_id', id).maybeSingle() : Promise.resolve({ data: null }),
      db.from('branches').select('id, name')
    ]);
    if (m.error || !m.data) {
      main.innerHTML = `<a href="#members" class="back">← All members</a><p class="error">${esc(m.error ? dbError(m.error) : 'Member not found.')}</p>`; return;
    }
    const mem = m.data, st = memberStatus(mem.memberships), p = priv.data || {};
    await loadPhotos([mem]);
    const branch = (branches.data || []).find((b) => b.id === mem.home_branch_id)?.name;
    const ships = (mem.memberships || []).slice().sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)));
    const row = (label, value) => value ? `<div class="kv"><span class="sub">${esc(label)}</span><span>${value}</span></div>` : '';

    main.innerHTML = `
      <a href="#members" class="back">← All members</a>
      <section class="card profile-head">
        ${avatar(mem, 88)}
        <div class="ph-main"><h1>${esc(mem.full_name)}</h1>
          <p class="sub">${esc(mem.member_no)} · member since ${esc(fmtDate(String(mem.created_at).slice(0, 10)))}</p>
          <p>${statusBadge(st)} <span class="sub">${esc(st.m?.plans?.name || '')}${st.detail ? ' · ' + esc(st.detail) : ''}</span></p></div>
        <div class="ph-actions">
          <a class="btn" href="${esc(whatsappLink(mem.phone))}" target="_blank" rel="noopener">WhatsApp</a>
          <a class="btn" href="tel:${esc(mem.phone)}">Call</a>
          ${canEdit() ? '<button id="p-edit">Edit</button>' : ''}
        </div>
      </section>
      <div class="cols">
        <section class="card"><h2>Details</h2><div class="kvs">
          ${row('Phone', esc(formatPhone(mem.phone)))}
          ${row('Gender', esc(mem.gender && mem.gender !== 'unspecified' ? mem.gender[0].toUpperCase() + mem.gender.slice(1) : ''))}
          ${row('Date of birth', mem.date_of_birth ? esc(fmtDate(mem.date_of_birth)) + ` (${age(mem.date_of_birth)})` : '')}
          ${row('Home branch', esc(branch))}
          ${row('Emergency contact', esc(mem.emergency_contact))}
          ${row('Rules & health declaration', mem.waiver_accepted_at ? 'Accepted ' + esc(fmtDate(String(mem.waiver_accepted_at).slice(0, 10))) : '<span class="warn">Not yet accepted</span>')}
          ${row('Notes', esc(mem.notes))}
        </div>
        ${isAdmin() ? `<h2 style="margin-top:20px">Private <span class="sub">(owner &amp; administrators only)</span></h2><div class="kvs">
          ${row('ID card / passport', esc(p.id_card_no) || '<span class="sub">Not recorded</span>')}
          ${row('Health notes', esc(p.health_notes) || '<span class="sub">None</span>')}</div>` : ''}
        </section>
        <section class="card qr-card"><h2>Door pass</h2>
          ${cred.data ? `<div class="qr" id="p-qr"></div><p class="sub qr-code">${esc(cred.data.code)}</p>
            <div class="row-btns"><button id="p-dl">Download</button><button id="p-print">Print</button>
            ${canEdit() ? '<button id="p-reqr" class="ghost">Replace code</button>' : ''}</div>
            <p class="sub">Members show this at the door. Replace it if it’s lost or shared; the old code stops working at once.</p>`
          : '<p class="sub">No active door pass.</p>'}
        </section>
      </div>
      <section class="card" style="margin-top:16px"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><h2>Packages</h2>${canEdit() ? `<a class="btn" href="#sales/new/${esc(mem.id)}">Sell package</a>` : ''}</div>
        ${ships.length ? `<div class="table-wrap"><table><thead><tr><th>Package</th><th>From</th><th>To</th><th>Status</th></tr></thead><tbody>
          ${ships.map((s) => `<tr><td>${esc(s.plans?.name)}</td><td>${esc(fmtDate(s.start_date))}</td><td>${esc(fmtDate(s.end_date))}${s.visits_left != null ? ` · ${esc(s.visits_left)} visits left` : ''}</td><td>${esc(s.status)}</td></tr>`).join('')}
          </tbody></table></div>` : '<p class="sub">No packages yet.</p>'}
      </section>
      <section class="card" style="margin-top:16px"><h2>Recent visits</h2>
        ${(visits.data || []).length ? `<ul class="plain">${visits.data.map((v) => `<li>${esc(new Date(v.checked_in_at).toLocaleString('en-GB', { timeZone: 'Indian/Maldives', dateStyle: 'medium', timeStyle: 'short' }))} · ${v.allowed ? 'let in' : 'refused'} (${esc(v.method)})</li>`).join('')}</ul>` : '<p class="sub">No visits yet. Check-in arrives in Step 7.</p>'}
      </section>
      ${role() === 'owner' ? '<div style="margin-top:16px;text-align:right"><button class="ghost danger" id="p-del">Delete member</button></div>' : ''}`;

    if (cred.data) {
      const qr = makeQr(cred.data.code);
      main.querySelector('#p-qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true, title: 'Door pass for ' + mem.full_name });
      main.querySelector('#p-dl').onclick = () => downloadQr(qr, `${mem.member_no} ${mem.full_name}.png`, mem);
      main.querySelector('#p-print').onclick = () => printQr(main.querySelector('#p-qr').innerHTML, mem);
      main.querySelector('#p-reqr')?.addEventListener('click', confirmTwice(async () => {
        const { error } = await db.rpc('replace_member_qr', { p_member_id: id });
        if (error) { toast(dbError(error)); return; }
        toast('New door pass made. The old one no longer works.'); showProfile(main, id);
      }, 'Tap again to replace'));
    }
    main.querySelector('#p-edit')?.addEventListener('click', () => memberForm(mem, p));
    main.querySelector('#p-del')?.addEventListener('click', confirmTwice(async () => {
      const { error } = await db.from('members').delete().eq('id', id);
      if (error) { toast(error.code === '23503' ? 'This member has packages, payments or visits, so they can’t be deleted. Their history is kept.' : dbError(error)); return; }
      if (mem.photo_url) await db.storage.from('member-photos').remove([mem.photo_url]);
      toast(`${mem.full_name} deleted`); location.hash = 'members';
    }, 'Tap again to delete'));
  }

  // A button that needs two taps (instead of a confirm box)
  function confirmTwice(action, armedText) {
    return function (e) {
      const b = e.currentTarget;
      if (b.dataset.armed !== '1') {
        const old = b.textContent; b.dataset.armed = '1'; b.textContent = armedText;
        setTimeout(() => { b.dataset.armed = ''; b.textContent = old; }, 3000); return;
      }
      b.disabled = true; action().finally(() => { b.disabled = false; });
    };
  }

  // ---------- QR code ----------
  function makeQr(code) { const q = window.qrcode(0, 'M'); q.addData(code); q.make(); return q; }
  function qrCanvas(qr, mem) {
    const n = qr.getModuleCount(), cell = 10, pad = 40, w = n * cell + pad * 2, c = document.createElement('canvas');
    c.width = w; c.height = w + 70;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (qr.isDark(r, k)) x.fillRect(pad + k * cell, pad + r * cell, cell, cell);
    x.textAlign = 'center'; x.font = 'bold 22px Inter, sans-serif'; x.fillText(mem.full_name, w / 2, w + 18);
    x.font = '18px Inter, sans-serif'; x.fillText(`${mem.member_no} · ${G.state.gymName}`, w / 2, w + 46);
    return c;
  }
  function downloadQr(qr, filename, mem) {
    qrCanvas(qr, mem).toBlob((blob) => {
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, 'image/png');
  }
  function printQr(svg, mem) {
    const w = window.open('', '_blank', 'width=420,height=560');
    if (!w) { toast('Allow pop-ups to print, or use Download instead.'); return; }
    w.document.write(`<!DOCTYPE html><title>Door pass</title><body style="font-family:sans-serif;text-align:center;padding:24px">
      <div style="width:260px;margin:auto">${svg}</div><h2 style="margin:12px 0 4px">${esc(mem.full_name)}</h2>
      <div>${esc(mem.member_no)} · ${esc(G.state.gymName)}</div><script>setTimeout(()=>{print()},300)<\/script></body>`);
    w.document.close();
  }

  // ---------- photo: shrink to max 600px JPEG (keeps uploads small and fast) ----------
  function shrinkPhoto(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, 600 / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read the photo.'))), 'image/jpeg', 0.85);
        URL.revokeObjectURL(img.src);
      };
      img.onerror = () => reject(new Error('That file isn’t a photo the app can read. Use JPG or PNG.'));
      img.src = URL.createObjectURL(file);
    });
  }

  // =====================================================================
  // ADD / EDIT FORM
  // =====================================================================
  async function memberForm(mem, priv = {}) {
    const { data: branches } = await db.from('branches').select('id, name').order('created_at');
    let dupConfirmed = false;
    const form = openModal({
      title: mem ? 'Edit member' : 'Add member',
      submitLabel: mem ? 'Save' : 'Add member',
      body: `
        <div class="photo-pick">
          <span id="f-photo-preview">${mem ? avatar(mem, 72) : '<span class="avatar" style="width:72px;height:72px;font-size:26px">+</span>'}</span>
          <label class="btn">${mem?.photo_url ? 'Change photo' : 'Add photo'}<input type="file" name="photo" accept="image/*" capture="user" hidden></label>
        </div>
        <label>Full name<input name="full_name" required value="${esc(mem?.full_name)}" autocomplete="off"></label>
        <div class="row2">
          <label>Phone<input name="phone" type="tel" required value="${esc(formatPhone(mem?.phone))}" placeholder="7xx xxxx" inputmode="tel">
            <span class="field-hint">Maldives number, or +country code for others</span></label>
          <label>Gender<select name="gender">
            ${[['', 'Choose…'], ['female', 'Female'], ['male', 'Male'], ['unspecified', 'Prefer not to say']].map(([v, l]) => `<option value="${v}" ${mem?.gender === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select></label>
        </div>
        <div class="row2">
          <label>Date of birth<input name="date_of_birth" type="date" value="${esc(mem?.date_of_birth)}"></label>
          <label>Home branch<select name="home_branch_id">${(branches || []).map((b) => `<option value="${esc(b.id)}" ${mem?.home_branch_id === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
        </div>
        <label>Emergency contact<input name="emergency_contact" value="${esc(mem?.emergency_contact)}" placeholder="Name and phone"></label>
        ${isAdmin() ? `<fieldset><legend>Private (owner &amp; administrators only)</legend>
          <label>ID card / passport number<input name="id_card_no" value="${esc(priv.id_card_no)}" placeholder="e.g. A123456"></label>
          <label style="margin-top:10px">Health notes<textarea name="health_notes" rows="2" placeholder="Injuries, conditions, medication">${esc(priv.health_notes)}</textarea></label>
        </fieldset>` : ''}
        <label>Notes<textarea name="notes" rows="2" placeholder="Goals, preferences, anything staff should know">${esc(mem?.notes)}</textarea></label>
        <label class="check"><input type="checkbox" name="waiver" ${mem?.waiver_accepted_at ? 'checked' : ''}> Has read and accepted the gym rules and health declaration</label>`,
      onSubmit: async (f) => {
        const phone = G.normalizePhone(f.phone.value);
        const row = {
          full_name: f.full_name.value.trim().replace(/\s+/g, ' '),
          phone,
          gender: f.gender.value || null,
          date_of_birth: f.date_of_birth.value || null,
          home_branch_id: f.home_branch_id.value || null,
          emergency_contact: f.emergency_contact.value.trim() || null,
          notes: f.notes.value.trim() || null,
          waiver_accepted_at: f.waiver.checked ? (mem?.waiver_accepted_at || new Date().toISOString()) : null
        };
        if (!row.full_name) { modalError('Enter the member’s full name.'); return false; }
        if (!phone) { modalError('Enter a 7-digit Maldives number, or a foreign number starting with + and the country code.'); return false; }
        if (row.date_of_birth && row.date_of_birth > G.todayMV()) { modalError('Date of birth can’t be in the future.'); return false; }

        // Same phone already on file? Warn once (families may share a phone).
        if (!dupConfirmed && phone !== mem?.phone) {
          const { data: same } = await db.from('members').select('full_name, member_no').eq('phone', phone).limit(1);
          if (same?.length) {
            dupConfirmed = true;
            modalError(`${same[0].full_name} (${same[0].member_no}) already has this phone number. Press “${mem ? 'Save' : 'Add member'}” again if this is a different person.`);
            return false;
          }
        }

        let id = mem?.id, memberNo = mem?.member_no;
        if (mem) {
          const { error } = await db.from('members').update(row).eq('id', id);
          if (error) throw error;
        } else {
          const { data, error } = await db.from('members').insert(row).select('id, member_no').single();
          if (error) throw error;
          id = data.id; memberNo = data.member_no;
        }

        if (isAdmin()) {
          const pr = { member_id: id, id_card_no: f.id_card_no.value.trim() || null, health_notes: f.health_notes.value.trim() || null, updated_at: new Date().toISOString() };
          if (pr.id_card_no || pr.health_notes || priv.member_id) {
            const { error } = await db.from('member_private').upsert(pr);
            if (error) throw error;
          }
        }

        const file = f.photo.files[0];
        if (file) {
          try {
            const blob = await shrinkPhoto(file), path = `${id}.jpg`;
            const { error: upErr } = await db.storage.from('member-photos').upload(path, blob, { upsert: true, contentType: 'image/jpeg' });
            if (upErr) throw upErr;
            const { error } = await db.from('members').update({ photo_url: path }).eq('id', id);
            if (error) throw error;
            delete photoUrls[id];
          } catch (err) { toast('Member saved, but the photo didn’t upload: ' + (err.message || err)); }
        }

        toast(mem ? 'Saved' : `${row.full_name} added as ${memberNo}`);
        if (mem) G.refresh(); else location.hash = `members/${id}`;
      }
    });

    // Show the chosen photo straight away
    form.photo.addEventListener('change', () => {
      const file = form.photo.files[0]; if (!file) return;
      const url = URL.createObjectURL(file);
      form.querySelector('#f-photo-preview').innerHTML = `<img class="avatar" src="${url}" alt="" style="width:72px;height:72px">`;
    });
  }
})();
