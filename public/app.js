// KasRapi v2 - frontend (JavaScript biasa, tanpa framework)
const $ = s => document.querySelector(s);
const state = { token: localStorage.getItem('kasrapi_token'), user: null, business: null, cache: {} };

// ---------------------------------------------------------------- utilities
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rp = n => (n == null ? '-' : (Number(n) < 0 ? '-' : '') + 'Rp' + Math.abs(Math.round(Number(n))).toLocaleString('id-ID'));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const tgl = d => { if (!d) return '-'; const [y, m, dd] = String(d).slice(0, 10).split('-'); return `${+dd} ${MONTHS[+m - 1]} ${y}`; };
const bulan = d => { if (!d) return '-'; const [y, m] = String(d).slice(0, 7).split('-'); return `${['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'][+m - 1]} ${y}`; };
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

const TYPE = {
  SALE: ['Penjualan', 'in'], PURCHASE: ['Pembelian stok', 'out'], EXPENSE: ['Biaya usaha', 'out'],
  OTHER_INCOME: ['Pendapatan lain', 'in'], CAPITAL_IN: ['Modal masuk', 'in'], OWNER_DRAW: ['Pengambilan pribadi', 'out'],
  LOAN_IN: ['Pencairan pinjaman', 'in'], LOAN_REPAYMENT: ['Cicilan pinjaman', 'out'],
};
const typeBadge = t => `<span class="badge ${TYPE[t]?.[1] || ''}">${TYPE[t]?.[0] || t}</span>`;
const LOAN_STATUS = { SUBMITTED: ['Diajukan', 'warn'], UNDER_REVIEW: ['Sedang direview', 'warn'], APPROVED: ['Disetujui', 'ok'], REJECTED: ['Ditolak', 'no'], DISBURSED: ['Dicairkan', 'ok'] };
const loanBadge = s => `<span class="badge ${LOAN_STATUS[s][1]}">${LOAN_STATUS[s][0]}</span>`;
const MUT_STATUS = { REQUESTED: ['Menunggu bank', 'warn'], SENT: ['Dikirim', 'ok'], REJECTED: ['Ditolak', 'no'] };
const mutBadge = s => `<span class="badge ${MUT_STATUS[s][1]}">${MUT_STATUS[s][0]}</span>`;
const payBadge = s => `<span class="badge ${s === 'LUNAS' ? 'ok' : s === 'SEBAGIAN' ? 'warn' : 'no'}">${s.toLowerCase()}</span>`;

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', 'x-token': state.token || '' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { logout(); throw new Error(data.error || 'Sesi habis'); }
  if (!res.ok) throw new Error(data.error || 'Terjadi kesalahan');
  return data;
}

function toast(msg, err) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : '');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), err ? 5000 : 2500);
}

function modal(title, html, onReady) {
  $('#modalTitle').textContent = title; $('#modalBody').innerHTML = html;
  $('#modal').classList.remove('hidden'); if (onReady) onReady($('#modalBody'));
}
function closeModal() { $('#modal').classList.add('hidden'); $('#modalBody').innerHTML = ''; }
$('#modalClose').onclick = closeModal;
$('#modal').onclick = e => { if (e.target.id === 'modal') closeModal(); };

const formData = form => Object.fromEntries(new FormData(form).entries());
function bindForm(root, handler) {
  const f = root.querySelector('form');
  f.onsubmit = async e => {
    e.preventDefault();
    try { await handler(formData(f), f); } catch (err) { toast(err.message, true); }
  };
}
const opt = (list, val, label, selected) => list.map(x => `<option value="${x[val]}" ${String(x[val]) === String(selected) ? 'selected' : ''}>${esc(typeof label === 'function' ? label(x) : x[label])}</option>`).join('');
function table(cols, rows, opts = {}) {
  if (!rows.length) return `<div class="empty">${opts.empty || 'Belum ada data.'}</div>`;
  return `<div class="table-wrap"><table><thead><tr>${cols.map(c => `<th class="${c.num ? 'num' : ''}">${c.h}</th>`).join('')}</tr></thead><tbody>
    ${rows.map((r, i) => `<tr class="${opts.click ? 'click' : ''} ${opts.rowClass ? opts.rowClass(r) : ''}" data-i="${i}">${cols.map(c => `<td class="${c.num ? 'num' : ''}">${c.f(r)}</td>`).join('')}</tr>`).join('')}
  </tbody></table></div>`;
}
function onRows(root, rows, fn) { root.querySelectorAll('tr.click').forEach(tr => tr.onclick = () => fn(rows[tr.dataset.i])); }

// ---------------------------------------------------------------- navigation
const USER_NAV = [
  ['dashboard', 'Dashboard'], ['transaksi', 'Transaksi'], ['tagihan', 'Utang & Piutang'], ['produk', 'Produk & Stok'],
  ['laporan', 'Laporan'], ['sep', 'BANK & PINJAMAN'], ['rekening', 'Rekening Saya'], ['rekap', 'Rekap Bulanan'],
  ['pinjaman', 'Pinjaman Usaha'], ['sep', 'LAINNYA'], ['pengaturan', 'Pengaturan'],
];
const BANK_NAV = [['beranda', 'Beranda'], ['validasi', 'Validasi Pinjaman'], ['mutasi', 'Permintaan Mutasi']];

function renderNav() {
  const nav = state.user.role === 'BANK' ? BANK_NAV : USER_NAV;
  const cur = location.hash.slice(1) || nav[0][0];
  $('#nav').innerHTML = nav.map(([k, l]) => k === 'sep' ? `<div class="sep">${l}</div>` : `<a href="#${k}" class="${cur === k ? 'active' : ''}">${l}</a>`).join('');
  $('#who').innerHTML = state.user.role === 'BANK'
    ? `<b>${esc(state.user.name)}</b>Petugas ${esc(state.user.bank_name)}`
    : `<b>${esc(state.user.name)}</b>${esc(state.business?.name || '')}`;
}

async function route() {
  if (!state.user) return;
  const nav = state.user.role === 'BANK' ? BANK_NAV : USER_NAV;
  let page = location.hash.slice(1) || nav[0][0];
  if (!nav.some(n => n[0] === page)) page = nav[0][0];
  renderNav();
  closeModal();
  $('#actions').innerHTML = '';
  $('#view').innerHTML = '<p class="muted">Memuat...</p>';
  $('#title').textContent = nav.find(n => n[0] === page)[1];
  try { await PAGES[page](); } catch (e) { $('#view').innerHTML = `<div class="callout">${esc(e.message)}</div>`; }
}
window.addEventListener('hashchange', route);

