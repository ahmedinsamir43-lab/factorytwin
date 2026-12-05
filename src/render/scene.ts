import {
  Application,
  Container,
  Graphics,
  Matrix,
  Text,
  type FederatedPointerEvent,
} from 'pixi.js';
import { wayFootprint, type Violation } from '../domain/layout-rules/collisions';
import { accessPointPosition } from '../domain/layout/geometry';
import type { LayoutObject, Scenario } from '../domain/schema/scenario';
import type { Snapshot } from '../sim/model/factory-model';
import {
  VEHICLE_KINDS,
  heatClass,
  heatColorIndex,
  heatWidth,
  spaghettiWidth,
  overlayValue,
  type TrafficOverlay,
  type TrafficSegment,
} from './traffic';
import { estimateSimTime, positionAt } from './interpolation';
import {
  TOP_VIEW,
  boxFaces,
  insidePolygon,
  objectHeight,
  paintOrder,
  rhombusLabelWidth,
  project,
  projectedBounds,
  projectionOf,
  type Point,
  type Projection,
  type ViewMode,
} from './projection';
import {
  canvasTheme,
  lightTheme,
  shade,
  stationStateStyle,
  tuggerStateStyle,
  vehicleAlert,
  type CanvasTheme,
} from './palette';

/**
 * Halle mit PixiJS (ADR-0002) in Draufsicht oder Isometrie (US-309, ADR-0016). Weltkoordinaten in m,
 * 1 Rasterzelle = 1 m. Ebenenaufbau unter der Kamera (`world`: Verschiebung und Zoom):
 * - Bodenebenen `floorStatic` und `floorLive` mit der Projektionsmatrix (Draufsicht: Identität),
 * - `solidLayer` mit den Quadern der Isometrie (Kameraraum, projizierte Punkte),
 * - `overlayLayer` mit Beschriftungen, Zustandsplaketten und Füllstandsbalken im Kameraraum,
 *   verankert an projizierten Punkten; sie bleiben damit in beiden Ansichten aufrecht lesbar.
 * Statische Ebenen werden nur bei Szenarioänderung neu gezeichnet. Die Live-Ebene legt ihre
 * Objekte einmal je Szenario an und aktualisiert danach nur Lage, Farbe und Text (Befund M6).
 */

export type PlaceKind =
  'buffer' | 'parking' | 'emptiesArea' | 'lineRack' | 'supermarket' | 'station';
export type Tool = 'select' | 'way' | `place:${PlaceKind}`;

export interface Selection {
  readonly kind: 'object' | 'way';
  readonly id: string;
}

export interface SceneCallbacks {
  onSelect(sel: Selection | undefined): void;
  onMove(id: string, x: number, y: number): void;
  onDrawWay(from: { x: number; y: number }, to: { x: number; y: number }): void;
  onPlace(kind: PlaceKind, x: number, y: number): void;
}

export interface LiveState {
  readonly snapshot: Snapshot | undefined;
  readonly snapshotWallMs: number;
  readonly actualSpeed: number;
  readonly running: boolean;
}

/** Kantenlänge der Stationsplakette in px. */
const STATION_BADGE_PX = 22;
/** Bildschirmgröße der Beschriftungen in px, unabhängig vom Zoom (Befund H5). */
const LABEL_PX = 12;
const TEXT_RES = 2;

interface ScreenLabel {
  readonly text: Text;
  /** Maximale Breite in m; breitere Beschriftungen werden ausgeblendet statt gestaucht. */
  readonly maxWidthM: number;
  /** Isometrie (US-309): Langform und kürzere Ausweichform (Kennung), wenn die Langform nicht passt. */
  readonly full?: string;
  readonly alt?: string;
  /** Beschriftung auf einer Raute (2:1): verfügbare Breite um 2 × Texthöhe geringer. */
  readonly rhombus?: boolean;
  /** Gleichartige Objekte werden einheitlich beschriftet oder nicht (UI-Review US-309 H4). */
  readonly group?: string;
  /** Platz in px, der neben der Beschriftung frei bleiben muss (Stationsplakette in der Isometrie). */
  readonly reservePx?: number;
}

/** Fahrzeugetiketten in der Oberflächensprache (UI-Review US-309 M-c). */
export interface VehicleTexts {
  readonly oneFull: string;
  readonly oneEmpty: string;
  readonly full: string;
  readonly empty: string;
}

interface StationView {
  readonly objId: string;
  readonly badge: Graphics;
  readonly symbol: Text;
  readonly count: Text;
  readonly rect: LayoutObject['rect'];
  readonly height: number;
  key: string;
}

interface VehicleView {
  readonly body: Container;
  readonly label: Text;
  readonly plate: Graphics;
  readonly halo: Graphics;
  labelValue: string;
}

/** Verkehrsauswertung eines abgeschlossenen Laufs für die Überlagerung (US-304). */
export interface TrafficDrawing {
  readonly overlay: Exclude<TrafficOverlay, 'off'>;
  readonly segments: readonly TrafficSegment[];
  /** Klassengrenzen der Heatmap (aufsteigend). */
  readonly breaks: readonly number[];
}

