/// <reference lib="webworker" />
import type { ToBatchWorker } from './batch-protocol';
import { BatchRunner } from './batch-runner';

/** Einstiegspunkt eines Batch-Workers des Replikations-Pools (US-302). */
const scope = self as unknown as DedicatedWorkerGlobalScope;
const runner = new BatchRunner((msg) => {
  scope.postMessage(msg);
});
scope.onmessage = (ev: MessageEvent<ToBatchWorker>) => {
  runner.handle(ev.data);
};