async function master() {
  const [accounts, categories, contacts, products] = await Promise.all(
    ['/accounts', '/categories', '/contacts', '/products'].map(p => api(p)));
  return { accounts, categories, contacts, products };
}

// ================================================================ USER PAGES
const PAGES = {};

PAGES.dashboard = async () => {
  const month = state.cache.month || today().slice(0, 7);
  const d = await api('/dashboard?month=' + month);
  const total = d.balances.reduce((s, a) => s + a.balance, 0);
  const p = d.profit || {};
  const piutang = d.bills.find(b => b.type === 'SALE'); const utang = d.bills.find(b => b.type === 'PURCHASE');
  $('#actions').innerHTML = `<div class="btn-row"><input type="month" id="mon" value="${month}"><button class="btn primary" id="add">+ Tambah transaksi</button></div>`;
  $('#mon').onchange = e => { state.cache.month = e.target.value; route(); };
  $('#add').onclick = () => transactionForm();
  $('#view').innerHTML = `
    <div class="grid">
      <div class="card stat"><div class="label">Saldo uang usaha</div><div class="value">${rp(total)}</div>
        <div class="small muted">${d.balances.map(a => `${esc(a.name)}: ${rp(a.balance)}`).join('<br>')}</div></div>
      <div class="card stat good"><div class="label">Kas masuk ${bulan(d.month)}</div><div class="value">${rp(p.cash_in || 0)}</div></div>
      <div class="card stat bad"><div class="label">Kas keluar ${bulan(d.month)}</div><div class="value">${rp(p.cash_out || 0)}</div></div>
      <div class="card stat ${(p.estimated_profit || 0) >= 0 ? 'good' : 'bad'}"><div class="label">Estimasi laba ${bulan(d.month)}</div><div class="value">${rp(p.estimated_profit || 0)}</div>
        <div class="small muted">Pengambilan pribadi: ${rp(p.owner_draw || 0)}</div></div>
    </div>
    <div class="grid">
      <div class="card stat warn"><div class="label">Piutang pelanggan</div><div class="value">${rp(piutang?.total || 0)}</div>
        <div class="small muted">${piutang ? `${piutang.count} tagihan, ${piutang.overdue} lewat jatuh tempo` : 'Tidak ada'}</div></div>
      <div class="card stat warn"><div class="label">Utang ke pemasok</div><div class="value">${rp(utang?.total || 0)}</div>
        <div class="small muted">${utang ? `${utang.count} tagihan` : 'Tidak ada'}</div></div>
      <div class="card"><h3>Stok menipis</h3>${d.lowStock.length ? d.lowStock.map(s => `<div class="small">${esc(s.name)}: <b>${s.stock}</b> (batas ${s.min_stock})</div>`).join('') : '<div class="small muted">Semua stok aman</div>'}</div>
    </div>
    <div class="section"><h3 style="margin-bottom:10px">Transaksi terbaru</h3>${txTable(d.recent)}</div>`;
  onRows($('#view'), d.recent, r => transactionDetail(r.id));
};

function txTable(rows) {
  return table([
    { h: 'Tanggal', f: r => tgl(r.transaction_date) },
    { h: 'Jenis', f: r => typeBadge(r.type) },
    { h: 'Keterangan', f: r => esc(r.contact_name || r.category_name || r.note || '-') },
    { h: 'Total', num: 1, f: r => rp(r.total) },
    { h: 'Status', f: r => payBadge(r.payment_status) + (r.is_overdue ? ' <span class="badge no">lewat tempo</span>' : '') },
  ], rows, { click: 1 });
}

PAGES.transaksi = async () => {
  const filter = state.cache.txType || '';
  const rows = await api('/transactions' + (filter ? '?type=' + filter : ''));
  $('#actions').innerHTML = `<button class="btn primary" id="add">+ Tambah transaksi</button>`;
  $('#add').onclick = () => transactionForm();
  $('#view').innerHTML = `<div class="tabs">${[['', 'Semua'], ...Object.entries(TYPE).map(([k, v]) => [k, v[0]])].map(([k, l]) => `<button data-k="${k}" class="${filter === k ? 'active' : ''}">${l}</button>`).join('')}</div>${txTable(rows)}`;
  $('#view').querySelectorAll('.tabs button').forEach(b => b.onclick = () => { state.cache.txType = b.dataset.k; route(); });
  onRows($('#view'), rows, r => transactionDetail(r.id));
};

