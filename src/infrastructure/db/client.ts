import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";
import { env } from "../../config/env";

// better-sqlite3 creates the file but not its folder (e.g. /app/data in a
// fresh container with no volume mounted yet).
mkdirSync(dirname(env.databaseUrl), { recursive: true });

// read-write connection: migrations, seeding, stats
const sqlite = new Database(env.databaseUrl);
sqlite.pragma("journal_mode = WAL");

export const db = drizzle(sqlite, { schema });
export const sqliteConnection = sqlite;
