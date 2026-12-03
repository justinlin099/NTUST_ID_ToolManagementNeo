import { DatabaseSync, backup } from 'node:sqlite';

/** Small adapter over the SQLite bundled with Node/Electron; no native addon build. */
export default class Database {
  raw: DatabaseSync;
  private depth = 0;
  constructor(path: string, options: { readonly?: boolean } = {}) {
    this.raw = new DatabaseSync(path, { readOnly: options.readonly ?? false });
  }
  prepare(sql: string) {
    return this.raw.prepare(sql);
  }
  exec(sql: string) {
    return this.raw.exec(sql);
  }
  pragma(sql: string) {
    return this.raw.prepare(`PRAGMA ${sql}`).all();
  }
  close() {
    this.raw.close();
  }
  async backup(path: string) {
    await backup(this.raw, path);
  }
  transaction<T>(fn: () => T): () => T {
    return () => {
      const level = this.depth++;
      const savepoint = `tx_${level}`;
      try {
        this.exec(level === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${savepoint}`);
        const result = fn();
        this.exec(level === 0 ? 'COMMIT' : `RELEASE ${savepoint}`);
        return result;
      } catch (error) {
        try {
          this.exec(level === 0 ? 'ROLLBACK' : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
        } catch {
          /* Preserve the original failure. */
        }
        throw error;
      } finally {
        this.depth--;
      }
    };
  }
}
