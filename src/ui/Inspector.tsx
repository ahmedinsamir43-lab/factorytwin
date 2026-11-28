import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import { useT } from './useT';

export function Inspector() {
  const t = useT();
  const selection = useUiStore((s) => s.selection);
  const obj = useScenarioStore((s) => s.scenario?.layout.objects.find((o) => o.id === selection));
  const canDelete = useScenarioStore((s) => (selection ? s.canDelete(selection) : true));
  const violations = useScenarioStore((s) => s.violations);
  return (
    <>
      <section className="panel" aria-labelledby="sel-h">
        <h2 id="sel-h">{t('panel.selection')}</h2>
        {!obj ? (
          <p className="muted">{t('panel.noSelection')}</p>
        ) : (
          <dl className="props">
            <dt>{obj.name}</dt>
            <dd className="muted">
              {obj.type} · {obj.id}
            </dd>
            <dt>{t('panel.position')}</dt>
            <dd>
              x = {obj.rect.x} m, y = {obj.rect.y} m, {obj.rotation}°
            </dd>
            <dt>{t('panel.size')}</dt>
            <dd>
              {obj.rect.w} m × {obj.rect.h} m
            </dd>
            {(obj.type === 'lineRack' || obj.type === 'stagingArea') && (
              <dd className="small">
                {obj.slots.map((s) => `${s.partNo} (${String(s.maxFullLT)} LT)`).join(', ')}
              </dd>
            )}
            {!canDelete && <dd className="small muted">{t('panel.cannotDelete')}</dd>}
          </dl>
        )}
      </section>
      <section className="panel" aria-labelledby="rules-h">
        <h2 id="rules-h">{t('panel.rules')}</h2>
        {violations.length === 0 ? (
          <p className="ok">✓ {t('panel.rulesOk')}</p>
        ) : (
          <ul className="violations">
            {violations.map((v, i) => (
              <li key={`${v.kind}-${String(i)}`}>
                <button
                  className="link"
                  onClick={() => {
                    useUiStore.getState().select(v.ids[0]);
                  }}
                >
                  ⚠ {v.message}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="panel small" aria-labelledby="legend-h">
        <h2 id="legend-h">{t('panel.legend')}</h2>
        <ul className="legend">
          <li>
            <span className="sw" style={{ background: '#2e7d32' }}>
              ▶
            </span>{' '}
            {t('legend.working')}
          </li>
          <li>
            <span className="sw" style={{ background: '#1565c0' }}>
              ✓
            </span>{' '}
            {t('legend.done')}
          </li>
          <li>
            <span className="sw" style={{ background: '#c62828' }}>
              !
            </span>{' '}
            {t('legend.missingPart')}
          </li>
          <li>
            <span className="sw" style={{ background: '#9aa5b1' }}>
              ○
            </span>{' '}
            {t('legend.empty')}
          </li>
          <li>{t('legend.tugger')}</li>
          <li>{t('legend.rack')}</li>
        </ul>
      </section>
    </>
  );
}
