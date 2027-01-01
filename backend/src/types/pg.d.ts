/**
 * The `pg` package ships no type declarations and the project does not depend
 * on `@types/pg`. This declares only what the readiness probe uses (BL-80):
 * one `Pool` with a query, the idle-client error listener and `end()`.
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
  }

  export interface QueryResult {
    rows: unknown[];
    rowCount: number | null;
  }

  export class Pool {
    constructor(config?: PoolConfig);
    query(sql: string): Promise<QueryResult>;
    on(event: 'error', listener: (error: Error) => void): this;
    end(): Promise<void>;
  }
}
