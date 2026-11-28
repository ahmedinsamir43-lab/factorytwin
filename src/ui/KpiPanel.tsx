import type { MessageKey } from '../i18n';
import { useRunStore } from '../store/run-store';
import { KPI_DEFS } from './kpi-defs';
import { useT } from './useT';

export function KpiPanel() {
  const t = useT();
  const kpis = useRunStore((s) => s.result?.kpis ?? s.snapshot?.kpis);
  const inWarmUp = useRunStore((s) => (s.snapshot?.time ?? 0) < s.warmUpS);
  const missing = useRunStore((s) => s.result?.missingPartEvents);
  return (
    <section className="panel" aria-labelledby="kpi-h">
      <h2 id="kpi-h">{t('panel.kpis')}</h2>
      <p className="muted small">{t('panel.kpiPeriod')}</p>
      {!kpis ? (
        <p className="muted">{t('panel.noRun')}</p>
      ) : (
        <dl className={`kpis${inWarmUp ? ' dim' : ''}`}>
          {KPI_DEFS.map((d) => {
            const label = t(`kpi.${d.key}` as MessageKey);
            const def = t(`kpi.${d.key}.def` as MessageKey);
            const v = kpis[d.key];
            return (
              <div key={d.key} className="kpi" title={def}>
                <dt>
                  {label}
                  <span className="info" aria-label={def} role="img">
                    ⓘ
                  </span>
                </dt>
                <dd>
                  {v === undefined ? '–' : d.format(v)} <span className="unit">{d.unit}</span>
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      {missing && Object.keys(missing).length > 0 && (
        <table className="small">
          <caption>{t('kpi.missingPartEvents')} je Sachnummer</caption>
          <tbody>
            {Object.entries(missing)
              .sort((a, b) => b[1] - a[1])
              .map(([part, n]) => (
                <tr key={part}>
                  <th scope="row">{part}</th>
                  <td>{n}</td>
                </tr>
              ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
