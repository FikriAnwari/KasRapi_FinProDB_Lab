-- =====================================================================
-- KasRapi v2 - Sistem Pencatatan Arus Keuangan UMKM
-- Perubahan dari v1:
--   * Role pengguna: USER (pemilik usaha) dan BANK (petugas bank)
--   * Tabel baru: banks, bank_accounts, mutation_requests,
--     bank_mutations, loan_applications (total 15 tabel)
--   * accounts bisa ditautkan ke rekening usaha (bank_accounts)
--   * transactions: jenis LOAN_IN / LOAN_REPAYMENT untuk pinjaman
--   * Trigger validasi role, view rekap bulanan, procedure mutasi
-- Integrasi bank bersifat SIMULASI: data mutasi diisi oleh user
-- ber-role BANK di dalam aplikasi, bukan lewat API bank sungguhan.
-- =====================================================================

-- 0. Tabel banks (daftar bank yang bekerja sama)
CREATE TABLE banks (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code VARCHAR(10) NOT NULL UNIQUE,
    name VARCHAR(255) NOT NULL
);

-- 1. Tabel users (role USER = pemilik usaha, BANK = petugas bank)
CREATE TABLE users (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(10) NOT NULL DEFAULT 'USER' CHECK (role IN ('USER', 'BANK')),
    bank_id BIGINT REFERENCES banks(id) ON DELETE RESTRICT,
    -- petugas BANK wajib terikat ke satu bank; USER tidak boleh
    CONSTRAINT chk_users_bank_role CHECK (
        (role = 'BANK' AND bank_id IS NOT NULL) OR
        (role = 'USER' AND bank_id IS NULL)
    )
);

-- 2. Tabel businesses (1 user maksimal 1 usaha)
CREATE TABLE businesses (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL
);

-- 3. Tabel bank_accounts (rekening bank milik user: 1 PERSONAL + 1 BUSINESS)
CREATE TABLE bank_accounts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bank_id BIGINT NOT NULL REFERENCES banks(id) ON DELETE RESTRICT,
    purpose VARCHAR(10) NOT NULL CHECK (purpose IN ('PERSONAL', 'BUSINESS')),
    account_number VARCHAR(30) NOT NULL,
    account_holder VARCHAR(255) NOT NULL,
    -- izin user agar aplikasi boleh meminta mutasi ke bank
    mutation_consent BOOLEAN NOT NULL DEFAULT FALSE,
    consent_at TIMESTAMPTZ,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    CONSTRAINT uq_bank_accounts_number UNIQUE (bank_id, account_number),
    CONSTRAINT chk_bank_accounts_consent CHECK (mutation_consent = FALSE OR consent_at IS NOT NULL)
);

-- 4. Tabel accounts (tempat uang usaha; akun BANK ditautkan ke rekening usaha)
CREATE TABLE accounts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    business_id BIGINT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    type VARCHAR(20) NOT NULL CHECK (type IN ('CASH', 'BANK')),
    bank_account_id BIGINT REFERENCES bank_accounts(id) ON DELETE RESTRICT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    -- hanya akun BANK yang boleh ditautkan ke rekening
    CONSTRAINT chk_accounts_bank_link CHECK (type = 'BANK' OR bank_account_id IS NULL)
);

