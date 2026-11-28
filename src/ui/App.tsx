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
import { StopBanner } from './StopBanner';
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
  useUiStore.getState().select(undefined);
}

function isEditable(): boolean {
  return useRunStore.getState().status === 'idle';
}

export function App() {
  const t = useT();
  const locale = useUiStore((s) => s.locale);
  const restored = useUiStore((s) => s.restoredNotice);
  const scenario = useScenarioStore((s) => s.scenario);
  const revision = useScenarioStore((s) => s.revision);
  const fileInput = useRef<HTMLInputElement>(null);
  const [loadError, setLoadError] = useState<string>();

  useEffect(() => {
    const r = restoreAutosave(storage());
    if (r.kind === 'restored') {
      useScenarioStore.getState().load(r.scenario);
      useUiStore.getState().setRestoredNotice(true);
    } else loadDemo();
  }, []);

  useEffect(() => {
    if (scenario && revision > 0) autosave(storage(), scenario);
  }, [scenario, revision]);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement
      )
        return;
      const sel = useUiStore.getState().selection;
      const st = useScenarioStore.getState();
      const ctrl = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape') {
        useUiStore.getState().select(undefined);
        useUiStore.getState().setTool('select');
        return;
      }
      if (!isEditable()) return;
      if (ctrl && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) st.redo();
        else st.undo();
      } else if (ctrl && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        st.redo();
      } else if (ctrl || e.altKey) {
        return; // z. B. Strg+R (Neuladen) nicht abfangen
      } else if (sel && (e.key === 'Delete' || e.key === 'Backspace')) {
        if (sel.kind === 'way') st.deleteWay(sel.id);
        else st.deleteObject(sel.id);
        useUiStore.getState().select(undefined);
      } else if (sel?.kind === 'object' && e.key.toLowerCase() === 'r') {
        st.rotateObject(sel.id);
      } else if (sel?.kind === 'object' && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const o = st.scenario?.layout.objects.find((x) => x.id === sel.id);
        if (!o) return;
        const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
        const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
        st.moveObject(sel.id, o.rect.x + dx, o.rect.y + dy);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const demo = () => {
    if (useScenarioStore.getState().past.length > 0 && !window.confirm(t('menu.confirmDemo')))
      return;
    useRunStore.getState().reset();
    loadDemo();
    useUiStore.getState().setRestoredNotice(false);
  };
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
      useUiStore.getState().select(undefined);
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
          <button onClick={demo}>{t('menu.demo')}</button>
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
            <span>{t('app.language')}</span>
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
        {restored && (
          <p className="notice" role="status">
            {t('menu.restored')}{' '}
            <button className="link" onClick={demo}>
              {t('menu.restoredReload')}
            </button>{' '}
            <button
              className="link"
              onClick={() => {
                useUiStore.getState().setRestoredNotice(false);
              }}
            >
              {t('menu.dismiss')}
            </button>
          </p>
        )}
        {loadError && <pre className="error">{loadError}</pre>}
      </header>
      <Toolbar />
      <main className="workspace">
        <div className="stage">
          <CanvasView />
          <StopBanner />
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
