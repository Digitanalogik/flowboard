/// <reference path="../types/pg.d.ts" />
import { Client } from 'pg';
import type { QueryCallback, QueryResult } from 'pg';

/** The message `pg` raises when its own `query_timeout` fires. */
export const QUERY_READ_TIMEOUT_MESSAGE = 'Query read timeout';

/**
 * BL-80: a client-side `query_timeout` rejects the caller and leaves the
 * connection alone. The statement keeps running on the server, so the
 * `ROLLBACK` that follows queues behind it, times out the same way and is
 * never sent: the connection goes back to the pool inside the old transaction.
 * When the server finally answers, every later query on that connection fails
 * with `25P02` "current transaction is aborted", and a later `COMMIT` can even
 * save a write the client was told had failed.
 *
 * `end()` on a client with an active query destroys the socket instead of
 * waiting (`pg/lib/client.js`), and `pg-pool` drops a client that is ending
 * instead of handing it out again (`pg-pool/index.js`). The pool then opens a
 * fresh connection.
 *
 * `pg` has a promise form and a callback form, and `pg-pool` uses the callback
 * one for `pool.query`, so both are watched here.
 */
export class TimeoutDroppingClient extends Client {
  query(
    sql: string,
    values?: unknown[] | QueryCallback,
    callback?: QueryCallback
  ): Promise<QueryResult> | void {
    if (typeof values === 'function') {
      return super.query(sql, this.watch(values));
    }
    if (typeof callback === 'function') {
      return super.query(sql, values, this.watch(callback));
    }
    const pending = super.query(sql, values);
    if (pending === undefined) return pending;
    return pending.catch((error: unknown) => {
      this.dropIfTimedOut(error);
      throw error;
    });
  }

  /** Reports the error exactly once, dropping the connection on a timeout. */
  private watch(callback: QueryCallback): QueryCallback {
    let settled = false;
    return (error, result) => {
      if (settled) return;
      settled = true;
      this.dropIfTimedOut(error);
      callback(error, result);
    };
  }

  private dropIfTimedOut(error: unknown): void {
    if (
      error instanceof Error &&
      error.message === QUERY_READ_TIMEOUT_MESSAGE
    ) {
      // Not awaited: ending must not delay the answer the caller is waiting
      // for, and a socket that is already gone resolves anyway.
      void this.end().catch(() => undefined);
    }
  }
}
