// Database adapters. Both expose the same small interface used everywhere:
//   query(text, params) -> { rows }
//   exec(script)        -> runs a multi-statement script
//   tx(fn)              -> runs fn(txAdapter) inside BEGIN/COMMIT, rolls back on throw
//   close()

/** Wrap an embedded PGlite instance (Node file storage, memory, or browser IndexedDB). */
export function pgliteAdapter(pg) {
  const wrap = (q) => ({
    query: (text, params = []) => q.query(text, params),
    exec: (sql) => q.exec(sql),
  });
  return {
    kind: 'pglite',
    ...wrap(pg),
    tx: (fn) => pg.transaction((t) => fn({ ...wrap(t), tx: (f) => f(wrap(t)) })),
    close: () => pg.close(),
  };
}

/** Wrap a node-postgres Pool (Docker Compose / production). */
export function pgPoolAdapter(pool) {
  const wrap = (c) => ({
    query: (text, params = []) => c.query(text, params),
    exec: (sql) => c.query(sql),
  });
  return {
    kind: 'postgres',
    ...wrap(pool),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const inner = wrap(client);
        const result = await fn({ ...inner, tx: (f) => f(inner) });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}
