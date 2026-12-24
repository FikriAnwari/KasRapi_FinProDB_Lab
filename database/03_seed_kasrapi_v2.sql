-- =====================================================================
-- KasRapi v2 - 03_seed_kasrapi_v2.sql : data demo
-- Jalankan SETELAH 01 dan 02, pada database yang masih kosong.
-- Semua akun demo memakai kata sandi: kasrapi123
-- Angka adalah data contoh, bukan data usaha nyata.
-- =====================================================================

-- ---------- Bank mitra ----------
INSERT INTO banks (code, name) VALUES
    ('BRI', 'Bank Rakyat Indonesia'),          -- id 1
    ('BCA', 'Bank Central Asia'),              -- id 2
    ('MANDIRI', 'Bank Mandiri');               -- id 3

-- ---------- Pengguna ----------
INSERT INTO users (name, email, password_hash, role, bank_id) VALUES
    ('Sari Wulandari', 'sari@kasrapi.id',     '$2b$10$b5tSNkRM3fxHE/OzB1KnuOmhm4BDeOiJ0AQl6Lmh.sZMNnTL3Y4Jq', 'USER', NULL), -- 1
    ('Budi Santoso',   'budi@kasrapi.id',     '$2b$10$b5tSNkRM3fxHE/OzB1KnuOmhm4BDeOiJ0AQl6Lmh.sZMNnTL3Y4Jq', 'USER', NULL), -- 2
    ('Rina Petugas BRI', 'rina.bri@kasrapi.id', '$2b$10$b5tSNkRM3fxHE/OzB1KnuOmhm4BDeOiJ0AQl6Lmh.sZMNnTL3Y4Jq', 'BANK', 1),  -- 3
    ('Dedi Petugas BCA', 'dedi.bca@kasrapi.id', '$2b$10$b5tSNkRM3fxHE/OzB1KnuOmhm4BDeOiJ0AQl6Lmh.sZMNnTL3Y4Jq', 'BANK', 2);  -- 4

-- ---------- Usaha ----------
INSERT INTO businesses (owner_id, name) VALUES
    (1, 'Warung Bu Sari'),      -- id 1
    (2, 'Bengkel Pak Budi');    -- id 2

-- ---------- Rekening bank (1 pribadi + 1 usaha) ----------
INSERT INTO bank_accounts (user_id, bank_id, purpose, account_number, account_holder, mutation_consent, consent_at) VALUES
    (1, 2, 'PERSONAL', '7310012345',         'Sari Wulandari', TRUE,  '2026-10-28 09:00+07'),  -- id 1
    (1, 1, 'BUSINESS', '002101000123305',    'Sari Wulandari', TRUE,  '2026-10-28 09:05+07'),  -- id 2
    (2, 1, 'BUSINESS', '002101000456307',    'Budi Santoso',   FALSE, NULL);                   -- id 3

-- ---------- Akun kas/bank usaha ----------
INSERT INTO accounts (business_id, name, type, bank_account_id) VALUES
    (1, 'Kas Laci',           'CASH', NULL),   -- id 1
    (1, 'Rekening Usaha BRI', 'BANK', 2),      -- id 2
    (2, 'Kas Bengkel',        'CASH', NULL);   -- id 3

-- ---------- Kategori, kontak, produk ----------
INSERT INTO categories (business_id, name, type) VALUES
    (1, 'Listrik & Air', 'EXPENSE'),            -- id 1
    (1, 'Iuran Pasar', 'EXPENSE'),              -- id 2
    (1, 'Biaya Admin Bank', 'EXPENSE'),         -- id 3
    (1, 'Jual Kardus Bekas', 'OTHER_INCOME'),   -- id 4
    (2, 'Sparepart Habis Pakai', 'EXPENSE');    -- id 5

