import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import { sceneRegistry } from './scene-registry';
import { useT } from './useT';

export function Toolbar() {
  const t = useT();
  const tool = useUiStore((s) => s.tool);
  const selection = useUiStore((s) => s.selection);
  const canUndo = useScenarioStore((s) => s.past.length > 0);
  const canRedo = useScenarioStore((s) => s.future.length > 0);
  const canDelete = useScenarioStore((s) => (selection ? s.canDelete(selection) : false));
  const st = useScenarioStore.getState;
  return (
    <div className="toolbar" role="toolbar" aria-label="Werkzeuge">
      <button
        aria-pressed={tool === 'select'}
        onClick={() => {
          useUiStore.getState().setTool('select');
        }}
      >
        ⬚ {t('tool.select')}
      </button>
      <button
        aria-pressed={tool === 'way'}
        onClick={() => {
          useUiStore.getState().setTool('way');
        }}
      >
        ╍ {t('tool.way')}
      </button>
      <span className="sep" />
      <button
        disabled={!canUndo}
        onClick={() => {
          st().undo();
        }}
        title="Strg+Z"
      >
        ↶ {t('tool.undo')}
      </button>
      <button
        disabled={!canRedo}
        onClick={() => {
          st().redo();
        }}
        title="Strg+Y"
      >
        ↷ {t('tool.redo')}
      </button>
      <span className="sep" />
      <button
        disabled={!selection}
        onClick={() => {
          if (selection) st().rotateObject(selection);
        }}
      >
        ⟳ {t('tool.rotate')}
      </button>
      <button
        disabled={!selection || !canDelete}
        onClick={() => {
          if (!selection) return;
          st().deleteObject(selection);
          useUiStore.getState().select(undefined);
        }}
      >
        ✕ {t('tool.delete')}
      </button>
      <span className="sep" />
      <button
        aria-label={t('tool.zoomIn')}
        title={t('tool.zoomIn')}
        onClick={() => sceneRegistry.get()?.zoomBy(1.25)}
      >
        ＋
      </button>
      <button
        aria-label={t('tool.zoomOut')}
        title={t('tool.zoomOut')}
        onClick={() => sceneRegistry.get()?.zoomBy(0.8)}
      >
        －
      </button>
      <button onClick={() => sceneRegistry.get()?.fit()}>{t('tool.fit')}</button>
    </div>
  );
}
