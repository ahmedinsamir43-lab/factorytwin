import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import demoJson from '../../scenarios/demo-cockpit.json';
import type { Locale } from '../i18n';
import { parseScenarioJson, serializeScenario, validateScenario } from '../io/scenario-json';
import { autosave, exportFileName, restoreAutosave } from '../store/persistence';
import { useComparisonStore } from '../store/comparison-store';
import { useExperimentStore } from '../store/experiment-store';
import { useMissionStore } from '../store/mission-store';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useUiStore, type MainView, type ThemePref } from '../store/ui-store';
import { CanvasView } from './CanvasView';
import { downloadText } from './download';
import { GuidedTour } from './GuidedTour';
import { CallOffDialog } from './CallOffDialog';
import { ImportDialog } from './ImportDialog';
import { markTourSeen, tourSeen } from './tour';
import { Inspector } from './Inspector';
import { KpiPanel } from './KpiPanel';
import { LeverPanel } from './LeverPanel';
import { MissionPanel, RejectionNotice } from './MissionPanel';
import { RunControls } from './RunControls';
import { StopBanner } from './StopBanner';
import { TrafficPanel } from './TrafficPanel';
import { applyTheme, useResolvedTheme } from './theme';
import { Toolbar } from './Toolbar';
import { useT } from './useT';

// ECharts nur bei Bedarf laden: hält das Startpaket klein (US-301)
const Dashboard = lazy(() => import('./Dashboard'));

