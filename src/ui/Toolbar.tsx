import type { PlaceKind } from '../render/scene';
import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import { useCanvasEditable, useEditable } from './editing';
import { sceneRegistry } from './scene-registry';
import { useT } from './useT';

const PLACE_KINDS: readonly PlaceKind[] = [
  'station',
  'lineRack',
  'supermarket',
  'buffer',
  'emptiesArea',
  'parking',
];

export function Toolbar() {
  const t = useT();
  const tool = useUiStore((s) => s.tool);
  const selection = useUiStore((s) => s.selection);
  const editable = useEditable();
  const canvasEditable = useCanvasEditable();
  const viewMode = useUiStore((s) => s.viewMode);
  // Gesperrte Zeichenwerkzeuge verweisen in der Isometrie auf den Hinweis (UI-Review US-309 N5)
  const isoHint = editable && viewMode === 'iso' ? 'iso-hint' : undefined;
  const canUndo = useScenarioStore((s) => s.past.length > 0);
  const canRedo = useScenarioStore((s) => s.future.length > 0);
  const canDelete = useScenarioStore((s) =>
    selection?.kind === 'object' ? s.canDelete(selection.id) : selection?.kind === 'way',
  );
  const st = useScenarioStore.getState;
  const setTool = (x: typeof tool) => {
    useUiStore.getState().setTool(x);
  };
  const remove = () => {
    if (!selection) return;
    if (selection.kind === 'way') st().deleteWay(selection.id);
    else st().deleteObject(selection.id);
    useUiStore.getState().select(undefined);
  };
  return (
    <div className="toolbar" role="toolbar" aria-label={t('aria.tools')}>
      <button
        aria-pressed={tool === 'select'}
        onClick={() => {
          setTool('select');
        }}
      >
        ⬚ {t('tool.select')}
      </button>
      <button
        disabled={!canvasEditable}
        aria-describedby={isoHint}
        aria-pressed={tool === 'way'}
        onClick={() => {
          setTool('way');
        }}
      >
        ╍ {t('tool.way')}
      </button>
      <label className="place">
        {t('tool.palette')}
        <select
          disabled={!canvasEditable}
          aria-describedby={isoHint}
          value={tool.startsWith('place:') ? tool.slice(6) : ''}
          onChange={(e) => {
            setTool(e.target.value ? (`place:${e.target.value}` as typeof tool) : 'select');
          }}
        >
          <option value="">–</option>
          {PLACE_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`place.${k}`)}
            </option>
          ))}
        </select>
      </label>
      <span className="sep" />
      <button
        disabled={!editable || !canUndo}
        onClick={() => {
          st().undo();
        }}
        title="Ctrl+Z"
      >
        ↶ {t('tool.undo')}
      </button>
      <button
        disabled={!editable || !canRedo}
        onClick={() => {
          st().redo();
        }}
        title="Ctrl+Y"
      >
        ↷ {t('tool.redo')}
      </button>
      <span className="sep" />
      <button
        disabled={!canvasEditable || selection?.kind !== 'object'}
        aria-describedby={isoHint}
        onClick={() => {
          if (selection?.kind === 'object') st().rotateObject(selection.id);
        }}
      >
        ⟳ {t('tool.rotate')}
      </button>
      <button
        disabled={!canvasEditable || !selection || !canDelete}
        aria-describedby={isoHint}
        onClick={remove}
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
      <span className="sep" />
      <div className="view-toggle" role="group" aria-label={t('view.label')}>
        {(['top', 'iso'] as const).map((m) => (
          <button
            key={m}
            aria-pressed={viewMode === m}
            onClick={() => {
              useUiStore.getState().setViewMode(m);
            }}
          >
            {t(`view.${m}`)}
          </button>
        ))}
      </div>
      {!editable && <span className="badge">🔒 {t('tool.locked')}</span>}
      {editable && viewMode === 'iso' && (
        <span id="iso-hint" className="badge">
          {t('view.isoOnly')}
        </span>
      )}
    </div>
  );
}
