/** Ereignistypen des Fabrikmodells (ADR-0003). */
export type ModelEvent =
  | { readonly k: 'arrival'; readonly line: number }
  | { readonly k: 'taktDue'; readonly line: number }
  | { readonly k: 'processEnd'; readonly line: number; readonly station: number }
  | { readonly k: 'tuggerDeparture'; readonly route: number }
  | { readonly k: 'tuggerTaskDone'; readonly route: number }
  | { readonly k: 'pickDone'; readonly route: number; readonly picker: number }
  | { readonly k: 'forkliftTaskDone'; readonly vehicle: number }
  | { readonly k: 'truckArrival'; readonly window: number }
  | { readonly k: 'truckReady'; readonly truck: number; readonly receiver: number }
  | { readonly k: 'trafficGrant'; readonly agent: string }
  | { readonly k: 'breakdown'; readonly res: string }
  | { readonly k: 'vehicleRecovered'; readonly agent: string }
  | { readonly k: 'replacementDue'; readonly vehicle: number }
  | { readonly k: 'repaired'; readonly res: string }
  | { readonly k: 'calendarTick' }
  | { readonly k: 'disruption'; readonly index: number }
  | { readonly k: 'resolveDeadlock'; readonly index: number }
  | { readonly k: 'jisArrival'; readonly supply: number; readonly rack: number }
  | { readonly k: 'jisEmergency'; readonly line: number; readonly station: number }
  | { readonly k: 'warmUpEnd' }
  | { readonly k: 'endOfRun' };

/** `blocked`: wartet vor einem belegten Wegsegment (US-204); `down`: Störung (US-205). */
export type VehicleState =
  | 'idle'
  | 'travelLoaded'
  | 'travelEmpty'
  | 'handling'
  | 'blocked'
  | 'down'
  | 'break'
  | 'offShift'
  | 'unstaffed';

export interface Motion {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly t0: number;
  readonly t1: number;
}

/** Ereignis-Beschreibung für Protokoll-Hash und Fehlersuche. */
export function describeEvent(e: ModelEvent): { type: string; entityId: string } {
  const entity =
    'line' in e
      ? String(e.line)
      : 'route' in e
        ? String(e.route)
        : 'vehicle' in e
          ? `F${String(e.vehicle)}`
          : 'window' in e
            ? `W${String(e.window)}`
            : 'truck' in e
              ? `LKW${String(e.truck)}`
              : 'agent' in e
                ? e.agent
                : 'res' in e
                  ? e.res
                  : 'rack' in e
                    ? `J${String(e.supply)}-${String(e.rack)}`
                    : '-';
  return { type: e.k, entityId: entity };
}
