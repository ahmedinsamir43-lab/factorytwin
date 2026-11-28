import { applyPatches, enablePatches, produceWithPatches, type Patch } from 'immer';
import { create } from 'zustand';
import type { LayoutObject, Scenario } from '../domain/schema/scenario';
import { checkLayout, type Violation } from '../domain/layout-rules/collisions';

enablePatches();

/** Ein Editorbefehl mit Patches für Undo/Redo (ADR-0008). */
interface HistoryEntry {
  readonly label: string;
  readonly patches: Patch[];
  readonly inverse: Patch[];
}

export const HISTORY_LIMIT = 200;

export interface ScenarioState {
  scenario: Scenario | undefined;
  violations: Violation[];
  past: HistoryEntry[];
  future: HistoryEntry[];
  /** Zähler, der bei jeder Änderung steigt (für Autosave und Neuaufbau der Szene). */
  revision: number;
  load(scenario: Scenario): void;
  apply(label: string, recipe: (draft: Scenario) => void): void;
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

  load(scenario) {
    set((s) => ({
      scenario,
      violations: checkLayout(scenario),
      past: [],
      future: [],
      revision: s.revision + 1,
    }));
  },

  apply(label, recipe) {
    const current = get().scenario;
    if (!current) return;
    const [next, patches, inverse] = produceWithPatches(current, recipe);
    if (patches.length === 0) return;
    set((s) => ({
      scenario: next,
      violations: checkLayout(next),
      past: [...s.past, { label, patches, inverse }].slice(-HISTORY_LIMIT),
      future: [],
      revision: s.revision + 1,
    }));
  },

  undo() {
    const { scenario, past } = get();
    const entry = past[past.length - 1];
    if (!scenario || !entry) return;
    const prev = applyPatches(scenario, entry.inverse);
    set((s) => ({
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
      scenario: next,
      violations: checkLayout(next),
      past: [...s.past, entry],
      future: s.future.slice(1),
      revision: s.revision + 1,
    }));
  },

  moveObject(id, x, y) {
    get().apply(`Verschieben ${id}`, (d) => {
      const obj = d.layout.objects.find((o) => o.id === id);
      if (!obj) return;
      const p = clampRectInto(obj, d.layout.widthM, d.layout.depthM, x, y);
      obj.rect.x = p.x;
      obj.rect.y = p.y;
    });
  },

  rotateObject(id) {
    get().apply(`Drehen ${id}`, (d) => {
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
    get().apply('Verkehrsweg anlegen', (d) => {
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

  deleteWay(id) {
    get().apply(`Verkehrsweg löschen ${id}`, (d) => {
      d.layout.ways = d.layout.ways.filter((w) => w.id !== id);
    });
  },

  deleteObject(id) {
    // Startpunkte von Routen und Heimatpunkte von Fahrzeugen dürfen nicht verschwinden.
    if (!get().canDelete(id)) return;
    get().apply(`Löschen ${id}`, (d) => {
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
}));
