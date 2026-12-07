// =====================================================================
// sales.js — STEP 6: the Sales page.
//   #sales              -> today's sales, totals by payment method (cash-up)
//   "+ New sale"        -> pick member + package + how they paid
//   Receipt             -> shows a receipt you can print
//   Void (owner/admin)  -> cancels a mistaken sale
// Who can do what is enforced by the database (Step 2 rules):
//   owner, admin, front desk: sell and take payments
//   front desk sees only TODAY's payments  |  owner + admin see all and can void
//   trainers have no Sales page
// The database function "sell_package" creates the membership and the
// payment together, and gives the payment its receipt number (R-00001...).
// =====================================================================
(() => {
  'use strict';
  if (!window.Gym) return;
  const G = window.Gym;
  const { db, state, esc, toast, money, dbError, openModal, modalError, todayMV, fmtDate, formatPhone } = G;

  const isAdmin = () => ['owner', 'admin'].includes(state.me?.role);

  // How a customer can pay (the database only accepts these five)
  const METHODS = [
    ['cash', 'Cash'], ['card_pos', 'Card (POS machine)'], ['bank_transfer', 'Bank transfer'],
    ['qr_paymv', 'QR (PayMV)'], ['other', 'Other']
  ];
  const methodLabel = (k) => (METHODS.find(([x]) => x === k) || [k, k])[1];
  const NEEDS_REF = ['card_pos', 'bank_transfer', 'qr_paymv', 'other'];

  // What we load for each payment (also used by the receipt)
  const PAYMENT_FIELDS = `id, receipt_no, amount_mvr, gst_rate, gst_mvr, method, reference, paid_at, voided_at, void_reason,
    members(full_name, member_no),
    memberships(id, start_date, end_date, visits_left, price_mvr, discount_mvr, plans(name)),
    branches(name),
    cashier:staff!payments_received_by_fkey(full_name)`;

  let day = todayMV();     // the day being shown
  let rows = [];           // payments of that day
  let cfg = { gst_enabled: false, gst_rate: 0, receipt_footer: '' };

  // ---------- small helpers ----------
  const timeMV = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Indian/Maldives' });
  const dateTimeMV = (iso) => `${fmtDate(new Intl.DateTimeFormat('en-CA', { timeZone: 'Indian/Maldives' }).format(new Date(iso)))}, ${timeMV(iso)}`;
  const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const num = (v) => Number(v || 0);

  // ---------- load the day's payments ----------
  async function loadDay() {
    const from = day + 'T00:00:00+05:00';
    const to = addDays(day, 1) + 'T00:00:00+05:00';
    const { data, error } = await db.from('payments').select(PAYMENT_FIELDS)
      .gte('paid_at', from).lt('paid_at', to).order('paid_at', { ascending: false });
    if (error) throw error;
    rows = data || [];
  }
  async function loadSettings() {
    const { data } = await db.from('settings').select('gst_enabled, gst_rate, receipt_footer').maybeSingle();
    if (data) cfg = data;
  }

  // ---------- totals (voided payments are not counted) ----------
  function summary() {
    const live = rows.filter((r) => !r.voided_at);
    const byMethod = {};
    live.forEach((r) => {
      const m = (byMethod[r.method] ||= { n: 0, total: 0 });
      m.n += 1; m.total += num(r.amount_mvr);
    });
    return {
      live, byMethod,
      total: live.reduce((s, r) => s + num(r.amount_mvr), 0),
      gst: live.reduce((s, r) => s + num(r.gst_mvr), 0),
      voided: rows.length - live.length
    };
  }

  // =====================================================================
  // THE PAGE
  // =====================================================================
  G.page('sales', async (main, detail) => {
    day = todayMV();
    main.innerHTML = `
      <div class="head"><div><h1>Sales</h1><p class="sub" id="s-sub">Loading…</p></div>
        <button class="primary" id="s-new">+ New sale</button></div>
      ${isAdmin() ? `<div class="toolbar"><label>Day <input type="date" id="s-day" value="${esc(day)}" max="${esc(todayMV())}"></label></div>` : ''}
      <div class="grid" id="s-kpis"></div>
      <div class="card" id="s-cash"><div class="empty">Loading…</div></div>
      <div class="card" id="s-list"><div class="empty">Loading…</div></div>`;

    main.querySelector('#s-new').addEventListener('click', () => newSale());
    main.querySelector('#s-day')?.addEventListener('change', async (e) => {
      if (!e.target.value) return;
      day = e.target.value;
      try { await loadDay(); draw(); } catch (err) { toast(dbError(err)); }
    });
    main.querySelector('#s-list').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      if (b.dataset.act === 'receipt') showReceipt(b.dataset.id);
      if (b.dataset.act === 'void') voidForm(b.dataset.id);
    });
    main.querySelector('#s-cash').addEventListener('click', (e) => {
      if (e.target.closest('#s-print-cash')) printCashUp();
    });

    try { await Promise.all([loadSettings(), loadDay()]); draw(); }
    catch (err) { main.querySelector('#s-list').innerHTML = `<p class="error">${esc(dbError(err))}</p>`; return; }

    // "#sales/new/<memberId>" opens the sale form with that member already chosen
    const m = /^new(?:\/(.+))?$/.exec(detail || '');
    if (m) { history.replaceState(null, '', '#sales'); newSale(m[1]); }
  });

  function draw() {
    if (!document.getElementById('s-list')) return;   // user moved to another page
    const s = summary();
    const isToday = day === todayMV();
    document.getElementById('s-sub').textContent =
      (isToday ? 'Today · ' : '') + new Date(day + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

    document.getElementById('s-kpis').innerHTML = [
      ['Total taken', money(s.total)], ['Sales', s.live.length],
      ...(cfg.gst_enabled ? [['GST included', money(s.gst)]] : []),
      ...(s.voided ? [['Voided', s.voided]] : [])
    ].map(([l, v]) => `<div class="card kpi"><span class="lab">${esc(l)}</span><span class="big">${esc(v)}</span></div>`).join('');

    // ----- cash-up -----
    const methodRows = METHODS.filter(([k]) => s.byMethod[k]).map(([k, l]) =>
      `<tr><td>${esc(l)}</td><td>${s.byMethod[k].n}</td><td><b>${esc(money(s.byMethod[k].total))}</b></td></tr>`).join('');
    document.getElementById('s-cash').innerHTML = `
      <div class="head" style="margin-bottom:6px"><div><h2>Cash-up</h2><p class="sub">Totals by payment method. Voided sales are not counted.</p></div>
        ${s.live.length ? '<button class="ghost small" id="s-print-cash">Print cash-up</button>' : ''}</div>
      ${s.live.length ? `<div class="table-wrap"><table><thead><tr><th>Method</th><th>Sales</th><th>Total</th></tr></thead><tbody>
        ${methodRows}
        <tr><td><b>All methods</b></td><td><b>${s.live.length}</b></td><td><b>${esc(money(s.total))}</b></td></tr></tbody></table></div>`
        : '<div class="empty">No sales on this day yet.</div>'}`;

    // ----- list of sales -----
    document.getElementById('s-list').innerHTML = rows.length ? `
      <h2>Sales</h2>
      <div class="table-wrap"><table><thead><tr><th>Time</th><th>Receipt</th><th>Member</th><th>Package</th><th>Paid by</th><th>Amount</th><th></th></tr></thead><tbody>
      ${rows.map((r) => `
        <tr ${r.voided_at ? 'style="opacity:.55;text-decoration:line-through"' : ''}>
          <td class="nw">${esc(timeMV(r.paid_at))}</td>
          <td class="nw">${esc(r.receipt_no)}${r.voided_at ? ' <span class="badge st-expired" style="text-decoration:none">Void</span>' : ''}</td>
          <td>${esc(r.members?.full_name || '—')}<br><span class="sub">${esc(r.members?.member_no || '')}</span></td>
          <td>${esc(r.memberships?.plans?.name || '—')}</td>
          <td>${esc(methodLabel(r.method))}</td>
          <td class="nw"><b>${esc(money(r.amount_mvr))}</b></td>
          <td class="nw"><button class="ghost small" data-act="receipt" data-id="${esc(r.id)}">Receipt</button>
            ${isAdmin() && !r.voided_at ? `<button class="ghost small danger" data-act="void" data-id="${esc(r.id)}">Void</button>` : ''}</td>
        </tr>`).join('')}
      </tbody></table></div>` : '<h2>Sales</h2><div class="empty">Nothing sold on this day. Press “+ New sale” to sell a package.</div>';
  }

  // =====================================================================
  // NEW SALE (pop-up form)
  // =====================================================================
  async function newSale(preMemberId) {
    const [mem, pl, br] = await Promise.all([
      db.from('members').select('id, member_no, full_name, phone').order('full_name').limit(2000),
      db.from('plans').select('*').eq('active', true).order('price_mvr'),
      db.from('branches').select('id, name').order('name')
    ]);
    const bad = [mem, pl, br].find((r) => r.error);
    if (bad) { toast(dbError(bad.error)); return; }
    const members = mem.data || [], plans = pl.data || [], branches = br.data || [];
    if (!plans.length) { toast('Add at least one package in Setup first.'); return; }
    if (!branches.length) { toast('Add a branch in Setup first.'); return; }
    if (!members.length) { toast('Add a member first (Members page), then sell them a package.'); return; }

    const planLen = (p) => p.kind === 'drop_in' ? '1 visit'
      : p.kind === 'visits' ? `${p.visit_count} visits` : `${p.duration_days} day${p.duration_days === 1 ? '' : 's'}`;

    const form = openModal({
      title: 'New sale',
      submitLabel: 'Save sale',
      body: `
        <label>Member
          <input type="search" name="q" placeholder="Type a name, phone or member number" autocomplete="off">
        </label>
        <select name="member" size="5" style="width:100%;margin:6px 0"></select>
        <p class="field-hint" id="s-member-note"></p>
        <label>Package
          <select name="plan">${plans.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} — ${esc(money(p.price_mvr))} (${esc(planLen(p))})</option>`).join('')}</select>
        </label>
        <label>Branch
          <select name="branch">${branches.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}</select>
        </label>
        <div class="row2">
          <label>Starts on <input type="date" name="start" value="${esc(todayMV())}"></label>
          <label>Discount (MVR) <input type="number" name="discount" min="0" step="0.01" value="0"></label>
        </div>
        <label>Paid by
          <select name="paid_by">${METHODS.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select>
        </label>
        <label id="s-ref-wrap" hidden>Reference (slip, transfer or approval number)
          <input name="reference" autocomplete="off">
        </label>
        <div class="note" id="s-total"></div>`,
      onSubmit: async (f) => {
        if (!f.member.value) { modalError('Choose a member from the list.'); return false; }
        const discount = num(f.discount.value);
        if (discount < 0) { modalError('Discount can’t be below zero.'); return false; }
        const { data, error } = await db.rpc('sell_package', {
          p_member: f.member.value, p_plan: f.plan.value, p_branch: f.branch.value,
          p_start: f.start.value || null, p_discount: discount,
          p_method: f.paid_by.value, p_reference: f.reference.value.trim() || null
        });
        if (error) {
          const msg = String(error.message || '');
          if (/^(The discount|That package|Your role)/.test(msg)) { modalError(msg); return false; }
          throw error;
        }
        toast('Sale saved');
        if (day === todayMV()) { try { await loadDay(); draw(); } catch (e) { /* the list will refresh next time */ } }
        setTimeout(() => showReceipt(data.payment_id), 80);   // after this pop-up closes
      }
    });

    // ----- make the form come alive -----
    let isFirst = false;     // true = this member has never had a package (joining fee applies)
    const memberNote = form.querySelector('#s-member-note');

    const fillMembers = () => {
      const q = form.q.value.trim().toLowerCase(), qd = q.replace(/[^\d]/g, '');
      const keep = form.member.value || preMemberId || '';
      const list = members.filter((m) => !q || m.full_name.toLowerCase().includes(q) ||
        m.member_no.toLowerCase().includes(q) || (qd.length >= 3 && String(m.phone).replace(/[^\d]/g, '').includes(qd)));
      form.member.innerHTML = list.slice(0, 100).map((m) =>
        `<option value="${esc(m.id)}">${esc(m.full_name)} · ${esc(m.member_no)} · ${esc(formatPhone(m.phone))}</option>`).join('');
      if (!list.length) { memberNote.textContent = 'No member matches.'; return; }
      form.member.value = list.some((m) => m.id === keep) ? keep : list[0].id;
      memberChanged();
    };

    // When a member is chosen: is it their first package? when does the new one start?
    let memberReq = 0;
    const memberChanged = async () => {
      const id = form.member.value; if (!id) return;
      const mine = ++memberReq;
      const { data } = await db.from('memberships').select('status, end_date').eq('member_id', id);
      if (mine !== memberReq) return;   // they picked someone else meanwhile
      const list = (data || []).filter((m) => m.status !== 'cancelled');
      isFirst = list.length === 0;
      const today = todayMV();
      const lastEnd = list.map((m) => m.end_date).filter((d) => d && d >= today).sort().pop();
      form.start.value = lastEnd ? addDays(lastEnd, 1) : today;
      memberNote.textContent = isFirst ? 'First package: the joining fee applies.'
        : lastEnd ? `Current package ends ${fmtDate(lastEnd)}, so the new one starts the day after.` : 'Renewal: starts today.';
      total();
    };

    // The total, worked out the same way the database will
    const total = () => {
      const p = plans.find((x) => x.id === form.plan.value); if (!p) return;
      const fee = isFirst ? num(p.joining_fee_mvr) : 0;
      const disc = Math.max(num(form.discount.value), 0);
      const sum = num(p.price_mvr) + fee - disc;
      const gst = cfg.gst_enabled ? Math.round(sum * num(cfg.gst_rate) / (100 + num(cfg.gst_rate)) * 100) / 100 : 0;
      form.querySelector('#s-total').innerHTML =
        `Package ${esc(money(p.price_mvr))}${fee ? ` + joining fee ${esc(money(fee))}` : ''}${disc ? ` − discount ${esc(money(disc))}` : ''}<br>` +
        `<b style="font-size:1.25em">Total to take: ${esc(sum < 0 ? 'check the discount' : money(sum))}</b>` +
        (gst ? `<br><span class="sub">includes GST of ${esc(money(gst))}</span>` : '');
    };

    form.q.addEventListener('input', fillMembers);
    form.member.addEventListener('change', memberChanged);
    form.plan.addEventListener('change', total);
    form.discount.addEventListener('input', total);
    form.paid_by.addEventListener('change', () => { form.querySelector('#s-ref-wrap').hidden = !NEEDS_REF.includes(form.paid_by.value); });
    fillMembers();
  }

  // =====================================================================
  // RECEIPT
  // =====================================================================
  const RECEIPT_CSS = `
    .rcpt{font:13px/1.45 Inter,Arial,sans-serif;background:#fff;color:#111;max-width:340px;margin:0 auto;padding:14px 16px;border-radius:8px}
    .rcpt.wide{max-width:560px}
    .rcpt h3{margin:0;text-align:center;font-size:17px}
    .rcpt .c{text-align:center}.rcpt .s{color:#555;font-size:12px}
    .rcpt hr{border:0;border-top:1px dashed #999;margin:10px 0}
    .rcpt .r{display:flex;justify-content:space-between;gap:10px;margin:3px 0}
    .rcpt .t{font-weight:700;font-size:15px}
    .rcpt .void{border:2px solid #b00;color:#b00;text-align:center;font-weight:700;padding:4px;margin:8px 0;letter-spacing:2px}
    .rcpt table{width:100%;border-collapse:collapse;margin:6px 0}
    .rcpt th,.rcpt td{text-align:left;padding:4px 2px;border-bottom:1px solid #ddd}
    .rcpt th:last-child,.rcpt td:last-child{text-align:right}
    .rcpt .sign{margin-top:22px;display:flex;justify-content:space-between;gap:20px}
    .rcpt .sign span{flex:1;border-top:1px solid #333;padding-top:3px;font-size:12px}`;

  function receiptHtml(p) {
    const ms = p.memberships || {};
    const price = num(ms.price_mvr), disc = num(ms.discount_mvr);
    const fee = Math.max(num(p.amount_mvr) - (price - disc), 0);
    const validity = ms.visits_left != null && !ms.end_date ? `${ms.visits_left} visit${ms.visits_left === 1 ? '' : 's'}`
      : `${fmtDate(ms.start_date)} to ${fmtDate(ms.end_date)}${ms.visits_left != null ? ` · ${ms.visits_left} visits` : ''}`;
    const row = (a, b) => `<div class="r"><span>${a}</span><span>${b}</span></div>`;
    return `<style>${RECEIPT_CSS}</style><div class="rcpt">
      <h3>${esc(state.gymName)}</h3>
      <div class="c s">${esc(p.branches?.name || '')}</div>
      <div class="c" style="margin-top:6px"><b>RECEIPT ${esc(p.receipt_no)}</b></div>
      <div class="c s">${esc(dateTimeMV(p.paid_at))}</div>
      ${p.voided_at ? `<div class="void">VOID${p.void_reason ? `<div style="font-size:11px;letter-spacing:0">${esc(p.void_reason)}</div>` : ''}</div>` : ''}
      <hr>
      ${row('Member', `<b>${esc(p.members?.full_name || '')}</b>`)}
      ${row('Member no.', esc(p.members?.member_no || ''))}
      <hr>
      ${row(esc(ms.plans?.name || 'Package'), esc(money(price)))}
      ${fee > 0.004 ? row('Joining fee', esc(money(fee))) : ''}
      ${disc > 0 ? row('Discount', '−' + esc(money(disc))) : ''}
      <div class="r t"><span>Total</span><span>${esc(money(p.amount_mvr))}</span></div>
      ${num(p.gst_mvr) > 0 ? `<div class="s">Includes GST ${esc(String(num(p.gst_rate)))}%: ${esc(money(p.gst_mvr))}</div>` : ''}
      <hr>
      ${row('Valid', esc(validity))}
      ${row('Paid by', esc(methodLabel(p.method)))}
      ${p.reference ? row('Reference', esc(p.reference)) : ''}
      ${p.cashier?.full_name ? row('Served by', esc(p.cashier.full_name)) : ''}
      ${cfg.receipt_footer ? `<hr><div class="c s">${esc(cfg.receipt_footer)}</div>` : ''}
    </div>`;
  }

  async function showReceipt(id) {
    const { data, error } = await db.from('payments').select(PAYMENT_FIELDS).eq('id', id).maybeSingle();
    if (error || !data) { toast(error ? dbError(error) : 'Could not find that receipt.'); return; }
    const html = receiptHtml(data);
    const form = openModal({
      title: 'Receipt ' + data.receipt_no,
      body: html,
      submitLabel: 'Print',
      onSubmit: () => { printHtml(html, 'Receipt ' + data.receipt_no); return false; }   // false = keep it open
    });
    form.querySelector('.d-cancel').textContent = 'Close';
  }

  // Print some HTML through a hidden frame (no new window needed)
  function printHtml(html, title) {
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(f);
    const d = f.contentWindow.document;
    d.open();
    d.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
      <style>body{margin:0;padding:8px}@page{margin:6mm}</style></head><body>${html}</body></html>`);
    d.close();
    setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 2000); }, 200);
  }

  // =====================================================================
  // CASH-UP (printable end-of-day sheet)
  // =====================================================================
  function printCashUp() {
    const s = summary();
    const dayText = new Date(day + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const cash = s.byMethod.cash?.total || 0;
    const voids = rows.filter((r) => r.voided_at);
    const html = `<style>${RECEIPT_CSS}</style><div class="rcpt wide">
      <h3>${esc(state.gymName)} — Cash-up</h3>
      <div class="c s">${esc(dayText)} · printed by ${esc(state.me?.name || '')}</div>
      <hr>
      <table><thead><tr><th>Method</th><th>Sales</th><th>Total</th></tr></thead><tbody>
        ${METHODS.filter(([k]) => s.byMethod[k]).map(([k, l]) => `<tr><td>${esc(l)}</td><td>${s.byMethod[k].n}</td><td>${esc(money(s.byMethod[k].total))}</td></tr>`).join('')}
        <tr><td><b>All methods</b></td><td><b>${s.live.length}</b></td><td><b>${esc(money(s.total))}</b></td></tr>
      </tbody></table>
      ${cfg.gst_enabled ? `<div class="s">Includes GST: ${esc(money(s.gst))}</div>` : ''}
      <hr>
      <div class="r"><span>Cash that should be in the drawer</span><b>${esc(money(cash))}</b></div>
      <div class="r"><span>Cash counted</span><span>______________</span></div>
      <div class="r"><span>Difference</span><span>______________</span></div>
      ${voids.length ? `<hr><div class="s"><b>Voided today:</b> ${voids.map((v) => `${esc(v.receipt_no)} (${esc(money(v.amount_mvr))})`).join(', ')}</div>` : ''}
      <div class="sign"><span>Counted by</span><span>Checked by</span></div>
    </div>`;
    printHtml(html, 'Cash-up ' + day);
  }

  // =====================================================================
  // VOID (owner and admin only)
  // =====================================================================
  function voidForm(id) {
    const p = rows.find((r) => r.id === id); if (!p) return;
    openModal({
      title: 'Void ' + p.receipt_no,
      submitLabel: 'Void this sale',
      body: `<p>This cancels the ${esc(p.memberships?.plans?.name || 'package')} for <b>${esc(p.members?.full_name || '')}</b>
        and marks the receipt as void (${esc(money(p.amount_mvr))}).</p>
        <p class="sub">The app only records this — if money must go back to the customer, do that yourself.</p>
        <label>Reason <input name="reason" autocomplete="off" placeholder="e.g. wrong package chosen"></label>`,
      onSubmit: async (f) => {
        const reason = f.reason.value.trim();
        if (!reason) { modalError('Please write a short reason.'); return false; }
        const { error } = await db.from('payments')
          .update({ voided_at: new Date().toISOString(), void_reason: reason })
          .eq('id', id).is('voided_at', null);
        if (error) throw error;
        if (p.memberships?.id) {
          const r = await db.from('memberships').update({ status: 'cancelled' }).eq('id', p.memberships.id);
          if (r.error) toast('Receipt voided, but the package could not be cancelled: ' + dbError(r.error));
        }
        toast('Sale voided');
        await loadDay(); draw();
      }
    });
  }
})();
