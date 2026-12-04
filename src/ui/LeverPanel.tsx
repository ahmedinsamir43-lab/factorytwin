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
import { personnelRoleIds, type Scenario } from '../domain/schema/scenario';
import { COST_RATES } from '../game/costs';
import type { MessageKey } from '../i18n';
import { useMissionStore } from '../store/mission-store';
import { useScenarioStore } from '../store/scenario-store';
import { useEditable } from './editing';
import { eur, routeLabel } from './mission-text';
import { useNumberFormat, useT } from './useT';

const st = () => useScenarioStore.getState();
const current = () => useScenarioStore.getState().scenario;

/** Kartenzahl eines Regelkreises im aktuellen Stand (nach Übernahme oder Ablehnung). */
const cardsOf = (s: Scenario | undefined, pou: string, part: string) => {
  for (const p of s?.supply ?? [])
    if (p.kind === 'kanban' && p.pointOfUseId === pou && p.partNo === part) return p.cards;
  return undefined;
};

/** Ganzzahl aus einem Eingabefeld; leere oder ungültige Eingaben werden ignoriert. */
const intOf = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v) : undefined);

/**
 * Planungsparameter (US-402): die Stellhebel der Missionen im Editor – Routenzugzyklus,
 * Kartenzahl je Kanban-Regelkreis, Fahrzeuge je Fahrzeugtyp (ohne Routenzug) und Grundbesetzung
 * je Rolle und Schicht. Jede Änderung läuft über den Szenario-Store und damit über Undo/Redo und
 * die Restriktionsprüfung einer aktiven Mission.
 */