async function transactionForm(preset = {}) {
  const m = await master();
  const loans = await api('/loans');
  const accounts = m.accounts.filter(a => a.is_active);
  modal(preset.title || 'Tambah transaksi', `
    <form class="f">
      <label>Jenis transaksi<select name="type" id="ttype">${Object.entries(TYPE).map(([k, v]) => `<option value="${k}" ${preset.type === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></label>
      <label>Tanggal<input type="date" name="transaction_date" value="${preset.date || today()}" required></label>
      <div class="items" id="itemsBox"></div>
      <label class="amt">Nominal (Rp)<input type="number" name="amount" min="1" value="${preset.amount || ''}"></label>
      <label class="cat">Kategori<select name="category_id"></select></label>
      <label class="loan">Pinjaman<select name="loan_application_id">${opt(loans.filter(l => l.status === 'DISBURSED'), 'id', l => `#${l.id} ${l.bank_name} - ${rp(l.approved_amount)}`)}</select></label>
      <label class="con">Kontak (pelanggan/pemasok)<select name="contact_id"><option value="">-</option>${opt(m.contacts.filter(c => c.is_active), 'id', 'name')}</select></label>
      <label>Dibayar dari/ke akun<select name="account_id">${opt(accounts, 'id', a => `${a.name} (${rp(a.balance)})`, preset.account_id)}</select></label>
      <label class="paid">Jumlah dibayar sekarang (Rp)<input type="number" name="paid" min="0" placeholder="kosongkan = lunas"></label>
      <label class="due">Jatuh tempo (jika belum lunas)<input type="date" name="due_date"></label>
      <label class="full">Catatan<input name="note" value="${esc(preset.note || '')}"></label>
      <div class="total-line" id="totalLine"></div>
      <div class="btn-row full"><button class="btn primary">Simpan</button></div>
    </form>`, root => {
    const f = root.querySelector('form');
    const items = () => [...root.querySelectorAll('.item-row')].map(r => ({
      product_id: r.querySelector('[name=p]').value, quantity: Number(r.querySelector('[name=q]').value),
      unit_price: Number(r.querySelector('[name=h]').value),
    }));
    const recalc = () => { const t = items().reduce((s, i) => s + i.quantity * i.unit_price, 0); $('#totalLine').textContent = 'Total: ' + rp(t); };
    const addItem = () => {
      const type = f.type.value; const prods = m.products.filter(p => p.is_active && (type === 'SALE' || p.type === 'GOODS'));
      const div = document.createElement('div'); div.className = 'item-row';
      div.innerHTML = `<label>Produk<select name="p">${opt(prods, 'product_id', p => p.name + (p.type === 'GOODS' ? ` (stok ${p.stock})` : ''))}</select></label>
        <label>Jumlah<input name="q" type="number" min="1" value="1"></label><label>Harga satuan<input name="h" type="number" min="0"></label>
        <button type="button" class="btn small danger">Hapus</button>`;
      const setPrice = () => { const p = prods.find(x => String(x.product_id) === div.querySelector('[name=p]').value); div.querySelector('[name=h]').value = p ? (type === 'SALE' ? p.sale_price : p.unit_cost) : 0; recalc(); };
      div.querySelector('[name=p]').onchange = setPrice; div.querySelector('[name=q]').oninput = recalc; div.querySelector('[name=h]').oninput = recalc;
      div.querySelector('button').onclick = () => { div.remove(); recalc(); };
      $('#itemsBox').insertBefore(div, $('#itemsBox').lastElementChild); setPrice();
    };
    const sync = () => {
      const t = f.type.value; const withItems = t === 'SALE' || t === 'PURCHASE';
      $('#itemsBox').innerHTML = withItems ? '<button type="button" class="btn small" id="addItem">+ Tambah item</button>' : '';
      if (withItems) { $('#addItem').onclick = addItem; addItem(); } else $('#totalLine').textContent = '';
      root.querySelector('.amt').classList.toggle('hidden', withItems);
      root.querySelector('.paid').classList.toggle('hidden', !withItems);
      root.querySelector('.due').classList.toggle('hidden', !withItems);
      root.querySelector('.con').classList.toggle('hidden', !withItems);
      root.querySelector('.loan').classList.toggle('hidden', !['LOAN_IN', 'LOAN_REPAYMENT'].includes(t));
      const cats = m.categories.filter(c => c.is_active && c.type === t);
      root.querySelector('.cat').classList.toggle('hidden', !['EXPENSE', 'OTHER_INCOME'].includes(t));
      f.category_id.innerHTML = opt(cats, 'id', 'name');
    };
    f.type.onchange = sync; sync();
    bindForm(root, async d => {
      const t = d.type; const withItems = t === 'SALE' || t === 'PURCHASE';
      const body = { type: t, transaction_date: d.transaction_date, account_id: d.account_id, note: d.note, from_mutation_id: preset.mutation_id };
      if (withItems) Object.assign(body, { items: items(), contact_id: d.contact_id || null, due_date: d.due_date || null, paid: d.paid === '' ? undefined : Number(d.paid) });
      else body.amount = Number(d.amount);
      if (['EXPENSE', 'OTHER_INCOME'].includes(t)) body.category_id = d.category_id;
      if (['LOAN_IN', 'LOAN_REPAYMENT'].includes(t)) body.loan_application_id = d.loan_application_id;
      await api('/transactions', { method: 'POST', body });
      closeModal(); toast('Transaksi tersimpan'); route();
    });
  });
}

async function transactionDetail(id) {
  const t = await api('/transactions/' + id);
  const accounts = (await api('/accounts')).filter(a => a.is_active);
  modal(`Transaksi #${t.id}`, `
    <dl class="kv"><dt>Jenis</dt><dd>${typeBadge(t.type)}</dd><dt>Tanggal</dt><dd>${tgl(t.transaction_date)}</dd>
      ${t.contact_name ? `<dt>Kontak</dt><dd>${esc(t.contact_name)}</dd>` : ''}${t.category_name ? `<dt>Kategori</dt><dd>${esc(t.category_name)}</dd>` : ''}
      <dt>Total</dt><dd><b>${rp(t.total)}</b></dd><dt>Sudah dibayar</dt><dd>${rp(t.paid)} ${payBadge(t.payment_status)}</dd>
      <dt>Sisa</dt><dd>${rp(t.remaining)}</dd><dt>Jatuh tempo</dt><dd>${tgl(t.due_date)}</dd></dl>
    ${t.items.length ? `<h3>Item</h3>${table([{ h: 'Produk', f: r => esc(r.product_name) }, { h: 'Jumlah', num: 1, f: r => r.quantity }, { h: 'Harga', num: 1, f: r => rp(r.unit_price) }, { h: 'Subtotal', num: 1, f: r => rp(r.quantity * r.unit_price) }], t.items)}<br>` : ''}
    <h3>Pembayaran</h3>${table([{ h: 'Tanggal', f: r => tgl(r.payment_date) }, { h: 'Akun', f: r => esc(r.account_name) }, { h: 'Nominal', num: 1, f: r => rp(r.amount) }, { h: '', f: r => `<button type="button" class="btn small danger" data-delpay="${r.id}">Hapus</button>` }], t.payments, { empty: 'Belum ada pembayaran' })}
    <br><form class="f"><label class="full">Catatan<input name="note" value="${esc(t.note || '')}"></label>
      ${t.remaining > 0 ? `<label>Jatuh tempo<input type="date" name="due_date" value="${t.due_date || ''}"></label>` : ''}
      <div class="btn-row full"><button class="btn primary">Simpan perubahan</button><button type="button" class="btn danger" id="del">Hapus transaksi</button></div></form>
    ${t.remaining > 0 && t.items.length ? `<br><h3>Catat pembayaran</h3><div id="payBox"></div>` : ''}`,
  root => {
    bindForm(root, async d => { await api('/transactions/' + t.id, { method: 'PUT', body: d }); closeModal(); toast('Perubahan disimpan'); route(); });
    $('#del').onclick = async () => {
      if (!confirm('Hapus transaksi ini?')) return;
      try { await api('/transactions/' + t.id, { method: 'DELETE' }); closeModal(); toast('Transaksi dihapus'); route(); } catch (e) { toast(e.message, true); }
    };
    if ($('#payBox')) paymentForm($('#payBox'), t, accounts);
    root.querySelectorAll('[data-delpay]').forEach(b => b.onclick = async () => {
      if (!confirm('Hapus pembayaran ini? Sisa tagihan akan bertambah lagi.')) return;
      try { await api('/payments/' + b.dataset.delpay, { method: 'DELETE' }); toast('Pembayaran dihapus'); transactionDetail(t.id); } catch (e) { toast(e.message, true); }
    });
  });
}

function paymentForm(box, t, accounts) {
  box.innerHTML = `<form class="f"><label>Tanggal bayar<input type="date" name="payment_date" value="${today()}" required></label>
    <label>Nominal (sisa ${rp(t.remaining)})<input type="number" name="amount" min="1" max="${t.remaining}" value="${t.remaining}" required></label>
    <label>Akun<select name="account_id">${opt(accounts, 'id', 'name')}</select></label><label>Catatan<input name="note"></label>
    <div class="btn-row full"><button class="btn primary">Simpan pembayaran</button></div></form>`;
  bindForm(box, async d => {
    await api('/payments', { method: 'POST', body: { ...d, transaction_id: t.id, amount: Number(d.amount) } });
    closeModal(); toast('Pembayaran tercatat'); route();
  });
}

PAGES.tagihan = async () => {
  const rows = await api('/bills');
  const tab = state.cache.billTab || 'SALE';
  const list = rows.filter(r => r.type === tab);
  $('#view').innerHTML = `<div class="tabs"><button data-k="SALE" class="${tab === 'SALE' ? 'active' : ''}">Piutang (pelanggan berutang)</button><button data-k="PURCHASE" class="${tab === 'PURCHASE' ? 'active' : ''}">Utang (ke pemasok)</button></div>
    ${table([
      { h: 'Kontak', f: r => esc(r.contact_name) }, { h: 'Tanggal', f: r => tgl(r.transaction_date) },
      { h: 'Jatuh tempo', f: r => tgl(r.due_date) + (r.is_overdue ? ' <span class="badge no">lewat tempo</span>' : '') },
      { h: 'Total', num: 1, f: r => rp(r.total) }, { h: 'Dibayar', num: 1, f: r => rp(r.paid) }, { h: 'Sisa', num: 1, f: r => `<b>${rp(r.remaining)}</b>` },
    ], list, { click: 1, empty: 'Tidak ada tagihan yang belum lunas.' })}
    <p class="small muted">Klik baris untuk melihat riwayat pembayaran dan mencatat cicilan.</p>`;
  $('#view').querySelectorAll('.tabs button').forEach(b => b.onclick = () => { state.cache.billTab = b.dataset.k; route(); });
  onRows($('#view'), list, r => transactionDetail(r.id));
};

PAGES.produk = async () => {
  const rows = await api('/products');
  const adj = await api('/stock-adjustments');
  $('#actions').innerHTML = `<div class="btn-row"><button class="btn" id="adj">Koreksi stok</button><button class="btn primary" id="add">+ Produk</button></div>`;
  $('#add').onclick = () => productForm();
  $('#adj').onclick = () => stockForm(rows);
  $('#view').innerHTML = table([
    { h: 'Nama', f: r => esc(r.name) + (r.is_active ? '' : ' <span class="badge">nonaktif</span>') },
    { h: 'Jenis', f: r => r.type === 'GOODS' ? 'Barang' : 'Jasa' },
    { h: 'Harga jual', num: 1, f: r => rp(r.sale_price) }, { h: 'Biaya acuan', num: 1, f: r => rp(r.unit_cost) },
    { h: 'Stok', num: 1, f: r => r.type === 'GOODS' ? `${r.stock}${r.is_low_stock ? ' <span class="badge no">menipis</span>' : ''}` : '-' },
    { h: 'Batas min.', num: 1, f: r => r.min_stock ?? '-' },
  ], rows, { click: 1, rowClass: r => r.is_active ? '' : 'inactive' }) +
    `<br><h3 style="margin-bottom:10px">Riwayat koreksi stok</h3>` + table([
      { h: 'Tanggal', f: r => tgl(r.adjustment_date) }, { h: 'Produk', f: r => esc(r.product_name) },
      { h: 'Perubahan', num: 1, f: r => (r.quantity_delta > 0 ? '+' : '') + r.quantity_delta }, { h: 'Alasan', f: r => esc(r.reason) },
    ], adj, { empty: 'Belum ada koreksi stok.' });
  onRows($('#view'), rows, r => productForm(r));
};

function productForm(p) {
  modal(p ? 'Ubah produk' : 'Tambah produk', `<form class="f">
    <label class="full">Nama<input name="name" required value="${esc(p?.name || '')}"></label>
    <label>Jenis<select name="type"><option value="GOODS" ${p?.type === 'GOODS' ? 'selected' : ''}>Barang</option><option value="SERVICE" ${p?.type === 'SERVICE' ? 'selected' : ''}>Jasa</option></select></label>
    <label>Batas stok minimum (barang)<input type="number" name="min_stock" min="0" value="${p?.min_stock ?? ''}"></label>
    <label>Harga jual<input type="number" name="sale_price" min="0" required value="${p?.sale_price ?? ''}"></label>
    <label>Biaya acuan (modal per unit)<input type="number" name="unit_cost" min="0" required value="${p?.unit_cost ?? ''}"></label>
    ${p ? `<label>Status<select name="is_active"><option value="true">Aktif</option><option value="false" ${p.is_active ? '' : 'selected'}>Nonaktif</option></select></label>` : ''}
    <div class="btn-row full"><button class="btn primary">Simpan</button>${p ? '<button type="button" class="btn danger" id="del">Hapus</button>' : ''}</div></form>`,
  root => {
    bindForm(root, async d => {
      if (d.type === 'SERVICE') d.min_stock = '';
      if (d.is_active) d.is_active = d.is_active === 'true';
      await api('/products' + (p ? '/' + p.product_id : ''), { method: p ? 'PUT' : 'POST', body: d });
      closeModal(); toast('Produk tersimpan'); route();
    });
    if (p) $('#del').onclick = () => removeMaster('products', p.product_id);
  });
}

async function removeMaster(table, id) {
  if (!confirm('Hapus data ini? Jika sudah dipakai di transaksi, data akan dinonaktifkan.')) return;
  try {
    const r = await api(`/${table}/${id}`, { method: 'DELETE' });
    closeModal(); toast(r.deleted ? 'Data dihapus' : 'Data sudah dipakai, jadi dinonaktifkan'); route();
  } catch (e) { toast(e.message, true); }
}

function stockForm(products) {
  const goods = products.filter(p => p.type === 'GOODS' && p.is_active);
  modal('Koreksi stok', `<form class="f">
    <label class="full">Produk<select name="product_id">${opt(goods, 'product_id', p => `${p.name} (stok ${p.stock})`)}</select></label>
    <label>Tanggal<input type="date" name="adjustment_date" value="${today()}"></label>
    <label>Perubahan (+ tambah / - kurang)<input type="number" name="quantity_delta" required></label>
    <label class="full">Alasan<input name="reason" required placeholder="mis. barang rusak, hasil hitung fisik"></label>
    <div class="btn-row full"><button class="btn primary">Simpan koreksi</button></div></form>`,
  root => bindForm(root, async d => {
    await api('/stock-adjustments', { method: 'POST', body: { ...d, quantity_delta: Number(d.quantity_delta) } });
    closeModal(); toast('Stok dikoreksi'); route();
  }));
}

PAGES.laporan = async () => {
  const rows = await api('/reports');
  $('#view').innerHTML = `<div class="callout teal">Estimasi laba = penjualan + pendapatan lain - HPP - biaya usaha. Pengambilan pribadi, modal dan pinjaman tidak mengubah laba.</div>` + table([
    { h: 'Bulan', f: r => bulan(r.period_month) }, { h: 'Penjualan', num: 1, f: r => rp(r.revenue) }, { h: 'HPP', num: 1, f: r => rp(r.cogs) },
    { h: 'Pendapatan lain', num: 1, f: r => rp(r.other_income) }, { h: 'Biaya usaha', num: 1, f: r => rp(r.expense) },
    { h: 'Estimasi laba', num: 1, f: r => `<b style="color:${r.estimated_profit < 0 ? 'var(--rust)' : 'var(--teal)'}">${rp(r.estimated_profit)}</b>` },
    { h: 'Ambil pribadi', num: 1, f: r => rp(r.owner_draw) }, { h: 'Kas masuk', num: 1, f: r => rp(r.cash_in) }, { h: 'Kas keluar', num: 1, f: r => rp(r.cash_out) },
  ], rows);
};

PAGES.rekening = async () => {
  const [rows, banks] = await Promise.all([api('/bank-accounts'), api('/banks')]);
  $('#actions').innerHTML = `<button class="btn primary" id="add">+ Daftarkan rekening</button>`;
  $('#add').onclick = () => modal('Daftarkan rekening', `<form class="f">
      <label>Tujuan<select name="purpose"><option value="BUSINESS">Usaha</option><option value="PERSONAL">Pribadi</option></select></label>
      <label>Bank<select name="bank_id">${opt(banks, 'id', 'name')}</select></label>
      <label>Nomor rekening<input name="account_number" required></label><label>Nama pemilik rekening<input name="account_holder" required value="${esc(state.user.name)}"></label>
      <label class="full" style="flex-direction:row;gap:8px;align-items:center"><input type="checkbox" name="mutation_consent" value="1"> Saya izinkan KasRapi meminta mutasi bulanan rekening ini ke bank</label>
      <div class="btn-row full"><button class="btn primary">Simpan</button></div></form>`,
    root => bindForm(root, async d => { await api('/bank-accounts', { method: 'POST', body: { ...d, mutation_consent: !!d.mutation_consent } }); closeModal(); toast('Rekening didaftarkan'); route(); }));
  $('#view').innerHTML = `<div class="callout teal">Daftarkan <b>1 rekening pribadi</b> dan <b>1 rekening usaha</b>. Setiap tanggal 1, KasRapi meminta mutasi bulan lalu ke bank, lalu mencocokkannya dengan catatanmu di Rekap Bulanan.</div>
    <div class="acct-cards">${rows.map(r => `<div class="acct ${r.purpose === 'PERSONAL' ? 'personal' : ''} ${r.is_active ? '' : 'off'}">
      <div class="row"><b>${r.purpose === 'BUSINESS' ? 'REKENING USAHA' : 'REKENING PRIBADI'}</b><span>${esc(r.bank_code)}</span></div>
      <div class="num">${esc(r.account_number)}</div><div>${esc(r.account_holder)}</div>
      <div class="row"><span>${r.is_active ? (r.mutation_consent ? 'Izin mutasi: aktif sejak ' + tgl(r.consent_at) : 'Izin mutasi: belum diberikan') : 'Nonaktif'}</span></div>
      ${r.is_active ? `<div class="btn-row"><button class="btn small" data-c="${r.id}" data-v="${!r.mutation_consent}">${r.mutation_consent ? 'Cabut izin mutasi' : 'Beri izin mutasi'}</button><button class="btn small" data-d="${r.id}">Nonaktifkan/hapus</button></div>` : ''}
    </div>`).join('') || '<div class="empty">Belum ada rekening.</div>'}</div>`;
  $('#view').querySelectorAll('[data-c]').forEach(b => b.onclick = async () => { await api('/bank-accounts/' + b.dataset.c, { method: 'PUT', body: { mutation_consent: b.dataset.v === 'true' } }); toast('Izin mutasi diperbarui'); route(); });
  $('#view').querySelectorAll('[data-d]').forEach(b => b.onclick = async () => {
    if (!confirm('Rekening yang sudah punya mutasi atau pinjaman akan dinonaktifkan, bukan dihapus. Lanjutkan?')) return;
    try { const r = await api('/bank-accounts/' + b.dataset.d, { method: 'DELETE' }); toast(r.deleted ? 'Rekening dihapus' : 'Rekening dinonaktifkan'); route(); } catch (e) { toast(e.message, true); }
  });
};

PAGES.rekap = async () => {
  const d = await api('/recap' + (state.cache.recapMonth ? '?month=' + state.cache.recapMonth : ''));
  $('#actions').innerHTML = d.periods.length ? `<select id="pm">${d.periods.map(p => `<option value="${p.slice(0, 7)}" ${p === d.month ? 'selected' : ''}>${bulan(p)}</option>`).join('')}</select>` : '';
  if ($('#pm')) $('#pm').onchange = e => { state.cache.recapMonth = e.target.value; route(); };
  if (!d.month) { $('#view').innerHTML = '<div class="empty">Belum ada permintaan mutasi. Daftarkan rekening dan beri izin mutasi dulu.</div>'; return; }
  const r = d.recap || {};
  const pending = d.requests.filter(x => x.status !== 'SENT');
  const diffIn = (r.business_bank_in || 0) - (r.recorded_bank_in || 0), diffOut = (r.business_bank_out || 0) - (r.recorded_bank_out || 0);
  $('#view').innerHTML = `
    ${pending.length ? `<div class="callout">Mutasi ${pending.map(p => `${p.purpose === 'BUSINESS' ? 'rekening usaha' : 'rekening pribadi'} (${p.bank_code}): ${MUT_STATUS[p.status][0].toLowerCase()}`).join(', ')}.</div>` : ''}
    <h3 style="margin-bottom:10px">Rekening usaha vs catatan KasRapi (${bulan(d.month)})</h3>
    <div class="grid">
      <div class="card stat"><div class="label">Masuk menurut bank</div><div class="value">${rp(r.business_bank_in || 0)}</div><div class="small muted">Tercatat di KasRapi: ${rp(r.recorded_bank_in || 0)}</div></div>
      <div class="card stat"><div class="label">Keluar menurut bank</div><div class="value">${rp(r.business_bank_out || 0)}</div><div class="small muted">Tercatat di KasRapi: ${rp(r.recorded_bank_out || 0)}</div></div>
      <div class="card stat ${diffIn || diffOut ? 'bad' : 'good'}"><div class="label">Selisih (belum tercatat)</div><div class="value">${rp(diffIn + diffOut)}</div><div class="small muted">Masuk ${rp(diffIn)}, keluar ${rp(diffOut)}</div></div>
      <div class="card stat ${r.unmatched_count ? 'warn' : 'good'}"><div class="label">Potensi ketlisut</div><div class="value">${r.unmatched_count || 0} mutasi</div><div class="small muted">${rp(r.unmatched_amount || 0)}</div></div>
    </div>
    <h3 style="margin-bottom:10px">Mutasi rekening usaha yang belum tercatat</h3>
    ${table([
      { h: 'Tanggal', f: x => tgl(x.mutation_date) }, { h: 'Keterangan bank', f: x => esc(x.description) },
      { h: 'Arah', f: x => x.direction === 'CREDIT' ? '<span class="badge in">masuk</span>' : '<span class="badge out">keluar</span>' },
      { h: 'Nominal', num: 1, f: x => rp(x.amount) },
      { h: '', f: x => `<div class="btn-row"><button class="btn small primary" data-rec="${x.mutation_id}">Catat jadi transaksi</button><button class="btn small" data-match="${x.mutation_id}">Cocokkan</button></div>` },
    ], d.unreconciled, { empty: 'Semua mutasi rekening usaha sudah tercatat. Mantap!' })}
    <br><h3 style="margin-bottom:10px">Ringkasan rekening pribadi</h3>
    <div class="grid"><div class="card stat"><div class="label">Uang masuk pribadi</div><div class="value">${rp(r.personal_in || 0)}</div></div>
      <div class="card stat"><div class="label">Uang keluar pribadi</div><div class="value">${rp(r.personal_out || 0)}</div></div>
      <div class="card small muted">Rekening pribadi hanya diringkas dan <b>tidak dihitung</b> ke laba usaha, supaya uang pribadi dan uang usaha tetap terpisah.</div></div>
    <h3 style="margin:6px 0 10px">Semua baris mutasi</h3>
    ${table([{ h: 'Rekening', f: x => x.purpose === 'BUSINESS' ? 'Usaha' : 'Pribadi' }, { h: 'Tanggal', f: x => tgl(x.mutation_date) }, { h: 'Keterangan', f: x => esc(x.description) },
      { h: 'Arah', f: x => x.direction === 'CREDIT' ? 'Masuk' : 'Keluar' }, { h: 'Nominal', num: 1, f: x => rp(x.amount) },
      { h: 'Status', f: x => x.purpose === 'PERSONAL' ? '-' : x.payment_id ? '<span class="badge ok">cocok</span>' : '<span class="badge no">belum tercatat</span>' }], d.rows)}`;
  const accounts = (await api('/accounts')).filter(a => a.type === 'BANK' && a.is_active);
  $('#view').querySelectorAll('[data-rec]').forEach(b => b.onclick = () => {
    const x = d.unreconciled.find(u => String(u.mutation_id) === b.dataset.rec);
    transactionForm({ title: 'Catat mutasi jadi transaksi', type: x.direction === 'CREDIT' ? 'OTHER_INCOME' : 'EXPENSE', date: x.mutation_date, amount: x.amount, note: x.description, account_id: accounts[0]?.id, mutation_id: x.mutation_id });
  });
  $('#view').querySelectorAll('[data-match]').forEach(b => b.onclick = async () => {
    const c = await api(`/mutations/${b.dataset.match}/candidates`);
    modal('Cocokkan ke pembayaran', c.length ? table([{ h: 'Tanggal', f: p => tgl(p.payment_date) }, { h: 'Jenis', f: p => typeBadge(p.type) }, { h: 'Catatan', f: p => esc(p.note || '-') }, { h: 'Nominal', num: 1, f: p => rp(p.amount) }], c, { click: 1 }) + '<p class="small muted">Klik pembayaran yang sesuai.</p>' : '<div class="empty">Tidak ada pembayaran dengan nominal sama yang belum dicocokkan. Catat sebagai transaksi baru.</div>',
      root => onRows(root, c, async p => { try { await api(`/mutations/${b.dataset.match}/match`, { method: 'POST', body: { payment_id: p.id } }); closeModal(); toast('Mutasi dicocokkan'); route(); } catch (e) { toast(e.message, true); } }));
  });
};

PAGES.pinjaman = async () => {
  const [rows, banks] = await Promise.all([api('/loans'), api('/banks')]);
  $('#actions').innerHTML = `<button class="btn primary" id="add">+ Ajukan pinjaman</button>`;
  $('#add').onclick = () => modal('Ajukan pinjaman usaha', `<form class="f">
      <label>Bank tujuan<select name="bank_id">${opt(banks, 'id', 'name')}</select></label><label>Nominal (Rp)<input type="number" name="amount" min="1" required></label>
      <label>Tenor (bulan, 1-60)<input type="number" name="tenor_months" min="1" max="60" required value="12"></label><label>Rekening pencairan<input disabled value="Otomatis: rekening usaha"></label>
      <label class="full">Tujuan pinjaman<textarea name="purpose" required></textarea></label>
      <div class="btn-row full"><button class="btn primary">Kirim pengajuan</button></div></form>`,
    root => bindForm(root, async d => { await api('/loans', { method: 'POST', body: d }); closeModal(); toast('Pengajuan terkirim ke bank'); route(); }));
  $('#view').innerHTML = `<div class="callout teal">Bank melihat rekap bulanan dan estimasi labamu saat menilai pengajuan. Makin rapi catatanmu, makin kuat pengajuannya.</div>` + table([
    { h: 'Diajukan', f: r => tgl(r.submitted_at) }, { h: 'Bank', f: r => esc(r.bank_name) }, { h: 'Nominal', num: 1, f: r => rp(r.amount) },
    { h: 'Tenor', num: 1, f: r => r.tenor_months + ' bln' }, { h: 'Disetujui', num: 1, f: r => r.approved_amount ? rp(r.approved_amount) : '-' },
    { h: 'Status', f: r => loanBadge(r.status) }, { h: 'Catatan bank', f: r => esc(r.review_note || '-') },
  ], rows, { empty: 'Belum ada pengajuan pinjaman.' });
};

PAGES.pengaturan = async () => {
  const tab = state.cache.setTab || 'accounts';
  const TABS = { accounts: 'Akun kas/bank', categories: 'Kategori', contacts: 'Pelanggan & pemasok' };
  const rows = await api('/' + tab);
  $('#actions').innerHTML = `<button class="btn primary" id="add">+ Tambah</button>`;
  const cols = {
    accounts: [{ h: 'Nama', f: r => esc(r.name) }, { h: 'Jenis', f: r => r.type === 'CASH' ? 'Kas' : 'Bank' }, { h: 'Rekening tertaut', f: r => esc(r.account_number || '-') }, { h: 'Saldo', num: 1, f: r => rp(r.balance) }],
    categories: [{ h: 'Nama', f: r => esc(r.name) }, { h: 'Jenis', f: r => r.type === 'EXPENSE' ? 'Biaya usaha' : 'Pendapatan lain' }],
    contacts: [{ h: 'Nama', f: r => esc(r.name) }, { h: 'Jenis', f: r => ({ CUSTOMER: 'Pelanggan', SUPPLIER: 'Pemasok', BOTH: 'Keduanya' })[r.type] }, { h: 'Telepon', f: r => esc(r.phone || '-') }],
  }[tab];
  cols.push({ h: 'Status', f: r => r.is_active ? '<span class="badge ok">aktif</span>' : '<span class="badge">nonaktif</span>' });
  $('#view').innerHTML = `<div class="tabs">${Object.entries(TABS).map(([k, l]) => `<button data-k="${k}" class="${tab === k ? 'active' : ''}">${l}</button>`).join('')}</div>${table(cols, rows, { click: 1, rowClass: r => r.is_active ? '' : 'inactive' })}`;
  $('#view').querySelectorAll('.tabs button').forEach(b => b.onclick = () => { state.cache.setTab = b.dataset.k; route(); });
  const bankAccts = tab === 'accounts' ? (await api('/bank-accounts')).filter(b => b.purpose === 'BUSINESS' && b.is_active) : [];
  const form = r => {
    const typeOpts = { accounts: [['CASH', 'Kas'], ['BANK', 'Bank']], categories: [['EXPENSE', 'Biaya usaha'], ['OTHER_INCOME', 'Pendapatan lain']], contacts: [['CUSTOMER', 'Pelanggan'], ['SUPPLIER', 'Pemasok'], ['BOTH', 'Keduanya']] }[tab];
    modal((r ? 'Ubah ' : 'Tambah ') + TABS[tab].toLowerCase(), `<form class="f">
      <label class="full">Nama<input name="name" required value="${esc(r?.name || '')}"></label>
      <label>Jenis<select name="type">${typeOpts.map(([v, l]) => `<option value="${v}" ${r?.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${tab === 'contacts' ? `<label>Telepon<input name="phone" value="${esc(r?.phone || '')}"></label>` : ''}
      ${tab === 'accounts' ? `<label>Tautkan ke rekening usaha (khusus Bank)<select name="bank_account_id"><option value="">-</option>${opt(bankAccts, 'id', b => `${b.bank_code} ${b.account_number}`, r?.bank_account_id)}</select></label>` : ''}
      ${r ? `<label>Status<select name="is_active"><option value="true">Aktif</option><option value="false" ${r.is_active ? '' : 'selected'}>Nonaktif</option></select></label>` : ''}
      <div class="btn-row full"><button class="btn primary">Simpan</button>${r ? '<button type="button" class="btn danger" id="del">Hapus</button>' : ''}</div></form>`,
    root => {
      bindForm(root, async d => {
        if (d.is_active) d.is_active = d.is_active === 'true';
        if (tab === 'accounts' && d.type === 'CASH') d.bank_account_id = '';
        await api(`/${tab}` + (r ? '/' + r.id : ''), { method: r ? 'PUT' : 'POST', body: d });
        closeModal(); toast('Tersimpan'); route();
      });
      if (r) $('#del').onclick = () => removeMaster(tab, r.id);
    });
  };
  $('#add').onclick = () => form();
  onRows($('#view'), rows, form);
};

// ================================================================ BANK PAGES
PAGES.beranda = async () => {
  const d = await api('/bank/dashboard');
  $('#view').innerHTML = `<div class="grid">
    <div class="card stat warn"><div class="label">Pengajuan pinjaman menunggu</div><div class="value">${d.loans.pending}</div><a href="#validasi" class="small">Buka antrean</a></div>
    <div class="card stat"><div class="label">Disetujui, belum dicairkan</div><div class="value">${d.loans.approved}</div></div>
    <div class="card stat good"><div class="label">Total dana dicairkan</div><div class="value">${rp(d.loans.disbursed)}</div></div>
    <div class="card stat warn"><div class="label">Permintaan mutasi menunggu</div><div class="value">${d.mutations.pending}</div><a href="#mutasi" class="small">Buka antrean</a></div>
  </div><div class="callout teal">Integrasi bank disimulasikan: petugas bank mengisi mutasi dan memvalidasi pinjaman langsung di KasRapi.</div>`;
};

PAGES.validasi = async () => {
  const rows = await api('/bank/loans');
  $('#view').innerHTML = table([
    { h: 'Diajukan', f: r => tgl(r.submitted_at) }, { h: 'Usaha', f: r => `${esc(r.business_name)}<div class="small muted">${esc(r.owner_name)}</div>` },
    { h: 'Nominal', num: 1, f: r => rp(r.amount) }, { h: 'Tenor', num: 1, f: r => r.tenor_months + ' bln' }, { h: 'Status', f: r => loanBadge(r.status) },
  ], rows, { click: 1, empty: 'Belum ada pengajuan ke bank ini.' });
  onRows($('#view'), rows, r => loanReview(r.id));
};

async function loanReview(id) {
  const l = await api('/bank/loans/' + id);
  const canDecide = ['SUBMITTED', 'UNDER_REVIEW'].includes(l.status);
  modal(`Pengajuan #${l.id} - ${l.business_name}`, `
    <dl class="kv"><dt>Pemilik</dt><dd>${esc(l.owner_name)}</dd><dt>Nominal diajukan</dt><dd><b>${rp(l.amount)}</b> selama ${l.tenor_months} bulan</dd>
      <dt>Tujuan</dt><dd>${esc(l.purpose)}</dd><dt>Rekening pencairan</dt><dd>${esc(l.account_number)}</dd><dt>Status</dt><dd>${loanBadge(l.status)}</dd>
      ${l.approved_amount ? `<dt>Disetujui</dt><dd>${rp(l.approved_amount)}</dd>` : ''}${l.review_note ? `<dt>Catatan</dt><dd>${esc(l.review_note)}</dd>` : ''}</dl>
    <h3>Estimasi laba usaha (3 bulan terakhir)</h3>${table([{ h: 'Bulan', f: r => bulan(r.period_month) }, { h: 'Penjualan', num: 1, f: r => rp(r.revenue) }, { h: 'Estimasi laba', num: 1, f: r => rp(r.estimated_profit) }, { h: 'Kas masuk', num: 1, f: r => rp(r.cash_in) }], l.profit)}
    <br><h3>Rekap mutasi vs catatan</h3>${table([{ h: 'Bulan', f: r => bulan(r.period_month) }, { h: 'Masuk rek. usaha', num: 1, f: r => rp(r.business_bank_in) }, { h: 'Tercatat', num: 1, f: r => rp(r.recorded_bank_in) }, { h: 'Belum tercatat', num: 1, f: r => `${r.unmatched_count} (${rp(r.unmatched_amount)})` }], l.recap, { empty: 'Belum ada rekap mutasi.' })}
    <br>${canDecide ? `<form class="f">
      <label>Nominal disetujui (Rp)<input type="number" name="approved_amount" min="1" max="${l.amount}" value="${l.amount}"></label>
      <label>Catatan / alasan<input name="note" placeholder="wajib diisi jika ditolak"></label>
      <div class="btn-row full">${l.status === 'SUBMITTED' ? '<button type="button" class="btn" data-a="START">Mulai review</button>' : ''}
        <button type="button" class="btn primary" data-a="APPROVE">Setujui</button><button type="button" class="btn danger" data-a="REJECT">Tolak</button></div></form>`
      : l.status === 'APPROVED' ? `<button class="btn primary" data-a="DISBURSE">Tandai dana sudah dicairkan</button>` : ''}`,
  root => root.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
    const f = root.querySelector('form'); const d = f ? formData(f) : {};
    try {
      await api(`/bank/loans/${l.id}/review`, { method: 'POST', body: { action: b.dataset.a, approved_amount: Number(d.approved_amount) || null, note: d.note || null } });
      closeModal(); toast('Status pengajuan diperbarui'); route();
    } catch (e) { toast(e.message, true); }
  }));
}

