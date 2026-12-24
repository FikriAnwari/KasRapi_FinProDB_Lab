// KasRapi v2 - server web (Node.js + Express + PostgreSQL)
require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Pool, types } = require('pg');

// NUMERIC -> number, DATE -> 'YYYY-MM-DD' string (tanpa geser zona waktu)
types.setTypeParser(1700, v => (v === null ? null : Number(v)));
types.setTypeParser(1082, v => v);
types.setTypeParser(20, v => (v === null ? null : Number(v))); // BIGINT -> number

const pool = new Pool(
  process.env.DATABASE_URL
    ? {
        connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: false },
      }
    : {
        host: process.env.PGHOST || 'localhost',
        port: Number(process.env.PGPORT || 5432),
        user: process.env.PGUSER || 'postgres',
        password: process.env.PGPASSWORD || '',
        database: process.env.PGDATABASE || 'kasrapi_v2',
      }
);

// koneksi yang putus (mis. database di-restart) tidak membuat server mati
pool.on('error', err => console.error('Koneksi database terputus:', err.message));

const app = express();
app.use(express.json());
app.use(express.static(__dirname + '/public'));

// ---------------------------------------------------------------- helpers
const sessions = new Map(); // token -> user
const q = (text, params) => pool.query(text, params).then(r => r.rows);
const one = async (text, params) => (await q(text, params))[0];

async function tx(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}

// pesan ramah untuk pelanggaran CHECK / UNIQUE dari skema
const CHECK_MSG = {
  chk_loan_rejected_note: 'Penolakan pinjaman wajib diberi alasan.',
  chk_loan_approved_amount: 'Nominal disetujui wajib diisi dan tidak boleh melebihi nominal yang diajukan.',
  chk_loan_review_filled: 'Status review wajib punya petugas bank.',
  chk_transactions_category_required: 'Biaya usaha dan pendapatan lain wajib memilih kategori.',
  chk_transactions_loan_required: 'Transaksi pinjaman wajib memilih pengajuan pinjaman.',
  chk_products_min_stock_goods: 'Batas stok minimum hanya untuk barang.',
  chk_accounts_bank_link: 'Hanya akun bertipe Bank yang boleh ditautkan ke rekening.',
  chk_bank_accounts_consent: 'Izin mutasi wajib punya waktu izin.',
  stock_adjustments_quantity_delta_check: 'Perubahan stok tidak boleh nol.',
  loan_applications_tenor_months_check: 'Tenor harus 1 sampai 60 bulan.',
};
const UNIQUE_MSG = {
  uq_bank_accounts_user_purpose_active: 'Kamu sudah punya rekening aktif untuk tujuan ini. Nonaktifkan dulu yang lama.',
  uq_bank_accounts_number: 'Nomor rekening ini sudah terdaftar di bank tersebut.',
  users_email_key: 'Email sudah dipakai.',
};

const wrap = fn => (req, res) =>
  Promise.resolve(fn(req, res)).catch(err => {
    const msg = err.code === '23503'
      ? 'Data masih dipakai di data lain, jadi tidak bisa dihapus. Nonaktifkan saja.'
      : err.code === '23505' ? (UNIQUE_MSG[err.constraint] || 'Data yang sama sudah ada (harus unik).')
      : err.code === '23514' ? (CHECK_MSG[err.constraint] || 'Data tidak memenuhi aturan: ' + err.constraint)
      : err.message;
    res.status(400).json({ error: msg });
  });

function auth(role) {
  return async (req, res, next) => {
    const user = sessions.get(req.get('x-token'));
    if (!user) return res.status(401).json({ error: 'Silakan masuk dulu' });
    if (role && user.role !== role) return res.status(403).json({ error: 'Tidak punya akses' });
    req.user = user;
    if (user.role === 'USER') {
      const b = await one('SELECT id, name FROM businesses WHERE owner_id = $1', [user.id]);
      req.businessId = b ? b.id : null;
    }
    next();
  };
}

// cek kepemilikan baris oleh usaha yang login
async function owned(table, id, businessId) {
  const row = await one(`SELECT * FROM ${table} WHERE id = $1 AND business_id = $2`, [id, businessId]);
  if (!row) throw new Error('Data tidak ditemukan');
  return row;
}

