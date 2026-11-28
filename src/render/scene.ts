import { Application, Container, Graphics, Text, type FederatedPointerEvent } from 'pixi.js';
import { wayFootprint, type Violation } from '../domain/layout-rules/collisions';
import { accessPointPosition } from '../domain/layout/geometry';
import type { LayoutObject, Scenario } from '../domain/schema/scenario';
import type { Snapshot } from '../sim/model/factory-model';
import { estimateSimTime, positionAt } from './interpolation';
import {
  darkTheme,
  lightTheme,
  objectColor,
  stationStateStyle,
  tuggerStateStyle,
  type CanvasTheme,
} from './palette';

/**
 * 2D-Draufsicht der Halle mit PixiJS (ADR-0002). Weltkoordinaten in m, 1 Rasterzelle = 1 m.
 * Statische Ebenen (Raster, Wege, Objekte) werden nur bei Szenarioänderung neu gezeichnet,
 * dynamische Ebenen (Zustände, Fahrzeuge) in jedem Bild aus dem letzten Snapshot.
 */

export type Tool = 'select' | 'way';

export interface SceneCallbacks {
  onSelect(id: string | undefined): void;
  onMove(id: string, x: number, y: number): void;
  onDrawWay(from: { x: number; y: number }, to: { x: number; y: number }): void;
}

export interface LiveState {
  readonly snapshot: Snapshot | undefined;
  readonly snapshotWallMs: number;
  readonly actualSpeed: number;
  readonly running: boolean;
}

const LABEL_RES = 4;

export class FactoryScene {
  private readonly app = new Application();
  private readonly world = new Container();
  private readonly gridLayer = new Graphics();
  private readonly wayLayer = new Graphics();
  private readonly objectLayer = new Container();
  private readonly violationLayer = new Graphics();
  private readonly stateLayer = new Container();
  private readonly vehicleLayer = new Container();
  private readonly previewLayer = new Graphics();
  private readonly scaleBar = new Container();
  private theme: CanvasTheme = lightTheme;
  private scenario: Scenario | undefined;
  private selection: string | undefined;
  private tool: Tool = 'select';
  private live: () => LiveState = () => ({
    snapshot: undefined,
    snapshotWallMs: 0,
    actualSpeed: 0,
    running: false,
  });
  private drag:
    | { kind: 'pan'; sx: number; sy: number; wx: number; wy: number }
    | { kind: 'object'; id: string; dx: number; dy: number; moved: boolean; preview: Graphics }
    | { kind: 'way'; from: { x: number; y: number } }
    | undefined;
  private destroyed = false;
  private ready = false;
  private userView = false;
  private resizeObserver: ResizeObserver | undefined;

  constructor(
    private readonly host: HTMLElement,
    private readonly cb: SceneCallbacks,
  ) {}

  async init(dark: boolean): Promise<void> {
    this.theme = dark ? darkTheme : lightTheme;
    await this.app.init({
      resizeTo: this.host,
      antialias: true,
      background: this.theme.background,
      autoDensity: true,
      resolution: Math.min(2, window.devicePixelRatio || 1),
    });
    if (this.destroyed) {
      this.app.destroy(true);
      return;
    }
    this.host.appendChild(this.app.canvas);
    this.app.canvas.setAttribute('role', 'img');
    this.app.canvas.setAttribute('aria-label', 'Hallenlayout (Draufsicht, 1 Rasterzelle = 1 m)');
    this.world.addChild(
      this.gridLayer,
      this.wayLayer,
      this.objectLayer,
      this.violationLayer,
      this.stateLayer,
      this.vehicleLayer,
      this.previewLayer,
    );
    this.app.stage.addChild(this.world, this.scaleBar);
    this.app.stage.eventMode = 'static';
    this.app.stage.hitArea = this.app.screen;
    this.app.stage.on('pointerdown', (e) => {
      this.onStageDown(e);
    });
    this.app.stage.on('globalpointermove', (e) => {
      this.onPointerMove(e);
    });
    this.app.stage.on('pointerup', (e) => {
      this.onPointerUp(e);
    });
    this.app.stage.on('pointerupoutside', (e) => {
      this.onPointerUp(e);
    });
    this.app.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.app.ticker.add(() => {
      this.drawLive();
    });
    this.resizeObserver = new ResizeObserver(() => {
      this.app.resize();
      this.app.stage.hitArea = this.app.screen;
      if (!this.userView) this.fit();
      else this.drawScaleBar();
    });
    this.resizeObserver.observe(this.host);
    this.ready = true;
    if (this.scenario) {
      this.fit();
      this.redrawStatic([]);
    }
  }

