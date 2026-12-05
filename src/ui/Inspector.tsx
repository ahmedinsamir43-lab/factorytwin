import { stationStateStyle, tuggerStateStyle, vehicleAlert } from '../render/palette';

import { useScenarioStore } from '../store/scenario-store';
import { useUiStore } from '../store/ui-store';
import { useCanvasEditable, useEditable } from './editing';
import { useT } from './useT';
import { violationTarget, violationText } from './violation-text';

/** Fahrzeugzustände der Legende (Routenzug, Stapler, FTS). */
const VEHICLE_STATES = [
  'travelLoaded',
  'travelEmpty',
  'handling',
  'idle',
  'blocked',
  'down',
  'unstaffed',
  'break',
  'offShift',
] as const;

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

export function Inspector() {
  const t = useT();
  const editable = useEditable();
  // Löschen nur in der Draufsicht, wie Werkzeugleiste und Entf-Taste (UI-Review US-309 M-d)
  const canvasEditable = useCanvasEditable();
  const isoHint = editable && !canvasEditable ? 'iso-hint' : undefined;
  const selection = useUiStore((s) => s.selection);
  const scenario = useScenarioStore((s) => s.scenario);
  const violations = useScenarioStore((s) => s.violations);
  const obj =
    selection?.kind === 'object'
      ? scenario?.layout.objects.find((o) => o.id === selection.id)
      : undefined;
  const way =
    selection?.kind === 'way'
      ? scenario?.layout.ways.find((w) => w.id === selection.id)
      : undefined;
  const canDelete = useScenarioStore((s) => (obj ? s.canDelete(obj.id) : true));
  const containerClass = (partNo: string) => {
    const part = scenario?.parts.find((p) => p.partNo === partNo);
    return (
      scenario?.catalog.containerTypes.find((c) => c.id === part?.containerTypeId)?.class ?? 'LT'
    );
  };
  const st = useScenarioStore.getState;
  return (
    <>
      <section className="panel" aria-labelledby="sel-h">
        <h2 id="sel-h">{t('panel.selection')}</h2>
        {obj && (
          <dl className="props">
            <dt>{obj.name}</dt>
            <dd className="muted">
              {t(`type.${obj.type}`)} · {obj.id}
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
                {obj.slots
                  .map((s) => `${s.partNo} (${String(s.maxFullLT)} ${containerClass(s.partNo)})`)
                  .join(', ')}
              </dd>
            )}
            {!canDelete && <dd className="small muted">{t('panel.cannotDelete')}</dd>}
          </dl>
        )}
        {way && (
          <div className="props">
            <p>
              <strong>{t('panel.way')}</strong> {way.id}
            </p>
            <label>
              {t('panel.width')}{' '}
              <input
                type="number"
                min={1}
                max={8}
                step={1}
                value={way.widthM}
                disabled={!editable}
                onChange={(e) => {
                  const v = Math.round(Number(e.target.value));
                  if (v >= 1 && v <= 8) st().updateWay(way.id, { widthM: v });
                }}
              />
            </label>
            <label>
              {t('panel.direction')}{' '}
              <select
                value={way.direction}
                disabled={!editable}
                onChange={(e) => {
                  st().updateWay(way.id, { direction: e.target.value as typeof way.direction });
                }}
              >
                <option value="both">{t('panel.direction.both')}</option>
                <option value="forward">{t('panel.direction.forward')}</option>
              </select>
            </label>
            <label>
              {t('panel.usage')}{' '}
              <select
                value={way.usage}
                disabled={!editable}
                onChange={(e) => {
                  st().updateWay(way.id, { usage: e.target.value as typeof way.usage });
                }}
              >
                <option value="vehicle">{t('panel.usage.vehicle')}</option>
                <option value="mixed">{t('panel.usage.mixed')}</option>
                <option value="pedestrian">{t('panel.usage.pedestrian')}</option>
              </select>
            </label>
            <button
              disabled={!canvasEditable}
              aria-describedby={isoHint}
              onClick={() => {
                st().deleteWay(way.id);
                useUiStore.getState().select(undefined);
              }}
            >
              ✕ {t('panel.deleteWay')}
            </button>
          </div>
        )}
        {!obj && !way && <p className="muted">{t('panel.noSelection')}</p>}
      </section>
      <section className="panel" aria-labelledby="rules-h">
        <h2 id="rules-h">{t('panel.rules')}</h2>
        {violations.length === 0 ? (
          <p className="ok">✓ {t('panel.rulesOk')}</p>
        ) : (
          <ol className="violations">
            {violations.map((v, i) => (
              <li key={`${v.kind}-${String(i)}`}>
                <button
                  className="link"
                  onClick={() => {
                    useUiStore.getState().select(violationTarget(v, scenario));
                  }}
                >
                  ⚠ {i + 1}: {violationText(v, scenario, t)}
                </button>
              </li>
            ))}
          </ol>
        )}
      </section>
      <section className="panel" aria-labelledby="obj-h">
        <h2 id="obj-h">{t('panel.objects')}</h2>
        <ul className="objlist">
          {scenario?.layout.objects.map((o) => (
            <li key={o.id}>
              <button
                className="link"
                aria-pressed={selection?.kind === 'object' && selection.id === o.id}
                onClick={() => {
                  useUiStore.getState().select({ kind: 'object', id: o.id });
                }}
              >
                {o.name} <span className="muted">· {t(`type.${o.type}`)}</span>
              </button>
            </li>
          ))}
          {scenario?.layout.ways.map((w) => (
            <li key={w.id}>
              <button
                className="link"
                aria-pressed={selection?.kind === 'way' && selection.id === w.id}
                onClick={() => {
                  useUiStore.getState().select({ kind: 'way', id: w.id });
                }}
              >
                {w.id} <span className="muted">· {t('panel.way')}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="panel small" aria-labelledby="legend-h">
        <h2 id="legend-h">{t('panel.legend')}</h2>
        <ul className="legend">
          {(
            [
              'working',
              'done',
              'missingPart',
              'down',
              'unstaffed',
              'break',
              'offShift',
              'blocked',
              'starved',
              'empty',
            ] as const
          ).map((k) => {
            const s = stationStateStyle[k];
            const label =
              k === 'starved'
                ? 'legend.starved'
                : k === 'blocked'
                  ? 'legend.blocked'
                  : (`legend.${k}` as const);
            return (
              <li key={k}>
                <span
                  className="sw"
                  style={{ background: hex(s.color), color: hex(s.symbolColor) }}
                >
                  {s.symbol}
                </span>{' '}
                {t(label)}
              </li>
            );
          })}
          <li>
            {t('legend.rack')} · {t('legend.rackLow')}
          </li>
          <li>{t('legend.violation')}</li>
        </ul>
        <h3 className="small">{t('legend.vehicles')}</h3>
        <ul className="legend">
          <li>{t('legend.tuggerShape')}</li>
          <li>{t('legend.forkliftShape')}</li>
          {VEHICLE_STATES.map((k) => {
            const alert = vehicleAlert[k];
            return (
              <li key={k}>
                <span
                  className={alert ? 'sw' : 'sw neutral'}
                  style={
                    alert ? { background: hex(alert.color), color: hex(alert.text) } : undefined
                  }
                >
                  {tuggerStateStyle[k].symbol}
                </span>{' '}
                {t(`legend.vehicle.${k}`)}
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
