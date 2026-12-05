import { useId, useState } from 'react';
import type { MessageKey } from '../i18n';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import { formatCallOffTime, localizeCallOffSource } from './call-off-format';
import { CsvExport } from './CsvExport';
import { kpiCsvFileName, singleRunCsv } from './kpi-csv';
import { callOffEndS } from '../io/vda4905';
import { isFullWeeks, KPI_DEFS, VALIDATION_DEFS, type KpiDef } from './kpi-defs';
import { useFormatWhen, useNumberFormat, useT } from './useT';

function KpiTile({
  def,
  value,
  unrated = false,
  noWarn = false,
  describedBy,
}: {
  def: KpiDef;
  value: number | undefined;
  /** Wert nur zur Information, ohne Bewertung (H-39). */
  unrated?: boolean;
  /** Warnung unterdrücken, z. B. Little-Prüfung während des Laufs (Randterm noch groß). */
  noWarn?: boolean;
  describedBy?: string;
}) {
  const t = useT();
  const fmt = useNumberFormat();
  const [open, setOpen] = useState(false);
  const label = t(`kpi.${def.key}` as MessageKey);
  const shortLabel = def.short ? t(`kpi.${def.key}.short` as MessageKey) : label;
  const definition = t(`kpi.${def.key}.def` as MessageKey);
  const shown =
    value === undefined || Number.isNaN(value)
      ? '–'
      : def.format === 'pct'
        ? fmt(value * 100, def.digits)
        : fmt(value, def.digits);
  const unit = def.unit === '' || def.unit === '%' ? def.unit : t(def.unit);
  const warn =
    !unrated &&
    !noWarn &&
    value !== undefined &&
    ((def.warnAbove !== undefined && value > def.warnAbove) ||
      (def.warnAbsAbove !== undefined && Math.abs(value) > def.warnAbsAbove));
  return (
    <div className={warn ? 'kpi warn' : unrated ? 'kpi info' : 'kpi'}>
      <dt>
        {shortLabel}
        <button
          className="info"
          aria-expanded={open}
          aria-label={`${t('panel.showDef')}: ${label}`}
          onClick={() => {
            setOpen(!open);
          }}
        >
          ⓘ
        </button>
      </dt>
      <dd aria-describedby={describedBy}>
        {warn && (
          <>
            <span className="warn-icon" aria-hidden="true">
              ⚠{' '}
            </span>
            <span className="sr-only">{t('panel.warnOutOfRange')}: </span>
          </>
        )}
        {shown}
        {shown !== '–' && unit !== '' && (
          <>
            {' '}
            <span className="unit">{unit}</span>
          </>
        )}
        {unrated && (
          <>
            {' '}
            <span className="badge unrated">{t('panel.unrated')}</span>
          </>
        )}
      </dd>
      {open && <dd className="def">{definition}</dd>}
    </div>
  );
}