  destroy(): void {
    this.destroyed = true;
    if (this.ready) {
      this.resizeObserver?.disconnect();
      this.app.canvas.removeEventListener('wheel', this.onWheel);
      this.app.destroy(true, { children: true });
    }
  }

  setLiveSource(source: () => LiveState): void {
    this.live = source;
  }

  setTool(tool: Tool): void {
    this.tool = tool;
  }

  setScenario(
    scenario: Scenario,
    violations: readonly Violation[],
    selection: string | undefined,
  ): void {
    const first = !this.scenario;
    this.scenario = scenario;
    this.selection = selection;
    if (!this.ready) return;
    if (first) this.fit();
    this.redrawStatic(violations);
  }

  /** Passt den Ausschnitt an die Halle an. */
  fit(): void {
    const s = this.scenario;
    if (!s) return;
    this.userView = false;
    const margin = 24;
    const scale = Math.min(
      (this.app.screen.width - 2 * margin) / s.layout.widthM,
      (this.app.screen.height - 2 * margin) / s.layout.depthM,
    );
    this.world.scale.set(Math.max(2, scale));
    this.world.position.set(margin, margin);
    this.drawScaleBar();
  }

  zoomBy(factor: number): void {
    const cx = this.app.screen.width / 2;
    const cy = this.app.screen.height / 2;
    this.zoomAt(cx, cy, factor);
  }

  // ------------------------------------------------------------ Zeichnen

  private redrawStatic(violations: readonly Violation[]): void {
    const s = this.scenario;
    if (!s) return;
    const t = this.theme;
    const g = this.gridLayer.clear();
    g.rect(0, 0, s.layout.widthM, s.layout.depthM).fill({ color: t.hall });
    for (let x = 0; x <= s.layout.widthM; x++) {
      g.moveTo(x, 0)
        .lineTo(x, s.layout.depthM)
        .stroke({
          width: x % 10 === 0 ? 0.08 : 0.03,
          color: x % 10 === 0 ? t.gridMajor : t.gridMinor,
        });
    }
    for (let y = 0; y <= s.layout.depthM; y++) {
      g.moveTo(0, y)
        .lineTo(s.layout.widthM, y)
        .stroke({
          width: y % 10 === 0 ? 0.08 : 0.03,
          color: y % 10 === 0 ? t.gridMajor : t.gridMinor,
        });
    }
    g.rect(0, 0, s.layout.widthM, s.layout.depthM).stroke({ width: 0.2, color: t.gridMajor });

    const w = this.wayLayer.clear();
    for (const way of s.layout.ways) {
      const fp = wayFootprint(way);
      w.rect(fp.x, fp.y, fp.w, fp.h).fill({
        color: t.way,
        alpha: way.usage === 'pedestrian' ? 0.5 : 1,
      });
      w.moveTo(way.from.x, way.from.y)
        .lineTo(way.to.x, way.to.y)
        .stroke({ width: 0.08, color: t.wayEdge });
      if (way.direction === 'forward') this.drawArrows(w, way.from, way.to, t.wayEdge);
    }
    for (const o of s.layout.obstacles) {
      w.rect(o.rect.x, o.rect.y, o.rect.w, o.rect.h).fill({ color: 0x546e7a });
    }

    this.objectLayer.removeChildren().forEach((c) => {
      c.destroy({ children: true });
    });
    for (const obj of s.layout.objects) this.objectLayer.addChild(this.drawObject(obj));

    const v = this.violationLayer.clear();
    const bad = new Set(violations.flatMap((x) => x.ids));
    for (const obj of s.layout.objects) {
      if (bad.has(obj.id))
        v.rect(obj.rect.x - 0.2, obj.rect.y - 0.2, obj.rect.w + 0.4, obj.rect.h + 0.4).stroke({
          width: 0.25,
          color: t.violation,
        });
    }
    for (const way of s.layout.ways) {
      if (!bad.has(way.id)) continue;
      const fp = wayFootprint(way);
      v.rect(fp.x, fp.y, fp.w, fp.h).stroke({ width: 0.25, color: t.violation });
    }
    this.drawScaleBar();
  }