INSERT INTO contacts (business_id, name, type, phone) VALUES
    (1, 'Pak Joko',          'CUSTOMER', '081234567801'),  -- id 1
    (1, 'CV Sumber Rejeki',  'SUPPLIER', '0341556677'),    -- id 2
    (1, 'Toko Makmur',       'BOTH',     '081234567803');  -- id 3

INSERT INTO products (business_id, name, type, sale_price, unit_cost, min_stock) VALUES
    (1, 'Beras 5 kg',        'GOODS',   75000, 65000, 5),     -- id 1
    (1, 'Minyak Goreng 1 L', 'GOODS',   18000, 15000, 10),    -- id 2
    (1, 'Gula Pasir 1 kg',   'GOODS',   17000, 14000, 5),     -- id 3
    (1, 'Telur 1 kg',        'GOODS',   30000, 26000, 3),     -- id 4
    (1, 'Jasa Antar',        'SERVICE',  5000,     0, NULL),  -- id 5
    (2, 'Ganti Oli',         'SERVICE', 50000, 35000, NULL);  -- id 6

-- =====================================================================
-- Transaksi November 2026 (Warung Bu Sari)
-- =====================================================================
-- T1: modal disetor ke rekening usaha BRI
INSERT INTO transactions (business_id, type, transaction_date, amount, note)
VALUES (1, 'CAPITAL_IN', '2026-11-02', 500000, 'Setoran modal ke rekening usaha');
CALL sp_add_payment(1, 2, '2026-11-02', 500000);

-- T2: modal tunai
INSERT INTO transactions (business_id, type, transaction_date, amount, note)
VALUES (1, 'CAPITAL_IN', '2026-11-02', 1000000, 'Modal tunai awal');
CALL sp_add_payment(2, 1, '2026-11-02', 1000000);

-- T3: kulakan Rp1.220.000, bayar Rp900.000, sisa utang jatuh tempo 30 Des
INSERT INTO transactions (business_id, contact_id, type, transaction_date, due_date, note)
VALUES (1, 2, 'PURCHASE', '2026-11-03', '2026-12-30', 'Kulakan awal');
INSERT INTO transaction_items (transaction_id, product_id, quantity, unit_price) VALUES
    (3, 1, 10, 65000), (3, 2, 20, 15000), (3, 3, 10, 14000), (3, 4, 5, 26000);
CALL sp_add_payment(3, 1, '2026-11-03', 900000);

-- T4: penjualan tunai Rp375.000
INSERT INTO transactions (business_id, type, transaction_date) VALUES (1, 'SALE', '2026-11-05');
INSERT INTO transaction_items (transaction_id, product_id, quantity, unit_price) VALUES
    (4, 1, 3, 75000), (4, 2, 5, 18000), (4, 4, 2, 30000);
CALL sp_add_payment(4, 1, '2026-11-05', 375000);

-- T5: Pak Joko beli kredit Rp201.000, bayar Rp100.000
INSERT INTO transactions (business_id, contact_id, type, transaction_date, due_date)
VALUES (1, 1, 'SALE', '2026-11-10', '2026-11-25');
INSERT INTO transaction_items (transaction_id, product_id, quantity, unit_price) VALUES
    (5, 1, 2, 75000), (5, 3, 3, 17000);
CALL sp_add_payment(5, 1, '2026-11-10', 100000);

-- T6: bayar listrik
INSERT INTO transactions (business_id, category_id, type, transaction_date, amount, note)
VALUES (1, 1, 'EXPENSE', '2026-11-12', 75000, 'Token listrik warung');
CALL sp_add_payment(6, 1, '2026-11-12', 75000);

-- T7: pengambilan pribadi pemilik
INSERT INTO transactions (business_id, type, transaction_date, amount, note)
VALUES (1, 'OWNER_DRAW', '2026-11-15', 300000, 'Ambil untuk kebutuhan rumah');
CALL sp_add_payment(7, 1, '2026-11-15', 300000);

-- cicilan Pak Joko Rp50.000 (sisa Rp51.000, lewat jatuh tempo)
CALL sp_add_payment(5, 1, '2026-11-20', 50000, 'Cicilan pertama');

