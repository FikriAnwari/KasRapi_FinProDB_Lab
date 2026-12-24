-- =====================================================================
-- KasRapi v2 - 02_logic_kasrapi_v2.sql
-- Jalankan SETELAH 01_schema_kasrapi_v2.sql.
-- Isi: function bantu, trigger validasi tambahan, stored procedure, view laporan.
-- Melengkapi bagian "masih usulan" di PRD v2 bagian 12.
-- =====================================================================

-- =====================================================================
-- 1. FUNCTION BANTU
-- =====================================================================

-- Arah uang menurut jenis transaksi: 1 = masuk, -1 = keluar
CREATE OR REPLACE FUNCTION fn_flow_sign(p_type VARCHAR) RETURNS INT
LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN p_type IN ('SALE', 'OTHER_INCOME', 'CAPITAL_IN', 'LOAN_IN') THEN 1 ELSE -1 END;
$$;

-- Total transaksi: dari item (SALE/PURCHASE) atau dari kolom amount
CREATE OR REPLACE FUNCTION fn_transaction_total(p_transaction_id BIGINT) RETURNS NUMERIC
LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN t.type IN ('SALE', 'PURCHASE')
                THEN COALESCE((SELECT SUM(i.quantity * i.unit_price)
                                 FROM transaction_items i WHERE i.transaction_id = t.id), 0)
                ELSE COALESCE(t.amount, 0) END
      FROM transactions t WHERE t.id = p_transaction_id;
$$;

-- Total yang sudah dibayar
CREATE OR REPLACE FUNCTION fn_transaction_paid(p_transaction_id BIGINT) RETURNS NUMERIC
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(SUM(amount), 0) FROM payments WHERE transaction_id = p_transaction_id;
$$;

-- Saldo akun sampai tanggal tertentu (saldo awal nol, sesuai PRD)
CREATE OR REPLACE FUNCTION fn_account_balance(p_account_id BIGINT, p_until DATE DEFAULT 'infinity')
RETURNS NUMERIC LANGUAGE sql STABLE AS $$
    SELECT COALESCE(SUM(fn_flow_sign(t.type) * p.amount), 0)
      FROM payments p JOIN transactions t ON t.id = p.transaction_id
     WHERE p.account_id = p_account_id AND p.payment_date <= p_until;
$$;

-- Stok barang = pembelian - penjualan + koreksi
CREATE OR REPLACE FUNCTION fn_product_stock(p_product_id BIGINT) RETURNS INT
LANGUAGE sql STABLE AS $$
    SELECT (COALESCE((SELECT SUM(CASE t.type WHEN 'PURCHASE' THEN i.quantity ELSE -i.quantity END)
                        FROM transaction_items i JOIN transactions t ON t.id = i.transaction_id
                       WHERE i.product_id = p_product_id), 0)
          + COALESCE((SELECT SUM(quantity_delta) FROM stock_adjustments
                       WHERE product_id = p_product_id), 0))::INT;
$$;

-- =====================================================================
-- 2. TRIGGER VALIDASI TAMBAHAN
-- =====================================================================

-- T6. Transaksi: kontak, kategori dan pinjaman harus milik usaha yang sama;
--     jenis kategori harus cocok; pencairan hanya untuk pinjaman DISBURSED
CREATE OR REPLACE FUNCTION fn_check_transaction() RETURNS TRIGGER AS $$
DECLARE
    v_cat_type VARCHAR; v_cat_business BIGINT;
    v_loan loan_applications%ROWTYPE; v_loan_in NUMERIC;
