# Database Schema — InsightStream

Dokumentasi skema SQLite yang dipakai backend. Sumber kebenaran kode ada di
[`src/infrastructure/db/schema.ts`](./src/infrastructure/db/schema.ts) (`DB_SCHEMA`) —
konstanta yang sama men-derive **whitelist guardrail SQL** (`ALLOWED_TABLES` /
`ALLOWED_COLUMNS`) dan **deskripsi skema yang dikirim ke AI service**
(`StaticSchemaProvider`), sehingga dokumentasi, validasi, dan konteks LLM tidak
bisa drift satu sama lain.

- DDL: [`src/infrastructure/db/migrate.ts`](./src/infrastructure/db/migrate.ts)
- Seed data deterministik: [`src/infrastructure/db/seed.ts`](./src/infrastructure/db/seed.ts)

---

## Entity Relationship Diagram

```mermaid
erDiagram
    audiences ||--o{ products : "target_audience_id"
    audiences ||--o{ campaigns : "audience_id"
    products  ||--o{ campaigns : "product_id"
    campaigns ||--o{ performance_metrics : "campaign_id"

    audiences {
        INTEGER id PK "AUTOINCREMENT"
        TEXT    name "mis. 'Gen Z', 'Millennials'"
        TEXT    age_range "mis. '18-24'"
        TEXT    description
    }

    products {
        INTEGER id PK "AUTOINCREMENT"
        TEXT    name
        TEXT    category "skincare | makeup | haircare"
        TEXT    brand "mis. Wardah, Emina, GlowLab"
        INTEGER price "Rupiah, mis. 85000 = Rp85.000"
        INTEGER target_audience_id FK "→ audiences.id"
        INTEGER stock
        TEXT    description
    }

    campaigns {
        INTEGER id PK "AUTOINCREMENT"
        TEXT    name
        INTEGER product_id FK "→ products.id"
        INTEGER audience_id FK "→ audiences.id"
        TEXT    channel "Instagram | TikTok | Google Ads | Email"
        INTEGER budget "Rupiah"
        TEXT    start_date "YYYY-MM-DD"
        TEXT    end_date "YYYY-MM-DD"
        TEXT    status "active | completed | planned"
    }

    performance_metrics {
        INTEGER id PK "AUTOINCREMENT"
        INTEGER campaign_id FK "→ campaigns.id"
        TEXT    date "YYYY-MM-DD"
        INTEGER impressions
        INTEGER clicks
        INTEGER conversions
        INTEGER spend "Rupiah"
    }
```

---

## Tabel: `audiences`

Segmen audiens / target pasar. Tabel "induk" — dirujuk oleh `products` dan `campaigns`.

| Kolom | Tipe | Constraint | Keterangan |
|---|---|---|---|
| `id` | INTEGER | PK, AUTOINCREMENT | |
| `name` | TEXT | NOT NULL | Nama segmen, mis. `'Gen Z'`, `'Millennials'` |
| `age_range` | TEXT | NOT NULL | Rentang usia sebagai teks, mis. `'18-24'` |
| `description` | TEXT | NOT NULL | Deskripsi karakter segmen (Bahasa Indonesia) |

**Seed: 6 baris** (id mengikuti urutan insert):

| id | name | age_range |
|---|---|---|
| 1 | Gen Z | 18-24 |
| 2 | Millennials | 25-40 |
| 3 | Working Professionals | 25-45 |
| 4 | Mothers/Parents | 28-45 |
| 5 | Mature Skin | 40-60 |
| 6 | Teens | 13-17 |

---

## Tabel: `products`

Katalog produk kecantikan (fiktif).

| Kolom | Tipe | Constraint | Keterangan |
|---|---|---|---|
| `id` | INTEGER | PK, AUTOINCREMENT | |
| `name` | TEXT | NOT NULL | Nama produk, mis. `'Hydra Glow Serum'` |
| `category` | TEXT | NOT NULL | Salah satu dari: `'skincare'`, `'makeup'`, `'haircare'` |
| `brand` | TEXT | NOT NULL | Salah satu dari: `'GlowLab'`, `'Wardah'`, `'PureDerma'`, `'Emina'`, `'Skintific'` |
| `price` | INTEGER | NOT NULL | Harga dalam Rupiah utuh — `85000` berarti Rp85.000 (tanpa desimal) |
| `target_audience_id` | INTEGER | FK → `audiences.id` | Segmen utama yang disasar produk |
| `stock` | INTEGER | NOT NULL | Jumlah stok |
| `description` | TEXT | NOT NULL | Deskripsi singkat (Bahasa Indonesia) |

**Seed: 15 baris.** Harga sengaja tersebar **Rp35.000 – Rp185.000** agar filter
seperti *"produk di bawah 100k"* menghasilkan subset yang bermakna (bukan semua/
tidak ada). Distribusi kategori: 8 skincare, 4 makeup, 3 haircare.

---

## Tabel: `campaigns`

Kampanye marketing per produk per channel.

