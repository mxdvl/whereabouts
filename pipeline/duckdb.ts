import { type DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import { z } from "zod";

/** Run `use` against a fresh in-memory DuckDB, always closing it afterwards. */
export async function withDuckDB<T>(use: (connection: DuckDBConnection) => Promise<T>): Promise<T> {
  const instance = await DuckDBInstance.create(":memory:");
  const connection = await instance.connect();
  try {
    return await use(connection);
  } finally {
    connection.closeSync();
    instance.closeSync();
  }
}

/**
 * Run a query and validate every row. DuckDB returns BIGINT as strings in
 * JSON mode, so schemas should use `z.coerce.number()` for counts.
 */
export async function query<T>(
  connection: DuckDBConnection,
  schema: z.ZodType<T>,
  sql: string,
): Promise<readonly T[]> {
  const reader = await connection.runAndReadAll(sql);
  return z.array(schema).parse(reader.getRowObjectsJson());
}

/** A single count. */
export async function count(connection: DuckDBConnection, sql: string): Promise<number> {
  const [row] = await query(connection, z.object({ n: z.coerce.number() }), sql);
  if (!row) throw new Error(`No result: ${sql}`);
  return row.n;
}

export const sqlString = (value: string) => `'${value.replaceAll("'", "''")}'`;
export const sqlIdentifier = (value: string) => `"${value.replaceAll('"', '""')}"`;
