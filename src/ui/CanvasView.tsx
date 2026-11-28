import { useEffect, useRef } from 'react';
import { FactoryScene } from '../render/scene';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import { sceneRegistry } from './scene-registry';

/** Bettet die PixiJS-Szene ein und verbindet sie mit den Stores (ADR-0008). */
export function CanvasView() {
  const host = useRef<HTMLDivElement>(null);
  const scenario = useScenarioStore((s) => s.scenario);
  const violations = useScenarioStore((s) => s.violations);
  const selection = useUiStore((s) => s.selection);
  const tool = useUiStore((s) => s.tool);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const scene = new FactoryScene(el, {
      onSelect: (id) => {
        useUiStore.getState().select(id);
      },
      onMove: (id, x, y) => {
        useScenarioStore.getState().moveObject(id, x, y);
      },
      onDrawWay: (from, to) => {
        useScenarioStore.getState().addWay(from, to);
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
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    void scene.init(dark).then(() => {
      const s = useScenarioStore.getState();
      if (s.scenario) scene.setScenario(s.scenario, s.violations, useUiStore.getState().selection);
    });
    return () => {
      sceneRegistry.set(undefined);
      scene.destroy();
    };
  }, []);

  useEffect(() => {
    if (scenario) sceneRegistry.get()?.setScenario(scenario, violations, selection);
  }, [scenario, violations, selection]);

  useEffect(() => {
    sceneRegistry.get()?.setTool(tool);
  }, [tool]);

  return <div className="canvas-host" ref={host} />;
}
