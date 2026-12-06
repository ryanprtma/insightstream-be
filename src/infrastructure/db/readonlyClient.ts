import Database from "better-sqlite3";
import { env } from "../../config/env";

// LLM-generated SQL runs on this connection; writes fail at the driver level
export const readonlyConnection = new Database(env.databaseUrl, { readonly: true, fileMustExist: true });