export function KpiPanel() {
  const t = useT();
  const fmt = useNumberFormat();
  const result = useRunStore((s) => s.result);
  const runScenario = useRunStore((s) => s.scenario);
  const snapshot = useRunStore((s) => s.snapshot);
  const warmUp = useRunStore((s) => s.warmUpS);
  const scenario = useScenarioStore((s) => s.scenario);
  const time = snapshot?.time ?? 0;
  const inWarmUp = snapshot !== undefined && time < warmUp;
  const kpis = inWarmUp ? undefined : (result?.kpis ?? snapshot?.kpis);
  const when = useFormatWhen();
  const noteId = useId();
  const locale = useUiStore((s) => s.locale);
  const groupId = useId();
  // Pufferprüfungen: während des Laufs ohne Wert, danach nur bei ganzen Wochen bewertet (H-39)
  const weeksRated = result !== undefined && isFullWeeks(time - warmUp);
  const shownWeeksOnly = (d: KpiDef) => !d.weeksOnly || result !== undefined;
  const bufferNote =
    !weeksRated && VALIDATION_DEFS.some((d) => d.weeksOnly && kpis?.[d.key] !== undefined);
  // Lauf mit Lieferabruf kenntlich machen (UI-Review N-M4)
  const callOffRun = runScenario?.inbound?.callOffSchedule;
  const callOffUntil = runScenario ? callOffEndS(runScenario) : undefined;
  // Mit Lieferabruf: Zeiten als Kalenderdatum, damit Laufende und Abrufende vergleichbar sind (M1)
  const runCalendar = runScenario?.calendar;
  const at = (s: number) =>
    callOffRun ? formatCallOffTime(callOffRun.referenceMonday, s, runCalendar, locale) : when(s);
  const runEndS = runScenario
    ? runScenario.experiment.warmUpS + runScenario.experiment.runLengthS
    : undefined;
  const partName = (partNo: string) =>
    scenario?.parts.find((p) => p.partNo === partNo)?.description ?? '';
  const partStation = (partNo: string) =>
    scenario?.layout.objects.find(
      (o) =>
        (o.type === 'lineRack' || o.type === 'stagingArea') &&
        o.slots.some((s) => s.partNo === partNo),
    );
  return (
    <section className="panel" aria-labelledby="kpi-h">
      <h2 id="kpi-h">{t('panel.kpis')}</h2>
      {!snapshot ? (
        <p className="muted">{t('panel.noRun')}</p>
      ) : inWarmUp ? (
        <p className="badge">{t('run.warmUpProgress', { p: Math.floor((time / warmUp) * 100) })}</p>
      ) : (
        <p className="muted small">
          {t('panel.period', {
            from: at(warmUp),
            to: at(time),
            h: fmt((time - warmUp) / 3600, 1),
          })}
        </p>
      )}
      {snapshot && callOffRun && (
        <p className="muted small">
          {t(
            callOffUntil !== undefined && runEndS !== undefined && callOffUntil > runEndS
              ? 'panel.callOffRunBeyond'
              : 'panel.callOffRun',
            {
              source: localizeCallOffSource(callOffRun.source, locale) || '–',
              until:
                callOffUntil === undefined
                  ? '–'
                  : formatCallOffTime(
                      callOffRun.referenceMonday,
                      callOffUntil,
                      runScenario.calendar,
                      locale,
                    ),
            },
          )}
        </p>
      )}
      {kpis && (
        <>
          <dl className="kpis">
            {KPI_DEFS.filter((d) => !d.optional || kpis[d.key] !== undefined).map((d) => (
              <KpiTile key={d.key} def={d} value={kpis[d.key]} />
            ))}
          </dl>
          <h3 className="small">{t('panel.validation')}</h3>
          <h4 id={groupId} className="small kpi-group-title">
            {t('panel.littleGroup')}
          </h4>
          <div role="group" aria-labelledby={groupId}>
            <dl className="kpis">
              {VALIDATION_DEFS.filter((d) => !d.optional || kpis[d.key] !== undefined).map((d) => (
                <KpiTile
                  key={d.key}
                  def={d}
                  value={shownWeeksOnly(d) ? kpis[d.key] : undefined}
                  unrated={d.weeksOnly === true && !weeksRated}
                  noWarn={result === undefined}
                  describedBy={d.weeksOnly && bufferNote ? noteId : undefined}
                />
              ))}
            </dl>
          </div>
          {bufferNote && (
            <p id={noteId} className="muted small">
              {result === undefined ? t('panel.bufferLittleRunning') : t('panel.bufferLittleNote')}
            </p>
          )}
        </>
      )}
      {result && runScenario ? (
        <CsvExport
          scenario={runScenario}
          actions={[
            {
              id: 'single',
              label: t('csv.single'),
              fileName: (ctx) =>
                kpiCsvFileName(
                  runScenario,
                  'single_run',
                  runScenario.experiment.seed,
                  1,
                  ctx.modelHash,
                ),
              build: (ctx) =>
                singleRunCsv(ctx, runScenario.experiment, {
                  eventLogHash: result.eventLogHash,
                  kpis: result.kpis,
                }),
            },
          ]}
        />
      ) : (
        snapshot && <p className="muted small">{t('csv.afterRun')}</p>
      )}
      {result && Object.keys(result.missingPartEvents).length > 0 && (
        <table className="small">
          <caption>{t('panel.missingTable')}</caption>
          <tbody>
            {Object.entries(result.missingPartEvents)
              .sort((a, b) => b[1] - a[1])
              .map(([part, n]) => (
                <tr key={part}>
                  <th scope="row">{part}</th>
                  <td>{partName(part)}</td>
                  <td>{partStation(part)?.id ?? ''}</td>
                  <td>{n}</td>
                </tr>
              ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
