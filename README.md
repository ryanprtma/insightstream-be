# InsightStream Backend

Express + TypeScript API following Clean Architecture with manual Dependency
Injection (composition root pattern, no DI framework). Owns the SQLite database and
all SQL safety guardrails. The AI service (`../ai`) is stateless — this backend is the
only thing that talks to the database.

## Layers

```
src/
├── domain/                # Entities & value types (no framework deps)
│   ├── entities/           Product, Audience, Campaign, PerformanceMetric
│   └── chat/                Intent, ChatMessage
├── application/           # Use cases & ports (interfaces)
│   ├── ports/               AiServicePort, QueryExecutorPort,
│   │                         SchemaProviderPort, SessionStorePort
│   ├── usecases/            HandleChatMessageUseCase
│   └── errors.ts            AiServiceUnavailableError, AiServiceResponseError
├── infrastructure/        # Adapters — implementations of the ports above
│   ├── db/                   Drizzle schema (= guardrail whitelist source of
│   │                          truth), client, readonly client, migrate, seed
│   ├── repositories/         SqliteQueryExecutor, StaticSchemaProvider
│   ├── security/             SqlGuardrailValidator
│   ├── session/               InMemorySessionStore
│   ├── ai/                    HttpAiServiceClient (calls the FastAPI service)
│   └── http/                  Express server, routes, controllers
├── composition/
│   └── container.ts        # buildContainer(): wires every adapter into the
│                              use case and controllers — the only place that
│                              knows about concrete implementations
└── config/env.ts           # process.env access
```

Dependencies always point inward: `infrastructure` depends on `application`, which
depends on `domain`. Nothing in `application`/`domain` imports from
`infrastructure` — they only see the port interfaces.

## API

```
POST /api/chat
  body: { sessionId: string, message: string }
  res:  { intent: "data_query"|"general"|"clarification",
          answer: string,
          data?: Record<string, unknown>[],
          sql?: string }

POST /api/chat/stream
  body: { sessionId: string, message: string }
  res:  Server-Sent Events (text/event-stream):
        event: meta  -> { intent, data?, sql? }   (sekali, di awal)
        event: chunk -> { text }                   (berulang, potongan jawaban)
        event: done  -> {}                         (akhir stream)
        event: error -> { message }                (jika stream terputus)
  Catatan: intent/SQL/guardrail/eksekusi selesai dulu sebelum stream dimulai,
  sehingga kegagalan pra-stream tetap dibalas 400/502/503 JSON biasa.

GET /api/stats
  res: { totalProducts: number, activeCampaigns: number, avgConversionRate: number }

GET /health
  res: { status: "ok" }
```

## SQL guardrail (`src/infrastructure/security/SqlGuardrailValidator.ts`)

The AI service generates SQL as **text only** — it never executes anything. Every
generated query is parsed and validated here before it touches the database:

1. Exactly one statement, and it must be a `SELECT`.
2. A denylist regex blocks write/DDL keywords (`insert`, `update`, `delete`, `drop`,
   `alter`, `create`, `replace`, `truncate`, `attach`, `detach`, `pragma`, `vacuum`,
   `reindex`) as defense-in-depth alongside the AST type check.
3. Every table referenced (including aliases, across `JOIN`s) must be one of
   `audiences`, `products`, `campaigns`, `performance_metrics` — defined once in
   `src/infrastructure/db/schema.ts` (`DB_SCHEMA` / `ALLOWED_TABLES`).
4. Every column referenced must be in that table's whitelist (`ALLOWED_COLUMNS`),
   resolved through table aliases.
5. If the query has no `LIMIT` or `LIMIT > 100`, it is rewritten to `LIMIT 100`.
6. As a final layer, queries execute on a SQLite connection opened with
   `{ readonly: true }` (`src/infrastructure/db/readonlyClient.ts`), so even a query
   that slipped past validation could not mutate data.

`schema.ts` is the **single source of truth** — both the guardrail whitelist and the
schema description sent to the AI service (`StaticSchemaProvider`) are derived from
`DB_SCHEMA`, so they cannot drift apart.

## Context management

`HandleChatMessageUseCase` sends the last 6 messages (3 user/assistant pairs) of
session history to the AI service on every request. Assistant turns that returned
data rows are stored as a **compact text summary** (e.g.
`"[Returned 5 produk: Hydra Glow Serum, ...]"`), not the full row array, so follow-up
questions like "Yang mana yang dari Wardah?" can be resolved without bloating the
prompt.

## Setup

```bash
npm install
cp .env.example .env
npm run db:migrate   # creates tables
npm run db:seed      # deterministic seed data (idempotent)
npm run dev          # http://localhost:4000
```

## Testing

```bash
npm test
```

- `test/sqlGuardrail.test.ts` — required test: valid SELECT passes, write/DDL
  rejected, multi-statement rejected, unknown table/column rejected, missing `LIMIT`
  injected, `LIMIT > 100` capped, JOIN with aliases resolved correctly.
- `test/handleChatMessage.usecase.test.ts` — orchestration with mocked ports
  (data_query happy path, guardrail-rejection path, general-intent path, history
  appended correctly).

## Environment variables

See `.env.example`:

| Variable         | Description                              |
|-------------------|-------------------------------------------|
| `PORT`            | Express port (default 4000)               |
| `DATABASE_URL`    | Path to the SQLite file                   |
| `AI_SERVICE_URL`  | Base URL of the AI service (FastAPI)      |
