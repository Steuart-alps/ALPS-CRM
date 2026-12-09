import pg from "pg";

// Dates come back as plain "YYYY-MM-DD" strings so nothing shifts with time zones.
pg.types.setTypeParser(1082, (v: string) => v);

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is not set");
}

export const pool = new pg.Pool({
  connectionString,
  max: 5,
  ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined,
});

// When the database restarts (Render maintenance, usually in the small hours) it
// closes the pool's idle connections. Without a listener that error stops the
// whole app; with one, the pool drops the dead connection and opens a fresh one
// for the next query.
pool.on("error", (err) => {
  console.error("database connection lost (will reconnect on next query):", err.message);
});

// At start-up the database may still be coming back from a restart, so wait for
// it (up to about two minutes) instead of exiting straight away.
export async function waitForDatabase(attempts = 24, delayMs = 5000): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      await pool.query("select 1");
      return;
    } catch (err: any) {
      if (i >= attempts) throw err;
      console.error(`database not ready (attempt ${i}/${attempts}): ${err?.message ?? err}`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

export async function query<T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await pool.query<T>(text, params);
  return res.rows;
}

export async function one<T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []): Promise<T | undefined> {
  const rows = await query<T>(text, params);
  return rows[0];
}

export async function tx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}
