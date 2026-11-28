import { useEffect, useRef, useState } from 'react';
import demoJson from '../../scenarios/demo-cockpit.json';
import type { Locale } from '../i18n';
import { parseScenarioJson, serializeScenario, validateScenario } from '../io/scenario-json';
import { autosave, exportFileName, restoreAutosave } from '../store/persistence';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import { CanvasView } from './CanvasView';
import { Inspector } from './Inspector';
import { KpiPanel } from './KpiPanel';
import { RunControls } from './RunControls';
import { Toolbar } from './Toolbar';
import { useT } from './useT';

function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function loadDemo(): void {
  const r = validateScenario(demoJson);
  if (r.ok) useScenarioStore.getState().load(r.scenario);
}

export function App() {
  const t = useT();
  const locale = useUiStore((s) => s.locale);
  const scenario = useScenarioStore((s) => s.scenario);
  const revision = useScenarioStore((s) => s.revision);
  const status = useRunStore((s) => s.status);
  const fileInput = useRef<HTMLInputElement>(null);
  const [loadError, setLoadError] = useState<string>();

  useEffect(() => {
    const restored = restoreAutosave(storage());
    if (restored.kind === 'restored') useScenarioStore.getState().load(restored.scenario);
    else loadDemo();
  }, []);

  useEffect(() => {
    if (scenario && revision > 0) autosave(storage(), scenario);
  }, [scenario, revision]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const sel = useUiStore.getState().selection;
      const st = useScenarioStore.getState();
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) st.redo();
        else st.undo();
      } else if (ctrl && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        st.redo();
      } else if (sel && (e.key === 'Delete' || e.key === 'Backspace')) {
        st.deleteObject(sel);
        if (!st.scenario?.layout.objects.some((o) => o.id === sel))
          useUiStore.getState().select(undefined);
      } else if (sel && e.key.toLowerCase() === 'r') {
        st.rotateObject(sel);
      } else if (e.key === 'Escape') {
        useUiStore.getState().select(undefined);
        useUiStore.getState().setTool('select');
      } else if (sel && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const o = st.scenario?.layout.objects.find((x) => x.id === sel);
        if (!o) return;
        const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
        const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
        st.moveObject(sel, o.rect.x + dx, o.rect.y + dy);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const save = () => {
    if (!scenario) return;
    const blob = new Blob([serializeScenario(scenario)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = exportFileName(scenario);
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const open = async (file: File) => {
    const r = parseScenarioJson(await file.text());
    if (r.ok) {
      useRunStore.getState().reset();
      useScenarioStore.getState().load(r.scenario);
      setLoadError(undefined);
    } else {
      setLoadError(
        `${t('menu.loadError')}:\n${r.issues.map((i) => `${i.path}: ${i.message}`).join('\n')}`,
      );
    }
  };

  return (
    <div className="app">
      <header className="app-header">
        <div>
          <h1>{t('app.title')}</h1>
          <p className="subtitle">{t('app.subtitle')}</p>
        </div>
        <div className="header-actions">
          <button
            onClick={() => {
              useRunStore.getState().reset();
              loadDemo();
            }}
          >
            {t('menu.demo')}
          </button>
          <button onClick={() => fileInput.current?.click()}>{t('menu.open')}</button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void open(f);
              e.target.value = '';
            }}
          />
          <button onClick={save} disabled={!scenario}>
            {t('menu.save')}
          </button>
          <label className="locale">
            {t('app.language')}
            <select
              value={locale}
              onChange={(e) => {
                useUiStore.getState().setLocale(e.target.value as Locale);
              }}
            >
              <option value="de">Deutsch</option>
              <option value="en">English</option>
            </select>
          </label>
        </div>
      </header>
      {loadError && <pre className="error banner">{loadError}</pre>}
      <Toolbar />
      <main className="workspace">
        <div className="stage">
          <CanvasView />
          {status !== 'idle' && <p className="hint">{t('run.editHint')}</p>}
        </div>
        <aside className="sidebar">
          <KpiPanel />
          <Inspector />
          <p className="muted small">
            {scenario?.meta.name} – {t('app.dataNote')}
          </p>
        </aside>
      </main>
      <footer className="app-footer">
        <RunControls />
      </footer>
    </div>
  );
}