// ---------------------------------------------------------------- auth
app.post('/api/login', wrap(async (req, res) => {
  const { email, password } = req.body;
  const u = await one(
    `SELECT u.*, b.name AS bank_name FROM users u LEFT JOIN banks b ON b.id = u.bank_id WHERE u.email = $1`,
    [String(email || '').trim().toLowerCase()]);
  if (!u || !bcrypt.compareSync(password || '', u.password_hash))
    return res.status(401).json({ error: 'Email atau kata sandi salah' });
  const token = crypto.randomBytes(24).toString('hex');
  const user = { id: u.id, name: u.name, email: u.email, role: u.role, bank_id: u.bank_id, bank_name: u.bank_name };
  sessions.set(token, user);
  res.json({ token, user });
}));

app.get('/api/me', auth(), wrap(async (req, res) => {
  let business = null;
  if (req.businessId) business = await one('SELECT * FROM businesses WHERE id = $1', [req.businessId]);
  res.json({ user: req.user, business });
}));

app.post('/api/logout', (req, res) => { sessions.delete(req.get('x-token')); res.json({ ok: true }); });

// ================================================================ USER
const U = auth('USER');

// ---------- dashboard
app.get('/api/dashboard', U, wrap(async (req, res) => {
  const b = req.businessId;
  const month = (req.query.month || new Date().toISOString().slice(0, 7)) + '-01';
  const [balances, profit, bills, lowStock, recent] = await Promise.all([
    q('SELECT * FROM v_account_balance WHERE business_id = $1 ORDER BY account_id', [b]),
    one('SELECT * FROM v_profit_monthly WHERE business_id = $1 AND period_month = $2', [b, month]),
    q(`SELECT type, SUM(remaining) AS total, COUNT(*) AS count, COUNT(*) FILTER (WHERE is_overdue) AS overdue
         FROM v_transaction_summary WHERE business_id = $1 AND remaining > 0 GROUP BY type`, [b]),
    q('SELECT * FROM v_product_stock WHERE business_id = $1 AND is_low_stock AND is_active', [b]),
    q(`SELECT * FROM v_transaction_summary WHERE business_id = $1 ORDER BY transaction_date DESC, id DESC LIMIT 6`, [b]),
  ]);
  res.json({ month, balances, profit: profit || null, bills, lowStock, recent });
}));

// ---------- transactions
app.get('/api/transactions', U, wrap(async (req, res) => {
  const params = [req.businessId];
  let where = 'business_id = $1';
  if (req.query.type) { params.push(req.query.type); where += ` AND type = $${params.length}`; }
  if (req.query.month) { params.push(req.query.month + '-01'); where += ` AND date_trunc('month', transaction_date) = $${params.length}::date`; }
  res.json(await q(`SELECT * FROM v_transaction_summary WHERE ${where} ORDER BY transaction_date DESC, id DESC`, params));
}));

app.get('/api/transactions/:id', U, wrap(async (req, res) => {
  const t = await one('SELECT * FROM v_transaction_summary WHERE id = $1 AND business_id = $2', [req.params.id, req.businessId]);
  if (!t) throw new Error('Transaksi tidak ditemukan');
  const items = await q(`SELECT i.*, p.name AS product_name FROM transaction_items i JOIN products p ON p.id = i.product_id
                          WHERE transaction_id = $1 ORDER BY i.id`, [t.id]);
  const payments = await q(`SELECT p.*, a.name AS account_name FROM payments p JOIN accounts a ON a.id = p.account_id
                             WHERE transaction_id = $1 ORDER BY payment_date, p.id`, [t.id]);
  res.json({ ...t, items, payments });
}));

