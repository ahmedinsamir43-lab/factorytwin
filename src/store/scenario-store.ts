import { applyPatches, enablePatches, produceWithPatches, type Patch } from 'immer';
import { create } from 'zustand';
import type { LayoutObject, Scenario, TrafficWay } from '../domain/schema/scenario';
import { checkLayout, type Violation } from '../domain/layout-rules/collisions';
import * as levers from '../domain/planning/levers';
import type { ConstraintStatus } from '../game/constraints';
import type { PlaceKind } from '../render/scene';

enablePatches();

/** Ein Editorbefehl mit Patches für Undo/Redo (ADR-0008). */
interface HistoryEntry {
  readonly label: string;
  readonly patches: Patch[];
  readonly inverse: Patch[];
}

export const HISTORY_LIMIT = 200;

/**
 * Prüfung jeder Änderung vor der Übernahme (Missionsrestriktionen, US-402). Liefert die
 * Restriktionen, die die Änderung neu verletzt; eine nicht leere Liste verwirft die Änderung.
 */
export type EditGuard = (prev: Scenario, next: Scenario) => readonly ConstraintStatus[];

/**
 * Strukturierte Bezeichnung einer Änderung für Meldungen in der Oberfläche (übersetzbar, mit
 * Bezeichnungen statt interner IDs; UI-Review US-402 H1).
 */
export type EditAction =
  | { readonly kind: 'move' | 'rotate' | 'delete' | 'place'; readonly objectId: string }
  | { readonly kind: 'wayAdd' | 'wayChange' | 'wayDelete' }
  | { readonly kind: 'cards'; readonly pointOfUseId: string; readonly partNo: string }
  | { readonly kind: 'cycle'; readonly routeId: string }
  | { readonly kind: 'staff'; readonly role: levers.PersonnelRole; readonly delta: number }
  | { readonly kind: 'vehicleAdd' | 'vehicleRemove'; readonly typeId: string }
  | { readonly kind: 'import' };

/** Bezeichnung einer Änderung: Text für den Verlauf und optional strukturiert für Meldungen. */
export type EditLabel = string | { readonly text: string; readonly action: EditAction };

/** Zuletzt abgelehnte Änderung mit Gründen; `seq` unterscheidet gleichlautende Ablehnungen. */
export interface Rejection {
  readonly label: string;
  readonly action?: EditAction;
  readonly reasons: readonly ConstraintStatus[];
  readonly seq: number;
}

export interface ScenarioState {
  scenario: Scenario | undefined;
  violations: Violation[];
  past: HistoryEntry[];
  future: HistoryEntry[];
  /** Zähler, der bei jeder Änderung steigt (für Autosave und Neuaufbau der Szene). */
  revision: number;
  guard: EditGuard | undefined;
  rejection: Rejection | undefined;
  /** Prüfung setzen oder entfernen; `load` entfernt sie ebenfalls. */
  setGuard(guard: EditGuard | undefined): void;
  dismissRejection(): void;
  load(scenario: Scenario): void;
  /** Übernimmt die Änderung; `false`, wenn eine Missionsrestriktion sie abgelehnt hat. */
  apply(label: EditLabel, recipe: (draft: Scenario) => void): boolean;
  undo(): void;
  redo(): void;
  moveObject(id: string, x: number, y: number): void;
  rotateObject(id: string): void;
  /** Löschen ist nur zulässig, wenn kein Routenstart und kein Fahrzeug-Heimatpunkt betroffen ist. */
  canDelete(id: string): boolean;
  deleteObject(id: string): void;
  /** Neuer beidseitiger Fahrweg (3 m) zwischen zwei Punkten auf dem 0,5-m-Raster. */
  addWay(from: { x: number; y: number }, to: { x: number; y: number }): void;
  deleteWay(id: string): void;
  updateWay(id: string, patch: Partial<Pick<TrafficWay, 'widthM' | 'direction' | 'usage'>>): void;
  /** Neues Objekt an (x, y) platzieren; liefert die neue ID. */
  addObject(kind: PlaceKind, x: number, y: number): string | undefined;
  // Planungshebel (US-402)
  setKanbanCards(pointOfUseId: string, partNo: string, cards: number): void;
  setTuggerCycle(routeId: string, minutes: number): void;
  setBaseHeadcount(role: levers.PersonnelRole, count: number): void;
  addVehicle(typeId: string): void;
  removeVehicle(typeId: string): void;
}

