-- =====================================================================
-- KasRapi v2 - 04_crud_kasrapi_v2.sql : contoh query CRUD
-- Jalankan setelah 01, 02 dan 03. Dibungkus BEGIN ... ROLLBACK supaya bisa
-- dijalankan berkali-kali tanpa mengubah data demo. Ganti ROLLBACK dengan
-- COMMIT jika perubahan ingin disimpan.
-- =====================================================================
BEGIN;

-- ---------------------------------------------------------------- products
-- CREATE
INSERT INTO products (business_id, name, type, sale_price, unit_cost, min_stock)
VALUES (1, 'Kopi Sachet', 'GOODS', 2000, 1500, 20);
-- READ (lewat view stok)
SELECT product_id, name, type, sale_price, unit_cost, stock, is_low_stock
  FROM v_product_stock WHERE business_id = 1 ORDER BY name;
-- UPDATE
UPDATE products SET sale_price = 2500 WHERE business_id = 1 AND name = 'Kopi Sachet';
-- DELETE (belum pernah dipakai -> boleh dihapus permanen)
DELETE FROM products WHERE business_id = 1 AND name = 'Kopi Sachet';
-- DELETE versi aman (sudah dipakai di transaksi -> nonaktifkan)
UPDATE products SET is_active = FALSE WHERE id = 5;

-- ---------------------------------------------------------------- contacts
INSERT INTO contacts (business_id, name, type, phone) VALUES (1, 'Bu Rina', 'CUSTOMER', '081298765432');
SELECT id, name, type, phone, is_active FROM contacts WHERE business_id = 1 ORDER BY id;
UPDATE contacts SET phone = '081200001111' WHERE business_id = 1 AND name = 'Bu Rina';
DELETE FROM contacts WHERE business_id = 1 AND name = 'Bu Rina';

-- ---------------------------------------------------------------- categories
INSERT INTO categories (business_id, name, type) VALUES (1, 'Transport', 'EXPENSE');
SELECT id, name, type FROM categories WHERE business_id = 1 ORDER BY id;
UPDATE categories SET name = 'Bensin & Transport' WHERE business_id = 1 AND name = 'Transport';
DELETE FROM categories WHERE business_id = 1 AND name = 'Bensin & Transport';

-- ---------------------------------------------------------------- accounts
INSERT INTO accounts (business_id, name, type) VALUES (1, 'Kas Cadangan', 'CASH');
SELECT * FROM v_account_balance WHERE business_id = 1;
UPDATE accounts SET name = 'Kas Kecil' WHERE business_id = 1 AND name = 'Kas Cadangan';
DELETE FROM accounts WHERE business_id = 1 AND name = 'Kas Kecil';

-- ---------------------------------------------------------------- transactions
-- CREATE: penjualan kredit 2 beras ke Toko Makmur, bayar Rp50.000
INSERT INTO transactions (business_id, contact_id, type, transaction_date, due_date, note)
VALUES (1, 3, 'SALE', '2026-12-23', '2026-12-31', 'Contoh CRUD');
INSERT INTO transaction_items (transaction_id, product_id, quantity, unit_price)
SELECT id, 1, 2, 75000 FROM transactions WHERE note = 'Contoh CRUD';
DO $$ DECLARE v BIGINT; BEGIN
    SELECT id INTO v FROM transactions WHERE note = 'Contoh CRUD';
    CALL sp_add_payment(v, 1, DATE '2026-12-23', 50000);
END $$;
-- READ
SELECT id, type, transaction_date, contact_name, total, paid, remaining, payment_status
  FROM v_transaction_summary WHERE business_id = 1 ORDER BY transaction_date DESC, id DESC;
-- UPDATE: ubah jatuh tempo dan catatan
UPDATE transactions SET due_date = '2027-01-05', note = 'Contoh CRUD (jatuh tempo diundur)'
 WHERE note = 'Contoh CRUD';
-- DELETE: hapus pembayaran dulu, lalu transaksinya (item ikut terhapus / CASCADE)
DELETE FROM payments WHERE transaction_id = (SELECT id FROM transactions WHERE note LIKE 'Contoh CRUD%');
DELETE FROM transactions WHERE note LIKE 'Contoh CRUD%';

-- ---------------------------------------------------------------- bank_accounts
INSERT INTO bank_accounts (user_id, bank_id, purpose, account_number, account_holder)
VALUES (2, 3, 'PERSONAL', '1400099988877', 'Budi Santoso');
SELECT ba.id, u.name, b.code, ba.purpose, ba.account_number, ba.mutation_consent
  FROM bank_accounts ba JOIN users u ON u.id = ba.user_id JOIN banks b ON b.id = ba.bank_id ORDER BY ba.id;
UPDATE bank_accounts SET mutation_consent = TRUE, consent_at = now() WHERE account_number = '1400099988877';
DELETE FROM bank_accounts WHERE account_number = '1400099988877';

-- ---------------------------------------------------------------- loan_applications
INSERT INTO loan_applications (business_id, bank_id, disbursement_account_id, amount, tenor_months, purpose)
VALUES (1, 1, 2, 1000000, 3, 'Contoh CRUD pinjaman');
SELECT id, status, amount, tenor_months, approved_amount FROM loan_applications ORDER BY id;
DO $$ DECLARE v BIGINT; BEGIN
    SELECT id INTO v FROM loan_applications WHERE purpose = 'Contoh CRUD pinjaman';
    CALL sp_review_loan(v, 3, 'REJECT', NULL, 'Contoh penolakan: dokumen belum lengkap');
END $$;
DELETE FROM loan_applications WHERE purpose = 'Contoh CRUD pinjaman';

-- ---------------------------------------------------------------- mutasi
-- sistem membuat permintaan mutasi Desember, bank mengisi lalu mengirim
CALL sp_request_monthly_mutations(DATE '2026-12-01');
INSERT INTO bank_mutations (mutation_request_id, mutation_date, description, direction, amount)
SELECT mr.id, '2026-12-10', 'Pencairan kredit usaha', 'CREDIT', 7500000
  FROM mutation_requests mr WHERE mr.bank_account_id = 2 AND mr.period_month = '2026-12-01';
DO $$ DECLARE v BIGINT; BEGIN
    SELECT id INTO v FROM mutation_requests WHERE bank_account_id = 2 AND period_month = '2026-12-01';
    CALL sp_send_mutations(v, 3);
END $$;
SELECT * FROM v_monthly_recap ORDER BY period_month;

-- ---------------------------------------------------------------- contoh yang DITOLAK
-- (jalankan satu per satu untuk melihat pesan errornya)
-- INSERT INTO transaction_items (transaction_id, product_id, quantity, unit_price) VALUES (4, 1, 999, 75000);
--   -> Stok "Beras 5 kg" tidak cukup
-- CALL sp_add_payment(5, 1, '2026-12-23', 999999);
--   -> Pembayaran melebihi tagihan
-- CALL sp_review_loan(2, 4, 'APPROVE', 5000000);
--   -> Pinjaman hanya bisa divalidasi petugas BANK dari bank yang dituju (petugas BCA, pinjaman ke BRI)

ROLLBACK;   -- ganti COMMIT untuk menyimpan
