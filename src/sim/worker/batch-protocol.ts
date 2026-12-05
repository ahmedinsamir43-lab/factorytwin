import type { ReplicationResult } from '../experiment/batch';

/**
 * Nachrichten zwischen Replikations-Pool und Batch-Worker (US-302). Ein Worker erhält das
 * Szenario einmal und danach einzelne Replikationsaufträge; so verteilt der Pool dynamisch.
 */
export type ToBatchWorker =
  | { readonly type: 'init'; readonly scenario: unknown }
  | { readonly type: 'rep'; readonly seed: number; readonly replication: number };

export type FromBatchWorker =
  | { readonly type: 'rep'; readonly result: ReplicationResult }
  | { readonly type: 'error'; readonly replication?: number; readonly message: string };