  private drawArrows(
    g: Graphics,
    a: { x: number; y: number },
    b: { x: number; y: number },
    color: number,
  ): void {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    for (let d = 3; d < len - 1; d += 6) {
      const cx = a.x + ux * d;
      const cy = a.y + uy * d;
      g.moveTo(cx - ux * 0.6 - uy * 0.5, cy - uy * 0.6 + ux * 0.5)
        .lineTo(cx + ux * 0.6, cy + uy * 0.6)
        .lineTo(cx - ux * 0.6 + uy * 0.5, cy - uy * 0.6 - ux * 0.5)
        .stroke({ width: 0.15, color });
    }
  }

  private label(text: string, size: number, color: number): Text {
    const t = new Text({
      text,
      style: { fontFamily: 'system-ui, sans-serif', fontSize: size * 16, fill: color },
    });
    t.resolution = LABEL_RES;
    t.scale.set(1 / 16);
    return t;
  }

  private drawObject(obj: LayoutObject): Container {
    const c = new Container();
    const g = new Graphics();
    const selected = obj.id === this.selection;
    g.rect(obj.rect.x, obj.rect.y, obj.rect.w, obj.rect.h)
      .fill({ color: objectColor[obj.type] })
      .stroke({ width: selected ? 0.25 : 0.06, color: selected ? this.theme.selection : 0x37474f });
    for (const ap of obj.accessPoints) {
      const p = accessPointPosition(obj, ap.local);
      g.circle(p.x, p.y, 0.35).fill({ color: 0x37474f });
    }
    c.addChild(g);
    const short =
      obj.type === 'station' ||
      obj.type === 'supermarket' ||
      obj.type === 'shipping' ||
      obj.type === 'emptiesArea'
        ? obj.name
        : obj.id;
    const l = this.label(short, 0.8, 0x1c2430);
    const maxW = obj.rect.w - 0.3;
    if (l.width > maxW) l.scale.set((l.scale.x * maxW) / l.width);
    l.position.set(obj.rect.x + 0.15, obj.rect.y + 0.1);
    c.addChild(l);
    g.eventMode = 'static';
    g.cursor = 'move';
    g.on('pointerdown', (e: FederatedPointerEvent) => {
      if (this.tool !== 'select' || e.button !== 0) return;
      e.stopPropagation();
      const p = this.toWorld(e);
      const preview = new Graphics();
      this.previewLayer.addChild(preview);
      this.drag = {
        kind: 'object',
        id: obj.id,
        dx: p.x - obj.rect.x,
        dy: p.y - obj.rect.y,
        moved: false,
        preview,
      };
      this.cb.onSelect(obj.id);
    });
    return c;
  }

