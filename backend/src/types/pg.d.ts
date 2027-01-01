/**
 * The `pg` package ships no type declarations and the project does not depend
 * on `@types/pg`. This declares only what the readiness probe and the timeout
 * client (BL-80) use: a `Pool` with a query, the idle-client error listener
 * and `end()`, and the `Client` a pool is built from.
 */
declare module 'pg' {
  export interface PoolConfig {
    host?: string;
    port?: number;
    user?: string;
    password?: string;
    database?: string;
    ssl?: false | { ca?: Buffer; rejectUnauthorized: boolean };
    max?: number;
    idleTimeoutMillis?: number;
    connectionTimeoutMillis?: number;
    statement_timeout?: number;
    query_timeout?: number;
    application_name?: string;
    /** Replaces the client a pool creates; see `TimeoutDroppingClient`. */
    Client?: new (config?: PoolConfig) => Client;
  }

  export interface QueryResult {
    rows: unknown[];
    rowCount: number | null;
  }

  export type QueryCallback = (error: Error | null, result?: QueryResult) => void;

  export class Client {
    constructor(config?: PoolConfig);
    query(
      sql: string,
      values?: unknown[] | QueryCallback,
      callback?: QueryCallback
    ): Promise<QueryResult> | void;
    on(event: 'error', listener: (error: Error) => void): this;
    /** Ends the connection; destroys the socket while a query is active. */
    end(): Promise<void>;
  }

  export class Pool {
    constructor(config?: PoolConfig);
    query(sql: string): Promise<QueryResult>;
    on(event: 'error', listener: (error: Error) => void): this;
    end(): Promise<void>;
  }
}
