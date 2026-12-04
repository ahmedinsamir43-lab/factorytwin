import { describe, expect, it } from 'vitest';
import demoJson from '../../scenarios/demo-cockpit.json';
import { MISSIONS } from '../game/missions';
import { format, translate, type MessageKey } from '../i18n';
import { validateScenario } from '../io/scenario-json';
import { briefParams, disruptionText } from './mission-text';

const t = (key: MessageKey, params?: Record<string, string | number>) =>
  format(translate('de', key), params ?? {});
const num = (v: number, digits: number) => v.toFixed(digits);

const demo = () => {
  const r = validateScenario(demoJson);
  if (!r.ok) throw new Error('Demo ungültig');
  return r.scenario;
};

describe('Störereignistexte (UI-Review US-403 N5, N6)', () => {
  it.each(MISSIONS.map((m) => [m.id, m] as const))(
    'füllt den Auftrag %s vollständig aus den Missionsdaten',
    (id, m) => {
      for (const locale of ['de', 'en'] as const) {
        const text = format(
          translate(locale, `mission.${id}.brief` as MessageKey),
          briefParams(t, num, m, demo()),
        );
        expect(text).not.toMatch(/[{}]/);
      }
    },
  );

  it('übernimmt Zeitpunkt, Dauer, Ziele und Budget der Ausfallmission', () => {
    const m = MISSIONS.find((x) => x.id === 'tugger-outage');
    if (!m) throw new Error('Mission fehlt');
    const text = t('mission.tugger-outage.brief', briefParams(t, num, m, demo()));
    expect(text).toContain('Am Mo 17:30 fällt der Routenzug für 60 min aus');
    expect(text).toContain('höchstens 25 min je Tag');
    expect(text).toContain('Ausbringung um 10 %');
    expect(text).toContain('um 50 % wachsen');
    expect(text).toContain('800 €');
  });

  it('nennt bei Lieferverzug den geplanten Zeitpunkt der Anlieferung', () => {
    const s = demo();
    const w = s.inbound?.windows[0];
    if (!w) throw new Error('Demo ohne Zeitfenster');
    const text = disruptionText(
      t,
      num,
      { kind: 'supplierDelay', inboundWindowId: w.id, occurrence: 2, extraDelayS: 1800 },
      s,
    );
    expect(text).toMatch(
      new RegExp(`^Anlieferung ${w.id} am \\S+ \\d{2}:\\d{2} verspätet sich um 30 min$`),
    );
  });
});
