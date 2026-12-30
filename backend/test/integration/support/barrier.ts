import { DataSource, EntityManager } from 'typeorm';

/**
 * One-shot rendezvous for concurrent database sessions. Each participant
 * calls {@link TransactionBarrier.arrive} inside its own open transaction;
 * every participant's promise resolves once the final one arrives, so the
 * interleaving after that point is deterministic. `WS-1` ordering and
 * partial-`PATCH` probes (`BL-07`, `BL-29`) use this to force two concurrent
 * transactions to hold their locks before either renumbers or patches.
 */
export class TransactionBarrier {
  private readonly parties: number;
  private arrived = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(parties: number) {
    if (!Number.isInteger(parties) || parties < 1) {
      throw new RangeError('TransactionBarrier requires at least one party');
    }
    this.parties = parties;
  }

  arrive(): Promise<void> {
    this.arrived += 1;
    if (this.arrived < this.parties) {
      return new Promise<void>(resolve => this.waiters.push(resolve));
    }
    const waiters = this.waiters.splice(0);
    for (const resolve of waiters) {
      resolve();
    }
    return Promise.resolve();
  }
}

/**
 * Runs `work` inside a transaction on `dataSource`, holding the transaction
 * open until every barrier participant has also entered its transaction.
 */
export async function barrieredTransaction<T>(
  dataSource: DataSource,
  barrier: TransactionBarrier,
  work: (manager: EntityManager) => Promise<T>
): Promise<T> {
  return dataSource.transaction(async manager => {
    await barrier.arrive();
    return work(manager);
  });
}
