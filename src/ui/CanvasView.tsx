import { useEffect, useRef } from 'react';
import { FactoryScene } from '../render/scene';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import { useCanvasEditable } from './editing';
import { sceneRegistry } from './scene-registry';
import { currentTheme, useResolvedTheme } from './theme';
import { useT } from './useT';

/** Bettet die PixiJS-Szene ein und verbindet sie mit den Stores (ADR-0008). */
export function CanvasView() {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);
  const scenario = useScenarioStore((s) => s.scenario);
  const violations = useScenarioStore((s) => s.violations);
  const selection = useUiStore((s) => s.selection);
  const tool = useUiStore((s) => s.tool);
  const editable = useCanvasEditable();
  const viewMode = useUiStore((s) => s.viewMode);
  const theme = useResolvedTheme();

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const scene = new FactoryScene(el, {
      onSelect: (sel) => {
        useUiStore.getState().select(sel);
      },
      onMove: (id, x, y) => {
        useScenarioStore.getState().moveObject(id, x, y);
      },
      onDrawWay: (from, to) => {
        useScenarioStore.getState().addWay(from, to);
      },
      onPlace: (kind, x, y) => {
        const id = useScenarioStore.getState().addObject(kind, x, y);
        useUiStore.getState().setTool('select');
        if (id) useUiStore.getState().select({ kind: 'object', id });
      },
    });
    scene.setLiveSource(() => {
      const r = useRunStore.getState();
      return {
        snapshot: r.snapshot,
        snapshotWallMs: r.snapshotWallMs,
        actualSpeed: r.actualSpeed,
        running: r.status === 'running',
      };
    });
    sceneRegistry.set(scene);
    void scene.init(currentTheme() === 'dark').then(() => {
      const s = useScenarioStore.getState();
      if (s.scenario) scene.setScenario(s.scenario, s.violations, useUiStore.getState().selection);
      scene.setTool(useUiStore.getState().tool);
      scene.setViewMode(useUiStore.getState().viewMode);
    });
    return () => {
      sceneRegistry.set(undefined);
      scene.destroy();
    };
  }, []);

  useEffect(() => {
    if (scenario) sceneRegistry.get()?.setScenario(scenario, violations, selection);
  }, [scenario, violations, selection]);

  // Schemawechsel ohne Neuladen (US-310)
  useEffect(() => {
    sceneRegistry.get()?.setTheme(theme === 'dark');
  }, [theme]);

  // Fahrzeugetiketten in der Oberflächensprache (UI-Review US-309 M-c)
  useEffect(() => {
    sceneRegistry.get()?.setVehicleTexts({
      oneFull: t('vehicle.label.oneFull'),
      oneEmpty: t('vehicle.label.oneEmpty'),
      full: t('vehicle.label.full'),
      empty: t('vehicle.label.empty'),
    });
  }, [t]);

  useEffect(() => {
    sceneRegistry.get()?.setTool(tool);
  }, [tool]);

  useEffect(() => {
    sceneRegistry.get()?.setEditable(editable);
  }, [editable]);

  // Draufsicht bzw. Isometrie (US-309)
  useEffect(() => {
    sceneRegistry.get()?.setViewMode(viewMode);
  }, [viewMode]);

  return (
    <div
      className="canvas-host"
      ref={host}
      role="img"
      aria-label={`${t('aria.canvas')} ${t(viewMode === 'iso' ? 'view.iso.aria' : 'view.top.aria')}`}
    />
  );
}
