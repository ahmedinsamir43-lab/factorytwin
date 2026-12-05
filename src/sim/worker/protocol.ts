import type { RunResult, Snapshot } from '../model/factory-model';

/**
 * Nachrichtenprotokoll zwischen Hauptthread und Simulations-Worker (ADR-0001).
 * Nur strukturiert klonbare Daten; keine Klasseninstanzen.
 */
export type ToWorker =
  | {
      readonly type: 'init';
      readonly scenario: unknown;
      readonly seed?: number;
      readonly replication?: number;
    }
  | { readonly type: 'run'; readonly speed: number }
  | { readonly type: 'setSpeed'; readonly speed: number }
  | { readonly type: 'pause' }
  | { readonly type: 'step' }
  | { readonly type: 'runToEnd' };

export type RunStatus = 'ready' | 'running' | 'paused' | 'finished';

export type FromWorker =
  | { readonly type: 'ready'; readonly endTime: number; readonly warmUpS: number }
  | {
      readonly type: 'error';
      readonly message: string;
      readonly issues?: readonly { path: string; message: string }[];
    }
  | {
      readonly type: 'snapshot';
      readonly snapshot: Snapshot;
      readonly status: RunStatus;
      /** Tatsächlich erreichter Zeitraffer (Simulationszeit je Wanduhrzeit). */
      readonly actualSpeed: number;
    }
  | { readonly type: 'finished'; readonly result: RunResult };

/** Zulässiger Zeitraffer (Pause = eigener Befehl). */
export const MIN_SPEED = 1;
export const MAX_SPEED = 1000;

export function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return MIN_SPEED;
  return Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed));
}
