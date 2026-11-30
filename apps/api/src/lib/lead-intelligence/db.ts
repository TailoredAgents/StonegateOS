import { AsyncLocalStorage } from "node:async_hooks";
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import type { TeamMutationTransaction } from "@/lib/team-mutation";
// The TA SQL is retained as parameterized statements, executed on Stonegate's
// existing Drizzle connection. Never interpolate parameter values into SQL text.
export type Row = Record<string, unknown>;
export type Database = {
  query: <T extends object = Row>(
    text: string,
    values?: unknown[],
  ) => Promise<{
    rows: T[];
    rowCount: number;
  }>;
};
const context = new AsyncLocalStorage<TeamMutationTransaction>();
export function statement(text: string, values: unknown[] = []): SQL {
  const chunks: SQL[] = [];
  let offset = 0;
  for (const m of text.matchAll(/\$(\d+)/g)) {
    chunks.push(sql.raw(text.slice(offset, m.index)));
    const index = Number(m[1]) - 1;
    if (index >= values.length || values[index] === undefined)
      throw Error("Missing SQL parameter");
    const value =
      values[index] instanceof Date
        ? values[index].toISOString()
        : values[index];
    chunks.push(sql`${value}`);
    offset = m.index + m[0].length;
  }
  chunks.push(sql.raw(text.slice(offset)));
  return sql.join(chunks, sql.raw(""));
}
export function getDatabasePool(): Database {
  return {
    async query<T extends object = Row>(text: string, values: unknown[] = []) {
      const rows = await (context.getStore() ?? getDb()).execute(
        statement(text, values),
      );
      return { rows: [...rows] as T[], rowCount: rows.length };
    },
  };
}
export async function transaction<T>(
  work: (db: Database) => Promise<T>,
): Promise<T> {
  if (context.getStore()) return work(getDatabasePool());
  return getDb().transaction((tx) =>
    context.run(tx, () => work(getDatabasePool())),
  );
}
export function inTransaction<T>(
  tx: TeamMutationTransaction,
  work: () => Promise<T>,
) {
  return context.run(tx, work);
}
export const WORKSPACE = "00000000-0000-4000-8000-000000000001";
