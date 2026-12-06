import Database from "better-sqlite3";
import { QueryExecutorInterface } from "../../application/interfaces/QueryExecutorInterface";

export class SqliteQueryExecutor implements QueryExecutorInterface {
  constructor(private readonly connection: Database.Database) {}

  execute(sql: string): Record<string, unknown>[] {
    const statement = this.connection.prepare(sql);
    return statement.all() as Record<string, unknown>[];
  }
}
