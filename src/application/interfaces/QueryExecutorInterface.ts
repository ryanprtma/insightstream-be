export interface QueryExecutorInterface {
  /** Executes a SQL string that has already passed SqlGuardrailValidator. */
  execute(sql: string): Record<string, unknown>[];
}