-- T8: Toko Makmur beli 5 minyak, bayar transfer ke BRI
INSERT INTO transactions (business_id, contact_id, type, transaction_date) VALUES (1, 3, 'SALE', '2026-11-25');
INSERT INTO transaction_items (transaction_id, product_id, quantity, unit_price) VALUES (8, 2, 5, 18000);
CALL sp_add_payment(8, 2, '2026-11-25', 90000, 'Transfer');

-- =====================================================================
-- Mutasi November: dibuat otomatis "tanggal 1", diisi dan dikirim bank
-- =====================================================================
CALL sp_request_monthly_mutations(DATE '2026-11-01');   -- request id 1 (pribadi BCA), id 2 (usaha BRI)

-- Rekening pribadi (BCA) - diisi Dedi, petugas BCA
INSERT INTO bank_mutations (mutation_request_id, mutation_date, description, direction, amount, balance_after) VALUES
    (1, '2026-11-01', 'Transfer masuk keluarga',  'CREDIT', 2000000, 2350000),
    (1, '2026-11-15', 'Belanja bulanan',          'DEBIT',   450000, 1900000),
    (1, '2026-11-20', 'Token listrik rumah',      'DEBIT',   150000, 1750000);
CALL sp_send_mutations(1, 4);

-- Rekening usaha (BRI) - diisi Rina, petugas BRI
INSERT INTO bank_mutations (mutation_request_id, mutation_date, description, direction, amount, balance_after) VALUES
    (2, '2026-11-02', 'Setoran tunai',                 'CREDIT', 500000, 500000),
    (2, '2026-11-25', 'Transfer dari Toko Makmur',     'CREDIT',  90000, 590000),
    (2, '2026-11-27', 'Transfer dari Pak Joko',        'CREDIT',  75000, 665000),
    (2, '2026-11-30', 'Biaya administrasi bulanan',    'DEBIT',     6500, 658500);
CALL sp_send_mutations(2, 3);   -- dua mutasi pertama otomatis cocok, dua terakhir "ketlisut"
-- waktu permintaan/respons disesuaikan dengan alur demo (procedure memakai now())
UPDATE mutation_requests SET requested_at = '2026-12-01 00:05+07' WHERE period_month = '2026-11-01';
UPDATE mutation_requests SET responded_at = '2026-12-02 10:00+07' WHERE id = 1;
UPDATE mutation_requests SET responded_at = '2026-12-02 11:30+07' WHERE id = 2;

-- =====================================================================
-- Pinjaman usaha
-- =====================================================================
INSERT INTO loan_applications (business_id, bank_id, disbursement_account_id, amount, tenor_months, purpose, submitted_at)
VALUES (1, 1, 2, 10000000, 12, 'Tambah stok sembako dan beli etalase baru', '2026-12-02 10:00+07');   -- id 1
CALL sp_review_loan(1, 3, 'START');
CALL sp_review_loan(1, 3, 'APPROVE', 7500000, 'Disetujui sebagian, menyesuaikan omzet 3 bulan terakhir');
CALL sp_review_loan(1, 3, 'DISBURSE');
UPDATE loan_applications SET reviewed_at = '2026-12-09 14:00+07' WHERE id = 1;   -- waktu sesuai alur demo

INSERT INTO loan_applications (business_id, bank_id, disbursement_account_id, amount, tenor_months, purpose, submitted_at)
VALUES (2, 1, 3, 5000000, 6, 'Beli kompresor dan alat bengkel', '2026-12-20 14:30+07');                 -- id 2 (menunggu)

INSERT INTO loan_applications (business_id, bank_id, disbursement_account_id, amount, tenor_months, purpose, submitted_at)
VALUES (1, 1, 2, 3000000, 6, 'Renovasi atap warung', '2026-12-22 09:15+07');                            -- id 3 (menunggu)

