import { describe, expect, it } from 'vitest';
import demoJson from '../../scenarios/demo-cockpit.json';
import { scenarioSchema } from '../domain/schema/scenario';
import {
  applyCallOff,
  callOffTemplate,
  dayNumber,
  defaultReferenceMonday,
  mapCallOff,
  parseCallOff,
  removeCallOff,
  type CallOff,
} from './vda4905';

const demo = scenarioSchema.parse(demoJson);
// Demo: Kalender Mo 06:00 = t 0, Schichten Mo–Fr rund um die Uhr; 24 Shuttle-Fenster je Stunde ab 06:30
const MONDAY = '2026-12-07';

function parsed(text: string): CallOff {
  const r = parseCallOff(text);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.callOff;
}

describe('parseCallOff', () => {
  it('liest Vorsatz, Sachnummer, Abrufpositionen mit Fortsetzung und Nachsatz', () => {
    const c = parsed(
      [
        '511;LAB-7;LIEF-4711;261204',
        '512;81-3001;DOCK-1',
        '513;2026-12-07;60;2026-12-08 14:00;30',
        '514;261209;12',
        '512;81-4001-L',
        '513;2026-12-07;24',
        '519',
      ].join('\r\n'),
    );
    expect(c).toMatchObject({ callOffNo: 'LAB-7', supplier: 'LIEF-4711', issueDate: '2026-12-04' });
    expect(c.items.map((i) => i.partNo)).toEqual(['81-3001', '81-4001-L']);
    expect(c.items[0]?.unloadingPoint).toBe('DOCK-1');
    expect(c.items[1]?.unloadingPoint).toBeUndefined();
    expect(c.items[0]?.dates).toEqual([
      { date: '2026-12-07', qty: 60, line: 3 },
      { date: '2026-12-08', timeS: 14 * 3600, qty: 30, line: 3 },
      { date: '2026-12-09', qty: 12, line: 4 },
    ]);
  });

  it('liest deutsches Datum TT.MM.JJJJ (Speicherformat einer Tabellenkalkulation)', () => {
    const c = parsed('511;A;B;04.12.2026\n512;81-3001\n513;07.12.2026 14:00;6\n519');
    expect(c.issueDate).toBe('2026-12-04');
    expect(c.items[0]?.dates[0]).toMatchObject({ date: '2026-12-07', timeS: 14 * 3600 });
    expect(parseCallOff('511;A;B;31.02.2026\n519').ok).toBe(false);
  });

  it('erkennt Tabulator und Komma als Trennzeichen und ignoriert BOM und Leerzeilen', () => {
    const tab = parsed('﻿511\tA\tB\t2026-12-07\n\n512\t81-3001\n513\t2026-12-07\t6\n519\n');
    expect(tab.items[0]?.dates[0]?.qty).toBe(6);
    const comma = parsed('511,A,B,2026-12-07\n512,81-3001\n513,2026-12-07,6\n519');
    expect(comma.items[0]?.dates[0]?.qty).toBe(6);
  });

  it('meldet Fehler mit Zeile und Ursache', () => {
    const codes = (text: string) => {
      const r = parseCallOff(text);
      return r.ok ? [] : r.errors.map((e) => `${String(e.line)}:${e.code}`);
    };
    expect(codes('')).toEqual(['1:empty']);
    expect(codes('512;X\n519')).toEqual(['1:header', '2:header']);
    expect(codes('511;A;B;2026-02-30\n519')).toEqual(['1:date']);
    expect(codes('511;A;B;2026-12-07\n513;2026-12-07;5\n519')).toEqual(['2:orphanPositions']);
    expect(codes('511;A;B;2026-12-07\n512;P\n513;2026-12-07\n519')).toEqual(['3:pairs']);
    expect(codes(`511;A;B;2026-12-07\n512;P\n513${';2026-12-07;1'.repeat(6)}\n519`)).toEqual([
      '3:pairs',
    ]);
    expect(codes('511;A;B;2026-12-07\n512;P\n513;2026-12-07;-5;2026-12-07 25:00;1\n519')).toEqual([
      '3:qty',
      '3:date',
    ]);
    expect(codes('511;A;B;2026-12-07\n512;P\n512;P\n519')).toEqual(['3:duplicatePart']);
    expect(codes('511;A;B;2026-12-07\n512;P\n599;x\n519\n512;Q')).toEqual([
      '3:recordType',
      '5:afterEnd',
    ]);
    expect(codes('511;A;B;2026-12-07\n512;P')).toEqual(['2:missingEnd']);
  });

  it('Musterdatei aus dem Szenario: größte Planmenge, Werktage ab dem Bezugsmontag', () => {
    const r = parseCallOff(callOffTemplate(demo, MONDAY));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const item = r.callOff.items[0];
    expect(r.callOff.items).toHaveLength(1);
    expect(item?.unloadingPoint).toBe('DOCK-1');
    expect(item?.dates.map((d) => d.date)).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
    ]);
    // Planladung je Kalendertag: Mo ab Simulationsbeginn 06:00 nur 18 Fenster, Di–Fr je 24
    const part = demo.parts.find((p) => p.partNo === item?.partNo);
    const perWindow = (demo.inbound?.windows ?? []).map((w) =>
      w.load
        .filter((l) => l.partNo === item?.partNo)
        .reduce((b, l) => b + l.units * l.containersPerUnit * (part?.qtyPerContainer ?? 1), 0),
    );
    const allDay = perWindow.reduce((x, y) => x + y, 0);
    const monday = perWindow.slice(0, 18).reduce((x, y) => x + y, 0);
    expect(item?.dates.map((d) => d.qty)).toEqual([monday, allDay, allDay, allDay, allDay]);
    expect(allDay).toBeGreaterThan(1000);
    // übernommen entspricht sie der Planladung: jede Wiederholung bis Fr erhält ihre Planmenge
    const m = mapCallOff(demo, r.callOff, MONDAY);
    expect(m.warnings).toEqual([]);
    expect(m.parts[0]?.pcs).toBe(monday + 4 * allDay);
    // ohne Szenario: Ersatzwerte
    expect(parseCallOff(callOffTemplate(undefined, MONDAY)).ok).toBe(true);
  });
});