BEGIN
    IF NEW.contact_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM contacts WHERE id = NEW.contact_id AND business_id = NEW.business_id) THEN
        RAISE EXCEPTION 'Kontak bukan milik usaha ini';
    END IF;

    IF NEW.category_id IS NOT NULL THEN
        SELECT type, business_id INTO v_cat_type, v_cat_business FROM categories WHERE id = NEW.category_id;
        IF v_cat_business <> NEW.business_id THEN
            RAISE EXCEPTION 'Kategori bukan milik usaha ini';
        END IF;
        IF v_cat_type <> NEW.type THEN
            RAISE EXCEPTION 'Kategori % tidak bisa dipakai untuk transaksi %', v_cat_type, NEW.type;
        END IF;
    END IF;

    IF NEW.type IN ('SALE', 'PURCHASE') AND NEW.amount IS NOT NULL THEN
        RAISE EXCEPTION 'Total penjualan/pembelian dihitung dari item, kolom amount harus kosong';
    END IF;
    IF NEW.type NOT IN ('SALE', 'PURCHASE') AND COALESCE(NEW.amount, 0) <= 0 THEN
        RAISE EXCEPTION 'Nominal transaksi % wajib lebih dari 0', NEW.type;
    END IF;

    IF NEW.loan_application_id IS NOT NULL THEN
        SELECT * INTO v_loan FROM loan_applications WHERE id = NEW.loan_application_id;
        IF v_loan.business_id <> NEW.business_id THEN
            RAISE EXCEPTION 'Pengajuan pinjaman bukan milik usaha ini';
        END IF;
        IF v_loan.status <> 'DISBURSED' THEN
            RAISE EXCEPTION 'Pinjaman belum dicairkan bank (status %)', v_loan.status;
        END IF;
        IF NEW.type = 'LOAN_IN' THEN
            SELECT COALESCE(SUM(amount), 0) INTO v_loan_in FROM transactions
             WHERE loan_application_id = v_loan.id AND type = 'LOAN_IN' AND id IS DISTINCT FROM NEW.id;
            IF v_loan_in + NEW.amount > v_loan.approved_amount THEN
                RAISE EXCEPTION 'Pencairan melebihi nominal yang disetujui bank (Rp %)', v_loan.approved_amount;
            END IF;
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_transactions_check
BEFORE INSERT OR UPDATE ON transactions
FOR EACH ROW EXECUTE FUNCTION fn_check_transaction();

-- T7. Item transaksi: hanya SALE/PURCHASE, produk milik usaha yang sama,
--     stok tidak boleh negatif, HPP disalin saat penjualan
CREATE OR REPLACE FUNCTION fn_check_transaction_item() RETURNS TRIGGER AS $$
DECLARE
    v_trx transactions%ROWTYPE; v_prod products%ROWTYPE; v_stock INT;
BEGIN
    SELECT * INTO v_trx FROM transactions WHERE id = NEW.transaction_id;
    SELECT * INTO v_prod FROM products WHERE id = NEW.product_id;

    IF v_trx.type NOT IN ('SALE', 'PURCHASE') THEN
        RAISE EXCEPTION 'Item hanya untuk transaksi penjualan atau pembelian';
    END IF;
    IF v_prod.business_id <> v_trx.business_id THEN
        RAISE EXCEPTION 'Produk bukan milik usaha ini';
    END IF;

    IF v_trx.type = 'SALE' THEN
        NEW.unit_cost_snapshot := COALESCE(NEW.unit_cost_snapshot, v_prod.unit_cost);
        IF v_prod.type = 'GOODS' THEN
            v_stock := fn_product_stock(v_prod.id)
                     + CASE WHEN TG_OP = 'UPDATE' THEN OLD.quantity ELSE 0 END;
            IF v_stock < NEW.quantity THEN
                RAISE EXCEPTION 'Stok "%" tidak cukup: tersedia %, diminta %', v_prod.name, v_stock, NEW.quantity;
            END IF;
        END IF;
    ELSE
        NEW.unit_cost_snapshot := NULL;
        IF v_prod.type <> 'GOODS' THEN
            RAISE EXCEPTION 'Jasa tidak bisa dibeli sebagai stok';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_transaction_items_check
BEFORE INSERT OR UPDATE ON transaction_items
FOR EACH ROW EXECUTE FUNCTION fn_check_transaction_item();

-- T8. Pembayaran: akun milik usaha yang sama, tanggal tidak sebelum transaksi,
--     total tidak melebihi tagihan, saldo akun tidak boleh minus
CREATE OR REPLACE FUNCTION fn_check_payment() RETURNS TRIGGER AS $$
DECLARE
    v_trx transactions%ROWTYPE; v_total NUMERIC; v_other NUMERIC; v_balance NUMERIC;
BEGIN
    SELECT * INTO v_trx FROM transactions WHERE id = NEW.transaction_id;

    IF NOT EXISTS (SELECT 1 FROM accounts WHERE id = NEW.account_id AND business_id = v_trx.business_id) THEN
        RAISE EXCEPTION 'Akun pembayaran bukan milik usaha ini';
    END IF;
    IF NEW.payment_date < v_trx.transaction_date THEN
        RAISE EXCEPTION 'Tanggal bayar tidak boleh sebelum tanggal transaksi';
    END IF;

    v_total := fn_transaction_total(v_trx.id);
    SELECT COALESCE(SUM(amount), 0) INTO v_other FROM payments
     WHERE transaction_id = v_trx.id AND id IS DISTINCT FROM NEW.id;
    IF v_other + NEW.amount > v_total THEN
        RAISE EXCEPTION 'Pembayaran melebihi tagihan: total Rp %, sudah dibayar Rp %', v_total, v_other;
    END IF;

    IF TG_OP = 'INSERT' AND fn_flow_sign(v_trx.type) = -1 THEN
        v_balance := fn_account_balance(NEW.account_id, NEW.payment_date);
        IF v_balance < NEW.amount THEN
            RAISE EXCEPTION 'Saldo akun tidak cukup: saldo Rp %, keluar Rp %', v_balance, NEW.amount;
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_payments_check
BEFORE INSERT OR UPDATE ON payments
FOR EACH ROW EXECUTE FUNCTION fn_check_payment();