-- =====================================================================
-- Transaksi Desember 2026 (Warung Bu Sari)
-- =====================================================================
-- T9: penjualan tunai
INSERT INTO transactions (business_id, type, transaction_date) VALUES (1, 'SALE', '2026-12-01');
INSERT INTO transaction_items (transaction_id, product_id, quantity, unit_price) VALUES (9, 1, 2, 75000), (9, 4, 1, 30000);
CALL sp_add_payment(9, 1, '2026-12-01', 180000);

-- T10: iuran pasar dari rekening usaha
INSERT INTO transactions (business_id, category_id, type, transaction_date, amount, note)
VALUES (1, 2, 'EXPENSE', '2026-12-05', 50000, 'Iuran kebersihan pasar Desember');
CALL sp_add_payment(10, 2, '2026-12-05', 50000);

-- T11: pencairan pinjaman BRI Rp7.500.000
INSERT INTO transactions (business_id, loan_application_id, type, transaction_date, amount, note)
VALUES (1, 1, 'LOAN_IN', '2026-12-10', 7500000, 'Pencairan pinjaman BRI');
CALL sp_add_payment(11, 2, '2026-12-10', 7500000);

-- T12: kulakan beras, lunas dari rekening usaha
INSERT INTO transactions (business_id, contact_id, type, transaction_date) VALUES (1, 2, 'PURCHASE', '2026-12-12');
INSERT INTO transaction_items (transaction_id, product_id, quantity, unit_price) VALUES (12, 1, 10, 65000);
CALL sp_add_payment(12, 2, '2026-12-12', 650000);

-- T13: penjualan tunai + jasa antar
INSERT INTO transactions (business_id, type, transaction_date) VALUES (1, 'SALE', '2026-12-15');
INSERT INTO transaction_items (transaction_id, product_id, quantity, unit_price) VALUES
    (13, 1, 4, 75000), (13, 2, 6, 18000), (13, 3, 2, 17000), (13, 5, 1, 5000);
CALL sp_add_payment(13, 1, '2026-12-15', 447000);

-- T14: pengambilan pribadi
INSERT INTO transactions (business_id, type, transaction_date, amount, note)
VALUES (1, 'OWNER_DRAW', '2026-12-18', 250000, 'Ambil untuk kebutuhan rumah');
CALL sp_add_payment(14, 1, '2026-12-18', 250000);

-- T15: cicilan pinjaman pertama
INSERT INTO transactions (business_id, loan_application_id, type, transaction_date, amount, note)
VALUES (1, 1, 'LOAN_REPAYMENT', '2026-12-20', 700000, 'Cicilan pinjaman ke-1');
CALL sp_add_payment(15, 2, '2026-12-20', 700000);

-- T16: jual kardus bekas
INSERT INTO transactions (business_id, category_id, type, transaction_date, amount, note)
VALUES (1, 4, 'OTHER_INCOME', '2026-12-22', 20000, 'Kardus bekas kulakan');
CALL sp_add_payment(16, 1, '2026-12-22', 20000);

-- Koreksi stok: telur pecah
INSERT INTO stock_adjustments (product_id, adjustment_date, quantity_delta, reason)
VALUES (4, '2026-12-22', -1, 'Telur pecah saat bongkar muat');

-- Bengkel Pak Budi (usaha kedua, untuk menunjukkan data antar-usaha terpisah)
INSERT INTO transactions (business_id, type, transaction_date, amount, note)
VALUES (2, 'CAPITAL_IN', '2026-12-01', 2000000, 'Modal awal bengkel');                 -- T17
CALL sp_add_payment(17, 3, '2026-12-01', 2000000);
INSERT INTO transactions (business_id, type, transaction_date) VALUES (2, 'SALE', '2026-12-03');   -- T18
INSERT INTO transaction_items (transaction_id, product_id, quantity, unit_price) VALUES (18, 6, 3, 50000);
CALL sp_add_payment(18, 3, '2026-12-03', 150000);
