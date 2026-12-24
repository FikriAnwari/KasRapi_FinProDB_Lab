# KasRapi – Sistem Pencatatan Arus Keuangan UMKM

Final Project LAB Database Technology (COMP6852004) – BINUS @Malang, Kelompok 7 kelas BB20.

| No | NIM | Nama |
|----|------------|------------------------|
| 1 | 2902622056 | Muhammad Fikri Anwari |
| 2 | 2902691551 | Andhika Nur Iman |
| 3 | 2902638104 | Ananda Weilung Kustiono |

KasRapi membantu pemilik UMKM mencatat penjualan, pembelian, biaya, utang dan piutang, sekaligus memisahkan uang pribadi dari uang usaha. Pemilik mendaftarkan 1 rekening pribadi dan 1 rekening usaha. Setiap bulan aplikasi meminta mutasi kedua rekening ke bank, lalu mencocokkan mutasi rekening usaha dengan catatan di aplikasi, sehingga transaksi yang terlewat (ketlisut) langsung terlihat. Pemilik juga bisa mengajukan pinjaman usaha yang divalidasi petugas bank di aplikasi yang sama.

> Integrasi bank disimulasikan: petugas ber-role BANK login ke aplikasi ini untuk mengisi mutasi dan memvalidasi pinjaman. Tidak ada koneksi ke API bank sungguhan.

## Website Demo

Untuk Demo web bisa diakses melalui [kas-rapi.up.railway.app](https:://kas-rapi.up.railway.app)

## Teknologi

- Database: PostgreSQL (versi 14 ke atas)
- Backend: Node.js + Express + `pg`
- Frontend: HTML, CSS, JavaScript biasa (tanpa framework)

## Isi repository

```
database/
  01_schema_kasrapi_v2.sql   15 tabel, index, 5 trigger validasi role, view rekap, procedure mutasi
  02_logic_kasrapi_v2.sql    function, 6 trigger validasi tambahan, 4 procedure, 4 view laporan
  03_seed_kasrapi_v2.sql     data demo (2 usaha, 2 petugas bank, transaksi Nov-Des 2026)
  04_crud_kasrapi_v2.sql     contoh query CRUD (dibungkus BEGIN ... ROLLBACK)
public/                      halaman web (index.html, app.js, style.css)
server.js                    server web + API
docs/ERD KasRapi v2.png      ERD (Crow's Foot)
```

## Cara menjalankan

### 1. Install yang dibutuhkan

1. **PostgreSQL** – unduh dari https://www.postgresql.org/download/ . Ingat password user `postgres` yang kamu buat saat instalasi.
2. **Node.js versi LTS** – unduh dari https://nodejs.org/ .

### 2. Buat database dan isi datanya

**Cara A – pgAdmin (paling mudah di Windows)**

1. Buka pgAdmin, klik kanan **Databases → Create → Database**, beri nama `kasrapi_v2`, lalu Save.
2. Klik database `kasrapi_v2`, buka **Tools → Query Tool**.
3. Buka dan jalankan (tombol ▶ / F5) file berikut **satu per satu, berurutan**:
   1. `database/01_schema_kasrapi_v2.sql`
   2. `database/02_logic_kasrapi_v2.sql`
   3. `database/03_seed_kasrapi_v2.sql`
4. (Opsional) jalankan `database/04_crud_kasrapi_v2.sql` untuk melihat contoh CRUD. File ini tidak mengubah data.

**Cara B – terminal (psql)**

```bash
psql -U postgres -c "CREATE DATABASE kasrapi_v2"
psql -U postgres -d kasrapi_v2 -f database/01_schema_kasrapi_v2.sql
psql -U postgres -d kasrapi_v2 -f database/02_logic_kasrapi_v2.sql
psql -U postgres -d kasrapi_v2 -f database/03_seed_kasrapi_v2.sql
```

> Mau mengulang dari awal? Hapus database `kasrapi_v2`, buat lagi, lalu jalankan ketiga file di atas.

### 3. Atur koneksi database

Salin file `.env.example` menjadi `.env`, lalu isi `PGPASSWORD` dengan password PostgreSQL kamu.

```bash
# Windows (Command Prompt)
copy .env.example .env
# macOS / Linux
cp .env.example .env
```

### 4. Jalankan web

Buka terminal di folder proyek ini, lalu:

```bash
npm install
npm start
```

Buka **http://localhost:3000** di browser.

## Akun demo

Semua akun memakai kata sandi **`kasrapi123`**.

| Peran | Email | Yang bisa dicoba |
|-------|-------|------------------|
| Pemilik usaha (USER) | `sari@kasrapi.id` | Dashboard, transaksi, utang/piutang, produk & stok, laporan, rekening, rekap bulanan, pengajuan pinjaman, pengaturan |
| Pemilik usaha (USER) | `budi@kasrapi.id` | Usaha kedua, untuk menunjukkan data antar-usaha terpisah |
| Petugas bank BRI (BANK) | `rina.bri@kasrapi.id` | Validasi pinjaman ke BRI, isi dan kirim mutasi rekening BRI |
| Petugas bank BCA (BANK) | `dedi.bca@kasrapi.id` | Isi dan kirim mutasi rekening BCA |

## Alur demo (untuk video)

1. Masuk sebagai **Sari** → Dashboard menampilkan saldo, kas masuk/keluar, estimasi laba, tagihan dan stok menipis.
2. **Transaksi → + Tambah transaksi**: catat penjualan (Create), buka detailnya (Read), ubah catatan/jatuh tempo (Update), hapus transaksi yang belum dibayar (Delete).
3. **Produk & Stok**: tambah, ubah, hapus produk. Produk yang sudah dipakai otomatis dinonaktifkan, bukan dihapus.
4. **Utang & Piutang**: catat cicilan piutang Pak Joko. Coba bayar melebihi sisa → ditolak database.
5. **Rekap Bulanan (November 2026)**: ada 2 mutasi rekening usaha yang belum tercatat. Klik **Catat jadi transaksi**.
6. **Pinjaman Usaha**: ajukan pinjaman baru.
7. Keluar, masuk sebagai **Rina (BRI)** → **Validasi Pinjaman**: setujui atau tolak (penolakan wajib alasan), lalu tandai dicairkan.
8. **Permintaan Mutasi**: isi baris mutasi lalu kirim. Mutasi otomatis dicocokkan dengan pembayaran yang sudah dicatat.

## Aturan yang dijaga database

- Role: pemilik usaha dan pemilik rekening harus USER; reviewer pinjaman dan pengirim mutasi harus BANK dari bank yang bersangkutan.
- 1 user maksimal 1 usaha, 1 rekening aktif PERSONAL dan 1 rekening aktif BUSINESS.
- Stok tidak boleh negatif; pembayaran tidak boleh melebihi tagihan atau mendahului tanggal transaksi; saldo akun tidak boleh minus.
- Pinjaman: tenor 1–60 bulan, nominal disetujui ≤ nominal diajukan, penolakan wajib alasan, pencairan dicatat hanya setelah status DISBURSED.
- Mutasi: satu permintaan per rekening per bulan, hanya untuk rekening yang memberi izin; satu pembayaran hanya dicocokkan ke satu baris mutasi.

## Batasan

- Integrasi bank disimulasikan; bunga, jadwal angsuran dan skor kredit belum dihitung.
- Sesi login disimpan di memori server, jadi semua pengguna perlu masuk lagi setiap kali server dijalankan ulang.
- Estimasi laba memakai biaya acuan produk, bukan laporan akuntansi resmi.