-- 5. Tabel categories
CREATE TABLE categories (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    business_id BIGINT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    type VARCHAR(20) NOT NULL CHECK (type IN ('EXPENSE', 'OTHER_INCOME')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

-- 6. Tabel contacts
CREATE TABLE contacts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    business_id BIGINT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    type VARCHAR(20) NOT NULL CHECK (type IN ('CUSTOMER', 'SUPPLIER', 'BOTH')),
    phone VARCHAR(50),
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

-- 7. Tabel products
CREATE TABLE products (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    business_id BIGINT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    type VARCHAR(20) NOT NULL CHECK (type IN ('GOODS', 'SERVICE')),
    sale_price NUMERIC(15, 2) NOT NULL CHECK (sale_price >= 0),
    unit_cost NUMERIC(15, 2) NOT NULL CHECK (unit_cost >= 0),
    min_stock INT CHECK (min_stock IS NULL OR min_stock >= 0),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    -- min_stock hanya boleh diisi jika tipe produk GOODS
    CONSTRAINT chk_products_min_stock_goods CHECK (type = 'GOODS' OR min_stock IS NULL)
);

-- 8. Tabel loan_applications (pengajuan pinjaman usaha, divalidasi role BANK)
CREATE TABLE loan_applications (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    business_id BIGINT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    bank_id BIGINT NOT NULL REFERENCES banks(id) ON DELETE RESTRICT,
    disbursement_account_id BIGINT NOT NULL REFERENCES bank_accounts(id) ON DELETE RESTRICT,
    amount NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
    tenor_months INT NOT NULL CHECK (tenor_months BETWEEN 1 AND 60),
    purpose TEXT NOT NULL,
    status VARCHAR(15) NOT NULL DEFAULT 'SUBMITTED' CHECK (
        status IN ('SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'DISBURSED')
    ),
    approved_amount NUMERIC(15, 2) CHECK (approved_amount IS NULL OR approved_amount > 0),
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    reviewed_by BIGINT REFERENCES users(id) ON DELETE RESTRICT,
    reviewed_at TIMESTAMPTZ,
    review_note TEXT,
    -- status hasil review wajib punya petugas bank dan waktu review
    CONSTRAINT chk_loan_review_filled CHECK (
        status IN ('SUBMITTED') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
    ),
    -- disetujui/dicairkan wajib punya nominal disetujui <= nominal diajukan
    CONSTRAINT chk_loan_approved_amount CHECK (
        status NOT IN ('APPROVED', 'DISBURSED') OR
        (approved_amount IS NOT NULL AND approved_amount <= amount)
    ),
    -- penolakan wajib diberi alasan
    CONSTRAINT chk_loan_rejected_note CHECK (status <> 'REJECTED' OR review_note IS NOT NULL)
);

-- 9. Tabel transactions (+ jenis pinjaman LOAN_IN / LOAN_REPAYMENT)
CREATE TABLE transactions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    business_id BIGINT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    contact_id BIGINT REFERENCES contacts(id) ON DELETE RESTRICT,
    category_id BIGINT REFERENCES categories(id) ON DELETE RESTRICT,
    loan_application_id BIGINT REFERENCES loan_applications(id) ON DELETE RESTRICT,
    type VARCHAR(20) NOT NULL CHECK (
        type IN ('SALE', 'PURCHASE', 'EXPENSE', 'OTHER_INCOME', 'CAPITAL_IN', 'OWNER_DRAW',
                 'LOAN_IN', 'LOAN_REPAYMENT')
    ),
    transaction_date DATE NOT NULL,
    due_date DATE,
    amount NUMERIC(15, 2) CHECK (amount IS NULL OR amount >= 0),
    note TEXT,
    -- category_id wajib diisi untuk EXPENSE / OTHER_INCOME
    CONSTRAINT chk_transactions_category_required CHECK (
        type NOT IN ('EXPENSE', 'OTHER_INCOME') OR category_id IS NOT NULL
    ),
    -- transaksi pinjaman wajib merujuk pengajuan pinjaman
    CONSTRAINT chk_transactions_loan_required CHECK (
        (type IN ('LOAN_IN', 'LOAN_REPAYMENT')) = (loan_application_id IS NOT NULL)
    )
);

-- 10. Tabel transaction_items
CREATE TABLE transaction_items (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    transaction_id BIGINT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity INT NOT NULL CHECK (quantity > 0),
    unit_price NUMERIC(15, 2) NOT NULL CHECK (unit_price >= 0),
    unit_cost_snapshot NUMERIC(15, 2) CHECK (unit_cost_snapshot IS NULL OR unit_cost_snapshot >= 0)
);

-- 11. Tabel payments
CREATE TABLE payments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    transaction_id BIGINT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    payment_date DATE NOT NULL,
    amount NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
    note TEXT
);

-- 12. Tabel stock_adjustments
CREATE TABLE stock_adjustments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    adjustment_date DATE NOT NULL,
    quantity_delta INT NOT NULL CHECK (quantity_delta <> 0),
    reason TEXT NOT NULL
);