  private drawScaleBar(): void {
    this.scaleBar.removeChildren().forEach((c) => {
      c.destroy();
    });
    const pxPerM = this.world.scale.x;
    const meters = pxPerM > 20 ? 5 : 10;
    const g = new Graphics();
    const x = 16;
    const y = this.app.screen.height - 24;
    g.rect(x - 6, y - 18, meters * pxPerM + 70, 30).fill({ color: this.theme.hall, alpha: 0.85 });
    g.moveTo(x, y)
      .lineTo(x + meters * pxPerM, y)
      .stroke({ width: 3, color: this.theme.text });
    g.moveTo(x, y - 5)
      .lineTo(x, y + 5)
      .stroke({ width: 2, color: this.theme.text });
    g.moveTo(x + meters * pxPerM, y - 5)
      .lineTo(x + meters * pxPerM, y + 5)
      .stroke({ width: 2, color: this.theme.text });
    const t = new Text({
      text: `${String(meters)} m · Raster 1 m`,
      style: { fontSize: 12, fill: this.theme.text },
    });
    t.position.set(x + meters * pxPerM + 8, y - 9);
    this.scaleBar.addChild(g, t);
  }

  private drawLive(): void {
    const s = this.scenario;
    const live = this.live();
    const snap = live.snapshot;
    this.stateLayer.removeChildren().forEach((c) => {
      c.destroy({ children: true });
    });
    this.vehicleLayer.removeChildren().forEach((c) => {
      c.destroy({ children: true });
    });
    if (!s || !snap) return;
    const objByStation = new Map(
      s.layout.objects.filter((o) => o.type === 'station').map((o) => [o.name, o]),
    );
    for (const st of snap.stations) {
      const obj = objByStation.get(st.id);
      if (!obj) continue;
      const style = stationStateStyle[st.state];
      const g = new Graphics();
      g.rect(obj.rect.x + 0.3, obj.rect.y + obj.rect.h - 1.6, 1.3, 1.3).fill({
        color: style.color,
      });
      this.stateLayer.addChild(g);
      const sym = this.label(style.symbol, 1, 0xffffff);
      sym.position.set(obj.rect.x + 0.55, obj.rect.y + obj.rect.h - 1.65);
      this.stateLayer.addChild(sym);
    }
    // Füllstand der Linienregale (volle Ladungsträger / Kapazität)
    const fill = new Map<string, { full: number; max: number }>();
    for (const sl of snap.slots) {
      const objId = sl.key.split('/')[0] ?? '';
      const f = fill.get(objId) ?? { full: 0, max: 0 };
      f.full += sl.fullLT;
      f.max += sl.maxFullLT;
      fill.set(objId, f);
    }
    for (const obj of s.layout.objects) {
      const f = fill.get(obj.id);
      if (!f || f.max === 0 || obj.type !== 'lineRack') continue;
      const share = f.full / f.max;
      const g = new Graphics();
      g.rect(obj.rect.x + 0.2, obj.rect.y + obj.rect.h - 0.5, (obj.rect.w - 0.4) * share, 0.3).fill(
        { color: share < 0.25 ? 0xc62828 : 0x2e7d32 },
      );
      g.rect(obj.rect.x + 0.2, obj.rect.y + obj.rect.h - 0.5, obj.rect.w - 0.4, 0.3).stroke({
        width: 0.04,
        color: 0x37474f,
      });
      this.stateLayer.addChild(g);
    }
    const t = estimateSimTime(
      snap.time,
      live.snapshotWallMs,
      performance.now(),
      live.actualSpeed,
      live.running,
    );
    for (const v of snap.vehicles) {
      const p = positionAt(v.motion, t, { x: v.x, y: v.y });
      const style = tuggerStateStyle[v.state];
      const c = new Container();
      const g = new Graphics();
      // Routenzug: Zugmaschine + Anhänger als Rechteck 6 m × 1,2 m in Fahrtrichtung (Darstellung, nicht maßstäblich zur Zuglänge)
      g.rect(-3, -0.6, 6, 1.2)
        .fill({ color: style.color })
        .stroke({ width: 0.08, color: 0x263238 });
      g.rect(1.8, -0.6, 1.2, 1.2).fill({ color: 0x263238 });
      c.addChild(g);
      c.position.set(p.x, p.y);
      c.rotation = p.angle;
      this.vehicleLayer.addChild(c);
      const lbl = this.label(
        `${v.id} ${style.symbol} ${String(v.fullOnBoard)}/${String(v.emptyOnBoard)}`,
        0.9,
        this.theme.text,
      );
      lbl.position.set(p.x - 3, p.y - 2.2);
      this.vehicleLayer.addChild(lbl);
    }
  }