-- T9. Koreksi stok: hanya barang, stok tidak boleh menjadi negatif
CREATE OR REPLACE FUNCTION fn_check_stock_adjustment() RETURNS TRIGGER AS $$
DECLARE v_type VARCHAR; v_stock INT;
BEGIN
    SELECT type INTO v_type FROM products WHERE id = NEW.product_id;
    IF v_type <> 'GOODS' THEN
        RAISE EXCEPTION 'Koreksi stok hanya untuk barang (GOODS)';
    END IF;
    v_stock := fn_product_stock(NEW.product_id) + NEW.quantity_delta
             - CASE WHEN TG_OP = 'UPDATE' THEN OLD.quantity_delta ELSE 0 END;
    IF v_stock < 0 THEN
        RAISE EXCEPTION 'Koreksi membuat stok menjadi negatif';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_stock_adjustments_check
BEFORE INSERT OR UPDATE ON stock_adjustments
FOR EACH ROW EXECUTE FUNCTION fn_check_stock_adjustment();

-- T10. Pencocokan mutasi: pembayaran harus berasal dari akun yang ditautkan
--      ke rekening pemilik mutasi, dan arah uangnya harus sama
CREATE OR REPLACE FUNCTION fn_check_bank_mutation() RETURNS TRIGGER AS $$
DECLARE v_ok BOOLEAN;
BEGIN
    IF NEW.payment_id IS NULL THEN RETURN NEW; END IF;
    SELECT EXISTS (
        SELECT 1
          FROM payments p
          JOIN transactions t ON t.id = p.transaction_id
          JOIN accounts a ON a.id = p.account_id
          JOIN mutation_requests mr ON mr.id = NEW.mutation_request_id
         WHERE p.id = NEW.payment_id
           AND a.bank_account_id = mr.bank_account_id
           AND p.amount = NEW.amount
           AND (CASE WHEN fn_flow_sign(t.type) = 1 THEN 'CREDIT' ELSE 'DEBIT' END) = NEW.direction
    ) INTO v_ok;
    IF NOT v_ok THEN
        RAISE EXCEPTION 'Mutasi hanya bisa dicocokkan ke pembayaran dengan rekening, nominal dan arah yang sama';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_bank_mutations_check
BEFORE INSERT OR UPDATE ON bank_mutations
FOR EACH ROW EXECUTE FUNCTION fn_check_bank_mutation();

-- T11. Baris mutasi hanya boleh diisi selama permintaan masih REQUESTED
CREATE OR REPLACE FUNCTION fn_check_mutation_row_editable() RETURNS TRIGGER AS $$
DECLARE v_status VARCHAR;
BEGIN
    SELECT status INTO v_status FROM mutation_requests
     WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.mutation_request_id ELSE NEW.mutation_request_id END;
    IF TG_OP = 'INSERT' AND v_status <> 'REQUESTED' THEN
        RAISE EXCEPTION 'Mutasi sudah dikirim/ditolak, baris baru tidak bisa ditambahkan';
    END IF;
    IF TG_OP = 'DELETE' AND v_status <> 'REQUESTED' THEN
        RAISE EXCEPTION 'Mutasi yang sudah dikirim tidak bisa dihapus';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_bank_mutations_editable
BEFORE INSERT OR DELETE ON bank_mutations
FOR EACH ROW EXECUTE FUNCTION fn_check_mutation_row_editable();

-- =====================================================================
-- 3. STORED PROCEDURE
-- =====================================================================

-- P2. Tambah pembayaran (cicilan utang/piutang); validasi oleh trigger T8
CREATE OR REPLACE PROCEDURE sp_add_payment(
    p_transaction_id BIGINT, p_account_id BIGINT, p_payment_date DATE,
    p_amount NUMERIC, p_note TEXT DEFAULT NULL)
LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM transactions WHERE id = p_transaction_id) THEN
        RAISE EXCEPTION 'Transaksi % tidak ditemukan', p_transaction_id;
    END IF;
    INSERT INTO payments (transaction_id, account_id, payment_date, amount, note)
    VALUES (p_transaction_id, p_account_id, p_payment_date, p_amount, p_note);
END;
$$;

-- P3. Review pinjaman oleh petugas BANK.
--     p_action: START (-> UNDER_REVIEW), APPROVE, REJECT, DISBURSE
CREATE OR REPLACE PROCEDURE sp_review_loan(
    p_loan_id BIGINT, p_bank_user_id BIGINT, p_action VARCHAR,
    p_approved_amount NUMERIC DEFAULT NULL, p_note TEXT DEFAULT NULL)
LANGUAGE plpgsql AS $$
DECLARE v_status VARCHAR; v_new VARCHAR;
BEGIN
    SELECT status INTO v_status FROM loan_applications WHERE id = p_loan_id FOR UPDATE;
    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Pengajuan pinjaman % tidak ditemukan', p_loan_id;
    END IF;

    v_new := CASE
        WHEN p_action = 'START'    AND v_status = 'SUBMITTED'                     THEN 'UNDER_REVIEW'
        WHEN p_action = 'APPROVE'  AND v_status IN ('SUBMITTED', 'UNDER_REVIEW')  THEN 'APPROVED'
        WHEN p_action = 'REJECT'   AND v_status IN ('SUBMITTED', 'UNDER_REVIEW')  THEN 'REJECTED'
        WHEN p_action = 'DISBURSE' AND v_status = 'APPROVED'                      THEN 'DISBURSED'
    END;
    IF v_new IS NULL THEN
        RAISE EXCEPTION 'Aksi % tidak bisa dilakukan pada pinjaman berstatus %', p_action, v_status;
    END IF;

    UPDATE loan_applications
       SET status          = v_new,
           approved_amount = CASE WHEN v_new = 'APPROVED' THEN p_approved_amount ELSE approved_amount END,
           review_note     = COALESCE(p_note, review_note),
           reviewed_by     = p_bank_user_id,
           reviewed_at     = now()
     WHERE id = p_loan_id;
END;
$$;

-- P4. Cocokkan otomatis mutasi rekening usaha dengan pembayaran yang sudah dicatat
--     (tanggal, nominal dan arah sama; satu pembayaran hanya untuk satu mutasi)
CREATE OR REPLACE PROCEDURE sp_match_mutations(p_request_id BIGINT)
LANGUAGE plpgsql AS $$
DECLARE r RECORD; v_payment BIGINT;
BEGIN
    FOR r IN
        SELECT bm.*, mr.bank_account_id
          FROM bank_mutations bm JOIN mutation_requests mr ON mr.id = bm.mutation_request_id
         WHERE bm.mutation_request_id = p_request_id AND bm.payment_id IS NULL
         ORDER BY bm.mutation_date, bm.id
    LOOP
        SELECT p.id INTO v_payment
          FROM payments p
          JOIN transactions t ON t.id = p.transaction_id
          JOIN accounts a ON a.id = p.account_id
         WHERE a.bank_account_id = r.bank_account_id
           AND p.payment_date = r.mutation_date
           AND p.amount = r.amount
           AND (CASE WHEN fn_flow_sign(t.type) = 1 THEN 'CREDIT' ELSE 'DEBIT' END) = r.direction
           AND NOT EXISTS (SELECT 1 FROM bank_mutations x WHERE x.payment_id = p.id)
         ORDER BY p.id LIMIT 1;
        IF v_payment IS NOT NULL THEN
            UPDATE bank_mutations SET payment_id = v_payment WHERE id = r.id;
        END IF;
    END LOOP;
END;
$$;

-- P5. Petugas BANK mengirim mutasi (REQUESTED -> SENT), lalu dicocokkan otomatis
CREATE OR REPLACE PROCEDURE sp_send_mutations(p_request_id BIGINT, p_bank_user_id BIGINT)
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE mutation_requests
       SET status = 'SENT', responded_by = p_bank_user_id, responded_at = now()
     WHERE id = p_request_id AND status = 'REQUESTED';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Permintaan mutasi % tidak ditemukan atau sudah dijawab', p_request_id;
    END IF;
    CALL sp_match_mutations(p_request_id);
END;
$$;

-- =====================================================================
-- 4. VIEW LAPORAN
-- =====================================================================