-- 13. Tabel mutation_requests (permintaan mutasi bulanan per rekening)
CREATE TABLE mutation_requests (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    bank_account_id BIGINT NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
    period_month DATE NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'SENT', 'REJECTED')),
    requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    responded_by BIGINT REFERENCES users(id) ON DELETE RESTRICT,
    responded_at TIMESTAMPTZ,
    note TEXT,
    -- satu rekening hanya satu permintaan per bulan
    CONSTRAINT uq_mutation_requests_period UNIQUE (bank_account_id, period_month),
    -- period_month selalu tanggal 1
    CONSTRAINT chk_mutation_requests_first_day CHECK (EXTRACT(DAY FROM period_month) = 1),
    -- SENT/REJECTED wajib punya petugas bank dan waktu respons
    CONSTRAINT chk_mutation_requests_response CHECK (
        (status = 'REQUESTED' AND responded_by IS NULL AND responded_at IS NULL) OR
        (status <> 'REQUESTED' AND responded_by IS NOT NULL AND responded_at IS NOT NULL)
    )
);

-- 14. Tabel bank_mutations (baris mutasi rekening dari bank)
CREATE TABLE bank_mutations (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    mutation_request_id BIGINT NOT NULL REFERENCES mutation_requests(id) ON DELETE CASCADE,
    mutation_date DATE NOT NULL,
    description TEXT NOT NULL,
    direction VARCHAR(6) NOT NULL CHECK (direction IN ('CREDIT', 'DEBIT')),
    amount NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
    balance_after NUMERIC(15, 2),
    -- dicocokkan ke pembayaran yang sudah dicatat di aplikasi (rekonsiliasi)
    payment_id BIGINT REFERENCES payments(id) ON DELETE SET NULL
);

-- =====================================================================
-- Index
-- =====================================================================
CREATE INDEX idx_users_bank_id ON users(bank_id);
CREATE INDEX idx_bank_accounts_user_id ON bank_accounts(user_id);
CREATE INDEX idx_bank_accounts_bank_id ON bank_accounts(bank_id);
-- 1 user hanya boleh punya 1 rekening aktif per tujuan (PERSONAL / BUSINESS)
CREATE UNIQUE INDEX uq_bank_accounts_user_purpose_active ON bank_accounts(user_id, purpose) WHERE is_active;
CREATE INDEX idx_accounts_business_id ON accounts(business_id);
CREATE INDEX idx_accounts_bank_account_id ON accounts(bank_account_id);
CREATE INDEX idx_categories_business_id ON categories(business_id);
CREATE INDEX idx_contacts_business_id ON contacts(business_id);
CREATE INDEX idx_products_business_id ON products(business_id);
CREATE INDEX idx_loan_applications_business_id ON loan_applications(business_id);
CREATE INDEX idx_loan_applications_bank_status ON loan_applications(bank_id, status);
CREATE INDEX idx_loan_applications_disbursement_account_id ON loan_applications(disbursement_account_id);
CREATE INDEX idx_loan_applications_reviewed_by ON loan_applications(reviewed_by);
CREATE INDEX idx_transactions_business_id ON transactions(business_id);
CREATE INDEX idx_transactions_contact_id ON transactions(contact_id);
CREATE INDEX idx_transactions_category_id ON transactions(category_id);
CREATE INDEX idx_transactions_loan_application_id ON transactions(loan_application_id);
CREATE INDEX idx_transaction_items_transaction_id ON transaction_items(transaction_id);
CREATE INDEX idx_transaction_items_product_id ON transaction_items(product_id);
CREATE INDEX idx_payments_transaction_id ON payments(transaction_id);
CREATE INDEX idx_payments_account_id ON payments(account_id);
CREATE INDEX idx_stock_adjustments_product_id ON stock_adjustments(product_id);
CREATE INDEX idx_mutation_requests_status ON mutation_requests(status);
CREATE INDEX idx_mutation_requests_responded_by ON mutation_requests(responded_by);
CREATE INDEX idx_bank_mutations_request_id ON bank_mutations(mutation_request_id);
-- satu pembayaran hanya boleh dicocokkan ke satu baris mutasi
CREATE UNIQUE INDEX uq_bank_mutations_payment_id ON bank_mutations(payment_id) WHERE payment_id IS NOT NULL;

-- =====================================================================
-- Trigger validasi role (aturan lintas tabel yang tidak bisa memakai CHECK)
-- =====================================================================