function clampRectInto(obj: LayoutObject, widthM: number, depthM: number, x: number, y: number) {
  return {
    x: Math.max(0, Math.min(widthM - obj.rect.w, Math.round(x))),
    y: Math.max(0, Math.min(depthM - obj.rect.h, Math.round(y))),
  };
}

export const useScenarioStore = create<ScenarioState>()((set, get) => ({
  scenario: undefined,
  violations: [],
  past: [],
  future: [],
  revision: 0,
  guard: undefined,
  rejection: undefined,

  setGuard(guard) {
    set({ guard, rejection: undefined });
  },

  dismissRejection() {
    set({ rejection: undefined });
  },

  load(scenario) {
    set((s) => ({
      scenario,
      violations: checkLayout(scenario),
      past: [],
      future: [],
      revision: s.revision + 1,
      guard: undefined,
      rejection: undefined,
    }));
  },

  apply(edit, recipe) {
    const label = typeof edit === 'string' ? edit : edit.text;
    const action = typeof edit === 'string' ? undefined : edit.action;
    const current = get().scenario;
    if (!current) return false;
    const [next, patches, inverse] = produceWithPatches(current, recipe);
    if (patches.length === 0) return true;
    const reasons = get().guard?.(current, next) ?? [];
    if (reasons.length > 0) {
      set((s) => ({ rejection: { label, action, reasons, seq: (s.rejection?.seq ?? 0) + 1 } }));
      return false;
    }
    set((s) => ({
      rejection: undefined,
      scenario: next,
      violations: checkLayout(next),
      past: [...s.past, { label, patches, inverse }].slice(-HISTORY_LIMIT),
      future: [],
      revision: s.revision + 1,
    }));
    return true;
  },

  undo() {
    const { scenario, past } = get();
    const entry = past[past.length - 1];
    if (!scenario || !entry) return;
    const prev = applyPatches(scenario, entry.inverse);
    set((s) => ({
      rejection: undefined,
      scenario: prev,
      violations: checkLayout(prev),
      past: s.past.slice(0, -1),
      future: [entry, ...s.future],
      revision: s.revision + 1,
    }));
  },

  redo() {
    const { scenario, future } = get();
    const entry = future[0];
    if (!scenario || !entry) return;
    const next = applyPatches(scenario, entry.patches);
    set((s) => ({
      rejection: undefined,
      scenario: next,
      violations: checkLayout(next),
      past: [...s.past, entry],
      future: s.future.slice(1),
      revision: s.revision + 1,
    }));
  },

  moveObject(id, x, y) {
    get().apply({ text: `Verschieben ${id}`, action: { kind: 'move', objectId: id } }, (d) => {
      const obj = d.layout.objects.find((o) => o.id === id);
      if (!obj) return;
      const p = clampRectInto(obj, d.layout.widthM, d.layout.depthM, x, y);
      obj.rect.x = p.x;
      obj.rect.y = p.y;
    });
  },

  rotateObject(id) {
    get().apply({ text: `Drehen ${id}`, action: { kind: 'rotate', objectId: id } }, (d) => {
      const obj = d.layout.objects.find((o) => o.id === id);
      if (!obj) return;
      // Drehung um 90° im Uhrzeigersinn um die linke obere Ecke; Breite und Tiefe tauschen.
      obj.rotation = ((obj.rotation + 90) % 360) as LayoutObject['rotation'];
      const { w, h } = obj.rect;
      obj.rect.w = h;
      obj.rect.h = w;
      const p = clampRectInto(obj, d.layout.widthM, d.layout.depthM, obj.rect.x, obj.rect.y);
      obj.rect.x = p.x;
      obj.rect.y = p.y;
    });
  },

  canDelete(id) {
    const sc = get().scenario;
    const obj = sc?.layout.objects.find((o) => o.id === id);
    if (!sc || !obj) return false;
    const aps = new Set(obj.accessPoints.map((a) => a.id));
    return (
      !sc.tuggerRoutes.some((r) => aps.has(r.startAccessPointId)) &&
      !sc.fleet.some((v) => aps.has(v.homeAccessPointId))
    );
  },

  addWay(from, to) {
    get().apply({ text: 'Verkehrsweg anlegen', action: { kind: 'wayAdd' } }, (d) => {
      let n = d.layout.ways.length + 1;
      while (d.layout.ways.some((w) => w.id === `W-${String(n)}`)) n++;
      d.layout.ways.push({
        id: `W-${String(n)}`,
        from,
        to,
        widthM: 3,
        usage: 'vehicle',
        direction: 'both',
        allowedVehicleKinds: ['tugger', 'forklift', 'agv'],
      });
    });
  },

  updateWay(id, patch) {
    get().apply({ text: `Verkehrsweg ändern ${id}`, action: { kind: 'wayChange' } }, (d) => {
      const w = d.layout.ways.find((x) => x.id === id);
      if (w) Object.assign(w, patch);
    });
  },

  addObject(kind, x, y) {
    const sc = get().scenario;
    if (!sc) return undefined;
    const prefix: Record<PlaceKind, string> = {
      buffer: 'PUF',
      parking: 'PARK',
      emptiesArea: 'LG',
      lineRack: 'LR-N',
      supermarket: 'SM',
      station: 'ST',
    };
    const taken = new Set([
      ...sc.layout.objects.map((o) => o.id),
      ...sc.lines.flatMap((l) => l.stations.map((st) => st.id)),
    ]);
    let n = 1;
    const idOf = (k: number) =>
      kind === 'station' ? `ST-${String(k * 10).padStart(3, '0')}` : `${prefix[kind]}-${String(k)}`;
    while (taken.has(idOf(n)) || taken.has(`OBJ-${idOf(n)}`)) n++;
    const id = idOf(n);
    const size: Record<PlaceKind, { w: number; h: number }> = {
      buffer: { w: 3, h: 2 },
      parking: { w: 4, h: 3 },
      emptiesArea: { w: 4, h: 4 },
      lineRack: { w: 4, h: 2 },
      supermarket: { w: 10, h: 6 },
      station: { w: 6, h: 4 },
    };
    const { w, h } = size[kind];
    const rect = {
      x: Math.max(0, Math.min(sc.layout.widthM - w, x)),
      y: Math.max(0, Math.min(sc.layout.depthM - h, y)),
      w,
      h,
    };
    const ap = [{ id: `AP-${id}`, local: { x: w / 2, y: 0 }, role: 'both' as const }];
    const base = { name: id, rect, rotation: 0 as const };
    get().apply({ text: `Platzieren ${id}`, action: { kind: 'place', objectId: id } }, (d) => {
      switch (kind) {
        case 'buffer':
          d.layout.objects.push({
            ...base,
            id,
            type: 'buffer',
            capacityUnits: 5,
            accessPoints: [],
          });
          break;
        case 'parking':
          d.layout.objects.push({ ...base, id, type: 'parking', accessPoints: ap });
          break;
        case 'emptiesArea':
          d.layout.objects.push({
            ...base,
            id,
            type: 'emptiesArea',
            capacityLT: 50,
            accessPoints: ap,
          });
          break;
        case 'supermarket':
          d.layout.objects.push({
            ...base,
            id,
            name: 'Supermarkt',
            type: 'supermarket',
            pickTimePerLtS: { kind: 'const', value: 15 },
            accessPoints: ap,
          });
          break;
        case 'lineRack': {
          const stationId = d.lines[0]?.stations[0]?.id;
          if (!stationId) return;
          d.layout.objects.push({
            ...base,
            id,
            type: 'lineRack',
            stationId,
            slots: [],
            accessPoints: ap,
          });
          break;
        }
        case 'station': {
          // Neue Station am Linienende, Bearbeitungszeit wie die vorhandenen Standardstationen (Annahme).
          const line = d.lines[0];
          const template = line?.stations[0];
          if (!line || !template) return;
          line.stations.push({
            id,
            name: `Neue Station ${id}`,
            processTimeS: template.processTimeS,
          });
          if (line.buffersBetween) line.buffersBetween.push(0);
          d.layout.objects.push({
            ...base,
            id: `OBJ-${id}`,
            name: id,
            type: 'station',
            lineId: line.id,
            accessPoints: [],
          });
          break;
        }
      }
    });
    return kind === 'station' ? `OBJ-${id}` : id;
  },

  deleteWay(id) {
    get().apply({ text: `Verkehrsweg löschen ${id}`, action: { kind: 'wayDelete' } }, (d) => {
      d.layout.ways = d.layout.ways.filter((w) => w.id !== id);
    });
  },

  deleteObject(id) {
    // Startpunkte von Routen und Heimatpunkte von Fahrzeugen dürfen nicht verschwinden.
    if (!get().canDelete(id)) return;
    get().apply({ text: `Löschen ${id}`, action: { kind: 'delete', objectId: id } }, (d) => {
      const i = d.layout.objects.findIndex((o) => o.id === id);
      const obj = d.layout.objects[i];
      if (!obj) return;
      const aps = new Set(obj.accessPoints.map((a) => a.id));
      d.layout.objects.splice(i, 1);
      for (const r of d.tuggerRoutes) r.stops = r.stops.filter((st) => !aps.has(st.accessPointId));
      // Abhängige Einträge entfernen, damit das Szenario gültig bleibt.
      d.supply = d.supply.filter(
        (p) => p.pointOfUseId !== id && (p.kind !== 'kanban' || p.sourceId !== id),
      );
    });
  },

  setKanbanCards(pointOfUseId, partNo, cards) {
    get().apply(
      {
        text: `Kanban-Karten ${partNo}@${pointOfUseId}`,
        action: { kind: 'cards', pointOfUseId, partNo },
      },
      (d) => {
        levers.setKanbanCards(d, pointOfUseId, partNo, cards);
      },
    );
  },

  setTuggerCycle(routeId, minutes) {
    get().apply({ text: `Routenzugzyklus ${routeId}`, action: { kind: 'cycle', routeId } }, (d) => {
      levers.setTuggerCycle(d, routeId, minutes);
    });
  },

  setBaseHeadcount(role, count) {
    const sc = get().scenario;
    get().apply(
      {
        text: `Grundbesetzung ${role}`,
        action: {
          kind: 'staff',
          role,
          delta: count - (sc ? (levers.baseHeadcount(sc, role) ?? 0) : 0),
        },
      },
      (d) => {
        levers.setBaseHeadcount(d, role, count);
      },
    );
  },

  addVehicle(typeId) {
    get().apply(
      { text: `Fahrzeug hinzufügen ${typeId}`, action: { kind: 'vehicleAdd', typeId } },
      (d) => {
        levers.addVehicle(d, typeId);
      },
    );
  },

  removeVehicle(typeId) {
    get().apply(
      { text: `Fahrzeug entfernen ${typeId}`, action: { kind: 'vehicleRemove', typeId } },
      (d) => {
        levers.removeVehicle(d, typeId);
      },
    );
  },
}));