const VIEWS: readonly MainView[] = ['layout', 'analysis'];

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
  const themePref = useUiStore((s) => s.themePref);
  const view = useUiStore((s) => s.view);
  const theme = useResolvedTheme();
  const scenario = useScenarioStore((s) => s.scenario);
  const revision = useScenarioStore((s) => s.revision);
  const fileInput = useRef<HTMLInputElement>(null);
  const [loadError, setLoadError] = useState<string>();
  const [importOpen, setImportOpen] = useState(false);
  const [callOffOpen, setCallOffOpen] = useState(false);
  // Geführte Einführung (US-406): beim ersten Besuch automatisch, sonst über den Kopf
  const [tourStep, setTourStep] = useState<number | undefined>(() => (tourSeen() ? undefined : 0));
  const tourButton = useRef<HTMLButtonElement>(null);
  const closeTour = () => {
    markTourSeen();
    setTourStep(undefined);
    // Fokus nicht auf body fallen lassen (UI-Review US-406 M1)
    tourButton.current?.focus();
  };
  // Bei aktiver Mission stehen die Stellhebel direkt unter dem Auftrag (UI-Review US-402 H2)
  const missionActive = useMissionStore((s) => s.mission !== undefined);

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
    applyTheme(document.documentElement, theme);
  }, [theme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Von Bedienelementen bereits verarbeitete Tasten (z. B. Reiter) nicht erneut auswerten (K1)
      if (e.defaultPrevented) return;
      const target = e.target;
      // Hinter einem modalen Dialog und in der Einführung keine Layoutkürzel (UI-Review US-404 H1)
      if (document.querySelector('dialog[open]')) return;
      if (target instanceof Element && target.closest('.tour-card')) return;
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
      // Layoutkürzel nur in der Layoutansicht: in der Auswertung ist die Zeichenfläche verdeckt (K1)
      if (useUiStore.getState().view !== 'layout') return;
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
      } else if (useUiStore.getState().viewMode !== 'top') {
        // Isometrie ist ein Ansichtsmodus: Verschieben, Drehen und Löschen nur in der Draufsicht (US-309 H1)
        return;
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
    useExperimentStore.getState().reset();
    useComparisonStore.getState().reset();
    useMissionStore.getState().abort();
    loadDemo();
    useUiStore.getState().setRestoredNotice(false);
  };
  const save = () => {
    if (!scenario) return;
    downloadText(exportFileName(scenario), serializeScenario(scenario), 'application/json');
  };
  const open = async (file: File) => {
    const r = parseScenarioJson(await file.text());
    if (r.ok) {
      useRunStore.getState().reset();
      useExperimentStore.getState().reset();
      useComparisonStore.getState().reset();
      useMissionStore.getState().abort();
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
          <button
            onClick={() => {
              setImportOpen(true);
            }}
            disabled={!scenario}
          >
            {t('menu.import')}
          </button>
          {importOpen && (
            <ImportDialog
              onClose={() => {
                setImportOpen(false);
              }}
            />
          )}
          <button
            onClick={() => {
              setCallOffOpen(true);
            }}
            disabled={!scenario}
          >
            {t('menu.callOff')}
            {scenario?.inbound?.callOffSchedule && (
              <span className="badge menu-badge">{t('menu.callOffActive')}</span>
            )}
          </button>
          {callOffOpen && (
            <CallOffDialog
              onClose={() => {
                setCallOffOpen(false);
              }}
            />
          )}
          <button
            ref={tourButton}
            onClick={() => {
              setTourStep(0);
            }}
          >
            {t('menu.tour')}
          </button>
          <div className="view-settings" role="group" aria-label={t('app.view')}>
            <label className="theme">
              <span>{t('app.theme')}</span>
              <select
                value={themePref}
                // wirksames Schema auch bei „System“ erkennbar (N-310-1), ohne das Feld zu verbreitern
                title={t('app.theme.systemCurrent', {
                  theme: t(theme === 'dark' ? 'app.theme.dark' : 'app.theme.light'),
                })}
                onChange={(e) => {
                  useUiStore.getState().setThemePref(e.target.value as ThemePref);
                }}
              >
                <option value="system">{t('app.theme.system')}</option>
                <option value="light">{t('app.theme.light')}</option>
                <option value="dark">{t('app.theme.dark')}</option>
              </select>
            </label>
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
          <div className="view-tabs" role="tablist" aria-label={t('app.view')}>
            {VIEWS.map((v) => (
              <button
                key={v}
                id={`tab-${v}`}
                role="tab"
                aria-selected={view === v}
                aria-controls={v === 'analysis' ? 'panel-analysis' : undefined}
                tabIndex={view === v ? 0 : -1}
                onClick={() => {
                  useUiStore.getState().setView(v);
                }}
                onKeyDown={(e) => {
                  const i = VIEWS.indexOf(v);
                  const target =
                    e.key === 'ArrowRight'
                      ? (i + 1) % VIEWS.length
                      : e.key === 'ArrowLeft'
                        ? (i + VIEWS.length - 1) % VIEWS.length
                        : e.key === 'Home'
                          ? 0
                          : e.key === 'End'
                            ? VIEWS.length - 1
                            : undefined;
                  if (target === undefined) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const next = VIEWS[target] ?? 'layout';
                  useUiStore.getState().setView(next);
                  document.getElementById(`tab-${next}`)?.focus();
                }}
              >
                {t(v === 'layout' ? 'dash.tab.layout' : 'dash.tab.analysis')}
              </button>
            ))}
          </div>
          <TrafficPanel />
          {view === 'analysis' && (
            <div
              className="dash-overlay"
              role="tabpanel"
              id="panel-analysis"
              aria-labelledby="tab-analysis"
              tabIndex={0}
            >
              <Suspense
                fallback={
                  <p className="muted" role="status">
                    {t('dash.loading')}
                  </p>
                }
              >
                <Dashboard />
              </Suspense>
            </div>
          )}
        </div>
        <aside className="sidebar">
          <RejectionNotice />
          <MissionPanel />
          {missionActive && <LeverPanel open />}
          <KpiPanel />
          <Inspector />
          {!missionActive && <LeverPanel />}
          <p className="muted small">
            {scenario?.meta.name} – {t('app.dataNote')}
          </p>
        </aside>
      </main>
      {tourStep !== undefined && (
        <GuidedTour step={tourStep} onStep={setTourStep} onClose={closeTour} onLoadDemo={demo} />
      )}
      <footer className="app-footer">
        <RunControls />
      </footer>
    </div>
  );
}