export function LeverPanel({ open = false }: { open?: boolean }) {
  const t = useT();
  const num = useNumberFormat();
  const id = useId();
  const scenario = useScenarioStore((s) => s.scenario);
  const mission = useMissionStore((s) => s.mission);
  const baseline = useMissionStore((s) => s.baseline);
  const checking = useMissionStore((s) => s.status === 'running');
  const editable = useEditable();
  if (!scenario) return null;
  // Grenzen der aktiven Mission neben den Hebeln anzeigen (UI-Review US-402 M3)
  const maxStaff = (r: PersonnelRole) =>
    mission?.constraints.find(
      (c) => c.kind === 'maxHeadcount' && c.role === r && c.shiftTypeId === undefined,
    );
  const maxFleet = (kind: string) =>
    mission?.constraints.find((c) => c.kind === 'maxVehicles' && c.vehicleKind === kind);
  const baseCards = (pou: string, part: string) =>
    baseline ? cardsOf(baseline, pou, part) : undefined;
  const kanban = scenario.supply.flatMap((p) =>
    p.kind === 'kanban' && p.tuggerRouteId ? [p] : [],
  );
  const objectName = new Map(scenario.layout.objects.map((o) => [o.id, o.name] as const));
  const partName = new Map(scenario.parts.map((p) => [p.partNo, p.description] as const));
  const types = scenario.catalog.vehicleTypes.filter((ty) => ty.kind !== 'tugger');
  const roles = personnelRoleIds.filter((r) => baseHeadcount(scenario, r) !== undefined);

  const stepper = (
    label: string,
    value: number,
    less: { label: string; disabled: boolean; on: () => void },
    more: { label: string; disabled: boolean; on: () => void },
  ) => (
    <div className="lever-stepper">
      <span id={`${id}-${label}`}>{label}</span>
      <button
        aria-label={less.label}
        title={less.label}
        disabled={!editable || less.disabled}
        onClick={less.on}
      >
        −
      </button>
      <output aria-label={`${label}: ${String(value)}`}>{value}</output>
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
    <details id="lever-panel" className="panel lever" open={open} aria-labelledby={`${id}-title`}>
      <summary>
        <h2 id={`${id}-title`}>{t('lever.title')}</h2>
      </summary>
      {!editable && <p className="muted small">{t('lever.locked')}</p>}
      {checking && <p className="muted small">{t('lever.checking')}</p>}

      {scenario.tuggerRoutes.length > 0 && (
        <fieldset className="lever-group">
          <legend>{t('lever.tugger')}</legend>
          {scenario.tuggerRoutes.map((r) => (
            <label key={r.id} className="lever-field">
              {t('lever.cycle', { route: routeLabel(t, scenario, r.id) })}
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
                  // Wert aus dem Modell zurückschreiben, auch nach einer Ablehnung (UI-Review K1)
                  const now = current()?.tuggerRoutes.find((x) => x.id === r.id);
                  e.target.value = String((now ?? r).cycle.intervalS / 60);
                }}
                onKeyDown={(e) => {
                  // Übernehmen ohne Fokusverlust (UI-Review US-404 M5)
                  if (e.key !== 'Enter') return;
                  const el = e.currentTarget;
                  const v = intOf(el.value);
                  if (v !== undefined && v * 60 !== r.cycle.intervalS) st().setTuggerCycle(r.id, v);
                  const now = current()?.tuggerRoutes.find((x) => x.id === r.id);
                  el.value = String((now ?? r).cycle.intervalS / 60);
                  el.select();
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
                  const desc = partName.get(p.partNo);
                  const base = baseCards(p.pointOfUseId, p.partNo);
                  const changed = base !== undefined && base !== p.cards;
                  return (
                    <tr
                      key={`${p.pointOfUseId}/${p.partNo}`}
                      className={changed ? 'is-changed' : undefined}
                    >
                      <th scope="row" className="text-cell">
                        {p.partNo}
                        {desc && <span className="lever-desc">{desc}</span>}
                      </th>
                      <td className="text-cell">
                        {pou}
                        {changed && (
                          <span className="lever-desc">{t('lever.baseline', { n: base })}</span>
                        )}
                      </td>
                      <td>
                        <input
                          key={`${p.pointOfUseId}/${p.partNo}:${String(p.cards)}`}
                          id={`${id}-${p.pointOfUseId}-${p.partNo}`}
                          type="number"
                          min={kanbanCardsMin(p.trigger)}
                          max={KANBAN_CARDS_MAX}
                          defaultValue={p.cards}
                          aria-label={t('lever.cards.aria', {
                            part: desc ? `${p.partNo} ${desc}` : p.partNo,
                            pou,
                          })}
                          disabled={!editable}
                          onBlur={(e) => {
                            const v = intOf(e.target.value);
                            if (v !== undefined && v !== p.cards)
                              st().setKanbanCards(p.pointOfUseId, p.partNo, v);
                            // Wert aus dem Modell zurückschreiben, auch nach einer Ablehnung (K1)
                            e.target.value = String(
                              cardsOf(current(), p.pointOfUseId, p.partNo) ?? p.cards,
                            );
                          }}
                          onKeyDown={(e) => {
                            // Übernehmen ohne Fokusverlust (UI-Review US-404 M5)
                            if (e.key !== 'Enter') return;
                            const el = e.currentTarget;
                            const v = intOf(el.value);
                            if (v !== undefined && v !== p.cards)
                              st().setKanbanCards(p.pointOfUseId, p.partNo, v);
                            el.value = String(
                              cardsOf(current(), p.pointOfUseId, p.partNo) ?? p.cards,
                            );
                            el.select();
                          }}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {mission && (
            <p className="muted small">
              {t('lever.cardCost', { klt: eur(num, COST_RATES.containerEur.KLT) })}
            </p>
          )}
        </fieldset>
      )}

      {types.length > 0 && (
        <fieldset className="lever-group">
          <legend>{t('lever.fleet')}</legend>
          {types.map((ty) => {
            const kind = t(`vehicle.${ty.kind}` as MessageKey);
            const limit = maxFleet(ty.kind);
            const invest = mission?.vehicleCosts?.[ty.kind]?.investEur ?? ty.costs.investEur;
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
                {mission && (
                  <p className="muted small">
                    {limit?.kind === 'maxVehicles' && (
                      <>{t('lever.maxMission', { n: limit.count })} · </>
                    )}
                    {t('lever.vehicleCost', { eur: eur(num, invest) })}
                  </p>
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
            const limit = maxStaff(r);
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
                {limit?.kind === 'maxHeadcount' && (
                  <p className="muted small">{t('lever.maxMission', { n: limit.count })}</p>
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