app.post('/api/transactions', U, wrap(async (req, res) => {
  const d = req.body;
  const b = req.businessId;
  const withItems = d.type === 'SALE' || d.type === 'PURCHASE';
  const id = await tx(async c => {
    const t = (await c.query(
      `INSERT INTO transactions (business_id, contact_id, category_id, loan_application_id, type, transaction_date, due_date, amount, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [b, d.contact_id || null, d.category_id || null, d.loan_application_id || null, d.type,
       d.transaction_date, d.due_date || null, withItems ? null : d.amount, d.note || null])).rows[0];
    if (withItems) {
      if (!Array.isArray(d.items) || d.items.length === 0) throw new Error('Isi minimal satu item');
      for (const it of d.items)
        await c.query('INSERT INTO transaction_items (transaction_id, product_id, quantity, unit_price) VALUES ($1,$2,$3,$4)',
          [t.id, it.product_id, it.quantity, it.unit_price]);
    }
    const total = (await c.query('SELECT fn_transaction_total($1) AS v', [t.id])).rows[0].v;
    const paid = withItems ? Number(d.paid ?? total) : total;
    if (paid < total) {
      if (!d.contact_id || !d.due_date) throw new Error('Belum lunas: kontak dan jatuh tempo wajib diisi');
    }
    if (paid > 0) {
      if (!d.account_id) throw new Error('Pilih akun pembayaran');
      await c.query('CALL sp_add_payment($1,$2,$3,$4,$5)', [t.id, d.account_id, d.transaction_date, paid, null]);
    }
    if (d.from_mutation_id) {
      // transaksi dicatat dari mutasi yang ketlisut -> langsung dicocokkan
      const p = (await c.query('SELECT id FROM payments WHERE transaction_id = $1 ORDER BY id LIMIT 1', [t.id])).rows[0];
      if (p) await c.query('UPDATE bank_mutations SET payment_id = $1 WHERE id = $2', [p.id, d.from_mutation_id]);
    }
    return t.id;
  });
  res.json({ id });
}));

app.put('/api/transactions/:id', U, wrap(async (req, res) => {
  const t = await owned('transactions', req.params.id, req.businessId);
  const d = req.body;
  await q('UPDATE transactions SET note = $1, due_date = $2 WHERE id = $3',
    [d.note ?? t.note, d.due_date === undefined ? t.due_date : (d.due_date || null), t.id]);
  res.json({ ok: true });
}));

app.delete('/api/transactions/:id', U, wrap(async (req, res) => {
  const t = await owned('transactions', req.params.id, req.businessId);
  const paid = (await one('SELECT COUNT(*)::int AS n FROM payments WHERE transaction_id = $1', [t.id])).n;
  if ((t.type === 'SALE' || t.type === 'PURCHASE') && paid > 0)
    throw new Error('Penjualan/pembelian yang sudah ada pembayarannya tidak bisa dihapus. Hapus dulu pembayarannya lewat tombol "Hapus" di bagian Pembayaran pada detail transaksi ini.');
  await tx(async c => {
    await c.query('DELETE FROM payments WHERE transaction_id = $1', [t.id]);
    await c.query('DELETE FROM transactions WHERE id = $1', [t.id]);
  });
  res.json({ ok: true });
}));

// ---------- bills & payments
app.get('/api/bills', U, wrap(async (req, res) => {
  res.json(await q(`SELECT * FROM v_transaction_summary WHERE business_id = $1 AND type IN ('SALE','PURCHASE') AND remaining > 0
                    ORDER BY due_date NULLS LAST`, [req.businessId]));
}));

app.post('/api/payments', U, wrap(async (req, res) => {
  const d = req.body;
  await owned('transactions', d.transaction_id, req.businessId);
  await q('CALL sp_add_payment($1,$2,$3,$4,$5)', [d.transaction_id, d.account_id, d.payment_date, d.amount, d.note || null]);
  res.json({ ok: true });
}));

app.delete('/api/payments/:id', U, wrap(async (req, res) => {
  const p = await one(`SELECT p.id FROM payments p JOIN transactions t ON t.id = p.transaction_id
                        WHERE p.id = $1 AND t.business_id = $2`, [req.params.id, req.businessId]);
  if (!p) throw new Error('Pembayaran tidak ditemukan');
  await q('DELETE FROM payments WHERE id = $1', [p.id]);
  res.json({ ok: true });
}));

// ---------- master data CRUD (products, accounts, categories, contacts)
const MASTER = {
  products: ['name', 'type', 'sale_price', 'unit_cost', 'min_stock', 'is_active'],
  accounts: ['name', 'type', 'bank_account_id', 'is_active'],
  categories: ['name', 'type', 'is_active'],
  contacts: ['name', 'type', 'phone', 'is_active'],
};

for (const [table, cols] of Object.entries(MASTER)) {
  app.get(`/api/${table}`, U, wrap(async (req, res) => {
    if (table === 'products')
      return res.json(await q('SELECT * FROM v_product_stock WHERE business_id = $1 ORDER BY is_active DESC, name', [req.businessId]));
    if (table === 'accounts')
      return res.json(await q(`SELECT a.*, fn_account_balance(a.id) AS balance, ba.account_number
                                 FROM accounts a LEFT JOIN bank_accounts ba ON ba.id = a.bank_account_id
                                WHERE a.business_id = $1 ORDER BY a.is_active DESC, a.id`, [req.businessId]));
    res.json(await q(`SELECT * FROM ${table} WHERE business_id = $1 ORDER BY is_active DESC, name`, [req.businessId]));
  }));

  app.post(`/api/${table}`, U, wrap(async (req, res) => {
    const use = cols.filter(c => req.body[c] !== undefined && req.body[c] !== '');
    const vals = use.map(c => req.body[c]);
    const row = await one(
      `INSERT INTO ${table} (business_id, ${use.join(',')}) VALUES ($1, ${use.map((_, i) => '$' + (i + 2)).join(',')}) RETURNING id`,
      [req.businessId, ...vals]);
    res.json(row);
  }));

  app.put(`/api/${table}/:id`, U, wrap(async (req, res) => {
    await owned(table, req.params.id, req.businessId);
    const use = cols.filter(c => req.body[c] !== undefined);
    const vals = use.map(c => (req.body[c] === '' ? null : req.body[c]));
    await q(`UPDATE ${table} SET ${use.map((c, i) => `${c} = $${i + 1}`).join(', ')} WHERE id = $${use.length + 1}`,
      [...vals, req.params.id]);
    res.json({ ok: true });
  }));

  // hapus permanen jika belum dipakai; jika sudah dipakai -> nonaktifkan
  app.delete(`/api/${table}/:id`, U, wrap(async (req, res) => {
    await owned(table, req.params.id, req.businessId);
    try {
      await q(`DELETE FROM ${table} WHERE id = $1`, [req.params.id]);
      res.json({ deleted: true });
    } catch (e) {
      if (e.code !== '23503') throw e;
      await q(`UPDATE ${table} SET is_active = FALSE WHERE id = $1`, [req.params.id]);
      res.json({ deactivated: true });
    }
  }));
}

app.post('/api/stock-adjustments', U, wrap(async (req, res) => {
  const d = req.body;
  await owned('products', d.product_id, req.businessId);
  await q('INSERT INTO stock_adjustments (product_id, adjustment_date, quantity_delta, reason) VALUES ($1,$2,$3,$4)',
    [d.product_id, d.adjustment_date, d.quantity_delta, d.reason]);
  res.json({ ok: true });
}));

app.get('/api/stock-adjustments', U, wrap(async (req, res) => {
  res.json(await q(`SELECT s.*, p.name AS product_name FROM stock_adjustments s JOIN products p ON p.id = s.product_id
                     WHERE p.business_id = $1 ORDER BY adjustment_date DESC, s.id DESC`, [req.businessId]));
}));

// ---------- reports
app.get('/api/reports', U, wrap(async (req, res) => {
  res.json(await q('SELECT * FROM v_profit_monthly WHERE business_id = $1 ORDER BY period_month DESC', [req.businessId]));
}));

// ---------- banks & bank accounts
app.get('/api/banks', auth(), wrap(async (req, res) => res.json(await q('SELECT * FROM banks ORDER BY id'))));

app.get('/api/bank-accounts', U, wrap(async (req, res) => {
  res.json(await q(`SELECT ba.*, b.name AS bank_name, b.code AS bank_code FROM bank_accounts ba JOIN banks b ON b.id = ba.bank_id
                     WHERE ba.user_id = $1 ORDER BY ba.is_active DESC, ba.purpose DESC`, [req.user.id]));
}));

app.post('/api/bank-accounts', U, wrap(async (req, res) => {
  const d = req.body;
  const row = await one(`INSERT INTO bank_accounts (user_id, bank_id, purpose, account_number, account_holder, mutation_consent, consent_at)
                         VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $6 THEN now() END) RETURNING id`,
    [req.user.id, d.bank_id, d.purpose, d.account_number, d.account_holder, !!d.mutation_consent]);
  res.json(row);
}));

app.put('/api/bank-accounts/:id', U, wrap(async (req, res) => {
  const ba = await one('SELECT * FROM bank_accounts WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  if (!ba) throw new Error('Rekening tidak ditemukan');
  const d = req.body;
  if (d.mutation_consent !== undefined)
    await q('UPDATE bank_accounts SET mutation_consent = $1, consent_at = CASE WHEN $1 THEN now() END WHERE id = $2',
      [!!d.mutation_consent, ba.id]);
  if (d.is_active !== undefined)
    await q('UPDATE bank_accounts SET is_active = $1 WHERE id = $2', [!!d.is_active, ba.id]);
  if (d.account_holder !== undefined)
    await q('UPDATE bank_accounts SET account_holder = $1 WHERE id = $2', [d.account_holder, ba.id]);
  res.json({ ok: true });
}));

app.delete('/api/bank-accounts/:id', U, wrap(async (req, res) => {
  const ba = await one('SELECT * FROM bank_accounts WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  if (!ba) throw new Error('Rekening tidak ditemukan');
  const used = await one(`SELECT (SELECT COUNT(*) FROM mutation_requests WHERE bank_account_id = $1)
                               + (SELECT COUNT(*) FROM loan_applications WHERE disbursement_account_id = $1)
                               + (SELECT COUNT(*) FROM accounts WHERE bank_account_id = $1) AS n`, [ba.id]);
  if (Number(used.n) > 0) {
    await q('UPDATE bank_accounts SET is_active = FALSE WHERE id = $1', [ba.id]);
    return res.json({ deactivated: true });
  }
  await q('DELETE FROM bank_accounts WHERE id = $1', [ba.id]);
  res.json({ deleted: true });
}));

// ---------- monthly recap
app.get('/api/recap', U, wrap(async (req, res) => {
  const periods = await q(`SELECT DISTINCT period_month FROM mutation_requests mr JOIN bank_accounts ba ON ba.id = mr.bank_account_id
                            WHERE ba.user_id = $1 ORDER BY period_month DESC`, [req.user.id]);
  const month = req.query.month ? req.query.month + '-01' : (periods[0] && periods[0].period_month);
  const recap = month ? await one('SELECT * FROM v_monthly_recap WHERE user_id = $1 AND period_month = $2', [req.user.id, month]) : null;
  const unreconciled = month ? await q(`SELECT * FROM v_unreconciled_mutations WHERE user_id = $1 AND period_month = $2
                                         ORDER BY mutation_date`, [req.user.id, month]) : [];
  const requests = month ? await q(`SELECT mr.*, ba.purpose, ba.account_number, b.code AS bank_code
                                      FROM mutation_requests mr JOIN bank_accounts ba ON ba.id = mr.bank_account_id
                                      JOIN banks b ON b.id = ba.bank_id
                                     WHERE ba.user_id = $1 AND mr.period_month = $2 ORDER BY ba.purpose DESC`, [req.user.id, month]) : [];
  const rows = month ? await q(`SELECT bm.*, ba.purpose FROM bank_mutations bm
                                  JOIN mutation_requests mr ON mr.id = bm.mutation_request_id
                                  JOIN bank_accounts ba ON ba.id = mr.bank_account_id
                                 WHERE ba.user_id = $1 AND mr.period_month = $2 ORDER BY ba.purpose DESC, bm.mutation_date, bm.id`,
    [req.user.id, month]) : [];
  res.json({ month, periods: periods.map(p => p.period_month), recap, unreconciled, requests, rows });
}));

app.post('/api/mutations/:id/match', U, wrap(async (req, res) => {
  await q('UPDATE bank_mutations SET payment_id = $1 WHERE id = $2', [req.body.payment_id, req.params.id]);
  res.json({ ok: true });
}));

app.get('/api/mutations/:id/candidates', U, wrap(async (req, res) => {
  res.json(await q(`SELECT p.id, p.payment_date, p.amount, t.type, t.note FROM bank_mutations bm
                      JOIN mutation_requests mr ON mr.id = bm.mutation_request_id
                      JOIN accounts a ON a.bank_account_id = mr.bank_account_id
                      JOIN payments p ON p.account_id = a.id
                      JOIN transactions t ON t.id = p.transaction_id
                     WHERE bm.id = $1 AND p.amount = bm.amount
                       AND NOT EXISTS (SELECT 1 FROM bank_mutations x WHERE x.payment_id = p.id)`, [req.params.id]));
}));

// ---------- loans (USER)
app.get('/api/loans', U, wrap(async (req, res) => {
  res.json(await q(`SELECT l.*, b.name AS bank_name, u.name AS reviewer_name, ba.account_number
                      FROM loan_applications l JOIN banks b ON b.id = l.bank_id
                      JOIN bank_accounts ba ON ba.id = l.disbursement_account_id
                      LEFT JOIN users u ON u.id = l.reviewed_by
                     WHERE l.business_id = $1 ORDER BY l.submitted_at DESC`, [req.businessId]));
}));

app.post('/api/loans', U, wrap(async (req, res) => {
  const d = req.body;
  const ba = await one(`SELECT id FROM bank_accounts WHERE user_id = $1 AND purpose = 'BUSINESS' AND is_active`, [req.user.id]);
  if (!ba) throw new Error('Daftarkan rekening usaha dulu di halaman Rekening');
  const row = await one(`INSERT INTO loan_applications (business_id, bank_id, disbursement_account_id, amount, tenor_months, purpose)
                         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [req.businessId, d.bank_id, ba.id, d.amount, d.tenor_months, d.purpose]);
  res.json(row);
}));

// sistem: buat permintaan mutasi bulanan (normalnya otomatis tiap tanggal 1)
app.post('/api/system/request-mutations', auth(), wrap(async (req, res) => {
  await q('CALL sp_request_monthly_mutations($1)', [req.body.period + '-01']);
  res.json({ ok: true });
}));

// ================================================================ BANK
const B = auth('BANK');

app.get('/api/bank/dashboard', B, wrap(async (req, res) => {
  const bank = req.user.bank_id;
  const loans = await one(`SELECT COUNT(*) FILTER (WHERE status IN ('SUBMITTED','UNDER_REVIEW'))::int AS pending,
                                  COUNT(*) FILTER (WHERE status = 'APPROVED')::int AS approved,
                                  COALESCE(SUM(approved_amount) FILTER (WHERE status = 'DISBURSED'),0) AS disbursed
                             FROM loan_applications WHERE bank_id = $1`, [bank]);
  const mut = await one(`SELECT COUNT(*) FILTER (WHERE mr.status = 'REQUESTED')::int AS pending,
                                COUNT(*) FILTER (WHERE mr.status = 'SENT')::int AS sent
                           FROM mutation_requests mr JOIN bank_accounts ba ON ba.id = mr.bank_account_id
                          WHERE ba.bank_id = $1`, [bank]);
  res.json({ loans, mutations: mut });
}));

app.get('/api/bank/loans', B, wrap(async (req, res) => {
  res.json(await q(`SELECT l.*, bz.name AS business_name, u.name AS owner_name, ba.account_number
                      FROM loan_applications l JOIN businesses bz ON bz.id = l.business_id
                      JOIN users u ON u.id = bz.owner_id
                      JOIN bank_accounts ba ON ba.id = l.disbursement_account_id
                     WHERE l.bank_id = $1 ORDER BY (l.status IN ('SUBMITTED','UNDER_REVIEW')) DESC, l.submitted_at DESC`,
    [req.user.bank_id]));
}));

app.get('/api/bank/loans/:id', B, wrap(async (req, res) => {
  const l = await one(`SELECT l.*, bz.name AS business_name, bz.owner_id, u.name AS owner_name, ba.account_number
                         FROM loan_applications l JOIN businesses bz ON bz.id = l.business_id
                         JOIN users u ON u.id = bz.owner_id
                         JOIN bank_accounts ba ON ba.id = l.disbursement_account_id
                        WHERE l.id = $1 AND l.bank_id = $2`, [req.params.id, req.user.bank_id]);
  if (!l) throw new Error('Pengajuan tidak ditemukan');
  // BANK boleh melihat rekap hanya karena ada pengajuan ke banknya (PRD 10a)
  const recap = await q('SELECT * FROM v_monthly_recap WHERE user_id = $1 ORDER BY period_month DESC LIMIT 3', [l.owner_id]);
  const profit = await q('SELECT * FROM v_profit_monthly WHERE business_id = $1 ORDER BY period_month DESC LIMIT 3', [l.business_id]);
  res.json({ ...l, recap, profit });
}));

app.post('/api/bank/loans/:id/review', B, wrap(async (req, res) => {
  const l = await one('SELECT id FROM loan_applications WHERE id = $1 AND bank_id = $2', [req.params.id, req.user.bank_id]);
  if (!l) throw new Error('Pengajuan tidak ditemukan');
  const d = req.body;
  await q('CALL sp_review_loan($1,$2,$3,$4,$5)', [l.id, req.user.id, d.action, d.approved_amount || null, d.note || null]);
  res.json({ ok: true });
}));

app.get('/api/bank/mutation-requests', B, wrap(async (req, res) => {
  res.json(await q(`SELECT mr.*, ba.purpose, ba.account_number, ba.account_holder,
                           (SELECT COUNT(*)::int FROM bank_mutations bm WHERE bm.mutation_request_id = mr.id) AS row_count
                      FROM mutation_requests mr JOIN bank_accounts ba ON ba.id = mr.bank_account_id
                     WHERE ba.bank_id = $1 ORDER BY (mr.status = 'REQUESTED') DESC, mr.period_month DESC, mr.id`,
    [req.user.bank_id]));
}));

async function bankRequest(id, bankId) {
  const r = await one(`SELECT mr.*, ba.purpose, ba.account_number, ba.account_holder FROM mutation_requests mr
                         JOIN bank_accounts ba ON ba.id = mr.bank_account_id WHERE mr.id = $1 AND ba.bank_id = $2`, [id, bankId]);
  if (!r) throw new Error('Permintaan mutasi tidak ditemukan');
  return r;
}

app.get('/api/bank/mutation-requests/:id', B, wrap(async (req, res) => {
  const r = await bankRequest(req.params.id, req.user.bank_id);
  const rows = await q('SELECT * FROM bank_mutations WHERE mutation_request_id = $1 ORDER BY mutation_date, id', [r.id]);
  res.json({ ...r, rows });
}));

app.post('/api/bank/mutation-requests/:id/rows', B, wrap(async (req, res) => {
  const r = await bankRequest(req.params.id, req.user.bank_id);
  const d = req.body;
  await q(`INSERT INTO bank_mutations (mutation_request_id, mutation_date, description, direction, amount, balance_after)
           VALUES ($1,$2,$3,$4,$5,$6)`, [r.id, d.mutation_date, d.description, d.direction, d.amount, d.balance_after || null]);
  res.json({ ok: true });
}));

app.delete('/api/bank/mutation-rows/:id', B, wrap(async (req, res) => {
  const row = await one(`SELECT bm.id FROM bank_mutations bm JOIN mutation_requests mr ON mr.id = bm.mutation_request_id
                           JOIN bank_accounts ba ON ba.id = mr.bank_account_id WHERE bm.id = $1 AND ba.bank_id = $2`,
    [req.params.id, req.user.bank_id]);
  if (!row) throw new Error('Baris mutasi tidak ditemukan');
  await q('DELETE FROM bank_mutations WHERE id = $1', [row.id]);
  res.json({ ok: true });
}));

app.post('/api/bank/mutation-requests/:id/send', B, wrap(async (req, res) => {
  const r = await bankRequest(req.params.id, req.user.bank_id);
  await q('CALL sp_send_mutations($1,$2)', [r.id, req.user.id]);
  res.json({ ok: true });
}));

app.post('/api/bank/mutation-requests/:id/reject', B, wrap(async (req, res) => {
  const r = await bankRequest(req.params.id, req.user.bank_id);
  await q(`UPDATE mutation_requests SET status = 'REJECTED', responded_by = $1, responded_at = now(), note = $2
            WHERE id = $3 AND status = 'REQUESTED'`, [req.user.id, req.body.note || null, r.id]);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- start
const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, () => console.log(`KasRapi berjalan di http://localhost:${PORT}`));