export class FactoryScene {
  private readonly app = new Application();
  private readonly world = new Container();
  private readonly floorStatic = new Container();
  private readonly floorLive = new Container();
  private readonly solidLayer = new Container();
  private readonly overlayLayer = new Container();
  private readonly vehicleTextLayer = new Container();
  private projection: Projection = TOP_VIEW;
  private readonly gridLayer = new Graphics();
  private readonly wayLayer = new Container();
  private readonly trafficLayer = new Graphics();
  private traffic: TrafficDrawing | undefined;
  private readonly objectLayer = new Container();
  private readonly violationLayer = new Container();
  /** Warnzeichen der Regelverstöße in der Isometrie: aufrecht im Kameraraum (UI-Review US-309 H1). */
  private readonly violationBadgeLayer = new Container();
  private readonly liveLayer = new Container();
  private readonly vehicleLayer = new Container();
  private readonly previewLayer = new Container();
  private readonly preview = new Graphics();
  private readonly scaleBar = new Container();
  private theme: CanvasTheme = lightTheme;
  private scenario: Scenario | undefined;
  private violations: readonly Violation[] = [];
  private selection: Selection | undefined;
  private tool: Tool = 'select';
  private editable = true;
  private labels: ScreenLabel[] = [];
  /** Objektbeschriftungen der Quader (Isometrie), für die Zeile aus Plakette und Name. */
  private readonly solidLabels = new Map<string, Text>();
  private vehicleTexts: VehicleTexts = {
    oneFull: '1 LE',
    oneEmpty: '1 leer',
    full: 'voll',
    empty: 'leer',
  };
  private readonly stationViews = new Map<string, StationView>();
  private readonly rackBars = new Map<
    string,
    { g: Graphics; rect: LayoutObject['rect']; height: number; share: number }
  >();
  private readonly vehicleViews = new Map<string, VehicleView>();
  private lastDrawn: { snap: Snapshot | undefined; t: number } = { snap: undefined, t: Number.NaN };
  private live: () => LiveState = () => ({
    snapshot: undefined,
    snapshotWallMs: 0,
    actualSpeed: 0,
    running: false,
  });
  private drag:
    | { kind: 'pan'; sx: number; sy: number; wx: number; wy: number }
    | { kind: 'object'; id: string; dx: number; dy: number; moved: boolean }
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
    this.theme = canvasTheme(dark);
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
    // Schema kann sich während der asynchronen Initialisierung geändert haben (US-310)
    this.app.renderer.background.color = this.theme.background;
    this.previewLayer.addChild(this.preview);
    this.floorStatic.addChild(
      this.gridLayer,
      this.wayLayer,
      this.trafficLayer,
      this.objectLayer,
      this.violationLayer,
    );
    this.floorLive.addChild(this.vehicleLayer, this.previewLayer);
    this.overlayLayer.addChild(this.liveLayer, this.vehicleTextLayer, this.violationBadgeLayer);
    this.world.addChild(this.floorStatic, this.solidLayer, this.floorLive, this.overlayLayer);
    this.applyProjectionMatrix();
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
      this.onResize();
    });
    this.resizeObserver.observe(this.host);
    this.ready = true;
    if (this.scenario) {
      this.fit();
      this.redrawStatic();
    }
  }

  destroy(): void {
    this.destroyed = true;
    const wasReady = this.ready;
    this.ready = false;
    if (wasReady) {
      this.resizeObserver?.disconnect();
      this.app.canvas.removeEventListener('wheel', this.onWheel);
      this.app.destroy(true, { children: true });
    }
  }

  /**
   * Wechselt das Farbschema ohne Neuladen (US-310): statische Ebenen, Maßstab und alle
   * Live-Ansichten (Plaketten, Halos, Fahrzeuge) werden mit den neuen Farben neu aufgebaut.
   */
  /** Sprache der Fahrzeugetiketten; Etiketten werden beim nächsten Bild neu gesetzt. */
  setVehicleTexts(texts: VehicleTexts): void {
    this.vehicleTexts = texts;
    for (const v of this.vehicleViews.values()) v.labelValue = '';
    this.lastDrawn = { snap: undefined, t: Number.NaN };
  }

  setTheme(dark: boolean): void {
    const next = canvasTheme(dark);
    if (next === this.theme) return;
    this.theme = next;
    if (!this.ready) return;
    this.app.renderer.background.color = next.background;
    for (const [id, view] of this.vehicleViews) {
      view.body.destroy({ children: true });
      view.label.destroy();
      view.plate.destroy();
      view.halo.destroy();
      this.vehicleViews.delete(id);
    }
    this.redrawStatic();
  }

  /** Blendet die Verkehrs-Heatmap bzw. das Spaghetti-Diagramm ein oder aus (US-304). */
  setTraffic(traffic: TrafficDrawing | undefined): void {
    this.traffic = traffic;
    if (this.ready) this.drawTraffic();
  }

  /**
   * Heatmap: Linienbreite und Farbstufe wachsen gemeinsam mit der Klasse, damit die Stufe nicht
   * allein über Farbe ablesbar ist. Spaghetti: je Fahrzeugart eine Linie, bei mehreren Arten auf
   * einem Abschnitt parallel versetzt; Breite proportional zur Wurzel der Durchfahrten. Jede Linie
   * erhält eine Kontur in Schriftfarbe, damit sie auf Weg und Halle mindestens 3 : 1 erreicht
   * (WCAG 2.1, Kriterium 1.4.11; UI-Review H-2).
   */
  private drawTraffic(): void {
    const g = this.trafficLayer.clear();
    const tr = this.traffic;
    if (!tr) return;
    const t = this.theme;
    const outline = 0.14;
    const line = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      width: number,
      color: number,
    ): void => {
      g.moveTo(x1, y1)
        .lineTo(x2, y2)
        .stroke({ width: width + outline, color: t.text, cap: 'round' });
      g.moveTo(x1, y1).lineTo(x2, y2).stroke({ width, color, cap: 'round' });
    };
    if (tr.overlay === 'spaghetti') {
      const max = Math.max(0, ...tr.segments.flatMap((s) => VEHICLE_KINDS.map((k) => s.byKind[k])));
      if (!(max > 0)) return;
      for (const seg of tr.segments) {
        const kinds = VEHICLE_KINDS.filter((k) => seg.byKind[k] > 0);
        kinds.forEach((kind, i) => {
          const width = spaghettiWidth(seg.byKind[kind], max);
          const off = (i - (kinds.length - 1) / 2) * 0.6;
          const horizontal = seg.from.y === seg.to.y;
          const dx = horizontal ? 0 : off;
          const dy = horizontal ? off : 0;
          line(
            seg.from.x + dx,
            seg.from.y + dy,
            seg.to.x + dx,
            seg.to.y + dy,
            width,
            t.spaghetti[kind],
          );
        });
      }
      return;
    }
    const n = tr.breaks.length;
    for (const seg of tr.segments) {
      const c = heatClass(overlayValue(seg, tr.overlay), tr.breaks);
      if (c < 0) continue;
      const ci = heatColorIndex(c, n);
      line(seg.from.x, seg.from.y, seg.to.x, seg.to.y, heatWidth(ci), t.heat[ci] ?? t.selection);
    }
  }

  setLiveSource(source: () => LiveState): void {
    this.live = source;
  }

  setTool(tool: Tool): void {
    this.tool = tool;
    if (this.ready) this.app.canvas.style.cursor = tool === 'select' ? 'default' : 'crosshair';
  }

  /** Während eines Laufs ist das Layout gesperrt (Befund M7). */
  setEditable(editable: boolean): void {
    this.editable = editable;
  }

  setScenario(
    scenario: Scenario,
    violations: readonly Violation[],
    selection: Selection | undefined,
  ): void {
    const first = !this.scenario;
    this.scenario = scenario;
    this.violations = violations;
    this.selection = selection;
    if (!this.ready) return;
    if (first) this.fit();
    this.redrawStatic();
  }

  /**
   * Wechselt zwischen Draufsicht und Isometrie (US-309). Die Isometrie ist ein reiner
   * Ansichtsmodus; Bearbeiten bleibt der Draufsicht vorbehalten (Steuerung über `setEditable`).
   */
  setViewMode(mode: ViewMode): void {
    if (mode === this.projection.mode) return;
    this.projection = projectionOf(mode);
    if (!this.ready) return;
    this.applyProjectionMatrix();
    for (const [id, view] of this.vehicleViews) {
      view.body.destroy({ children: true });
      view.label.destroy();
      view.plate.destroy();
      view.halo.destroy();
      this.vehicleViews.delete(id);
    }
    this.redrawStatic();
    this.fit();
  }

  get viewMode(): ViewMode {
    return this.projection.mode;
  }

  private applyProjectionMatrix(): void {
    const p = this.projection;
    const m = new Matrix(p.a, p.c, p.b, p.d, 0, 0);
    this.floorStatic.setFromMatrix(m);
    this.floorLive.setFromMatrix(m);
  }

  /** Punkt in Bildschirmmetern (Kameraraum) für Boden (z = 0) oder Höhe z. */
  private pt(x: number, y: number, z = 0): Point {
    return project(this.projection, x, y, z);
  }

  /** Passt den Ausschnitt an die Halle an (in der Isometrie einschließlich der Objekthöhen). */
  fit(): void {
    const s = this.scenario;
    if (!s || !this.ready) return;
    this.userView = false;
    const margin = 24;
    const maxH =
      this.projection.mode === 'iso'
        ? Math.max(0, ...s.layout.objects.map((o) => objectHeight(o.type)))
        : 0;
    const b = projectedBounds(this.projection, s.layout.widthM, s.layout.depthM, maxH);
    const scale = Math.max(
      2,
      Math.min(
        (this.app.screen.width - 2 * margin) / (b.maxX - b.minX),
        (this.app.screen.height - 2 * margin - 30) / (b.maxY - b.minY),
      ),
    );
    this.world.scale.set(scale);
    this.world.position.set(margin - b.minX * scale, margin - b.minY * scale);
    this.onZoomChanged();
  }

  zoomBy(factor: number): void {
    if (this.ready) this.zoomAt(this.app.screen.width / 2, this.app.screen.height / 2, factor);
  }

  // ------------------------------------------------------------ Hilfen

  private onResize(): void {
    if (!this.ready) return;
    const before = { w: this.app.screen.width, h: this.app.screen.height };
    this.app.resize();
    this.app.stage.hitArea = this.app.screen;
    // Während einer Interaktion nie neu einpassen (Befund K1); sonst Mittelpunkt halten.
    if (this.drag) return;
    if (!this.userView) this.fit();
    else {
      this.world.position.set(
        this.world.x + (this.app.screen.width - before.w) / 2,
        this.world.y + (this.app.screen.height - before.h) / 2,
      );
      this.drawScaleBar();
    }
  }

  private makeLabel(
    text: string,
    maxWidthM: number,
    color: number,
    px = LABEL_PX,
    bold = false,
  ): Text {
    const t = new Text({
      text,
      style: {
        fontFamily: 'system-ui, sans-serif',
        fontSize: px,
        fill: color,
        fontWeight: bold ? '700' : '400',
      },
    });
    t.resolution = TEXT_RES;
    t.eventMode = 'none';
    const l = { text: t, maxWidthM };
    this.labels.push(l);
    this.scaleLabel(l);
    return t;
  }

  private scaleLabel(l: ScreenLabel): void {
    l.text.scale.set(1 / this.world.scale.x);
    const fits = () =>
      l.text.width <=
      l.maxWidthM - (l.rhombus ? 2 * l.text.height : 0) - (l.reservePx ?? 0) / this.world.scale.x;
    if (l.full !== undefined) l.text.text = l.full;
    let ok = fits();
    if (!ok && l.alt !== undefined) {
      l.text.text = l.alt;
      ok = fits();
    }
    l.text.visible = ok;
  }

  /** Beschriftungen einer Gruppe nur zeigen, wenn alle passen (einheitliches Bild). */
  private unifyLabelGroups(): void {
    const hidden = new Set<string>();
    for (const l of this.labels) if (l.group && !l.text.visible) hidden.add(l.group);
    for (const l of this.labels) if (l.group && hidden.has(l.group)) l.text.visible = false;
  }

  /** Objektbeschriftung auf der Deckfläche in der Isometrie mit Ausweichform und Gruppe. */
  private makeRhombusLabel(obj: LayoutObject, color: number): Text {
    const full = shortName(obj);
    const alt = obj.id.length < full.length ? obj.id : undefined;
    const t = this.makeLabel(full, rhombusLabelWidth(obj.rect.w, obj.rect.h), color);
    const i = this.labels.length - 1;
    const l = this.labels[i];
    if (l) {
      this.labels[i] = {
        ...l,
        full,
        rhombus: true,
        group: obj.type,
        ...(alt ? { alt } : {}),
        // Stationen tragen im Lauf Plakette und Namen in einer Zeile (UI-Review US-309 H-a)
        ...(obj.type === 'station' ? { reservePx: STATION_BADGE_PX + 4 } : {}),
      };
      this.scaleLabel(this.labels[i]);
    }
    return t;
  }

  private onZoomChanged(): void {
    this.labels = this.labels.filter((l) => !l.text.destroyed);
    for (const l of this.labels) this.scaleLabel(l);
    this.unifyLabelGroups();
    for (const v of this.stationViews.values()) v.key = '';
    this.lastDrawn = { snap: undefined, t: Number.NaN };
    this.drawScaleBar();
  }

  private isSelected(kind: Selection['kind'], id: string): boolean {
    return this.selection?.kind === kind && this.selection.id === id;
  }

  // ------------------------------------------------------------ Statische Ebenen

  private redrawStatic(): void {
    const s = this.scenario;
    if (!s) return;
    const t = this.theme;
    for (const layer of [
      this.wayLayer,
      this.objectLayer,
      this.violationLayer,
      this.violationBadgeLayer,
      this.liveLayer,
      this.solidLayer,
    ]) {
      layer.removeChildren().forEach((c) => {
        c.destroy({ children: true });
      });
    }
    this.labels = [];
    this.solidLabels.clear();
    const g = this.gridLayer.clear();
    g.rect(0, 0, s.layout.widthM, s.layout.depthM).fill({ color: t.hall });
    for (let x = 0; x <= s.layout.widthM; x++) {
      const major = x % 10 === 0;
      g.moveTo(x, 0)
        .lineTo(x, s.layout.depthM)
        .stroke({ width: major ? 0.08 : 0.04, color: major ? t.gridMajor : t.gridMinor });
    }
    for (let y = 0; y <= s.layout.depthM; y++) {
      const major = y % 10 === 0;
      g.moveTo(0, y)
        .lineTo(s.layout.widthM, y)
        .stroke({ width: major ? 0.08 : 0.04, color: major ? t.gridMajor : t.gridMinor });
    }
    g.rect(0, 0, s.layout.widthM, s.layout.depthM).stroke({ width: 0.2, color: t.gridMajor });

    for (const way of s.layout.ways) {
      const w = new Graphics();
      const fp = wayFootprint(way);
      w.rect(fp.x, fp.y, fp.w, fp.h).fill({
        color: t.way,
        alpha: way.usage === 'pedestrian' ? 0.5 : 1,
      });
      if (this.isSelected('way', way.id))
        w.rect(fp.x, fp.y, fp.w, fp.h).stroke({ width: 0.3, color: t.selection });
      w.moveTo(way.from.x, way.from.y)
        .lineTo(way.to.x, way.to.y)
        .stroke({ width: 0.08, color: t.wayEdge });
      if (way.direction === 'forward') this.drawArrows(w, way.from, way.to, t.wayEdge);
      w.eventMode = 'static';
      w.on('pointerdown', (e: FederatedPointerEvent) => {
        if (this.tool !== 'select' || e.button !== 0) return;
        e.stopPropagation();
        this.cb.onSelect({ kind: 'way', id: way.id });
        this.drag = {
          kind: 'pan',
          sx: e.global.x,
          sy: e.global.y,
          wx: this.world.x,
          wy: this.world.y,
        };
      });
      this.wayLayer.addChild(w);
    }
    const obstacles = new Graphics();
    for (const o of s.layout.obstacles) {
      obstacles.rect(o.rect.x, o.rect.y, o.rect.w, o.rect.h).fill({ color: t.obstacle });
    }
    this.wayLayer.addChild(obstacles);

    this.drawTraffic();
    for (const obj of s.layout.objects) this.objectLayer.addChild(this.drawObject(obj));
    if (this.projection.mode === 'iso') {
      this.drawSolids(s.layout.objects);
      this.unifyLabelGroups();
    }
    this.drawViolations();
    this.buildLiveViews();
    this.drawScaleBar();
  }

  /** Regelverstöße gestrichelt und mit nummeriertem Warnzeichen, nicht nur farbig (Befund M2). */
  private drawViolations(): void {
    const s = this.scenario;
    if (!s) return;
    const g = new Graphics();
    this.violationLayer.addChild(g);
    this.violations.forEach((v, i) => {
      for (const id of v.ids) {
        const obj = s.layout.objects.find((o) => o.id === id);
        const way = s.layout.ways.find((w) => w.id === id);
        const r = obj ? obj.rect : way ? wayFootprint(way) : undefined;
        if (!r) continue;
        this.dashedRect(g, r.x - 0.25, r.y - 0.25, r.w + 0.5, r.h + 0.5, this.theme.violation);
        const bg = new Graphics();
        const badge = this.makeLabel(
          `⚠ ${String(i + 1)}`,
          99,
          this.theme.violationText,
          LABEL_PX,
          true,
        );
        const k = 1 / this.world.scale.x;
        // Draufsicht: an der Ecke des Umrisses; Isometrie: über der Mitte der Deckfläche, damit es
        // keine Nachbarbeschriftung verdeckt (UI-Review US-309 N-a)
        const iso = this.projection.mode === 'iso';
        const c = this.pt(r.x + r.w / 2, r.y + r.h / 2, obj ? objectHeight(obj.type) : 0);
        const q = iso ? { x: c.x - 17 * k, y: c.y - 14 * k } : { x: r.x - 0.25, y: r.y - 0.25 };
        bg.roundRect(q.x, q.y - 18 * k, 34 * k, 18 * k, 3 * k).fill({
          color: this.theme.violation,
        });
        badge.position.set(q.x + 4 * k, q.y - 17 * k);
        (this.projection.mode === 'iso' ? this.violationBadgeLayer : this.violationLayer).addChild(
          bg,
          badge,
        );
      }
    });
  }

  private dashedRect(g: Graphics, x: number, y: number, w: number, h: number, color: number): void {
    const dash = 0.8;
    const seg = (x0: number, y0: number, x1: number, y1: number) => {
      const len = Math.hypot(x1 - x0, y1 - y0);
      for (let d = 0; d < len; d += 2 * dash) {
        const a = d / len;
        const b = Math.min(1, (d + dash) / len);
        g.moveTo(x0 + (x1 - x0) * a, y0 + (y1 - y0) * a).lineTo(
          x0 + (x1 - x0) * b,
          y0 + (y1 - y0) * b,
        );
      }
    };
    seg(x, y, x + w, y);
    seg(x + w, y, x + w, y + h);
    seg(x + w, y + h, x, y + h);
    seg(x, y + h, x, y);
    g.stroke({ width: 0.25, color });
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
        .stroke({ width: 0.18, color });
    }
  }

  private drawObject(obj: LayoutObject): Container {
    const c = new Container();
    const g = new Graphics();
    // Isometrie: Quader tragen die Hervorhebung selbst; kein Rand am Boden (UI-Review US-309 N1)
    const selected =
      this.isSelected('object', obj.id) &&
      (this.projection.mode === 'top' || objectHeight(obj.type) === 0);
    g.rect(obj.rect.x, obj.rect.y, obj.rect.w, obj.rect.h)
      .fill({ color: this.theme.objectFill[obj.type] })
      // Umriss in Bildschirmbreite (1 px), damit die Objektkante bei jedem Zoom sichtbar bleibt (M-310-2)
      .stroke(
        selected
          ? { width: 0.3, color: this.theme.selection }
          : { width: 1, pixelLine: true, color: this.theme.objectStroke },
      );
    for (const ap of obj.accessPoints) {
      const p = accessPointPosition(obj, ap.local);
      g.circle(p.x, p.y, 0.35).fill({ color: this.theme.accessPoint });
    }
    c.addChild(g);
    // In der Isometrie steht die Beschriftung aufrecht auf dem Quader (drawSolids)
    if (this.projection.mode === 'top') {
      const l = this.makeLabel(shortName(obj), obj.rect.w - 0.3, this.theme.objectLabel);
      l.position.set(obj.rect.x + 0.15, obj.rect.y + 0.1);
      c.addChild(l);
    }
    // Trefferfläche ist das ganze Objekt; Beschriftungen fangen keine Klicks ab (Befund H1).
    c.eventMode = 'static';
    c.hitArea = {
      contains: (x: number, y: number) =>
        x >= obj.rect.x &&
        x <= obj.rect.x + obj.rect.w &&
        y >= obj.rect.y &&
        y <= obj.rect.y + obj.rect.h,
    };
    c.cursor = 'pointer';
    c.on('pointerdown', (e: FederatedPointerEvent) => {
      if (this.tool !== 'select' || e.button !== 0) return;
      e.stopPropagation();
      this.cb.onSelect({ kind: 'object', id: obj.id });
      if (!this.editable) return;
      const p = this.toWorld(e);
      this.drag = {
        kind: 'object',
        id: obj.id,
        dx: p.x - obj.rect.x,
        dy: p.y - obj.rect.y,
        moved: false,
      };
    });
    return c;
  }

  /**
   * Quader der Isometrie (US-309): Deckfläche in Objektfarbe, Seitenflächen abgedunkelt, Kante in
   * Bildschirmbreite; Zeichenreihenfolge von hinten nach vorn. Flache Objekte (Höhe 0) bleiben als
   * Bodenmarkierung und erhalten nur die Beschriftung. Ein Klick auf den Quader wählt das Objekt.
   */
  private drawSolids(objects: readonly LayoutObject[]): void {
    const t = this.theme;
    for (const obj of paintOrder(objects)) {
      const h = objectHeight(obj.type);
      const c = new Container();
      const r = obj.rect;
      const selected = this.isSelected('object', obj.id);
      const edge = selected
        ? { width: 2, pixelLine: false, color: t.selection }
        : { width: 1, pixelLine: true, color: t.objectStroke };
      let faces: readonly (readonly Point[])[] = [];
      if (h > 0) {
        const f = boxFaces(this.projection, r, h);
        const base = t.objectFill[obj.type];
        const g = new Graphics();
        const k = 1 / this.world.scale.x;
        const stroke = { ...edge, width: edge.width * (edge.pixelLine ? 1 : k) };
        g.poly(f.front.flatMap((p) => [p.x, p.y]))
          .fill({ color: shade(base, 0.78) })
          .stroke(stroke);
        g.poly(f.right.flatMap((p) => [p.x, p.y]))
          .fill({ color: shade(base, 0.62) })
          .stroke(stroke);
        g.poly(f.top.flatMap((p) => [p.x, p.y]))
          .fill({ color: base })
          .stroke(stroke);
        c.addChild(g);
        faces = [f.top, f.right, f.front];
      }
      const center = this.pt(r.x + r.w / 2, r.y + r.h / 2, h);
      // Breite der Deckfläche auf dem Bildschirm: (w + h)·√½ in der 2:1-Isometrie
      const l = this.makeRhombusLabel(obj, t.objectLabel);
      l.anchor.set(0.5);
      l.position.set(center.x, center.y);
      this.solidLabels.set(obj.id, l);
      c.addChild(l);
      if (faces.length > 0) {
        c.eventMode = 'static';
        c.cursor = 'pointer';
        c.hitArea = {
          contains: (x: number, y: number) => faces.some((poly) => insidePolygon(poly, x, y)),
        };
        c.on('pointerdown', (e: FederatedPointerEvent) => {
          if (this.tool !== 'select' || e.button !== 0) return;
          e.stopPropagation();
          this.cb.onSelect({ kind: 'object', id: obj.id });
          this.drag = {
            kind: 'pan',
            sx: e.global.x,
            sy: e.global.y,
            wx: this.world.x,
            wy: this.world.y,
          };
        });
      }
      this.solidLayer.addChild(c);
    }
  }

  private drawScaleBar(): void {
    if (!this.ready) return;
    this.scaleBar.removeChildren().forEach((c) => {
      c.destroy();
    });
    const pxPerM = this.world.scale.x;
    // In der Isometrie ist der Maßstab richtungsabhängig: nur das Raster ausweisen (UI-Review US-309 M1)
    if (this.projection.mode === 'iso') {
      const t = new Text({ text: '1 □ = 1 m', style: { fontSize: 12, fill: this.theme.text } });
      const bg = new Graphics()
        .roundRect(8, this.app.screen.height - 38, t.width + 16, 30, 4)
        .fill({ color: this.theme.plate, alpha: 0.9 });
      t.position.set(16, this.app.screen.height - 29);
      this.scaleBar.addChild(bg, t);
      return;
    }
    const meters = pxPerM > 20 ? 5 : 10;
    const g = new Graphics();
    const x = 16;
    const y = this.app.screen.height - 20;
    g.roundRect(x - 8, y - 18, meters * pxPerM + 110, 30, 4).fill({
      color: this.theme.plate,
      alpha: 0.9,
    });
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
      text: `${String(meters)} m · 1 □ = 1 m`,
      style: { fontSize: 12, fill: this.theme.text },
    });
    t.position.set(x + meters * pxPerM + 8, y - 9);
    this.scaleBar.addChild(g, t);
  }

  // ------------------------------------------------------------ Live-Ebene

  private buildLiveViews(): void {
    const s = this.scenario;
    if (!s) return;
    this.stationViews.clear();
    this.rackBars.clear();
    for (const obj of s.layout.objects) {
      if (obj.type === 'station') {
        const badge = new Graphics();
        // Symbolfarbe wird je Zustand gesetzt (stationStateStyle)
        const symbol = this.makeLabel('', 99, this.theme.text, 15, true);
        const count = this.makeLabel('', 99, this.theme.missingCount, 12, true);
        this.liveLayer.addChild(badge, symbol, count);
        this.stationViews.set(obj.name, {
          objId: obj.id,
          badge,
          symbol,
          count,
          rect: obj.rect,
          height: this.liveHeight(obj.type),
          key: '',
        });
      } else if (obj.type === 'lineRack') {
        const g = new Graphics();
        this.liveLayer.addChild(g);
        this.rackBars.set(obj.id, {
          g,
          rect: obj.rect,
          height: this.liveHeight(obj.type),
          share: -1,
        });
      }
    }
    this.lastDrawn = { snap: undefined, t: Number.NaN };
  }

  /** Höhe, auf der Zustandsanzeigen eines Objekts verankert sind (Deckfläche in der Isometrie). */
  private liveHeight(type: LayoutObject['type']): number {
    return this.projection.mode === 'iso' ? objectHeight(type) : 0;
  }

  private drawLive(): void {
    const live = this.live();
    const snap = live.snapshot;
    if (!this.scenario) return;
    const t = snap
      ? estimateSimTime(
          snap.time,
          live.snapshotWallMs,
          performance.now(),
          live.actualSpeed,
          live.running,
        )
      : 0;
    // Bei unverändertem Snapshot und Pause nichts neu zeichnen (Befund M6).
    if (snap === this.lastDrawn.snap && t === this.lastDrawn.t) return;
    this.lastDrawn = { snap, t };
    this.liveLayer.visible = snap !== undefined;
    this.vehicleLayer.visible = snap !== undefined;
    this.vehicleTextLayer.visible = snap !== undefined;
    if (!snap) return;
    const k = 1 / this.world.scale.x;
    for (const st of snap.stations) {
      const v = this.stationViews.get(st.id);
      if (!v) continue;
      const key = `${st.state}/${String(st.missingCount)}`;
      if (v.key === key) continue;
      v.key = key;
      const style = stationStateStyle[st.state];
      const size = STATION_BADGE_PX * k; // Badge in Bildschirmgröße (Befund H5)
      // Isometrie: Plakette und Name als eine Zeile mittig auf der Deckfläche der eigenen Station,
      // damit der Zustand eindeutig zugeordnet ist (UI-Review US-309 H-a); Draufsicht: innen an der
      // unteren linken Ecke
      const iso = this.projection.mode === 'iso';
      let x0: number;
      let y0: number;
      if (iso) {
        const c = this.pt(v.rect.x + v.rect.w / 2, v.rect.y + v.rect.h / 2, v.height);
        const label = this.solidLabels.get(v.objId);
        const gap = 4 * k;
        const lw = label?.visible ? label.width : 0;
        const total = size + (lw > 0 ? gap + lw : 0);
        x0 = c.x - total / 2;
        y0 = c.y - size / 2;
        if (label && lw > 0) label.position.set(x0 + size + gap + lw / 2, c.y);
      } else {
        x0 = v.rect.x + 0.3;
        y0 = v.rect.y + v.rect.h - 0.3 - size;
      }
      v.badge
        .clear()
        .roundRect(x0, y0, size, size, size * 0.2)
        .fill({ color: style.color })
        .stroke({ width: 1.5 * k, color: this.theme.badgeStroke });
      v.symbol.text = style.symbol;
      v.symbol.style.fill = style.symbolColor;
      v.symbol.position.set(x0 + 5 * k, y0 + 2 * k);
      v.count.text = st.missingCount > 0 ? `${String(st.missingCount)}× !` : '';
      // Isometrie: Fehlteilzähler über der Plakette, noch auf der Deckfläche der Station
      if (iso) v.count.position.set(x0, y0 - 15 * k);
      else v.count.position.set(x0 + size + 4 * k, y0 + 4 * k);
    }
    const fill = new Map<string, { full: number; max: number }>();
    for (const sl of snap.slots) {
      const objId = sl.key.split('/')[0] ?? '';
      const f = fill.get(objId) ?? { full: 0, max: 0 };
      f.full += sl.fullLT;
      f.max += sl.maxFullLT;
      fill.set(objId, f);
    }
    for (const [id, bar] of this.rackBars) {
      const f = fill.get(id);
      const share = f && f.max > 0 ? f.full / f.max : 0;
      if (share === bar.share) continue;
      bar.share = share;
      const r = bar.rect;
      // Balken als Viereck aus projizierten Punkten: Draufsicht nahe der Vorderkante,
      // Isometrie auf halber Höhe der Vorderseite (frei von der Beschriftung, UI-Review US-309 H3)
      const len = r.w - 0.4;
      const quad = (from: number, to: number): number[] => {
        const pts =
          this.projection.mode === 'iso'
            ? [
                this.pt(r.x + 0.2 + from, r.y + r.h, bar.height / 2 + 0.25),
                this.pt(r.x + 0.2 + to, r.y + r.h, bar.height / 2 + 0.25),
                this.pt(r.x + 0.2 + to, r.y + r.h, bar.height / 2 - 0.25),
                this.pt(r.x + 0.2 + from, r.y + r.h, bar.height / 2 - 0.25),
              ]
            : [
                { x: r.x + 0.2 + from, y: r.y + r.h - 0.55 },
                { x: r.x + 0.2 + to, y: r.y + r.h - 0.55 },
                { x: r.x + 0.2 + to, y: r.y + r.h - 0.15 },
                { x: r.x + 0.2 + from, y: r.y + r.h - 0.15 },
              ];
        return pts.flatMap((p) => [p.x, p.y]);
      };
      bar.g
        .clear()
        .poly(quad(0, len))
        .fill({ color: this.theme.rackTrack })
        .poly(quad(0, len * share))
        .fill({ color: share < 0.25 ? this.theme.rackLow : this.theme.rackOk })
        .poly(quad(0, len))
        // Niedriger Bestand zusätzlich über einen breiten Rahmen, nicht nur über die Farbe (M-310-1)
        .stroke(
          share < 0.25
            ? { width: 0.16, color: this.theme.rackLow }
            : { width: 0.06, color: this.theme.rackStroke },
        );
    }
    const seen = new Set<string>();
    for (const veh of snap.vehicles) {
      seen.add(veh.id);
      let view = this.vehicleViews.get(veh.id);
      if (!view) {
        const th = this.theme;
        const body = new Container();
        const g = new Graphics();
        if (veh.kind === 'forklift' || veh.kind === 'agv') {
          // Stapler (gelb) bzw. FTS (petrol, US-212): Fahrzeugkörper mit Gabel in Fahrtrichtung
          g.rect(-1.4, -0.6, 2.2, 1.2)
            .fill({ color: veh.kind === 'agv' ? th.agv : th.forklift })
            .stroke({ width: 0.08, color: th.vehicleDark });
          g.rect(0.8, -0.45, 1.0, 0.15).fill({ color: th.vehicleDark });
          g.rect(0.8, 0.3, 1.0, 0.15).fill({ color: th.vehicleDark });
        } else {
          // Zugmaschine mit drei Anhängern, schematisch (Fahrtrichtung nach rechts)
          g.rect(1.6, -0.6, 1.4, 1.2).fill({ color: th.vehicleDark });
          for (let i = 0; i < 3; i++) {
            g.rect(-3 + i * 1.5, -0.55, 1.3, 1.1)
              .fill({ color: th.trailer })
              .stroke({ width: 0.08, color: th.vehicleDark });
          }
        }
        body.addChild(g);
        const label = new Text({
          text: '',
          style: {
            fontFamily: 'system-ui, sans-serif',
            fontSize: 12,
            fill: th.vehicleText,
            fontWeight: '600',
          },
        });
        label.resolution = TEXT_RES;
        label.eventMode = 'none';
        const plate = new Graphics();
        const halo = new Graphics();
        this.vehicleLayer.addChild(halo, body);
        // Plakette und Text im Kameraraum, damit sie auch in der Isometrie aufrecht stehen
        this.vehicleTextLayer.addChild(plate, label);
        view = { body, label, plate, halo, labelValue: '' };
        this.vehicleViews.set(veh.id, view);
      }
      const p = positionAt(veh.motion, t, { x: veh.x, y: veh.y });
      view.body.position.set(p.x, p.y);
      view.body.rotation = p.angle;
      const text =
        veh.kind !== 'tugger'
          ? `${veh.id} ${tuggerStateStyle[veh.state].symbol}${veh.fullOnBoard > 0 ? ` · ${this.vehicleTexts.oneFull}` : veh.emptyOnBoard > 0 ? ` · ${this.vehicleTexts.oneEmpty}` : ''}`
          : `${veh.id} ${tuggerStateStyle[veh.state].symbol}  ${String(veh.fullOnBoard)} ${this.vehicleTexts.full} · ${String(veh.emptyOnBoard)} ${this.vehicleTexts.empty}`;
      if (text !== view.labelValue) {
        view.label.text = text;
        view.labelValue = text;
      }
      view.label.scale.set(k);
      const q = this.pt(p.x, p.y);
      view.label.position.set(q.x - 3, q.y - 1.0 - 18 * k);
      // Hintergrundplakette für Kontrast (Befund M5); Ausnahmezustände farbig mit Rahmen (Befund H2)
      const alert = vehicleAlert[veh.state];
      view.label.style.fill = alert ? alert.text : this.theme.vehicleText;
      view.plate
        .clear()
        .roundRect(q.x - 3 - 3 * k, q.y - 1.0 - 19 * k, view.label.width + 6 * k, 17 * k, 3 * k)
        .fill({ color: alert ? alert.color : this.theme.vehiclePlate, alpha: alert ? 1 : 0.9 });
      if (alert) view.plate.stroke({ width: 1 * k, color: this.theme.badgeStroke });
      view.halo.clear();
      if (alert) {
        view.halo.circle(p.x, p.y, 3.6 + 4 * k).stroke({
          width: 3 * k,
          color: alert.color,
          alpha: veh.state === 'break' || veh.state === 'offShift' ? 0.5 : 1,
        });
        // Außenring in Textfarbe: hebt den Halo in beiden Schemata ≥ 3 : 1 von Halle und Weg ab (H-310-1)
        view.halo
          .circle(p.x, p.y, 3.6 + 5.5 * k)
          .stroke({ width: 1.2 * k, color: this.theme.text });
      }
    }
    for (const [id, view] of this.vehicleViews) {
      if (seen.has(id)) continue;
      view.body.destroy({ children: true });
      view.label.destroy();
      view.plate.destroy();
      view.halo.destroy();
      this.vehicleViews.delete(id);
    }
  }

  // ------------------------------------------------------------ Interaktion

  private toWorld(e: FederatedPointerEvent): { x: number; y: number } {
    const p = this.floorStatic.toLocal(e.global);
    return { x: p.x, y: p.y };
  }

  private onStageDown(e: FederatedPointerEvent): void {
    const p = this.toWorld(e);
    if (e.button === 0 && this.editable && this.tool === 'way') {
      this.drag = { kind: 'way', from: { x: Math.round(p.x * 2) / 2, y: Math.round(p.y * 2) / 2 } };
      return;
    }
    if (e.button === 0 && this.editable && this.tool.startsWith('place:')) {
      this.cb.onPlace(this.tool.slice(6) as PlaceKind, Math.round(p.x), Math.round(p.y));
      return;
    }
    if (this.tool === 'select') this.cb.onSelect(undefined);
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
      if (Math.abs(e.global.x - d.sx) + Math.abs(e.global.y - d.sy) > 2) this.userView = true;
      this.world.position.set(d.wx + e.global.x - d.sx, d.wy + e.global.y - d.sy);
      return;
    }
    const p = this.toWorld(e);
    if (d.kind === 'way') {
      const to = this.snapWay(d.from, p);
      this.preview
        .clear()
        .moveTo(d.from.x, d.from.y)
        .lineTo(to.x, to.y)
        .stroke({ width: 3, color: this.theme.selection, alpha: 0.5 });
      return;
    }
    const obj = this.scenario?.layout.objects.find((o) => o.id === d.id);
    if (!obj) return;
    d.moved = true;
    this.preview
      .clear()
      .rect(Math.round(p.x - d.dx), Math.round(p.y - d.dy), obj.rect.w, obj.rect.h)
      .stroke({ width: 0.25, color: this.theme.selection });
  }

  private onPointerUp(e: FederatedPointerEvent): void {
    const d = this.drag;
    this.drag = undefined;
    this.preview.clear();
    if (!d) return;
    if (d.kind === 'way') {
      const to = this.snapWay(d.from, this.toWorld(e));
      if (Math.hypot(to.x - d.from.x, to.y - d.from.y) >= 1) this.cb.onDrawWay(d.from, to);
      return;
    }
    if (d.kind === 'object' && d.moved) {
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
    this.onZoomChanged();
    // Warnzeichen hängen an der Bildschirmgröße und werden neu gezeichnet.
    for (const layer of [this.violationLayer, this.violationBadgeLayer])
      layer.removeChildren().forEach((c) => {
        c.destroy({ children: true });
      });
    this.drawViolations();
  }
}

/** Kurzbezeichnung wie in der Von-Nach-Matrix: Name bei Station, Supermarkt, Übergabe, Leergut, sonst ID. */
function shortName(obj: LayoutObject): string {
  return obj.type === 'station' ||
    obj.type === 'supermarket' ||
    obj.type === 'shipping' ||
    obj.type === 'emptiesArea'
    ? obj.name
    : obj.id;
}
