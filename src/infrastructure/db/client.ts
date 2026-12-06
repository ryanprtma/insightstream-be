import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";
import { env } from "../../config/env";

// read-write connection: migrations, seeding, stats
const sqlite = new Database(env.databaseUrl);
sqlite.pragma("journal_mode = WAL");

export const db = drizzle(sqlite, { schema });
export const sqliteConnection = sqlite;
