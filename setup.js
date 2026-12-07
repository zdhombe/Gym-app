// =====================================================================
// setup.js — STEP 4: the Setup page (owner and administrators only).
//   Gym details  - name, GST, reminders, receipt footer (owner edits)
//   Branches     - your locations
//   Services     - what you offer: gym floor, yoga, martial arts...
//   Packages     - what you sell: daily, monthly, quarterly, annual,
//                  visit packs and drop-ins, with MVR prices
// =====================================================================
(() => {
  'use strict';
  if (!window.Gym) return;
  const { db, esc, toast, money, dbError, openModal, modalError } = Gym;

  let tab = 'details';
  let data = { settings: null, branches: [], services: [], plans: [], links: [] };

  const SUGGESTED_SERVICES = ['Gym floor', 'Group classes', 'Martial arts', 'Yoga', 'CrossFit', 'Personal training'];
  const KIND_LABEL = { time: 'Time-based', visits: 'Visit pack', drop_in: 'Single visit' };
  // One-tap starting points for a new package (prices left for you to fill in)
  const PRESETS = [
    { label: 'Daily pass', name: 'Daily pass', kind: 'time', duration_days: 1 },
    { label: 'Monthly', name: 'Monthly', kind: 'time', duration_days: 30 },
    { label: 'Quarterly', name: 'Quarterly (3 months)', kind: 'time', duration_days: 90 },
    { label: 'Half-year', name: 'Half-year (6 months)', kind: 'time', duration_days: 180 },
    { label: 'Annual', name: 'Annual', kind: 'time', duration_days: 365 },
    { label: '10-visit pack', name: '10-visit pack', kind: 'visits', visit_count: 10, duration_days: 60 },
    { label: 'Drop-in', name: 'Drop-in (single visit)', kind: 'drop_in' }
  ];

  const isOwner = () => Gym.state.me?.role === 'owner';

  // ---------- load everything the Setup page shows ----------
  async function load() {
    const [s, b, a, p, l] = await Promise.all([
      db.from('settings').select('*').maybeSingle(),
      db.from('branches').select('*').order('created_at'),
      db.from('activities').select('*').order('name'),
      db.from('plans').select('*').order('price_mvr'),
      db.from('plan_activities').select('*')
    ]);
    const err = [s, b, a, p, l].find((r) => r.error);
    if (err) throw err.error;
    data = { settings: s.data, branches: b.data || [], services: a.data || [], plans: p.data || [], links: l.data || [] };
  }

  // ---------- the page frame ----------
  Gym.page('setup', async (main) => {
    main.innerHTML = `
      <div class="head"><div><h1>Setup</h1><p class="sub">Your gym's details, services and packages. Set them once and change them any time.</p></div></div>
      <div class="progress" id="su-progress"></div>
      <div class="tabs" role="tablist" id="su-tabs">
        <button data-tab="details">Gym details</button><button data-tab="branches">Branches</button>
        <button data-tab="services">Services</button><button data-tab="packages">Packages</button>
      </div>
      <div id="su-body" class="card"><div class="empty">Loading…</div></div>`;
    main.querySelector('#su-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tab]'); if (!b) return;
      tab = b.dataset.tab; draw();
    });
    try { await load(); draw(); }
    catch (err) { main.querySelector('#su-body').innerHTML = `<p class="error">${esc(dbError(err))}</p>`; }
  });

  async function reload() { await load(); draw(); }

  function draw() {
    const body = document.getElementById('su-body'); if (!body) return;
    document.querySelectorAll('#su-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    const activePlans = data.plans.filter((p) => p.active).length;
    const steps = [
      [!!data.settings?.gym_name, 'Gym details'],
      [data.branches.length > 0, `Branch (${data.branches.length})`],
      [data.services.length > 0, `Services (${data.services.length})`],
      [activePlans > 0, `Packages (${activePlans})`]
    ];
    document.getElementById('su-progress').innerHTML = steps.map(([ok, t]) =>
      `<span><span class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '!'}</span>${esc(t)}</span>`).join('');
    ({ details: drawDetails, branches: drawBranches, services: drawServices, packages: drawPackages })[tab](body);
  }

  // =====================================================================
  // GYM DETAILS (settings) — only the owner can change these
  // =====================================================================
  function drawDetails(body) {
    const s = data.settings || {};
    const lock = isOwner() ? '' : 'disabled';
    body.innerHTML = `
      ${isOwner() ? '' : '<p class="note">Only the owner can change these settings.</p>'}
      <form id="su-details" style="display:grid;gap:14px;max-width:560px" novalidate>
        <label>Gym name<input name="gym_name" value="${esc(s.gym_name)}" required ${lock}></label>
        <fieldset><legend>GST</legend>
          <label class="check"><input type="checkbox" name="gst_enabled" ${s.gst_enabled ? 'checked' : ''} ${lock}> Charge GST on receipts</label>
          <label>GST rate (%)<input name="gst_rate" type="number" min="0" max="100" step="0.01" value="${esc(s.gst_rate ?? 8)}" ${lock}>
            <span class="field-hint">Maldives general rate is 8%. Only switch GST on if your business is registered with MIRA.</span></label>
        </fieldset>
        <label>Remind about memberships ending within (days)<input name="reminder_days" type="number" min="1" max="60" value="${esc(s.reminder_days ?? 7)}" ${lock}></label>
        <label>Receipt footer<textarea name="receipt_footer" rows="2" placeholder="e.g. Thank you! No refunds after 7 days." ${lock}>${esc(s.receipt_footer)}</textarea></label>
        ${isOwner() ? '<div><button class="primary">Save details</button></div>' : ''}
      </form>`;
    if (!isOwner()) return;
    body.querySelector('#su-details').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target, btn = f.querySelector('button'); btn.disabled = true;
      const row = {
        id: 1,
        gym_name: f.gym_name.value.trim(),
        gst_enabled: f.gst_enabled.checked,
        gst_rate: Number(f.gst_rate.value) || 0,
        reminder_days: Math.max(1, parseInt(f.reminder_days.value, 10) || 7),
        receipt_footer: f.receipt_footer.value.trim() || null
      };
      try {
        if (!row.gym_name) throw new Error('Enter the gym name.');
        const { error } = await db.from('settings').upsert(row);
        if (error) throw error;
        await Gym.loadGymName();
        toast('Gym details saved');
        await reload();
      } catch (err) { toast(dbError(err)); }
      finally { btn.disabled = false; }
    });
  }

  // =====================================================================
  // BRANCHES
  // =====================================================================
  function drawBranches(body) {
    body.innerHTML = `
      <div class="toolbar"><h2>Branches</h2><button class="primary" id="br-add">+ Add branch</button></div>
      ${data.branches.length ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Island</th><th>Phone</th><th></th></tr></thead><tbody>
        ${data.branches.map((b) => `<tr><td><b>${esc(b.name)}</b></td><td>${esc(b.island)}</td><td class="num">${esc(b.phone)}</td>
          <td class="num"><button class="small" data-edit="${esc(b.id)}">Edit</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">No branches yet. Add your gym’s location.</div>'}`;
    body.querySelector('#br-add').onclick = () => branchForm();
    body.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => branchForm(data.branches.find((x) => x.id === b.dataset.edit)); });
  }

  function branchForm(b) {
    openModal({
      title: b ? 'Edit branch' : 'Add branch',
      body: `<label>Branch name<input name="name" required value="${esc(b?.name)}" placeholder="e.g. Main branch"></label>
        <div class="row2"><label>Island / city<input name="island" value="${esc(b?.island)}" placeholder="e.g. Malé, Hulhumalé"></label>
        <label>Phone<input name="phone" type="tel" value="${esc(b?.phone)}" placeholder="+960 3xx xxxx"></label></div>`,
      onSubmit: async (f) => {
        const row = { name: f.name.value.trim(), island: f.island.value.trim() || null, phone: f.phone.value.trim() || null };
        if (!row.name) { modalError('Enter the branch name.'); return false; }
        const { error } = b ? await db.from('branches').update(row).eq('id', b.id) : await db.from('branches').insert(row);
        if (error) throw error;
        toast(b ? 'Branch updated' : 'Branch added');
        await reload();
      }
    });
  }

  // =====================================================================
  // SERVICES (the "activities" table)
  // =====================================================================
  function drawServices(body) {
    const have = new Set(data.services.map((s) => s.name.toLowerCase()));
    const missing = SUGGESTED_SERVICES.filter((n) => !have.has(n.toLowerCase()));
    body.innerHTML = `
      <div class="toolbar"><div><h2>Services</h2><p class="sub">Everything a package can give access to.</p></div></div>
      <div class="chips" style="margin-bottom:16px">
        ${data.services.length ? data.services.map((s) => `<span class="chip">${esc(s.name)}
          <button data-rename="${esc(s.id)}" aria-label="Rename ${esc(s.name)}">Rename</button>
          <button data-del="${esc(s.id)}" aria-label="Remove ${esc(s.name)}">✕</button></span>`).join('') : '<span class="sub">No services yet.</span>'}
      </div>
      <form id="sv-add" class="toolbar" style="justify-content:flex-start" novalidate>
        <input name="name" placeholder="New service, e.g. Swimming" style="max-width:320px"><button class="primary">Add</button>
      </form>
      ${missing.length ? `<p class="sub" style="margin:16px 0 8px">Quick add:</p><div class="chips">${missing.map((n) =>
        `<span class="chip suggest"><button data-quick="${esc(n)}">+ ${esc(n)}</button></span>`).join('')}</div>` : ''}`;

    const add = async (name) => {
      name = name.trim(); if (!name) return;
      if (data.services.some((x) => x.name.toLowerCase() === name.toLowerCase())) { toast(`${name} is already in your list.`); return; }
      const { error } = await db.from('activities').insert({ name });
      if (error) { toast(dbError(error)); return; }
      toast(`${name} added`); await reload();
    };
    body.querySelector('#sv-add').addEventListener('submit', (e) => { e.preventDefault(); add(e.target.name.value); });
    body.querySelectorAll('[data-quick]').forEach((b) => { b.onclick = () => add(b.dataset.quick); });
    body.querySelectorAll('[data-rename]').forEach((b) => {
      b.onclick = () => {
        const s = data.services.find((x) => x.id === b.dataset.rename);
        openModal({
          title: 'Rename service', body: `<label>Name<input name="name" value="${esc(s.name)}" required></label>`,
          onSubmit: async (f) => {
            const name = f.name.value.trim(); if (!name) { modalError('Enter a name.'); return false; }
            if (data.services.some((x) => x.id !== s.id && x.name.toLowerCase() === name.toLowerCase())) { modalError('Another service already has that name.'); return false; }
            const { error } = await db.from('activities').update({ name }).eq('id', s.id);
            if (error) throw error; toast('Renamed'); await reload();
          }
        });
      };
    });
    body.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => {
        const s = data.services.find((x) => x.id === b.dataset.del);
        if (data.links.some((l) => l.activity_id === s.id)) { toast(`${s.name} is part of a package. Remove it from the package first.`); return; }
        if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Tap again'; setTimeout(() => { b.dataset.armed = ''; b.textContent = '✕'; }, 3000); return; }
        const { error } = await db.from('activities').delete().eq('id', s.id);
        if (error) { toast(dbError(error)); return; }
        toast(`${s.name} removed`); await reload();
      };
    });
  }

  // =====================================================================
  // PACKAGES (the "plans" table)
  // =====================================================================
  function lengthText(p) {
    if (p.kind === 'drop_in') return '1 visit';
    if (p.kind === 'visits') return `${p.visit_count} visits` + (p.duration_days ? `, within ${p.duration_days} days` : '');
    const d = p.duration_days;
    return d === 1 ? '1 day' : d === 30 ? '30 days (1 month)' : d === 90 ? '90 days (3 months)' : d === 180 ? '180 days (6 months)' : d === 365 ? '365 days (1 year)' : `${d} days`;
  }
  const servicesOf = (planId) => data.links.filter((l) => l.plan_id === planId)
    .map((l) => data.services.find((s) => s.id === l.activity_id)?.name).filter(Boolean);

  function drawPackages(body) {
    body.innerHTML = `
      <div class="toolbar"><div><h2>Packages</h2><p class="sub">What members buy. Switch a package off to stop selling it; past sales are kept.</p></div>
        <button class="primary" id="pk-add">+ Add package</button></div>
      ${!data.services.length ? '<p class="note">Add your services first (Services tab), so each package can say what it includes.</p>' : ''}
      ${data.plans.length ? `<div class="table-wrap"><table class="pk-table"><thead><tr><th>Package</th><th>Length</th><th class="num">Price</th><th class="num">Joining fee</th><th>Includes</th><th>Status</th><th></th></tr></thead><tbody>
        ${data.plans.map((p) => `<tr class="${p.active ? '' : 'off'}">
          <td><b>${esc(p.name)}</b><div class="sub">${esc(KIND_LABEL[p.kind])}</div></td>
          <td>${esc(lengthText(p))}</td>
          <td class="num"><b>${esc(money(p.price_mvr))}</b></td>
          <td class="num">${Number(p.joining_fee_mvr) ? esc(money(p.joining_fee_mvr)) : '—'}</td>
          <td>${esc(servicesOf(p.id).join(', ') || '—')}</td>
          <td><span class="badge ${p.active ? 'on' : ''}">${p.active ? 'On sale' : 'Off'}</span></td>
          <td class="num"><button class="small" data-edit="${esc(p.id)}">Edit</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">No packages yet. Press “+ Add package” and pick Daily, Monthly, Quarterly or Annual to start.</div>'}`;
    body.querySelector('#pk-add').onclick = () => packageForm();
    body.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => packageForm(data.plans.find((x) => x.id === b.dataset.edit)); });
  }

  function packageForm(p) {
    const chosen = new Set(p ? data.links.filter((l) => l.plan_id === p.id).map((l) => l.activity_id) : data.services.map((s) => s.id).slice(0, 1));
    const form = openModal({
      title: p ? 'Edit package' : 'Add package',
      submitLabel: p ? 'Save' : 'Add package',
      body: `
        ${p ? '' : `<div><div class="field-hint" style="margin-bottom:6px">Start from:</div><div class="presets">${PRESETS.map((x, i) => `<button type="button" data-preset="${i}">${esc(x.label)}</button>`).join('')}</div></div>`}
        <label>Package name<input name="name" required value="${esc(p?.name)}" placeholder="e.g. Monthly gym"></label>
        <label>Type<select name="kind">
          <option value="time" ${p?.kind === 'time' || !p ? 'selected' : ''}>Time-based (daily, monthly, annual…)</option>
          <option value="visits" ${p?.kind === 'visits' ? 'selected' : ''}>Visit pack (a number of visits)</option>
          <option value="drop_in" ${p?.kind === 'drop_in' ? 'selected' : ''}>Single visit (drop-in)</option></select></label>
        <div class="row2">
          <label data-for="time visits"><span data-days-label>Length in days</span><input name="duration_days" type="number" min="1" value="${esc(p?.duration_days ?? 30)}">
            <span class="field-hint" data-days-hint>1 = daily, 30 = monthly, 90 = quarterly, 365 = annual</span></label>
          <label data-for="visits">Number of visits<input name="visit_count" type="number" min="1" value="${esc(p?.visit_count ?? 10)}"></label>
        </div>
        <div class="row2">
          <label>Price (MVR)<input name="price_mvr" type="number" min="0" step="0.01" inputmode="decimal" required value="${esc(p?.price_mvr ?? '')}"></label>
          <label>Joining fee (MVR)<input name="joining_fee_mvr" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(p?.joining_fee_mvr ?? 0)}">
            <span class="field-hint">Charged once, on a member’s first package</span></label>
        </div>
        <fieldset><legend>Includes</legend>
          ${data.services.length ? data.services.map((s) => `<label class="check"><input type="checkbox" name="svc" value="${esc(s.id)}" ${chosen.has(s.id) ? 'checked' : ''}> ${esc(s.name)}</label>`).join('')
            : '<p class="field-hint">No services yet. Add them in the Services tab, then come back to tick them here.</p>'}
        </fieldset>
        <label class="check"><input type="checkbox" name="active" ${p ? (p.active ? 'checked' : '') : 'checked'}> On sale</label>`,
      onSubmit: async (f) => {
        const kind = f.kind.value;
        const row = {
          name: f.name.value.trim(),
          kind,
          duration_days: kind === 'drop_in' ? 1 : (parseInt(f.duration_days.value, 10) || null),
          visit_count: kind === 'visits' ? (parseInt(f.visit_count.value, 10) || null) : kind === 'drop_in' ? 1 : null,
          price_mvr: f.price_mvr.value === '' ? NaN : Number(f.price_mvr.value),
          joining_fee_mvr: Number(f.joining_fee_mvr.value) || 0,
          active: f.active.checked
        };
        const svc = [...f.querySelectorAll('input[name=svc]:checked')].map((x) => x.value);
        if (!row.name) { modalError('Enter a package name.'); return false; }
        if (kind === 'time' && !row.duration_days) { modalError('Enter how many days the package lasts.'); return false; }
        if (kind === 'visits' && !row.visit_count) { modalError('Enter the number of visits.'); return false; }
        if (!(row.price_mvr >= 0)) { modalError('Enter the price in MVR.'); return false; }
        if (data.services.length && !svc.length) { modalError('Tick at least one service this package includes.'); return false; }

        let id = p?.id;
        if (p) {
          const { error } = await db.from('plans').update(row).eq('id', id);
          if (error) throw error;
        } else {
          const { data: ins, error } = await db.from('plans').insert(row).select('id').single();
          if (error) throw error;
          id = ins.id;
        }
        // Replace the list of included services
        const { error: e1 } = await db.from('plan_activities').delete().eq('plan_id', id);
        if (e1) throw e1;
        if (svc.length) {
          const { error: e2 } = await db.from('plan_activities').insert(svc.map((activity_id) => ({ plan_id: id, activity_id })));
          if (e2) throw e2;
        }
        toast(p ? 'Package saved' : `${row.name} added`);
        await reload();
      }
    });

    // Show only the fields that fit the chosen type
    const sync = () => {
      const k = form.kind.value;
      form.querySelectorAll('[data-for]').forEach((el) => { el.hidden = !el.dataset.for.split(' ').includes(k); });
      form.querySelector('[data-days-label]').textContent = k === 'visits' ? 'Must be used within (days)' : 'Length in days';
      form.querySelector('[data-days-hint]').hidden = k !== 'time';
    };
    form.kind.addEventListener('change', sync);
    form.querySelectorAll('[data-preset]').forEach((b) => {
      b.onclick = () => {
        const x = PRESETS[b.dataset.preset];
        form.name.value = x.name; form.kind.value = x.kind;
        if (x.duration_days) form.duration_days.value = x.duration_days;
        if (x.visit_count) form.visit_count.value = x.visit_count;
        sync(); form.price_mvr.focus();
      };
    });
    sync();
  }
})();
