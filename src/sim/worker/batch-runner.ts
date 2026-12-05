import { scenarioSchema, type Scenario } from '../../domain/schema/scenario';
import { runReplication } from '../experiment/batch';
import type { FromBatchWorker, ToBatchWorker } from './batch-protocol';

/** Logik des Batch-Workers, ohne Browser testbar. */
export class BatchRunner {
  private scenario: Scenario | undefined;

  constructor(private readonly post: (msg: FromBatchWorker) => void) {}

  handle(msg: ToBatchWorker): void {
    if (msg.type === 'init') {
      const parsed = scenarioSchema.safeParse(msg.scenario);
      if (!parsed.success) {
        this.post({ type: 'error', message: 'Szenario ungültig' });
        return;
      }
      this.scenario = parsed.data;
      return;
    }
    if (!this.scenario) {
      this.post({ type: 'error', replication: msg.replication, message: 'Kein Szenario geladen' });
      return;
    }
    try {
      this.post({ type: 'rep', result: runReplication(this.scenario, msg.seed, msg.replication) });
    } catch (e) {
      this.post({
        type: 'error',
        replication: msg.replication,
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }
}