describe('defaultReferenceMonday', () => {
  it('liefert den Montag der Woche des frühesten Termins', () => {
    expect(dayNumber('1970-01-01')).toBe(0);
    const c = parsed('511;A;B;2026-12-01\n512;P\n513;2026-12-10;1;2026-12-09;1\n519');
    expect(defaultReferenceMonday(c)).toBe(MONDAY); // Mi 09.12. → Mo 07.12.
    const sunday = parsed('511;A;B;2026-12-01\n512;P\n513;2026-12-13;1\n519');
    expect(defaultReferenceMonday(sunday)).toBe(MONDAY);
  });
});

describe('mapCallOff (A-80)', () => {
  const units = (m: ReturnType<typeof mapCallOff>, partNo: string) =>
    m.schedule.lines.filter((l) => l.partNo === partNo);

  it('verteilt eine Tagesmenge gleichmäßig auf die Fenster des Tages und rundet kumuliert auf LE', () => {
    // 81-3001: 6 Stück/LT, 1 LT/LE; Montag 06:00–24:00 = 18 Fenster (06:30 … 23:30)
    const m = mapCallOff(
      demo,
      parsed(`511;A;B;${MONDAY}\n512;81-3001\n513;${MONDAY};200\n519`),
      MONDAY,
    );
    const lines = units(m, '81-3001');
    expect(lines).toHaveLength(18);
    expect(lines.reduce((a, l) => a + l.units, 0)).toBe(Math.ceil(200 / 6));
    // kumulierte Rundung: nach jedem Fenster ist ceil(Σ Stück / 6) geliefert
    let pcs = 0;
    let lt = 0;
    for (const [i, l] of lines.entries()) {
      pcs += Math.floor(200 / 18) + (i < 200 % 18 ? 1 : 0);
      lt += l.units;
      expect(lt).toBe(Math.ceil(pcs / 6));
    }
    expect(m.parts).toEqual([
      { partNo: '81-3001', pcs: 200, units: 34, deliveries: 18, dropped: 0 },
    ]);
    expect(m.warnings).toEqual([]);
  });

  it('ordnet einen Termin mit Uhrzeit der spätesten Wiederholung davor zu', () => {
    const m = mapCallOff(
      demo,
      parsed(`511;A;B;${MONDAY}\n512;81-3001\n513;2026-12-08 14:00;12\n519`),
      MONDAY,
    );
    // Di 13:30 = t 24 h + 7,5 h; Fenster mit Start 13:30 ist LKW-07 (06:30 + 7 h), Wiederholung 2
    expect(units(m, '81-3001')).toEqual([
      { windowId: 'LKW-07', occurrence: 2, partNo: '81-3001', units: 2, containersPerUnit: 1 },
    ]);
  });

  it('verschiebt Wochenendmengen auf das letzte Fenster davor und verwirft Termine vor Beginn', () => {
    const m = mapCallOff(
      demo,
      parsed(`511;A;B;${MONDAY}\n512;81-3001\n513;2026-12-13;6;${MONDAY} 06:00;6\n519`),
      MONDAY,
    );
    // So: keine Schicht → letztes Fenster der Nachtschicht Fr/Sa (Sa 05:30)
    expect(m.warnings).toContainEqual({
      code: 'shifted',
      partNo: '81-3001',
      ref: '2026-12-13',
      qty: 6,
    });
    expect(m.warnings).toContainEqual({
      code: 'beforeStart',
      partNo: '81-3001',
      ref: MONDAY,
      qty: 6,
    });
    expect(m.parts[0]).toMatchObject({ pcs: 6, units: 1, dropped: 6 });
  });

  it('Menge 0 verlängert die Wirkung bis zu ihrem Termin, ohne Hinweis', () => {
    const m = mapCallOff(
      demo,
      parsed(`511;A;B;${MONDAY}\n512;81-3001\n513;${MONDAY};60;2026-12-11;0\n519`),
      MONDAY,
    );
    const lines = units(m, '81-3001');
    expect(lines.reduce((a, l) => a + l.units, 0)).toBe(10);
    // Fr 11.12.: 24 Wiederholungen mit 0 LE, letzte um 23:30 (t = 4 Tage + 17,5 h)
    expect(lines.filter((l) => l.units === 0).length).toBeGreaterThanOrEqual(24);
    expect(m.horizonEndS).toBe(4 * 86_400 + 17.5 * 3600);
    expect(m.warnings).toEqual([]);
    expect(m.parts[0]).toMatchObject({ pcs: 60, units: 10 });
  });

  it('warnt bei unbekannter Sachnummer, fehlendem Zeitfenster und nicht abgerufenen Teilen', () => {
    const m = mapCallOff(
      demo,
      parsed(
        `511;A;B;${MONDAY}\n512;XX-1\n513;${MONDAY};5\n512;81-3001;DOCK-9\n513;${MONDAY};5\n512;81-4001-L\n513;${MONDAY};12\n519`,
      ),
      MONDAY,
    );
    expect(m.warnings).toContainEqual({ code: 'unknownPart', partNo: 'XX-1', ref: '', qty: 5 });
    expect(m.warnings).toContainEqual({
      code: 'noWindow',
      partNo: '81-3001',
      ref: 'DOCK-9',
      qty: 5,
    });
    expect(m.warnings).toHaveLength(2);
  });

  it('Ergebnis besteht die Szenarioprüfung; Anlieferart bleibt, Entfernen stellt her', () => {
    const m = mapCallOff(demo, parsed(callOffTemplate(demo, MONDAY)), MONDAY);
    const applied = applyCallOff(demo, m.schedule);
    expect(applied.inbound?.callOff).toBe(demo.inbound?.callOff);
    const ok = scenarioSchema.safeParse(applied);
    expect(ok.success ? [] : ok.error.issues.map((i) => i.message)).toEqual([]);
    expect(removeCallOff(applied)).toEqual(demo);
  });
});