-- V4. Ringkasan transaksi: total, terbayar, sisa, status pelunasan
CREATE OR REPLACE VIEW v_transaction_summary AS
SELECT t.id, t.business_id, t.type, t.transaction_date, t.due_date,
       c.name AS contact_name, cat.name AS category_name, t.note,
       fn_transaction_total(t.id)                          AS total,
       fn_transaction_paid(t.id)                           AS paid,
       fn_transaction_total(t.id) - fn_transaction_paid(t.id) AS remaining,
       CASE WHEN fn_transaction_paid(t.id) >= fn_transaction_total(t.id) THEN 'LUNAS'
            WHEN fn_transaction_paid(t.id) > 0                          THEN 'SEBAGIAN'
            ELSE 'BELUM LUNAS' END                          AS payment_status,
       CASE WHEN fn_transaction_paid(t.id) < fn_transaction_total(t.id)
                 AND t.due_date < CURRENT_DATE THEN TRUE ELSE FALSE END AS is_overdue
  FROM transactions t
  LEFT JOIN contacts c     ON c.id = t.contact_id
  LEFT JOIN categories cat ON cat.id = t.category_id;

-- V5. Saldo setiap akun kas/bank
CREATE OR REPLACE VIEW v_account_balance AS
SELECT a.id AS account_id, a.business_id, a.name, a.type,
       ba.account_number AS linked_account_number,
       fn_account_balance(a.id) AS balance
  FROM accounts a LEFT JOIN bank_accounts ba ON ba.id = a.bank_account_id
 WHERE a.is_active;

-- V6. Stok produk dan peringatan stok minimum
CREATE OR REPLACE VIEW v_product_stock AS
SELECT p.id AS product_id, p.business_id, p.name, p.type, p.sale_price, p.unit_cost, p.min_stock,
       CASE WHEN p.type = 'GOODS' THEN fn_product_stock(p.id) END AS stock,
       CASE WHEN p.type = 'GOODS' AND p.min_stock IS NOT NULL AND fn_product_stock(p.id) <= p.min_stock
            THEN TRUE ELSE FALSE END AS is_low_stock,
       p.is_active
  FROM products p;

-- V7. Estimasi laba dan arus kas per bulan (rumus PRD bagian 07)
CREATE OR REPLACE VIEW v_profit_monthly AS
WITH months AS (
    SELECT DISTINCT business_id, date_trunc('month', transaction_date)::date AS period_month FROM transactions
), sales AS (
    SELECT t.business_id, date_trunc('month', t.transaction_date)::date AS period_month,
           SUM(i.quantity * i.unit_price) AS revenue,
           SUM(i.quantity * COALESCE(i.unit_cost_snapshot, 0)) AS cogs
      FROM transactions t JOIN transaction_items i ON i.transaction_id = t.id
     WHERE t.type = 'SALE' GROUP BY 1, 2
), other AS (
    SELECT business_id, date_trunc('month', transaction_date)::date AS period_month,
           SUM(amount) FILTER (WHERE type = 'OTHER_INCOME') AS other_income,
           SUM(amount) FILTER (WHERE type = 'EXPENSE')      AS expense,
           SUM(amount) FILTER (WHERE type = 'OWNER_DRAW')   AS owner_draw
      FROM transactions GROUP BY 1, 2
), cash AS (
    SELECT t.business_id, date_trunc('month', p.payment_date)::date AS period_month,
           SUM(p.amount) FILTER (WHERE fn_flow_sign(t.type) = 1)  AS cash_in,
           SUM(p.amount) FILTER (WHERE fn_flow_sign(t.type) = -1) AS cash_out
      FROM payments p JOIN transactions t ON t.id = p.transaction_id GROUP BY 1, 2
)
SELECT m.business_id, m.period_month,
       COALESCE(s.revenue, 0)       AS revenue,
       COALESCE(s.cogs, 0)          AS cogs,
       COALESCE(o.other_income, 0)  AS other_income,
       COALESCE(o.expense, 0)       AS expense,
       COALESCE(s.revenue, 0) + COALESCE(o.other_income, 0)
         - COALESCE(s.cogs, 0) - COALESCE(o.expense, 0) AS estimated_profit,
       COALESCE(o.owner_draw, 0)    AS owner_draw,
       COALESCE(c.cash_in, 0)       AS cash_in,
       COALESCE(c.cash_out, 0)      AS cash_out
  FROM months m
  LEFT JOIN sales s USING (business_id, period_month)
  LEFT JOIN other o USING (business_id, period_month)
  LEFT JOIN cash  c USING (business_id, period_month);