-- T1. Pemilik usaha harus ber-role USER
CREATE FUNCTION fn_check_business_owner() RETURNS TRIGGER AS $$
BEGIN
    IF (SELECT role FROM users WHERE id = NEW.owner_id) <> 'USER' THEN
        RAISE EXCEPTION 'Pemilik usaha harus ber-role USER';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_businesses_owner_role
BEFORE INSERT OR UPDATE OF owner_id ON businesses
FOR EACH ROW EXECUTE FUNCTION fn_check_business_owner();

-- T2. Rekening hanya untuk role USER
CREATE FUNCTION fn_check_bank_account_owner() RETURNS TRIGGER AS $$
BEGIN
    IF (SELECT role FROM users WHERE id = NEW.user_id) <> 'USER' THEN
        RAISE EXCEPTION 'Rekening hanya bisa didaftarkan oleh user ber-role USER';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_bank_accounts_owner_role
BEFORE INSERT OR UPDATE OF user_id ON bank_accounts
FOR EACH ROW EXECUTE FUNCTION fn_check_bank_account_owner();

-- T3. Akun BANK usaha hanya boleh ditautkan ke rekening BUSINESS milik pemilik usaha
CREATE FUNCTION fn_check_account_bank_link() RETURNS TRIGGER AS $$
BEGIN
    IF NEW.bank_account_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM bank_accounts ba
        JOIN businesses b ON b.owner_id = ba.user_id
        WHERE ba.id = NEW.bank_account_id
          AND ba.purpose = 'BUSINESS'
          AND b.id = NEW.business_id
    ) THEN
        RAISE EXCEPTION 'Akun BANK harus ditautkan ke rekening BUSINESS milik pemilik usaha';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_accounts_bank_link
BEFORE INSERT OR UPDATE OF bank_account_id, business_id ON accounts
FOR EACH ROW EXECUTE FUNCTION fn_check_account_bank_link();

-- T4. Pinjaman: rekening pencairan = rekening BUSINESS aktif milik pemilik usaha;
--     reviewer = user ber-role BANK dari bank yang dituju
CREATE FUNCTION fn_check_loan_application() RETURNS TRIGGER AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM bank_accounts ba
        JOIN businesses b ON b.owner_id = ba.user_id
        WHERE ba.id = NEW.disbursement_account_id
          AND ba.purpose = 'BUSINESS'
          AND ba.is_active
          AND b.id = NEW.business_id
    ) THEN
        RAISE EXCEPTION 'Rekening pencairan harus rekening BUSINESS aktif milik pemilik usaha';
    END IF;

    IF NEW.reviewed_by IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM users
        WHERE id = NEW.reviewed_by AND role = 'BANK' AND bank_id = NEW.bank_id
    ) THEN
        RAISE EXCEPTION 'Pinjaman hanya bisa divalidasi petugas BANK dari bank yang dituju';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_loan_applications_check
BEFORE INSERT OR UPDATE ON loan_applications
FOR EACH ROW EXECUTE FUNCTION fn_check_loan_application();

-- T5. Permintaan mutasi hanya untuk rekening yang sudah memberi izin,
--     dan hanya dijawab petugas BANK dari bank pemilik rekening
CREATE FUNCTION fn_check_mutation_request() RETURNS TRIGGER AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM bank_accounts
        WHERE id = NEW.bank_account_id AND mutation_consent
    ) THEN
        RAISE EXCEPTION 'Rekening belum memberi izin permintaan mutasi';
    END IF;

    IF NEW.responded_by IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM users u
        JOIN bank_accounts ba ON ba.bank_id = u.bank_id
        WHERE u.id = NEW.responded_by AND u.role = 'BANK' AND ba.id = NEW.bank_account_id
    ) THEN
        RAISE EXCEPTION 'Mutasi hanya bisa dikirim petugas BANK dari bank pemilik rekening';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_mutation_requests_check
BEFORE INSERT OR UPDATE ON mutation_requests
FOR EACH ROW EXECUTE FUNCTION fn_check_mutation_request();

-- =====================================================================
-- Procedure: permintaan mutasi otomatis
-- Dipanggil sistem setiap tanggal 1 untuk bulan sebelumnya, misalnya:
--   CALL sp_request_monthly_mutations(DATE '2026-11-01');
-- (penjadwalan bisa memakai pg_cron atau scheduler aplikasi)
-- =====================================================================
CREATE PROCEDURE sp_request_monthly_mutations(p_period DATE)
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO mutation_requests (bank_account_id, period_month)
    SELECT ba.id, date_trunc('month', p_period)::date
    FROM bank_accounts ba
    WHERE ba.is_active AND ba.mutation_consent
    ON CONFLICT (bank_account_id, period_month) DO NOTHING;