PAGES.mutasi = async () => {
  const rows = await api('/bank/mutation-requests');
  $('#view').innerHTML = table([
    { h: 'Periode', f: r => bulan(r.period_month) }, { h: 'Nasabah', f: r => esc(r.account_holder) }, { h: 'Rekening', f: r => `${esc(r.account_number)} <span class="small muted">(${r.purpose === 'BUSINESS' ? 'usaha' : 'pribadi'})</span>` },
    { h: 'Baris', num: 1, f: r => r.row_count }, { h: 'Status', f: r => mutBadge(r.status) },
  ], rows, { click: 1, empty: 'Tidak ada permintaan mutasi untuk bank ini.' });
  onRows($('#view'), rows, r => mutationDetail(r.id));
};

async function mutationDetail(id) {
  const r = await api('/bank/mutation-requests/' + id);
  const open = r.status === 'REQUESTED';
  modal(`Mutasi ${bulan(r.period_month)} - ${r.account_holder}`, `
    <dl class="kv"><dt>Rekening</dt><dd>${esc(r.account_number)} (${r.purpose === 'BUSINESS' ? 'usaha' : 'pribadi'})</dd><dt>Status</dt><dd>${mutBadge(r.status)}</dd></dl>
    ${table([{ h: 'Tanggal', f: x => tgl(x.mutation_date) }, { h: 'Keterangan', f: x => esc(x.description) }, { h: 'Arah', f: x => x.direction === 'CREDIT' ? 'Kredit (masuk)' : 'Debit (keluar)' },
      { h: 'Nominal', num: 1, f: x => rp(x.amount) }, { h: '', f: x => open ? `<button class="btn small danger" data-del="${x.id}">Hapus</button>` : '' }], r.rows, { empty: 'Belum ada baris mutasi.' })}
    ${open ? `<br><h3>Tambah baris mutasi</h3><form class="f">
      <label>Tanggal<input type="date" name="mutation_date" required min="${r.period_month}"></label>
      <label>Arah<select name="direction"><option value="CREDIT">Kredit (uang masuk)</option><option value="DEBIT">Debit (uang keluar)</option></select></label>
      <label class="full">Keterangan<input name="description" required></label><label>Nominal<input type="number" name="amount" min="1" required></label>
      <label>Saldo setelahnya (opsional)<input type="number" name="balance_after"></label>
      <div class="btn-row full"><button class="btn">+ Tambah baris</button><button type="button" class="btn primary" id="send">Kirim mutasi ke nasabah</button><button type="button" class="btn danger" id="rej">Tolak permintaan</button></div></form>` : ''}`,
  root => {
    if (!open) return;
    bindForm(root, async d => { await api(`/bank/mutation-requests/${r.id}/rows`, { method: 'POST', body: d }); toast('Baris ditambahkan'); mutationDetail(r.id); });
    root.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { await api('/bank/mutation-rows/' + b.dataset.del, { method: 'DELETE' }); mutationDetail(r.id); });
    $('#send').onclick = async () => { try { await api(`/bank/mutation-requests/${r.id}/send`, { method: 'POST' }); closeModal(); toast('Mutasi dikirim dan dicocokkan otomatis'); route(); } catch (e) { toast(e.message, true); } };
    $('#rej').onclick = async () => { const note = prompt('Alasan penolakan:'); if (note === null) return; await api(`/bank/mutation-requests/${r.id}/reject`, { method: 'POST', body: { note } }); closeModal(); toast('Permintaan ditolak'); route(); };
  });
}

// ================================================================ session
async function start() {
  if (!state.token) return showLogin();
  try {
    const me = await api('/me'); state.user = me.user; state.business = me.business;
    $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); route();
  } catch { showLogin(); }
}
function showLogin() { $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); }
function logout() { api('/logout', { method: 'POST' }).catch(() => {}); state.token = null; state.user = null; localStorage.removeItem('kasrapi_token'); location.hash = ''; showLogin(); }
$('#logout').onclick = logout;
$('#loginForm').onsubmit = async e => {
  e.preventDefault();
  try {
    const d = await api('/login', { method: 'POST', body: formData(e.target) });
    state.token = d.token; localStorage.setItem('kasrapi_token', d.token); location.hash = ''; $('#loginError').textContent = ''; start();
  } catch (err) { $('#loginError').textContent = err.message; }
};
document.querySelectorAll('[data-email]').forEach(b => b.onclick = () => { $('#loginForm').email.value = b.dataset.email; });
start();
