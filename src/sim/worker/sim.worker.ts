/// <reference lib="webworker" />
import type { ToWorker } from './protocol';
import { SimRunner } from './runner';

/** Einstiegspunkt des Web Workers; die Logik liegt testbar in SimRunner. */
const scope = self as unknown as DedicatedWorkerGlobalScope;
const runner = new SimRunner(
  (msg) => {
    scope.postMessage(msg);
  },
  {
    now: () => performance.now(),
    setTimer: (cb, ms) => {
      setTimeout(cb, ms);
    },
  },
);
scope.onmessage = (ev: MessageEvent<ToWorker>) => {
  runner.handle(ev.data);
};