  // ------------------------------------------------------------ Interaktion

  private toWorld(e: FederatedPointerEvent): { x: number; y: number } {
    const p = this.world.toLocal(e.global);
    return { x: p.x, y: p.y };
  }

  private onStageDown(e: FederatedPointerEvent): void {
    if (this.tool === 'way' && e.button === 0) {
      const p = this.toWorld(e);
      this.drag = { kind: 'way', from: { x: Math.round(p.x * 2) / 2, y: Math.round(p.y * 2) / 2 } };
      return;
    }
    this.cb.onSelect(undefined);
    this.drag = { kind: 'pan', sx: e.global.x, sy: e.global.y, wx: this.world.x, wy: this.world.y };
  }

  private snapWay(from: { x: number; y: number }, p: { x: number; y: number }) {
    const dx = Math.abs(p.x - from.x);
    const dy = Math.abs(p.y - from.y);
    return dx >= dy
      ? { x: Math.round(p.x * 2) / 2, y: from.y }
      : { x: from.x, y: Math.round(p.y * 2) / 2 };
  }

  private onPointerMove(e: FederatedPointerEvent): void {
    const d = this.drag;
    if (!d) return;
    if (d.kind === 'pan') {
      this.userView = true;
      this.world.position.set(d.wx + e.global.x - d.sx, d.wy + e.global.y - d.sy);
      return;
    }
    const p = this.toWorld(e);
    if (d.kind === 'way') {
      const to = this.snapWay(d.from, p);
      this.previewLayer
        .clear()
        .moveTo(d.from.x, d.from.y)
        .lineTo(to.x, to.y)
        .stroke({ width: 3, color: this.theme.way, alpha: 0.7 });
      return;
    }
    const obj = this.scenario?.layout.objects.find((o) => o.id === d.id);
    if (!obj) return;
    d.moved = true;
    const x = Math.round(p.x - d.dx);
    const y = Math.round(p.y - d.dy);
    d.preview
      .clear()
      .rect(x, y, obj.rect.w, obj.rect.h)
      .stroke({ width: 0.2, color: this.theme.selection });
  }

  private onPointerUp(e: FederatedPointerEvent): void {
    const d = this.drag;
    this.drag = undefined;
    if (!d) return;
    if (d.kind === 'way') {
      this.previewLayer.clear();
      const to = this.snapWay(d.from, this.toWorld(e));
      if (Math.hypot(to.x - d.from.x, to.y - d.from.y) >= 1) this.cb.onDrawWay(d.from, to);
      return;
    }
    if (d.kind === 'object') {
      d.preview.destroy();
      if (!d.moved) return;
      const p = this.toWorld(e);
      this.cb.onMove(d.id, Math.round(p.x - d.dx), Math.round(p.y - d.dy));
    }
  }

  private readonly onWheel = (ev: WheelEvent): void => {
    ev.preventDefault();
    const rect = this.app.canvas.getBoundingClientRect();
    this.zoomAt(ev.clientX - rect.left, ev.clientY - rect.top, ev.deltaY < 0 ? 1.15 : 1 / 1.15);
  };

  private zoomAt(sx: number, sy: number, factor: number): void {
    this.userView = true;
    const old = this.world.scale.x;
    const next = Math.min(80, Math.max(2, old * factor));
    const wx = (sx - this.world.x) / old;
    const wy = (sy - this.world.y) / old;
    this.world.scale.set(next);
    this.world.position.set(sx - wx * next, sy - wy * next);
    this.drawScaleBar();
  }
}