END;
$$;

-- =====================================================================
-- View rekap keuangan bulanan (tidak disimpan, dihitung dari mutasi & pembayaran)
-- =====================================================================

-- Arah kas setiap pembayaran di aplikasi, ditentukan dari jenis transaksi
CREATE VIEW v_payment_flow AS
SELECT
    p.id AS payment_id,
    t.business_id,
    p.account_id,
    a.bank_account_id,
    p.payment_date,
    p.amount,
    CASE WHEN t.type IN ('SALE', 'OTHER_INCOME', 'CAPITAL_IN', 'LOAN_IN')
         THEN 'IN' ELSE 'OUT' END AS flow
FROM payments p
JOIN transactions t ON t.id = p.transaction_id
JOIN accounts a ON a.id = p.account_id;

-- Rekap per user per bulan: mutasi rekening pribadi & usaha vs catatan aplikasi
CREATE VIEW v_monthly_recap AS
WITH mut AS (
    SELECT
        ba.user_id,
        mr.period_month,
        SUM(CASE WHEN ba.purpose = 'PERSONAL' AND bm.direction = 'CREDIT' THEN bm.amount ELSE 0 END) AS personal_in,
        SUM(CASE WHEN ba.purpose = 'PERSONAL' AND bm.direction = 'DEBIT'  THEN bm.amount ELSE 0 END) AS personal_out,
        SUM(CASE WHEN ba.purpose = 'BUSINESS' AND bm.direction = 'CREDIT' THEN bm.amount ELSE 0 END) AS business_bank_in,
        SUM(CASE WHEN ba.purpose = 'BUSINESS' AND bm.direction = 'DEBIT'  THEN bm.amount ELSE 0 END) AS business_bank_out,
        COUNT(*) FILTER (WHERE ba.purpose = 'BUSINESS' AND bm.payment_id IS NULL) AS unmatched_count,
        COALESCE(SUM(bm.amount) FILTER (WHERE ba.purpose = 'BUSINESS' AND bm.payment_id IS NULL), 0) AS unmatched_amount
    FROM bank_mutations bm
    JOIN mutation_requests mr ON mr.id = bm.mutation_request_id
    JOIN bank_accounts ba ON ba.id = mr.bank_account_id
    GROUP BY ba.user_id, mr.period_month
),
rec AS (
    SELECT
        b.owner_id AS user_id,
        date_trunc('month', f.payment_date)::date AS period_month,
        SUM(CASE WHEN f.flow = 'IN'  THEN f.amount ELSE 0 END) AS recorded_bank_in,
        SUM(CASE WHEN f.flow = 'OUT' THEN f.amount ELSE 0 END) AS recorded_bank_out
    FROM v_payment_flow f
    JOIN businesses b ON b.id = f.business_id
    WHERE f.bank_account_id IS NOT NULL
    GROUP BY b.owner_id, date_trunc('month', f.payment_date)::date
)
SELECT
    m.user_id,
    m.period_month,
    m.personal_in,
    m.personal_out,
    m.business_bank_in,
    m.business_bank_out,
    COALESCE(r.recorded_bank_in, 0)  AS recorded_bank_in,
    COALESCE(r.recorded_bank_out, 0) AS recorded_bank_out,
    m.unmatched_count,
    m.unmatched_amount
FROM mut m
LEFT JOIN rec r ON r.user_id = m.user_id AND r.period_month = m.period_month;

-- Daftar mutasi rekening usaha yang belum tercatat di aplikasi (potensi ketlisut)
CREATE VIEW v_unreconciled_mutations AS
SELECT
    ba.user_id,
    mr.period_month,
    bm.id AS mutation_id,
    bm.mutation_date,
    bm.description,
    bm.direction,
    bm.amount
FROM bank_mutations bm
JOIN mutation_requests mr ON mr.id = bm.mutation_request_id
JOIN bank_accounts ba ON ba.id = mr.bank_account_id
WHERE ba.purpose = 'BUSINESS' AND bm.payment_id IS NULL;
