# Backend Architecture — InsightStream

Dokumen ini menjelaskan **arsitektur software** backend dan **alasan di balik setiap
keputusan** — mulai dari pola arsitektur, struktur layer, sampai pemilihan teknologi.

> Pelengkap dokumen ini: [FLOW.md](./FLOW.md) (flowchart detail per proses/fungsi).

---

## Daftar Isi

1. [Konteks & Kebutuhan](#1-konteks--kebutuhan)
2. [Software Architecture: Clean Architecture (Ports & Adapters)](#2-software-architecture-clean-architecture-ports--adapters)
3. [Struktur Layer & Tanggung Jawabnya](#3-struktur-layer--tanggung-jawabnya)
4. [Dependency Injection: Manual Composition Root](#4-dependency-injection-manual-composition-root)
5. [Model Keamanan: Defense in Depth](#5-model-keamanan-defense-in-depth)
6. [Pemilihan Teknologi & Alasannya](#6-pemilihan-teknologi--alasannya)
7. [Keputusan Desain Penting (ADR Ringkas)](#7-keputusan-desain-penting-adr-ringkas)
8. [Trade-off yang Disengaja (Simplifikasi)](#8-trade-off-yang-disengaja-simplifikasi)

---

## 1. Konteks & Kebutuhan

Backend ini adalah bagian tengah dari sistem 3-service:

```
frontend (Next.js) ──► backend (Express) ──► ai (FastAPI + Groq/Llama)
                            │
                            ▼
                         SQLite
```

Kebutuhan yang membentuk arsitektur:

| Kebutuhan (dari requirement exercise) | Konsekuensi arsitektural |
|---|---|
| SQL digenerate **dinamis oleh LLM**, bukan template | Output LLM = input tak terpercaya → wajib ada lapisan validasi (guardrail) sebelum menyentuh DB |
| Query harus **read-only**, tabel/kolom whitelist, hasil dibatasi | Guardrail harus testable terisolasi → dibuat pure class tanpa I/O |
| Follow-up question harus bekerja | Perlu session store + strategi context management |
| Clean Architecture + Dependency Injection | Layer terpisah, dependency via interface, composition root |
| Jangan over-engineering | Manual DI (tanpa framework), in-memory session, SQLite file |

Prinsip yang dipegang di seluruh keputusan: **kompleksitas harus dibayar oleh
kebutuhan nyata** — setiap lapisan/library yang ada di sini punya alasan spesifik,
dan yang tidak dibutuhkan (DI framework, ORM berat, Redis, message queue) sengaja
tidak dipakai.

---

## 2. Software Architecture: Clean Architecture (Ports & Adapters)

### Gambaran

```mermaid
flowchart TB
    subgraph outer["Lapisan Luar — infrastructure/ (detail teknis, mudah diganti)"]
        direction LR
        http["HTTP<br/>Express server,<br/>routes, controllers"]
        ai["AI Client<br/>HttpAiServiceClient<br/>(fetch + timeout)"]
        db["Persistence<br/>SQLite, schema,<br/>QueryExecutor"]
        mem["Session<br/>InMemorySessionStore"]
        sec["Security<br/>SqlGuardrailValidator"]
    end

    subgraph middle["Lapisan Tengah — application/ (business logic)"]
        uc["HandleChatMessageUseCase<br/>(orkestrasi 1 turn chat)"]
        ports["interfaces/ (kontrak):<br/>AiServiceInterface · QueryExecutorInterface<br/>SchemaProviderInterface · SessionStoreInterface"]
        err["errors.ts<br/>(error domain)"]
    end

    subgraph inner["Lapisan Dalam — domain/ (tipe inti, tanpa dependency)"]
        ent["Product · Audience · Campaign · PerformanceMetric<br/>ChatMessage · Intent"]
    end

    http --> uc
    ai -. implements .-> ports
    db -. implements .-> ports
    mem -. implements .-> ports
    uc --> ports
    uc --> sec
    uc --> err
    ports --> ent
```

**Aturan emas**: panah dependency selalu mengarah **ke dalam**. `application/` tidak
pernah meng-import dari `infrastructure/` (dengan satu pengecualian sadar — lihat
ADR-5). `domain/` tidak meng-import apa pun.

### Kenapa Clean Architecture (bukan MVC sederhana / layered biasa)?

1. **Diminta requirement** — exercise secara eksplisit meminta clean architecture + DI.
2. **Inti aplikasi ini adalah orkestrasi, bukan CRUD.** Satu turn chat melibatkan
   5 kolaborator (history, intent, schema, SQL+guardrail, jawaban). Memisahkan
   orkestrasi (use case) dari detail teknis (HTTP/fetch/SQLite) membuat alur bisnis
   terbaca di satu file pendek, dan tiap kolaborator bisa diuji/diganti sendiri-sendiri.
3. **Testability tanpa infrastruktur.** `HandleChatMessageUseCase` di-test penuh
   dengan mock interface — tanpa DB, tanpa network, tanpa AI service hidup. Test
   jalan dalam milidetik dan deterministik.
4. **Komponen paling kritis (guardrail) harus bisa diuji brutal.**
   `SqlGuardrailValidator` adalah pure class: string masuk → keputusan keluar.
   13 unit test mencakup semua kasus serangan/penolakan tanpa setup apa pun.

### Istilah "Ports & Adapters" dalam kode ini

| Konsep | Wujud konkret |
|---|---|
| **Port** (kontrak yang dibutuhkan inti) | `interface` di `application/interfaces/*.ts` |
| **Adapter** (implementasi teknologi tertentu) | class di `infrastructure/` yang `implements` interface tsb |
| **Driving side** (yang memanggil inti) | Express controller → use case |
| **Driven side** (yang dipanggil inti) | AI client, query executor, session store, schema provider |

Catatan penamaan: folder/suffix awalnya `ports/*Port.ts`, diganti menjadi
`interfaces/*Interface.ts` agar lebih familiar — konsepnya tetap port.

---

## 3. Struktur Layer & Tanggung Jawabnya

```
src/
├── domain/                  # Lapisan 1 (terdalam) — tipe inti
│   ├── entities/            #   Product, Audience, Campaign, PerformanceMetric
│   └── chat/                #   ChatMessage { role, content }, Intent (3 nilai)
│
├── application/             # Lapisan 2 — business logic
│   ├── interfaces/          #   kontrak: AiService, QueryExecutor, SchemaProvider, SessionStore
│   ├── usecases/            #   HandleChatMessageUseCase (orkestrasi 1 turn chat)
│   └── errors.ts            #   AiServiceUnavailableError, AiServiceResponseError
│
├── infrastructure/          # Lapisan 3 — adapter teknologi
│   ├── http/                #   Express: server.ts, routes/, controllers/
│   ├── ai/                  #   HttpAiServiceClient (fetch ke FastAPI, timeout 15s)
│   ├── db/                  #   schema.ts (sumber kebenaran), client, readonlyClient, migrate, seed
│   ├── repositories/        #   SqliteQueryExecutor, StaticSchemaProvider
│   ├── session/             #   InMemorySessionStore (Map, window 6 pesan)
│   └── security/            #   SqlGuardrailValidator (pure, AST-based)
│
├── composition/             # Wiring — satu-satunya yang kenal semua layer
│   └── container.ts         #   buildContainer(): manual DI
│
├── config/
│   └── env.ts               #   satu-satunya pembaca process.env, fail-fast
│
└── index.ts                 # entrypoint 4 baris: buildContainer().listen()
```

### Tanggung jawab per layer

| Layer | Boleh tahu tentang | Tidak boleh tahu tentang | Contoh isi |
|---|---|---|---|
| `domain` | — (mandiri total) | semuanya | `Intent = "data_query" \| "general" \| "clarification"` |
| `application` | `domain` | Express, SQLite, fetch, FastAPI | "klasifikasikan → generate SQL → validasi → eksekusi → format" |
| `infrastructure` | `application`, `domain` | — (lapisan terluar) | `fetch()`, `better-sqlite3`, `express.Router` |
| `composition` | semua layer | — | `new HandleChatMessageUseCase(aiClient, guardrail, ...)` |

---

## 4. Dependency Injection: Manual Composition Root

### Keputusan: **tanpa library DI** (tidak pakai InversifyJS / tsyringe / NestJS)

```ts
// composition/container.ts — seluruh wiring aplikasi
export function buildContainer(): Express {
  const queryExecutor  = new SqliteQueryExecutor(readonlyConnection);
  const schemaProvider = new StaticSchemaProvider();
  const sessionStore   = new InMemorySessionStore();
  const guardrail      = new SqlGuardrailValidator();
  const aiService      = new HttpAiServiceClient(env.aiServiceUrl);

  const handleChatMessage = new HandleChatMessageUseCase(
    aiService, guardrail, queryExecutor, schemaProvider, sessionStore,
  );

  const chatController  = new ChatController(handleChatMessage);
  const statsController = new StatsController(sqliteConnection);

  return createServer({ chatController, statsController });
}
```

### Alasan

| Pertimbangan | Manual DI (dipilih) | DI framework |
|---|---|---|
| Jumlah dependency | 5 interface, 1 use case, 2 controller — muat di 1 layar | Sama saja, tapi tersebar di decorator |
| Keterbacaan | Urutan konstruksi eksplisit, bisa di-trace dengan mata | Resolusi "ajaib" via reflect-metadata |
| Error wiring | Compile error TypeScript (salah tipe = tidak compile) | Runtime error saat resolve |
| Biaya | 0 dependency tambahan | +library, +decorator config, +`emitDecoratorMetadata` |
| Testing | `new UseCase(mockA, mockB, ...)` langsung | Perlu test container/module |

Esensi DI bukan framework-nya, melainkan **constructor injection + composition root**:
class tidak pernah `new` dependency-nya sendiri; semua dirakit di satu tempat.
Untuk skala ini, framework hanya menambah indirection tanpa manfaat.

---

## 5. Model Keamanan: Defense in Depth

Masalah inti: **SQL ditulis oleh LLM**, dan LLM bisa dimanipulasi lewat pesan user
(prompt injection) atau sekadar menghalu. Solusinya bukan satu pagar, tapi pagar
berlapis — jika satu lapis bocor, lapis berikutnya menahan:

```mermaid
flowchart TD
    A["SQL dari LLM (tak terpercaya)"] --> L1
    subgraph guardrail["SqlGuardrailValidator (pure, 13 unit test)"]
        L1["Lapis 1 — string check:<br/>single statement (';'), denylist keyword<br/>(INSERT/UPDATE/DELETE/DROP/PRAGMA/ATTACH/...)"]
        L1 --> L2["Lapis 2 — AST check:<br/>parse sukses, satu statement, type === 'select'"]
        L2 --> L3["Lapis 3 — whitelist:<br/>tabel ∈ ALLOWED_TABLES, kolom ∈ ALLOWED_COLUMNS<br/>(alias JOIN & alias SELECT di-resolve)"]
        L3 --> L4["Lapis 4 — pembatasan hasil:<br/>LIMIT di-inject / di-cap 100"]
        L4 --> L5["Lapis 5 — rekonstruksi:<br/>yang dieksekusi = sqlify(AST), bukan string asli LLM"]
    end
    L5 --> L6["Lapis 6 — koneksi DB read-only:<br/>better-sqlite3 { readonly: true }<br/>OS/SQLite menolak write apa pun"]
    L6 --> DB[("SQLite")]
```

Dua sifat penting:

1. **Redundansi disengaja.** Denylist keyword (lapis 1) dan cek `type === "select"`
   (lapis 2) menangkap hal yang sama dari dua arah berbeda — string vs struktur.
   Jika parser punya celah parsing, denylist masih menjaga; sebaliknya juga.
2. **Whitelist bersumber tunggal.** `ALLOWED_TABLES`/`ALLOWED_COLUMNS` diturunkan dari
   `DB_SCHEMA` di `db/schema.ts` — objek yang sama yang menjadi sumber deskripsi skema
   untuk LLM (`StaticSchemaProvider`). Konteks yang dilihat LLM dan aturan yang
   ditegakkan validator **tidak mungkin drift** karena berasal dari satu konstanta.

Penolakan guardrail **bukan exception** — ia mengembalikan `{ok: false, reason}` dan
alur tetap berjalan: reason diterjemahkan LLM menjadi jawaban ramah ("coba pertanyaan
lain..."), tanpa membocorkan detail teknis ke user.

---

## 6. Pemilihan Teknologi & Alasannya

### Runtime & Bahasa

| Teknologi | Keputusan | Alasan |
|---|---|---|
| **Node.js 20 + TypeScript** | bahasa utama backend | Kontrak antar-layer (interface/port) adalah pondasi arsitektur ini — TypeScript membuat kontrak itu **ditegakkan compiler**, bukan sekadar konvensi. Salah wiring di container = gagal compile, bukan bug runtime. Strict mode aktif. |
| **Express 4** | HTTP framework | Minimalis dan tidak memaksakan struktur — pas untuk clean architecture di mana framework harus jadi *detail di lapisan terluar*, bukan kerangka aplikasi. Alternatif (NestJS) justru membawa DI + struktur sendiri yang tumpang tindih dengan yang diminta exercise (manual DI). Fastify ditimbang, tapi Express paling universal dipahami reviewer. |

### Data

| Teknologi | Keputusan | Alasan |
|---|---|---|
| **SQLite** (file lokal) | database | Kebutuhan: dataset sample, single-instance, setup lokal mudah (`npm run db:seed`, tanpa server DB). Bonus arsitektural: mendukung **koneksi read-only di level driver** — jadi lapisan keamanan gratis. Postgres/MySQL = setup lebih berat tanpa nilai tambah untuk scope ini. |
| **better-sqlite3** | driver | Synchronous — untuk SQLite lokal, API sinkron justru lebih sederhana & cepat (tanpa overhead promise per query). Mendukung `{ readonly: true, fileMustExist: true }` yang dipakai sebagai defense-in-depth. |
| **Drizzle ORM** (tipis) | definisi skema | Dipakai **bukan untuk query builder** (query utama digenerate LLM), melainkan agar skema terdefinisi **sekali** sebagai TypeScript dan di-derive ke 3 konsumen: tabel DB, whitelist guardrail, dan deskripsi skema untuk LLM. Tanpa ini, tiga tempat itu di-maintain manual dan bisa drift. Drizzle dipilih atas Prisma karena tanpa codegen/engine binary — nyaris zero overhead. (Lihat juga ADR-2: ini judgment call; raw SQL + constants juga valid.) |
| **node-sql-parser** | validasi SQL | Satu-satunya cara memvalidasi SQL secara **semantik** (tabel apa, kolom apa, statement jenis apa) adalah lewat AST — regex/string matching mudah dibypass (`SEL/**/ECT`, komentar, dsb.). Library ini mendukung dialek SQLite, dan `sqlify()` memungkinkan eksekusi hasil rekonstruksi AST, bukan string mentah. |

### Pendukung

| Teknologi | Keputusan | Alasan |
|---|---|---|
| **cors** | middleware | Frontend (3000) dan backend (4000) beda origin saat development. |
| **dotenv** | konfigurasi | Cara paling standar memuat `.env` lokal; di Docker tidak terpakai (env di-inject compose) dan memang opsional — tidak error jika file tidak ada. |
| **Vitest** | test runner | Jalan native dengan TypeScript/ESM tanpa konfigurasi transformer (Jest butuh ts-jest/babel). API kompatibel Jest sehingga familiar. Cepat — 18 test < 0.5 detik. |
| **ts-node-dev / ts-node** | dev runtime | Hot-reload saat dev; migrate/seed bisa dijalankan langsung dari TS tanpa build. Production build tetap `tsc` → `node dist/`. |
| **fetch bawaan Node 20 + AbortController** | HTTP client ke AI service | Tidak butuh axios/got — `fetch` sudah built-in. Timeout 15 detik via `AbortController` karena LLM bisa lambat dan request user tidak boleh menggantung tanpa batas. |

### Yang sengaja TIDAK dipakai

| Teknologi | Kenapa tidak |
|---|---|
| DI framework (InversifyJS/tsyringe/NestJS) | 5 dependency tidak butuh container framework — lihat §4 |
| Prisma | Codegen + engine binary = overhead besar untuk skema 4 tabel yang query utamanya dari LLM |
| Redis (session) | Single-instance exercise; `SessionStoreInterface` membuat upgrade nanti = 1 class baru |
| Zod/Joi (validasi request) | Body request hanya 2 field string — 2 `if` lebih jujur daripada schema library |
| LangChain/orchestration framework | Orkestrasi LLM-nya linier (3 panggilan HTTP) — framework justru menyembunyikan alur yang ingin ditunjukkan exercise ini |

---

## 7. Keputusan Desain Penting (ADR Ringkas)

### ADR-1 — Backend memiliki DB & semua guardrail; AI service stateless
**Konteks**: SQL dari LLM harus dieksekusi di suatu tempat. Dua opsi: AI service punya
akses DB, atau backend yang pegang semuanya.
**Keputusan**: backend memiliki SQLite + validasi + eksekusi; AI service murni
text-in/text-out (classify, generate SQL string, format answer).
**Alasan**: (1) satu trust boundary yang jelas — semua yang menyentuh DB ada di satu
codebase dan satu bahasa, mudah diaudit; (2) AI service jadi stateless total — mudah
di-scale/diganti; (3) guardrail dan skema hidup berdampingan di TypeScript dengan
sumber kebenaran tunggal.

### ADR-2 — `DB_SCHEMA` sebagai single source of truth
**Konteks**: struktur tabel dibutuhkan 3 pihak: DDL database, whitelist guardrail,
dan konteks prompt LLM.
**Keputusan**: satu konstanta `DB_SCHEMA` di `db/schema.ts`; `ALLOWED_TABLES`,
`ALLOWED_COLUMNS`, dan `StaticSchemaProvider` semuanya di-derive darinya.
**Alasan**: mencegah drift — kolom baru otomatis dikenal validator dan LLM sekaligus.
Risiko jika manual: whitelist basi bisa menolak query valid, atau lebih buruk,
meloloskan yang seharusnya ditolak.

### ADR-3 — Eksekusi `safeSql` hasil rekonstruksi AST, bukan string LLM
**Konteks**: setelah validasi, SQL mana yang dieksekusi — string asli atau hasil
`sqlify(ast)`?
**Keputusan**: selalu hasil `sqlify(ast)` (plus LIMIT yang sudah dipaksakan).
**Alasan**: menutup kelas serangan "yang divalidasi ≠ yang dieksekusi" — apa pun di
string asli yang tidak terepresentasi di AST (encoding aneh, komentar) ikut hilang
saat rekonstruksi.

### ADR-4 — Penolakan guardrail = hasil bisnis (200), bukan error (4xx/5xx)
**Konteks**: SQL ditolak guardrail — respons apa ke user?
**Keputusan**: bukan exception; `formatAnswer` menerjemahkan alasan teknis menjadi
jawaban ramah Bahasa Indonesia, status 200.
**Alasan**: dari sudut pandang user, "pertanyaan ini tidak bisa saya jawab, coba yang
lain" adalah jawaban yang valid — bukan kegagalan sistem. Error status dicadangkan
untuk kegagalan nyata (AI service mati = 503, respons rusak = 502, input invalid = 400,
bug = 500).

### ADR-5 — `SqlGuardrailValidator` dipakai langsung oleh use case (bukan via interface)
**Konteks**: semua dependency lain use case adalah interface; guardrail tidak.
**Keputusan**: use case meng-import class konkret `SqlGuardrailValidator`.
**Alasan**: interface dibuat untuk hal yang *punya alasan diganti* (transport HTTP →
gRPC, memory → Redis) atau *perlu di-mock* (I/O). Guardrail adalah **pure logic tanpa
I/O** — di test pun tidak di-mock, justru dipakai asli karena perilakunya bagian dari
yang diuji. Membuat interface untuknya = abstraksi tanpa kebutuhan. (Trade-off sadar:
ini "menekuk" aturan layer demi pragmatisme; class-nya tetap pure dan tidak menarik
dependency infrastruktur lain ke application layer.)

### ADR-6 — Riwayat sesi: window 6 pesan + ringkasan kompak untuk turn ber-data
**Konteks**: history dikirim ke LLM di setiap panggilan; rows hasil query bisa besar.
**Keputusan**: simpan maks 6 pesan (3 pasang); turn assistant yang membawa data
disimpan sebagai ringkasan (`"[Mengembalikan N hasil: A, B, C, ...]"`, maks 5 label),
bukan JSON penuh.
**Alasan**: cukup untuk resolve follow-up 1–2 langkah ("yang tadi", "yang mana dari
Wardah?") dengan biaya token minimal dan ukuran prompt yang bounded.

### ADR-7 — Dua koneksi SQLite terpisah (read-write vs read-only)
**Konteks**: migrate/seed/stats butuh tulis & baca penuh; query LLM hanya boleh baca.
**Keputusan**: `client.ts` (read-write, WAL) untuk migrate/seed/stats;
`readonlyClient.ts` (`readonly: true, fileMustExist: true`) khusus untuk
`SqliteQueryExecutor`.
**Alasan**: pemisahan privilege di level koneksi = lapisan keamanan yang tidak
bergantung pada kebenaran kode validasi. `fileMustExist` membuat startup gagal cepat
dengan pesan jelas jika DB belum di-seed.

---

## 8. Trade-off yang Disengaja (Simplifikasi)

Hal-hal berikut **diketahui dan diterima** untuk scope take-home exercise — masing-
masing punya jalur upgrade yang tidak mengubah arsitektur:

| Simplifikasi | Konsekuensi | Jalur upgrade (tanpa ubah use case) |
|---|---|---|
| Session in-memory (`Map`) | Hilang saat restart; tidak bisa multi-instance | `RedisSessionStore implements SessionStoreInterface` + 1 baris di container |
| Tanpa autentikasi | Semua orang bisa akses API | Middleware auth di `server.ts` (lapisan HTTP, tidak menyentuh business logic) |
| Tanpa streaming response | User menunggu jawaban penuh | SSE di controller + AI service; use case bisa tetap |
| Migrate via raw SQL (bukan drizzle-kit pipeline) | Perubahan skema = edit 2 tempat (schema.ts + migrate.ts) | Adopsi `drizzle-kit generate` saat skema mulai berevolusi |
| Subquery di FROM ditolak guardrail | Beberapa query analitik kompleks tidak didukung | Validasi rekursif di `validateTables` — whitelist tetap berlaku |
| Rate limiting tidak ada | Bisa di-spam (juga membebani kuota Groq) | `express-rate-limit` di `server.ts` |
