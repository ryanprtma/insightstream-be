import { Parser } from "node-sql-parser";
import { ALLOWED_COLUMNS, ALLOWED_TABLES, AllowedTable } from "../db/schema";

export type GuardrailResult = { ok: true; safeSql: string } | { ok: false; reason: string };

const MAX_ROW_LIMIT = 100;

const FORBIDDEN_KEYWORDS = [
  "insert",
  "update",
  "delete",
  "drop",
  "alter",
  "create",
  "replace",
  "truncate",
  "attach",
  "detach",
  "pragma",
  "vacuum",
  "reindex",
];

export class SqlGuardrailValidator {
  private parser = new Parser();

  validate(rawSql: string): GuardrailResult {
    const trimmed = rawSql.trim().replace(/;+\s*$/, "");

    if (trimmed.length === 0) {
      return { ok: false, reason: "Query kosong." };
    }

    if (trimmed.includes(";")) {
      return { ok: false, reason: "Hanya satu statement SQL yang diizinkan." };
    }

    const lowered = trimmed.toLowerCase();
    for (const keyword of FORBIDDEN_KEYWORDS) {
      if (new RegExp(`\\b${keyword}\\b`).test(lowered)) {
        return { ok: false, reason: `Operasi '${keyword.toUpperCase()}' tidak diizinkan. Hanya SELECT yang diperbolehkan.` };
      }
    }

    let ast;
    try {
      ast = this.parser.astify(trimmed, { database: "sqlite" });
    } catch {
      return { ok: false, reason: "Query tidak valid secara sintaks SQL." };
    }

    if (Array.isArray(ast)) {
      return { ok: false, reason: "Hanya satu statement SQL yang diizinkan." };
    }

    if (ast.type !== "select") {
      return { ok: false, reason: "Hanya query SELECT yang diizinkan." };
    }

    const tableCheck = this.validateTables(ast.from);
    if (!tableCheck.ok) {
      return tableCheck;
    }

    const allowedColumnsForQuery = new Set<string>();
    for (const table of tableCheck.tables) {
      for (const column of ALLOWED_COLUMNS[table]) {
        allowedColumnsForQuery.add(column);
      }
    }

    const astRecord = ast as unknown as Record<string, unknown>;

    for (const alias of collectSelectAliases(astRecord)) {
      allowedColumnsForQuery.add(alias);
    }

    const columnCheck = this.validateColumns(astRecord, tableCheck.aliasToTable, allowedColumnsForQuery);
    if (!columnCheck.ok) {
      return columnCheck;
    }

    this.enforceLimit(astRecord);

    let safeSql: string;
    try {
      safeSql = this.parser.sqlify(ast, { database: "sqlite" });
    } catch {
      return { ok: false, reason: "Gagal memproses ulang query." };
    }

    return { ok: true, safeSql };
  }

  private validateTables(
    from: unknown,
  ): { ok: true; tables: AllowedTable[]; aliasToTable: Map<string, AllowedTable> } | { ok: false; reason: string } {
    if (!Array.isArray(from) || from.length === 0) {
      return { ok: false, reason: "Query harus memiliki klausa FROM dengan tabel yang valid." };
    }

    const tables: AllowedTable[] = [];
    const aliasToTable = new Map<string, AllowedTable>();
    for (const item of from as Record<string, unknown>[]) {
      if (item.expr) {
        return { ok: false, reason: "Subquery tidak diizinkan." };
      }
      const tableName = String(item.table ?? "").toLowerCase();
      if (!ALLOWED_TABLES.includes(tableName as AllowedTable)) {
        return { ok: false, reason: `Tabel '${tableName}' tidak dikenali atau tidak diizinkan.` };
      }
      tables.push(tableName as AllowedTable);
      aliasToTable.set(tableName, tableName as AllowedTable);
      if (typeof item.as === "string" && item.as.length > 0) {
        aliasToTable.set(item.as.toLowerCase(), tableName as AllowedTable);
      }
    }

    return { ok: true, tables, aliasToTable };
  }

  private validateColumns(
    ast: Record<string, unknown>,
    aliasToTable: Map<string, AllowedTable>,
    allowedColumns: Set<string>,
  ): { ok: true } | { ok: false; reason: string } {
    const columnRefs: { table: string | null; column: string }[] = [];
    collectColumnRefs(ast, columnRefs);

    for (const ref of columnRefs) {
      if (ref.column === "*") {
        continue;
      }
      if (ref.table) {
        const table = aliasToTable.get(ref.table.toLowerCase());
        if (!table) {
          return { ok: false, reason: `Tabel/alias '${ref.table}' tidak ada dalam query atau tidak diizinkan.` };
        }
        if (!ALLOWED_COLUMNS[table].includes(ref.column)) {
          return { ok: false, reason: `Kolom '${ref.column}' tidak dikenali pada tabel '${table}'.` };
        }
      } else if (!allowedColumns.has(ref.column)) {
        return { ok: false, reason: `Kolom '${ref.column}' tidak dikenali atau tidak diizinkan.` };
      }
    }

    return { ok: true };
  }

  private enforceLimit(ast: Record<string, unknown>): void {
    const limit = ast.limit as { seperator?: string; value?: { type: string; value: number }[] } | null | undefined;

    if (!limit || !Array.isArray(limit.value) || limit.value.length === 0) {
      ast.limit = {
        seperator: "",
        value: [{ type: "number", value: MAX_ROW_LIMIT }],
      };
      return;
    }

    const current = limit.value[0]?.value ?? MAX_ROW_LIMIT;
    if (current > MAX_ROW_LIMIT) {
      limit.value[0].value = MAX_ROW_LIMIT;
    }
  }
}

// SELECT aliases (e.g. `SUM(x) AS total`) may be referenced in ORDER BY/GROUP BY/HAVING
function collectSelectAliases(ast: Record<string, unknown>): string[] {
  const columns = ast.columns;
  if (!Array.isArray(columns)) {
    return [];
  }

  const aliases: string[] = [];
  for (const col of columns as Record<string, unknown>[]) {
    if (typeof col.as === "string" && col.as.length > 0) {
      aliases.push(col.as);
    }
  }
  return aliases;
}

function collectColumnRefs(node: unknown, out: { table: string | null; column: string }[]): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectColumnRefs(item, out);
    }
    return;
  }

  if (node === null || typeof node !== "object") {
    return;
  }

  const obj = node as Record<string, unknown>;

  if (obj.type === "column_ref") {
    const column = obj.column;
    const table = (obj.table as string | null) ?? null;
    if (typeof column === "string") {
      out.push({ table, column });
    } else if (column && typeof column === "object" && "value" in (column as object)) {
      // some dialects wrap star/expr columns
      out.push({ table, column: String((column as { value: unknown }).value) });
    }
    return;
  }

  for (const value of Object.values(obj)) {
    collectColumnRefs(value, out);
  }
}
