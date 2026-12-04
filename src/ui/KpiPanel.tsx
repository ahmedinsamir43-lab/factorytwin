import { useState } from 'react';
import type { MessageKey } from '../i18n';
import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { CsvExport } from './CsvExport';
import { kpiCsvFileName, singleRunCsv } from './kpi-csv';
import { KPI_DEFS, VALIDATION_DEFS, type KpiDef } from './kpi-defs';
import { useFormatWhen, useNumberFormat, useT } from './useT';

function KpiTile({ def, value }: { def: KpiDef; value: number | undefined }) {
  const t = useT();
  const fmt = useNumberFormat();
  const [open, setOpen] = useState(false);
  const label = t(`kpi.${def.key}` as MessageKey);
  const definition = t(`kpi.${def.key}.def` as MessageKey);
  const shown =
    value === undefined
      ? '–'
      : def.format === 'pct'
        ? fmt(value * 100, def.digits)
        : fmt(value, def.digits);
  const unit = def.unit === '' || def.unit === '%' ? def.unit : t(def.unit);
  const warn =
    value !== undefined &&
    ((def.warnAbove !== undefined && value > def.warnAbove) ||
      (def.warnAbsAbove !== undefined && Math.abs(value) > def.warnAbsAbove));
  return (
    <div className={warn ? 'kpi warn' : 'kpi'}>
      <dt>
        {label}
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
      <dd>
        {warn && (
          <>
            <span className="warn-icon" aria-hidden="true">
              ⚠{' '}
            </span>
            <span className="sr-only">{t('panel.warnOutOfRange')}: </span>
          </>
        )}
        {shown} <span className="unit">{unit}</span>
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
  const stationUtil = result
    ? Object.values(result.stationStates).map((st) => {
        const total = Object.values(st).reduce((a, b) => a + b, 0);
        return total > 0 ? (st.working ?? 0) / total : 0;
      })
    : [];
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
            from: when(warmUp),
            to: when(time),
            h: fmt((time - warmUp) / 3600, 1),
          })}
        </p>
      )}
      {kpis && (
        <>
          <dl className="kpis">
            {KPI_DEFS.filter((d) => !d.optional || kpis[d.key] !== undefined).map((d) => (
              <KpiTile key={d.key} def={d} value={kpis[d.key]} />
            ))}
            {stationUtil.length > 0 && (
              <div className="kpi">
                <dt>{t('panel.stationUtil')}</dt>
                <dd>
                  {fmt((stationUtil.reduce((a, b) => a + b, 0) / stationUtil.length) * 100, 1)}{' '}
                  <span className="unit">%</span>
                </dd>
              </div>
            )}
          </dl>
          <h3 className="small">{t('panel.validation')}</h3>
          <dl className="kpis">
            {VALIDATION_DEFS.map((d) => (
              <KpiTile key={d.key} def={d} value={kpis[d.key]} />
            ))}
          </dl>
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
                  kpis:
                    stationUtil.length > 0
                      ? {
                          ...result.kpis,
                          stationUtilization:
                            stationUtil.reduce((a, b) => a + b, 0) / stationUtil.length,
                        }
                      : result.kpis,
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