| Kolom | Tipe | Constraint | Keterangan |
|---|---|---|---|
| `id` | INTEGER | PK, AUTOINCREMENT | |
| `name` | TEXT | NOT NULL | Pola: `'<nama produk> - <channel> Campaign'` |
| `product_id` | INTEGER | FK → `products.id` | Produk yang dikampanyekan |
| `audience_id` | INTEGER | FK → `audiences.id` | Audiens sasaran kampanye (bisa berbeda dari target audiens produknya) |
| `channel` | TEXT | NOT NULL | Salah satu dari: `'Instagram'`, `'TikTok'`, `'Google Ads'`, `'Email'` |
| `budget` | INTEGER | NOT NULL | Anggaran dalam Rupiah |
| `start_date` | TEXT | NOT NULL | Format `YYYY-MM-DD` (TEXT — konvensi tanggal SQLite) |
| `end_date` | TEXT | NOT NULL | Selalu 30 hari setelah `start_date` (di seed) |
| `status` | TEXT | NOT NULL | Salah satu dari: `'active'`, `'completed'`, `'planned'` |

**Seed: 60 baris** — digenerate deterministik: 15 produk × 4 channel.
- `budget` menaik linier: `1.000.000 + (seq × 750.000)` → rentang **Rp1jt – Rp45,25jt**
  (membuat pertanyaan ranking "top N by budget" punya jawaban tegas, tanpa seri).
- `status` bergilir `active`/`completed`/`planned` (20 baris masing-masing).
- `start_date` tersebar ±6 bulan terakhir dari tanggal referensi tetap (2025-12-01).
- Kampanye ke-4 tiap produk memakai audiens berbeda dari target produk — agar JOIN
  produk↔audiens↔kampanye tidak trivial.

---

## Tabel: `performance_metrics`

Snapshot performa per kampanye (1–2 baris per kampanye).

| Kolom | Tipe | Constraint | Keterangan |
|---|---|---|---|
| `id` | INTEGER | PK, AUTOINCREMENT | |
| `campaign_id` | INTEGER | FK → `campaigns.id` | |
| `date` | TEXT | NOT NULL | Tanggal snapshot, `YYYY-MM-DD` |
| `impressions` | INTEGER | NOT NULL | Jumlah tayangan |
| `clicks` | INTEGER | NOT NULL | Jumlah klik |
| `conversions` | INTEGER | NOT NULL | Jumlah konversi |
| `spend` | INTEGER | NOT NULL | Realisasi belanja dalam Rupiah, selalu ≤ `budget` kampanyenya |

**Seed: 70 baris** — 60 kampanye × 1 baris, plus baris kedua untuk 10 kampanye pertama
(supaya agregasi `SUM(...) GROUP BY campaign_id` benar-benar mengagregasi sesuatu).
Angka dibuat **funnel-realistis** dari formula deterministik:

```
impressions = 10.000 + ((campaignId × 137) mod 90.000)      → 10rb – 100rb
clicks      = impressions × CTR        (CTR 2%–6%)
conversions = clicks × conversion rate (5%–9%)
spend       = budget × 30%–75%          (tidak pernah melebihi budget)
```

Sehingga selalu berlaku `impressions > clicks > conversions` — jawaban LLM atas
pertanyaan performa terlihat masuk akal.

---

## Konvensi & Catatan Desain

| Keputusan | Alasan |
|---|---|
| **Harga/uang sebagai INTEGER Rupiah utuh** (bukan REAL/desimal) | Rupiah praktis tidak memakai sen; integer bebas masalah presisi floating-point dan langsung cocok dengan glosarium prompt ("100k" → `100000`) |
| **Tanggal sebagai TEXT `YYYY-MM-DD`** | Konvensi SQLite (tidak ada tipe DATE native); format ISO tetap terurut benar secara leksikografis untuk `ORDER BY`/perbandingan |
| **Nilai enum (category/channel/status) sebagai TEXT tanpa CHECK constraint** | Data hanya masuk lewat seed deterministik (tidak ada jalur tulis lain — koneksi runtime read-only); daftar nilai sah didokumentasikan di `DB_SCHEMA.description` yang juga dibaca LLM |
| **Tanpa index tambahan** | Dataset ≤ 70 baris per tabel + `LIMIT 100` dipaksa guardrail — full scan tercepat pun < 1ms; index = kompleksitas tanpa manfaat terukur |
| **Seed deterministik (tanpa `Math.random()`)** | Jawaban demo reproducible di mesin siapa pun — penting saat exercise dinilai |
| **Seed idempotent** (DELETE + reset `sqlite_sequence` dulu) | `npm run db:seed` aman diulang — tidak menggandakan data, id mulai dari 1 lagi sehingga FK hardcoded di seed tetap valid |
| **FK dideklarasikan tapi tidak di-enforce runtime** | SQLite default `foreign_keys = OFF`; integritas dijamin oleh seed yang deterministik. Deklarasi FK tetap berguna sebagai dokumentasi relasi |

## Ringkasan Volume Seed

| Tabel | Baris | Sumber |
|---|---|---|
| `audiences` | 6 | array hardcoded |
| `products` | 15 | array hardcoded |
| `campaigns` | 60 | generated: 15 produk × 4 channel |
| `performance_metrics` | 70 | generated: 60 + 10 baris kedua |
