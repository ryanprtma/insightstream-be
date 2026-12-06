# Backend Flow — InsightStream

Dokumen ini memetakan **setiap proses di backend** dalam bentuk flowchart (Mermaid),
disertai penjelasan rinci untuk setiap fungsi: **kenapa fungsi itu ada**, **kapan
dipanggil**, dan **apa yang dilakukannya**.

> Diagram menggunakan sintaks [Mermaid](https://mermaid.js.org/) — dirender otomatis
> oleh GitHub/GitLab/VS Code (dengan ekstensi Markdown Preview Mermaid).

---

## Daftar Isi

1. [Peta Arsitektur & Aturan Dependency](#1-peta-arsitektur--aturan-dependency)
2. [Proses Startup](#2-proses-startup)
3. [Proses `POST /api/chat` — Alur Utama](#3-proses-post-apichat--alur-utama)
4. [Sub-proses: Validasi Guardrail SQL](#4-sub-proses-validasi-guardrail-sql)
5. [Sub-proses: Manajemen Riwayat Sesi](#5-sub-proses-manajemen-riwayat-sesi)
6. [Proses `GET /api/stats`](#6-proses-get-apistats)
7. [Proses `GET /health`](#7-proses-get-health)
8. [Proses Migrate & Seed](#8-proses-migrate--seed)
9. [Penanganan Error End-to-End](#9-penanganan-error-end-to-end)

---

## 1. Peta Arsitektur & Aturan Dependency

Backend memakai **Clean Architecture (Ports & Adapters)**: arah dependency selalu
mengarah ke dalam. Layer `application` hanya mengenal **interface**; implementasi
konkret di `infrastructure` "dicolokkan" lewat **composition root** (manual DI).

```mermaid
flowchart TB
    subgraph composition["composition/ (wiring)"]
        container["container.ts<br/>buildContainer()"]
    end

    subgraph infra["infrastructure/ (adapters — implementasi konkret)"]
        http["http/<br/>server, routes, controllers"]
        aiClient["ai/HttpAiServiceClient"]
        repo["repositories/<br/>SqliteQueryExecutor<br/>StaticSchemaProvider"]
        sess["session/InMemorySessionStore"]
        guard["security/SqlGuardrailValidator"]
        dbmod["db/<br/>schema, client, readonlyClient,<br/>migrate, seed"]
    end

    subgraph app["application/ (business logic)"]
        usecase["usecases/HandleChatMessageUseCase"]
        ifaces["interfaces/<br/>AiServiceInterface<br/>QueryExecutorInterface<br/>SchemaProviderInterface<br/>SessionStoreInterface"]
        errors["errors.ts"]
    end

    subgraph domain["domain/ (entities & tipe inti)"]
        ent["entities/ + chat/<br/>Product, Campaign, ...<br/>ChatMessage, Intent"]
    end

    container --> http
    container --> usecase
    http --> usecase
    aiClient -. implements .-> ifaces
    repo -. implements .-> ifaces
    sess -. implements .-> ifaces
    usecase --> ifaces
    usecase --> guard
    usecase --> errors
    ifaces --> ent
    repo --> dbmod
    guard --> dbmod
```

**Kenapa begini?** Supaya `HandleChatMessageUseCase` (inti bisnis) bisa di-test dengan
mock tanpa DB/network, dan setiap adapter (AI client, session store, query executor)
bisa diganti tanpa menyentuh business logic — cukup ubah 1 baris di `container.ts`.

---

## 2. Proses Startup

### Flowchart

```mermaid
flowchart TD
    A["node src/index.ts"] --> B["import config/env.ts<br/>(side effect: dotenv/config)"]
    B --> C["env = { port, databaseUrl, aiServiceUrl }"]
    C --> D["buildContainer()  — composition/container.ts"]

    D --> E1["new SqliteQueryExecutor(readonlyConnection)"]
    D --> E2["new StaticSchemaProvider()"]
    D --> E3["new InMemorySessionStore()"]
    D --> E4["new SqlGuardrailValidator()"]
    D --> E5["new HttpAiServiceClient(env.aiServiceUrl)"]

    E1 & E2 & E3 & E4 & E5 --> F["new HandleChatMessageUseCase(<br/>aiService, guardrail, queryExecutor,<br/>schemaProvider, sessionStore)"]

    F --> G1["new ChatController(handleChatMessage)"]
    D --> G2["new StatsController(sqliteConnection)"]

    G1 & G2 --> H["createServer({ chatController, statsController })"]
    H --> I["express() + cors() + express.json()"]
    I --> J["mount: /api/chat, /api/stats, /health"]
    J --> K["mount: centralized error handler<br/>(middleware terakhir)"]
    K --> L["app.listen(env.port)<br/>'InsightStream backend listening on port 4000'"]
```

### Penjelasan per fungsi

#### `src/index.ts` (entrypoint)
- **Kenapa ada**: titik masuk tunggal proses Node. Sengaja dibuat **sependek mungkin**
  (4 baris efektif) — tidak ada logic apapun di sini, hanya "nyalakan".
- **Apa yang dilakukan**: panggil `buildContainer()` → dapat Express `app` yang
  sudah ter-wiring penuh → `app.listen(env.port)`.

#### `config/env.ts` — `required(name, fallback?)` dan objek `env`
- **Kenapa ada**: satu-satunya tempat membaca `process.env`. Tanpa ini, akses env var
  tersebar di banyak file dan typo nama variabel baru ketahuan saat runtime di tengah
  request. `required()` memaksa **fail-fast saat startup** jika variabel wajib hilang
  dan tidak punya fallback.
- **Kapan dipanggil**: sekali, saat module pertama kali di-import (sebelum apapun lain
  berjalan, karena `index.ts` meng-import-nya paling awal).
- **Detail**: `import "dotenv/config"` memuat file `.env` (opsional — tidak error jika
  tidak ada, dipakai untuk development lokal; di Docker, env di-inject compose).

#### `composition/container.ts` — `buildContainer(): Express`
- **Kenapa ada**: **composition root** — satu-satunya file yang mengenal *semua* layer
  sekaligus. Di sinilah keputusan "interface X diimplementasikan oleh class Y" dibuat.
  Manual DI (tanpa framework) dipilih karena untuk 5 dependency, factory function
  biasa lebih mudah dibaca daripada decorator + reflect-metadata.
- **Kapan dipanggil**: sekali saat startup, dari `index.ts`.
- **Urutan konstruksi (penting, dari daun ke akar)**:
  1. **Adapters tanpa dependency antar-sesama**: `SqliteQueryExecutor` (diberi
     `readonlyConnection`), `StaticSchemaProvider`, `InMemorySessionStore`,
     `SqlGuardrailValidator`, `HttpAiServiceClient` (diberi base URL AI service).
  2. **Use case**: `HandleChatMessageUseCase` menerima kelima objek di atas via
     constructor — dia tidak pernah `new` apapun sendiri.
  3. **Controllers**: `ChatController` menerima use case; `StatsController` menerima
     koneksi DB read-write (`sqliteConnection`) karena query-nya hardcoded (bukan dari
     LLM) sehingga tidak melewati jalur guardrail.
  4. **Server**: `createServer({...})` merakit Express app.

#### `infrastructure/http/server.ts` — `createServer(deps): Express`
- **Kenapa ada**: memisahkan **perakitan HTTP pipeline** dari wiring dependency.
  Menerima controller sebagai parameter (bukan import langsung) supaya bisa dirakit
  dengan controller palsu saat integration test.
- **Apa yang dilakukan, berurutan**:
  1. `app.use(cors())` — izinkan frontend (port 3000) memanggil backend (port 4000).
  2. `app.use(express.json())` — parse body JSON → `req.body`.
  3. Mount router: `/api` → chat & stats, `/` → health.
  4. **Error handler terpusat** dipasang **terakhir** (kontrak Express: middleware
     ber-arity 4 yang dipasang paling akhir menangkap semua `next(err)`): log error
     ke console, balas `500 { error: "Internal server error" }` — pesan generik agar
     detail internal tidak bocor ke client.

#### `infrastructure/http/routes/*.routes.ts` — `chatRoutes()`, `statsRoutes()`, `healthRoutes()`
- **Kenapa ada**: lapisan deklarasi *"HTTP method + path → handler"* yang terpisah dari
  controller. Controller tidak tahu path-nya apa; route tidak tahu logic-nya apa.
  Masing-masing factory function menerima controller → return `Router`.
- **Kapan dipanggil**: sekali saat `createServer` merakit app.

#### `infrastructure/db/client.ts` (module-level side effect)
- **Kenapa ada**: koneksi **read-write** SQLite (better-sqlite3) + instance Drizzle.
  Dipakai hanya oleh migrate/seed dan `StatsController`. `journal_mode = WAL`
  diaktifkan agar pembaca (koneksi readonly) tidak terblokir oleh penulis.
- **Kapan berjalan**: saat module pertama di-import (koneksi dibuka sekali, dipakai
  selama proses hidup).

#### `infrastructure/db/readonlyClient.ts` (module-level side effect)
- **Kenapa ada**: koneksi **terpisah** yang dibuka dengan
  `{ readonly: true, fileMustExist: true }`. Ini **defense-in-depth lapis terakhir**:
  kalaupun ada SQL tulis yang lolos dari guardrail, SQLite sendiri menolaknya di level
  koneksi. `fileMustExist: true` membuat startup gagal cepat dengan error jelas jika
  DB belum di-migrate/seed (daripada membuat file kosong diam-diam).

---

## 3. Proses `POST /api/chat` — Alur Utama

Ini adalah jalur terpenting: dari pesan user sampai jawaban yang grounded di data.

### Flowchart

```mermaid
flowchart TD
    A["Frontend kirim<br/>POST /api/chat<br/>{ sessionId, message }"] --> B["express.json()<br/>parse body"]
    B --> C["ChatController.handle(req, res, next)"]

    C --> D{"sessionId valid?<br/>(string non-kosong)"}
    D -- tidak --> D1["400 { error: 'sessionId is required' }"]
    D -- ya --> E{"message valid?<br/>(string non-kosong)"}
    E -- tidak --> E1["400 { error: 'message is required' }"]
    E -- ya --> F["HandleChatMessageUseCase<br/>.execute(sessionId, message.trim())"]

    F --> G["sessionStore.getHistory(sessionId)<br/>→ maks 6 pesan terakhir"]
    G --> H["aiService.classifyIntent(message, history)<br/>→ HTTP POST ai:/classify-intent"]

    H --> I{"intent?"}

    I -- "general / clarification" --> J["aiService.formatAnswer(message,<br/>results=null, error=null, history)<br/>→ HTTP POST ai:/format-answer"]
    J --> K["result = { intent, answer }"]

    I -- "data_query" --> L["handleDataQuery(message, history)"]
    L --> M["schemaProvider.getSchemaDescription()<br/>(lokal, dari DB_SCHEMA)"]
    M --> N["aiService.generateSql(message, history, schema)<br/>→ HTTP POST ai:/generate-sql"]
    N --> O["guardrail.validate(sql)<br/>(pure, lokal — lihat §4)"]

    O --> P{"validation.ok?"}
    P -- tidak --> Q["aiService.formatAnswer(message,<br/>results=null, error=validation.reason, history)"]
    Q --> R["result = { intent: 'data_query', answer }<br/>(tanpa data, tanpa sql)"]

    P -- ya --> S["queryExecutor.execute(validation.safeSql)<br/>→ SQLite koneksi READ-ONLY"]
    S --> T["aiService.formatAnswer(message,<br/>results=rows, error=null, history)"]
    T --> U["result = { intent, answer,<br/>data: rows, sql: safeSql }"]

    K & R & U --> V["sessionStore.append(sessionId, pesan user)"]
    V --> W["sessionStore.append(sessionId,<br/>summarizeForHistory(result))  — lihat §5"]
    W --> X["return result ke controller"]
    X --> Y["res.json(result) → 200"]

    F -. "throw AiServiceUnavailableError" .-> Z1["503 'Asisten AI sedang tidak tersedia...'"]
    F -. "throw AiServiceResponseError" .-> Z2["502 'Asisten AI memberikan respons<br/>yang tidak terduga.'"]
    F -. "error lain" .-> Z3["next(err) → error handler → 500"]
```

### Penjelasan per fungsi

#### `ChatController.handle` (class field arrow function)
- **Kenapa ada**: adapter antara protokol HTTP dan use case. Tanggung jawabnya hanya 3:
  (1) **boundary validation** — `sessionId` & `message` wajib string non-kosong, karena
  ini titik pertama data eksternal masuk; lapisan di bawahnya boleh berasumsi input
  sudah bersih; (2) **delegasi** ke `execute()`; (3) **translasi error → HTTP status**.
- **Kenapa arrow function, bukan method biasa**: `handle` di-pass lepas ke router
  (`router.post("/chat", controller.handle)`). Method biasa akan kehilangan `this`
  saat dipanggil Express; arrow function menangkap `this` instance secara leksikal.
- **Kapan dipanggil**: setiap request `POST /api/chat`, oleh Express router.

#### `HandleChatMessageUseCase.execute(sessionId, message): Promise<ChatResult>`
- **Kenapa ada**: **orkestrator** satu giliran chat. Menggabungkan 5 kapabilitas
  (history, intent, SQL, guardrail, jawaban) menjadi satu alur, tanpa tahu detail
  implementasi satupun — semua via interface. Inilah yang membuatnya bisa di-test
  penuh dengan mock (`test/handleChatMessage.usecase.test.ts`).
- **Kapan dipanggil**: dari `ChatController.handle`, sekali per request chat.
- **Urutan internal & alasannya**:
  1. `getHistory` **paling awal** — hasilnya dipakai semua call AI berikutnya sebagai
     snapshot konsisten.
  2. `classifyIntent` **sebelum kerja berat** — supaya sapaan tidak memicu jalur
     SQL yang mahal (2 panggilan LLM + query DB).
  3. Percabangan intent — `data_query` → `handleDataQuery`; selain itu →
     `formatAnswer` langsung.
  4. `append` ×2 **paling akhir** — riwayat baru lengkap setelah jawaban final ada.

#### `HandleChatMessageUseCase.handleDataQuery(message, history)` (private)
- **Kenapa ada (dipisah dari `execute`)**: sub-alur data query punya 4 langkah dan 2
  cabang sendiri; memisahkannya menjaga `execute()` tetap terbaca sebagai garis besar.
- **Langkah & alasan tiap langkah**:
  1. `schemaProvider.getSchemaDescription()` — LLM perlu tahu tabel/kolom **persis**
     agar tidak menghalu nama kolom. Sumbernya sama dengan whitelist guardrail
     (`DB_SCHEMA`), jadi konteks LLM dan validator tidak mungkin "beda paham".
  2. `aiService.generateSql(...)` — NL → SQL oleh LLM (bukan template hardcoded,
     sesuai requirement exercise).
  3. `guardrail.validate(sql)` — **titik temu data tak-terpercaya (output LLM) dengan
     resource sensitif (DB)**. Wajib ada karena output LLM bisa dipengaruhi prompt
     injection dari pesan user.
  4. Cabang:
     - **Ditolak** → `formatAnswer(message, null, reason, history)` — alasan teknis
       diterjemahkan LLM jadi kalimat ramah; SQL **tidak pernah dieksekusi**.
     - **Lolos** → `queryExecutor.execute(safeSql)` (perhatikan: yang dieksekusi
       adalah `safeSql` hasil parse-ulang + LIMIT paksa, **bukan** string mentah dari
       LLM) → `formatAnswer(message, rows, null, history)` → return lengkap dengan
       `data` & `sql` untuk dirender frontend (tabel/chart + transparansi query).

#### `HttpAiServiceClient` — `classifyIntent`, `generateSql`, `formatAnswer`, `post<T>` (private)
- **Kenapa ada**: implementasi `AiServiceInterface` di atas HTTP. Use case tidak boleh
  tahu AI service-nya FastAPI/HTTP — kalau besok diganti gRPC atau SDK langsung,
  hanya file ini yang berubah.
- **`post<T>(path, body)` (private)**: satu-satunya tempat detail HTTP hidup —
  `fetch` + `AbortController` dengan **timeout 15 detik** (LLM bisa lambat; tanpa
  timeout, request user menggantung tanpa batas). Mapping kegagalan:
  - `fetch` reject / abort → `AiServiceUnavailableError` (= "tidak bisa dihubungi").
  - Response non-2xx → `AiServiceResponseError` (= "terhubung tapi jawabannya rusak").
- **Tiga method publik**: tipis — kirim payload, lalu **validasi bentuk respons**
  (intent harus salah satu dari 3 nilai; `sql`/`answer` harus string). Validasi ganda
  ini melindungi backend dari versi AI service yang tidak kompatibel.

#### `StaticSchemaProvider.getSchemaDescription()`
- **Kenapa ada**: jembatan dari konstanta `DB_SCHEMA` (infrastruktur) ke bentuk
  `SchemaDescription` yang dikenal application layer. Meng-copy array kolom
  (`[...definition.columns]`) agar pemanggil tidak bisa memutasi sumber kebenaran.
- **Kapan dipanggil**: setiap `handleDataQuery`, sebelum `generateSql`.

#### `SqliteQueryExecutor.execute(sql)`
- **Kenapa ada**: implementasi `QueryExecutorInterface` — `connection.prepare(sql).all()`.
  Dikonstruksi dengan **`readonlyConnection`** (lihat §2). Kontrak di interface-nya
  eksplisit: *"Executes a SQL string that has already passed SqlGuardrailValidator"* —
  fungsi ini sengaja tidak melakukan validasi sendiri agar tanggung jawab tidak ganda.
- **Kapan dipanggil**: hanya dari `handleDataQuery`, hanya jika guardrail lolos.

---

## 4. Sub-proses: Validasi Guardrail SQL

`SqlGuardrailValidator.validate(rawSql)` — pure function (tanpa I/O), pipeline
berlapis: gagal di lapis manapun → langsung `{ ok: false, reason }`.

### Flowchart

```mermaid
flowchart TD
    A["validate(rawSql)"] --> B["trim + hapus ';' di akhir"]
    B --> C{"string kosong?"}
    C -- ya --> X1(["✗ 'Query kosong.'"])
    C -- tidak --> D{"masih ada ';' di tengah?"}
    D -- ya --> X2(["✗ multi-statement"])
    D -- tidak --> E{"mengandung keyword terlarang?<br/>insert/update/delete/drop/alter/create/<br/>replace/truncate/attach/detach/<br/>pragma/vacuum/reindex"}
    E -- ya --> X3(["✗ 'Operasi X tidak diizinkan'"])
    E -- tidak --> F["parser.astify(sql, sqlite)"]
    F -- "throw" --> X4(["✗ 'Query tidak valid secara sintaks SQL.'"])
    F --> G{"AST berupa array?<br/>(>1 statement)"}
    G -- ya --> X5(["✗ multi-statement"])
    G -- tidak --> H{"ast.type === 'select'?"}
    H -- tidak --> X6(["✗ 'Hanya query SELECT yang diizinkan.'"])
    H -- ya --> I["validateTables(ast.from)"]

    I --> I1{"FROM array & tidak kosong?"}
    I1 -- tidak --> X7(["✗ 'harus memiliki klausa FROM'"])
    I1 -- ya --> I2{"ada subquery di FROM?"}
    I2 -- ya --> X8(["✗ 'Subquery tidak diizinkan.'"])
    I2 -- tidak --> I3{"semua tabel ∈ ALLOWED_TABLES?"}
    I3 -- tidak --> X9(["✗ 'Tabel X tidak dikenali'"])
    I3 -- ya --> I4["bangun aliasToTable<br/>('p' → 'products', 'products' → 'products')"]

    I4 --> J["kumpulkan allowedColumnsForQuery =<br/>gabungan kolom semua tabel yang dipakai"]
    J --> K["collectSelectAliases(ast)<br/>tambahkan alias SELECT (mis. 'AS total_conversions')<br/>ke allowedColumnsForQuery"]
    K --> L["validateColumns(ast, aliasToTable, allowed)"]

    L --> L1["collectColumnRefs(ast)<br/>walker rekursif: kumpulkan SEMUA column_ref<br/>(SELECT/WHERE/JOIN ON/GROUP BY/ORDER BY)"]
    L1 --> L2{"untuk tiap ref:<br/>'*' ?"}
    L2 -- ya --> L5["lewati (selalu valid)"]
    L2 -- "ref.table ada (mis. p.name)" --> L3{"alias resolve?<br/>kolom ∈ ALLOWED_COLUMNS[tabel]?"}
    L3 -- tidak --> X10(["✗ 'Kolom/alias tidak dikenali'"])
    L2 -- "tanpa prefix (mis. name)" --> L4{"∈ allowedColumnsForQuery?"}
    L4 -- tidak --> X11(["✗ 'Kolom X tidak dikenali'"])
    L3 -- ya --> M
    L4 -- ya --> M
    L5 --> M["enforceLimit(ast)"]

    M --> M1{"LIMIT ada?"}
    M1 -- tidak --> M2["inject LIMIT 100 ke AST"]
    M1 -- "ada, > 100" --> M3["cap jadi 100"]
    M1 -- "ada, ≤ 100" --> M4["biarkan"]
    M2 & M3 & M4 --> N["parser.sqlify(ast)<br/>render AST → safeSql"]
    N -- "throw" --> X12(["✗ 'Gagal memproses ulang query.'"])
    N --> O(["✓ { ok: true, safeSql }"])
```

### Penjelasan per fungsi

#### `validate(rawSql): GuardrailResult` (publik)
- **Kenapa ada**: LLM tidak bisa dipercaya menghasilkan SQL yang aman — bisa terkena
  prompt injection dari pesan user atau sekadar menghalu. Fungsi ini adalah **gerbang
  tunggal** antara output LLM dan database. Return type union
  (`{ok:true, safeSql} | {ok:false, reason}`) memaksa pemanggil menangani kedua kasus
  secara eksplisit (TypeScript tidak mengizinkan akses `safeSql` sebelum cek `ok`).
- **Kenapa berlapis (string check → AST check)**: pemeriksaan string (`;`, keyword
  terlarang) itu murah dan menangkap kasus jelas lebih dulu; pemeriksaan AST lebih
  akurat tapi bergantung pada parser. Keduanya sengaja **redundan** (defense in depth):
  jika parser punya celah, denylist masih menjaga, dan sebaliknya.
- **Kenapa output-nya `safeSql` hasil `sqlify`, bukan `rawSql`**: yang dieksekusi
  adalah hasil render ulang dari AST yang sudah dimodifikasi (LIMIT dipaksa) — bukan
  string asli LLM. Ini menutup celah "string asli mengandung sesuatu yang tidak
  terlihat oleh AST".

#### `validateTables(from)` (private)
- **Kenapa ada**: whitelist tabel + pembangunan peta alias. Tanpa peta
  `aliasToTable`, query JOIN beralias (`FROM products p`) tidak bisa divalidasi
  kolom-per-tabelnya (`p.name` → tabel apa?).
- **Keputusan desain**: subquery di FROM **ditolak** — validasi rekursif menambah
  kompleksitas dan permukaan serangan, sementara pertanyaan analitik di exercise ini
  tidak membutuhkannya.

#### `collectSelectAliases(ast)` (fungsi top-level)
- **Kenapa ada**: hasil perbaikan bug nyata — query agregasi seperti
  `SELECT ..., SUM(pm.conversions) AS total_conversions ... ORDER BY total_conversions`
  ditolak karena `total_conversions` bukan kolom tabel asli, melainkan **alias hasil
  SELECT**. Fungsi ini mengumpulkan semua alias `AS xxx` dari SELECT list dan
  menambahkannya ke himpunan kolom yang diizinkan, sehingga referensi alias di
  `ORDER BY`/`GROUP BY`/`HAVING` valid. (Regression test:
  `test/sqlGuardrail.test.ts` — "accepts an aggregate query whose ORDER BY references
  a SELECT alias".)

#### `validateColumns(ast, aliasToTable, allowedColumns)` (private)
- **Kenapa ada**: kolom tidak sah bisa muncul **di mana saja** (WHERE, JOIN ON,
  ORDER BY...), bukan hanya di SELECT list — jadi validasi harus menyapu seluruh AST.
- **Logika**: `*` selalu lolos; kolom berprefix (`p.name`) di-resolve via
  `aliasToTable` lalu dicek terhadap whitelist tabel spesifik; kolom tanpa prefix
  dicek terhadap gabungan kolom semua tabel di query + alias SELECT.

#### `enforceLimit(ast)` (private, memutasi AST)
- **Kenapa ada**: membatasi result set ≤ 100 baris — melindungi backend, jaringan,
  dan jumlah token saat hasil dikirim ke `formatAnswer`. Tiga kasus: tidak ada LIMIT
  → inject 100; LIMIT > 100 → cap; LIMIT ≤ 100 → biarkan.
- **Kenapa mutasi dianggap aman**: `ast` adalah objek lokal hasil `astify` di dalam
  `validate` — tidak ada state yang bocor keluar; `validate` tetap deterministik.

#### `collectColumnRefs(node, out)` (fungsi top-level, rekursif)
- **Kenapa fungsi lepas, bukan method**: stateless, tidak butuh `this` — murni
  transformasi "AST → daftar referensi kolom".
- **Cara kerja**: array → rekursi per elemen; non-objek → berhenti; objek bertipe
  `column_ref` → catat `{table, column}`; objek lain → rekursi ke semua property
  value (karena `column_ref` bisa bersarang di kedalaman mana pun).

---

## 5. Sub-proses: Manajemen Riwayat Sesi

### Flowchart

```mermaid
flowchart TD
    subgraph read["Awal request: baca riwayat"]
        A["getHistory(sessionId)"] --> B{"sessionId ada<br/>di Map?"}
        B -- ya --> C["return ChatMessage[]<br/>(maks 6, oldest first)"]
        B -- tidak --> D["return []"]
    end

    subgraph write["Akhir request: simpan riwayat"]
        E["append(sessionId, pesan user)"] --> F["push ke array"]
        F --> G["append(sessionId, pesan assistant)"]
        G --> H["summarizeForHistory(result)"]
        H --> I{"result.data ada<br/>& tidak kosong?"}
        I -- tidak --> J["simpan result.answer apa adanya"]
        I -- ya --> K{"ada kolom 'name'/'title'<br/>di baris pertama?"}
        K -- tidak --> L["answer + '[Mengembalikan N baris data]'"]
        K -- ya --> M["answer + '[Mengembalikan N hasil:<br/>label1, ..., label5, ...]'<br/>(maks 5 label)"]
        J & L & M --> N["push ke array"]
        N --> O{"panjang > 6?"}
        O -- ya --> P["splice: buang pesan tertua<br/>(sliding window FIFO)"]
        O -- tidak --> Q["selesai"]
        P --> Q
    end
```

### Penjelasan per fungsi

#### `InMemorySessionStore.getHistory(sessionId)`
- **Kenapa ada**: LLM stateless — follow-up ("yang mana yang dari Wardah?") hanya bisa
  dijawab jika konteks turn sebelumnya dikirim ulang. Fungsi ini menyediakan konteks
  tersebut. `?? []` menjamin kontrak interface (selalu array, tidak pernah
  `undefined`) sehingga pemanggil bebas null-check.
- **Kapan dipanggil**: sekali, di awal `execute()`.

#### `InMemorySessionStore.append(sessionId, message)`
- **Kenapa ada**: menulis riwayat dengan **sliding window** `maxMessages = 6`
  (3 pasang turn). Angka 6 adalah trade-off token: cukup untuk follow-up 1–2 langkah,
  tanpa membawa percakapan panjang yang tidak relevan ke setiap prompt.
- **Kenapa in-memory (Map), bukan Redis/DB**: sesuai scope exercise — disederhanakan
  secara sadar (terdokumentasi di README). Karena ada `SessionStoreInterface`,
  upgrade ke Redis = 1 class baru + 1 baris di container.
- **Kapan dipanggil**: dua kali di akhir `execute()` — turn user (mentah) lalu turn
  assistant (ringkasan).

#### `HandleChatMessageUseCase.summarizeForHistory(result)` (private)
- **Kenapa ada**: jawaban `data_query` membawa array rows yang bisa besar. Jika
  disimpan utuh, riwayat (yang ikut terkirim di **setiap** panggilan LLM berikutnya)
  membengkak. Fungsi ini menggantinya dengan ringkasan teks: jumlah baris + maksimal
  5 label (`SUMMARY_LABEL_KEYS = ["name", "title"]` — `name` cocok dengan skema asli;
  `title` jaring pengaman untuk alias yang mungkin dipilih LLM).
- **Hasilnya**: LLM tetap "ingat" apa yang baru ditampilkan (cukup untuk resolve
  referensi "itu/tersebut/yang tadi") dengan biaya token minimal.

---

## 6. Proses `GET /api/stats`

Endpoint kecil non-LLM yang mengisi bar statistik ("Total Produk", "Kampanye Aktif",
"Konversi") di UI.

### Flowchart

```mermaid
flowchart TD
    A["GET /api/stats"] --> B["StatsController.handle"]
    B --> C["1 query agregat hardcoded:<br/>COUNT(products), COUNT(campaigns aktif),<br/>SUM(clicks), SUM(conversions)"]
    C --> D["hitung avgConversionRate =<br/>conversions / clicks × 100<br/>(0 jika clicks = 0)"]
    D --> E["bulatkan 1 desimal"]
    E --> F["res.json({ totalProducts,<br/>activeCampaigns, avgConversionRate })"]
```

### Penjelasan

#### `StatsController.handle`
- **Kenapa ada**: stats bar butuh angka nyata tapi tidak butuh LLM — memakai jalur
  chat untuk ini boros dan lambat. Query-nya **ditulis tangan dan tetap** (bukan dari
  input user), sehingga **sengaja berada di luar jalur guardrail** — guardrail hanya
  untuk SQL yang tidak terpercaya (hasil LLM).
- **Kenapa pakai `sqliteConnection` (read-write), bukan readonly**: tidak ada
  kebutuhan keamanan di sini (query statis), dan koneksi itu sudah tersedia; satu
  scalar subquery `prepare().get()` mengembalikan keempat angka sekaligus.
- **Pembagian kerja**: DB menghitung agregat (COUNT/SUM); JS menghitung rasio +
  pembulatan 1 desimal (`Math.round(x * 10) / 10`) — presentasi angka adalah urusan
  aplikasi, bukan query.

---

## 7. Proses `GET /health`

```mermaid
flowchart LR
    A["GET /health"] --> B["healthRoutes handler"] --> C["res.json({ status: 'ok' })"]
```

- **Kenapa ada**: liveness check paling sederhana — dipakai manusia ("backend sudah
  nyala?"), Docker healthcheck, atau frontend untuk diagnosa. Tanpa controller karena
  tidak ada logic maupun dependency; inline handler di route sudah tepat.

---

## 8. Proses Migrate & Seed

Dijalankan via `npm run db:migrate && npm run db:seed` (lokal) atau otomatis oleh CMD
Dockerfile backend saat container start.

### Flowchart

```mermaid
flowchart TD
    subgraph migrate["db:migrate — migrate.ts"]
        A["buka sqliteConnection<br/>(read-write, WAL)"] --> B["CREATE TABLE IF NOT EXISTS audiences"]
        B --> C["CREATE TABLE IF NOT EXISTS products"]
        C --> D["CREATE TABLE IF NOT EXISTS campaigns"]
        D --> E["CREATE TABLE IF NOT EXISTS performance_metrics"]
        E --> F["log 'Migration complete' + close"]
    end

    subgraph seed["db:seed — seed.ts"]
        G["DELETE semua isi tabel<br/>+ reset sqlite_sequence"] --> H["insert 6 audiences"]
        H --> I["insert 15 products<br/>(harga 25rb–250rb, brand fiktif)"]
        I --> J["insert 60 campaigns<br/>(15 produk × 4 channel)"]
        J --> K["insert 70 performance_metrics<br/>(funnel realistis:<br/>impressions > clicks > conversions)"]
        K --> L["selesai — data deterministik"]
    end

    migrate --> seed
```

### Penjelasan

#### `migrate.ts`
- **Kenapa raw SQL, bukan drizzle-kit migration pipeline**: untuk 4 tabel yang tidak
  akan berevolusi selama exercise, `CREATE TABLE IF NOT EXISTS` itu deterministik,
  bisa diulang kapan saja, dan bebas dari satu lapisan tooling tambahan. DDL-nya
  sengaja **mencerminkan `schema.ts`** — jika schema berubah, dua tempat ini harus
  diubah bersama (trade-off yang diterima untuk kesederhanaan).
- **Urutan CREATE penting**: `audiences` dulu (dirujuk FK `products.target_audience_id`),
  lalu `products`, `campaigns`, `performance_metrics`.

#### `seed.ts`
- **Kenapa deterministik (array hardcoded + loop, tanpa random)**: jawaban demo harus
  **reproducible** — pertanyaan yang sama selalu menghasilkan data yang sama, di mesin
  siapa pun. Penting saat exercise dinilai.
- **Kenapa idempotent (DELETE + reset autoincrement dulu)**: `db:seed` aman dijalankan
  berulang — tidak menggandakan data, ID mulai dari 1 lagi.
- **Kenapa volumenya begini**: 15 produk dengan rentang harga lebar membuat filter
  "di bawah 100k" bermakna; 60 kampanye lintas 4 channel membuat agregasi/ranking
  menarik; metrik dibuat funnel-realistis agar jawaban LLM masuk akal.

---

## 9. Penanganan Error End-to-End

### Flowchart

```mermaid
flowchart TD
    A["Error terjadi di mana pun<br/>dalam jalur /api/chat"] --> B{"jenis error?"}

    B -- "fetch gagal / timeout 15 dtk<br/>(HttpAiServiceClient.post)" --> C["AiServiceUnavailableError"]
    C --> D["ChatController catch<br/>→ 503 'Asisten AI sedang tidak tersedia.<br/>Coba lagi sebentar lagi.'"]

    B -- "AI service balas non-2xx /<br/>payload tak sesuai kontrak" --> E["AiServiceResponseError"]
    E --> F["ChatController catch<br/>→ 502 'Asisten AI memberikan<br/>respons yang tidak terduga.'"]

    B -- "SQL ditolak guardrail" --> G["BUKAN error/exception!<br/>{ ok: false, reason } — alur normal"]
    G --> H["formatAnswer menerjemahkan reason<br/>→ 200 dengan jawaban ramah"]

    B -- "error tak terduga lain<br/>(bug, DB error, dll.)" --> I["next(err)"]
    I --> J["error handler terpusat di server.ts<br/>→ console.error + 500 'Internal server error'"]
```

### Filosofi

| Situasi | Mekanisme | Status | Kenapa begitu |
|---|---|---|---|
| AI service mati / timeout | `AiServiceUnavailableError` | **503** | Masalah ketersediaan upstream — client boleh retry nanti |
| AI service balas data rusak | `AiServiceResponseError` | **502** | Backend berperan sebagai gateway; upstream merespons tapi tidak sesuai kontrak |
| SQL ditolak guardrail | **bukan exception** — return value `{ok:false}` | **200** | Penolakan guardrail adalah **hasil bisnis yang valid** ("pertanyaan ini tidak bisa dijawab"), bukan kegagalan sistem; user tetap dapat jawaban ramah |
| Input request tidak valid | early return di controller | **400** | Kesalahan client, dicegah sebelum menyentuh business logic |
| Bug / error tak dikenal | `next(err)` → handler terpusat | **500** | Detail dicatat di log server; client hanya menerima pesan generik (tidak bocorkan internal) |

Dua error class di `application/errors.ts` diletakkan di **application layer** (bukan
infrastructure) karena merupakan bagian dari **kontrak `AiServiceInterface`** —
implementasi mana pun (HTTP, gRPC, mock) melempar error yang sama, dan controller
cukup mengenali dua tipe ini tanpa peduli transport di baliknya.
