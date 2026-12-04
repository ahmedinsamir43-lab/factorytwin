import { useId } from 'react';
import {
  CYCLE_MAX_MIN,
  CYCLE_MIN_MIN,
  CYCLE_STEP_MIN,
  HEADCOUNT_MAX,
  KANBAN_CARDS_MAX,
  baseHeadcount,
  canRemoveVehicle,
  fleetCount,
  hasSpecificStaffing,
  kanbanCardsMin,
  type PersonnelRole,
} from '../domain/planning/levers';
import { personnelRoleIds } from '../domain/schema/scenario';
import type { MessageKey } from '../i18n';
import { useScenarioStore } from '../store/scenario-store';
import { useEditable } from './editing';
import { useT } from './useT';

const st = () => useScenarioStore.getState();

/** Ganzzahl aus einem Eingabefeld; leere oder ungültige Eingaben werden ignoriert. */
const intOf = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v) : undefined);

/**
 * Planungsparameter (US-402): die Stellhebel der Missionen im Editor – Routenzugzyklus,
 * Kartenzahl je Kanban-Regelkreis, Fahrzeuge je Fahrzeugtyp (ohne Routenzug) und Grundbesetzung
 * je Rolle und Schicht. Jede Änderung läuft über den Szenario-Store und damit über Undo/Redo und
 * die Restriktionsprüfung einer aktiven Mission.
 */
export function LeverPanel() {
  const t = useT();
  const id = useId();
  const scenario = useScenarioStore((s) => s.scenario);
  const editable = useEditable();
  if (!scenario) return null;
  const kanban = scenario.supply.flatMap((p) =>
    p.kind === 'kanban' && p.tuggerRouteId ? [p] : [],
  );
  const objectName = new Map(scenario.layout.objects.map((o) => [o.id, o.name] as const));
  const types = scenario.catalog.vehicleTypes.filter((ty) => ty.kind !== 'tugger');
  const roles = personnelRoleIds.filter((r) => baseHeadcount(scenario, r) !== undefined);

  const stepper = (
    label: string,
    value: number,
    less: { label: string; disabled: boolean; on: () => void },
    more: { label: string; disabled: boolean; on: () => void },
  ) => (
    <div className="lever-stepper">
      <span>{label}</span>
      <button
        aria-label={less.label}
        title={less.label}
        disabled={!editable || less.disabled}
        onClick={less.on}
      >
        −
      </button>
      <output aria-live="polite">{value}</output>
      <button
        aria-label={more.label}
        title={more.label}
        disabled={!editable || more.disabled}
        onClick={more.on}
      >
        +
      </button>
    </div>
  );

  return (
    <details className="panel lever">
      <summary>
        <h2>{t('lever.title')}</h2>
      </summary>
      {!editable && <p className="muted small">{t('lever.locked')}</p>}

      {scenario.tuggerRoutes.length > 0 && (
        <fieldset className="lever-group">
          <legend>{t('lever.tugger')}</legend>
          {scenario.tuggerRoutes.map((r) => (
            <label key={r.id} className="lever-field">
              {t('lever.cycle', { route: r.id })}
              <input
                key={`${r.id}:${String(r.cycle.intervalS)}`}
                type="number"
                min={CYCLE_MIN_MIN}
                max={CYCLE_MAX_MIN}
                step={CYCLE_STEP_MIN}
                defaultValue={r.cycle.intervalS / 60}
                disabled={!editable}
                onBlur={(e) => {
                  const v = intOf(e.target.value);
                  if (v !== undefined && v * 60 !== r.cycle.intervalS) st().setTuggerCycle(r.id, v);
                  else e.target.value = String(r.cycle.intervalS / 60);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
            </label>
          ))}
        </fieldset>
      )}

      {kanban.length > 0 && (
        <fieldset className="lever-group">
          <legend>{t('lever.kanban')}</legend>
          <div className="lever-table-wrap">
            <table className="dash-table lever-table">
              <thead>
                <tr>
                  <th scope="col" className="text-cell">
                    {t('lever.col.part')}
                  </th>
                  <th scope="col" className="text-cell">
                    {t('lever.col.pou')}
                  </th>
                  <th scope="col">{t('lever.col.cards')}</th>
                </tr>
              </thead>
              <tbody>
                {kanban.map((p) => {
                  const pou = objectName.get(p.pointOfUseId) ?? p.pointOfUseId;
                  return (
                    <tr key={`${p.pointOfUseId}/${p.partNo}`}>
                      <th scope="row" className="text-cell">
                        {p.partNo}
                      </th>
                      <td className="text-cell">{pou}</td>
                      <td>
                        <input
                          key={`${p.pointOfUseId}/${p.partNo}:${String(p.cards)}`}
                          id={`${id}-${p.pointOfUseId}-${p.partNo}`}
                          type="number"
                          min={kanbanCardsMin(p.trigger)}
                          max={KANBAN_CARDS_MAX}
                          defaultValue={p.cards}
                          aria-label={t('lever.cards.aria', { part: p.partNo, pou })}
                          disabled={!editable}
                          onBlur={(e) => {
                            const v = intOf(e.target.value);
                            if (v !== undefined && v !== p.cards)
                              st().setKanbanCards(p.pointOfUseId, p.partNo, v);
                            else e.target.value = String(p.cards);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') e.currentTarget.blur();
                          }}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </fieldset>
      )}

      {types.length > 0 && (
        <fieldset className="lever-group">
          <legend>{t('lever.fleet')}</legend>
          {types.map((ty) => {
            const kind = t(`vehicle.${ty.kind}` as MessageKey);
            return (
              <div key={ty.id}>
                {stepper(
                  kind,
                  fleetCount(scenario, ty.id),
                  {
                    label: t('lever.remove', { kind }),
                    disabled: !canRemoveVehicle(scenario, ty.id),
                    on: () => {
                      st().removeVehicle(ty.id);
                    },
                  },
                  {
                    label: t('lever.add', { kind }),
                    disabled: false,
                    on: () => {
                      st().addVehicle(ty.id);
                    },
                  },
                )}
              </div>
            );
          })}
        </fieldset>
      )}

      {roles.length > 0 && (
        <fieldset className="lever-group">
          <legend>{t('lever.staff')}</legend>
          {roles.map((r: PersonnelRole) => {
            const role = t(`role.${r}` as MessageKey);
            const n = baseHeadcount(scenario, r) ?? 0;
            return (
              <div key={r}>
                {stepper(
                  role,
                  n,
                  {
                    label: t('lever.staff.less', { role }),
                    disabled: n <= 0,
                    on: () => {
                      st().setBaseHeadcount(r, n - 1);
                    },
                  },
                  {
                    label: t('lever.staff.more', { role }),
                    disabled: n >= HEADCOUNT_MAX,
                    on: () => {
                      st().setBaseHeadcount(r, n + 1);
                    },
                  },
                )}
                {hasSpecificStaffing(scenario, r) && (
                  <p className="muted small">{t('lever.staff.specific')}</p>
                )}
              </div>
            );
          })}
        </fieldset>
      )}
    </details>
  );
}
