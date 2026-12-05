import { calendarOffsetS, compileCalendar } from '../domain/calendar/calendar';
import type { CallOffSchedule, Scenario } from '../domain/schema/scenario';

/**
 * Vereinfachter Lieferabruf in Anlehnung an VDA 4905 (US-405, ADR-0019).
 *
 * Satzarten und ihre Reihenfolge sind der Empfehlung entlehnt (Vorsatz 511, Sachnummer 512,
 * Abrufpositionen 513/514, Nachsatz 519), die Feldbelegung ist eigen; Textdatei mit Trennzeichen
 * statt fester Satzlänge. Es ist **kein** normgerechter VDA-4905-Leser: Fortschrittszahlen,
 * Daten der letzten Lieferung, Freigaben (515), Packmittel- und Textsätze (517, 518), Satzzähler im
 * Nachsatz, Rückstand und Sonderdaten werden nicht ausgewertet; Uhrzeiten sind eine Erweiterung in
 * Anlehnung an den Feinabruf (A-80, ADR-0019).
 *
 *   511;Abrufnummer;Lieferantennummer;Abrufdatum
 *   512;Sachnummer;Abladestelle (optional: Tor- oder Lager-ID)
 *   513;Termin;Menge;Termin;Menge;…   (bis 5 Paare je Satz; 514 = Fortsetzung)
 *   519
 *
 * Termin: JJJJ-MM-TT oder JJMMTT (Tagesmenge) bzw. mit Uhrzeit „JJJJ-MM-TT HH:MM“ (Anliefertermin);
 * Menge in Stück.
 */

const DAY = 86_400;
const MAX_PAIRS = 5;

export interface CallOffDate {
  /** ISO-Datum JJJJ-MM-TT */
  readonly date: string;
  /** Uhrzeit in s ab 0:00; fehlt bei Tagesmengen. */
  readonly timeS?: number;
  readonly qty: number;
  readonly line: number;
}

export interface CallOffItem {
  readonly partNo: string;
  readonly unloadingPoint?: string;
  readonly dates: readonly CallOffDate[];
  readonly line: number;
}

export interface CallOff {
  readonly callOffNo: string;
  readonly supplier: string;
  readonly issueDate: string;
  readonly items: readonly CallOffItem[];
}

export type CallOffParseErrorCode =
  | 'empty'
  | 'header'
  | 'recordType'
  | 'orphanPositions'
  | 'pairs'
  | 'date'
  | 'qty'
  | 'partNo'
  | 'duplicatePart'
  | 'afterEnd'
  | 'missingEnd';

export interface CallOffParseError {
  readonly line: number;
  readonly code: CallOffParseErrorCode;
  readonly detail: string;
}

export type CallOffParseResult =
  | { readonly ok: true; readonly callOff: CallOff }
  | { readonly ok: false; readonly errors: readonly CallOffParseError[] };

const isoDate = /^(\d{4})-(\d{2})-(\d{2})$/;
const vdaDate = /^(\d{2})(\d{2})(\d{2})$/;
const deDate = /^(\d{2})\.(\d{2})\.(\d{4})$/;
const clock = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Kalendertage seit 1970-01-01 (UTC), undefined bei ungültigem Datum. */
export function dayNumber(iso: string): number | undefined {
  const m = isoDate.exec(iso);
  if (!m) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d)
    return undefined;
  return Math.round(ms / (DAY * 1000));
}

function isoOf(day: number): string {
  return new Date(day * DAY * 1000).toISOString().slice(0, 10);
}

function vdaOf(day: number): string {
  return isoOf(day).slice(2).replaceAll('-', '');
}

/**
 * Termin lesen: ISO-, VDA- (JJMMTT, Jahrhundert 20) oder deutsches Datum (TT.MM.JJJJ, wie es eine
 * deutsche Tabellenkalkulation beim Speichern schreibt), optional mit Uhrzeit.
 */
function parseTermin(raw: string): { date: string; timeS?: number } | undefined {
  const [d = '', t, ...rest] = raw.trim().split(/[ T]/);
  if (rest.length > 0) return undefined;
  let date = d;
  const v = vdaDate.exec(d);
  if (v) date = `20${v[1] ?? ''}-${v[2] ?? ''}-${v[3] ?? ''}`;
  const g = deDate.exec(d);
  if (g) date = `${g[3] ?? ''}-${g[2] ?? ''}-${g[1] ?? ''}`;
  if (dayNumber(date) === undefined) return undefined;
  if (t === undefined) return { date };
  const c = clock.exec(t);
  if (!c) return undefined;
  return { date, timeS: Number(c[1]) * 3600 + Number(c[2]) * 60 };
}

function splitLine(line: string, delimiter: string): string[] {
  return line.split(delimiter).map((c) => c.trim());
}

/** Lieferabruf aus Text lesen; Trennzeichen „;“, Tabulator oder „,“ (aus dem ersten Satz). */
export function parseCallOff(text: string): CallOffParseResult {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const first = lines.find((l) => l.trim() !== '') ?? '';
  const delimiter = first.includes(';') ? ';' : first.includes('\t') ? '\t' : ',';
  const errors: CallOffParseError[] = [];
  let head: { callOffNo: string; supplier: string; issueDate: string } | undefined;
  const items: { partNo: string; unloadingPoint?: string; dates: CallOffDate[]; line: number }[] =
    [];
  let ended = false;
  for (const [i, raw] of lines.entries()) {
    const line = i + 1;
    if (raw.trim() === '') continue;
    const cells = splitLine(raw, delimiter);
    const type = cells[0] ?? '';
    if (ended) {
      errors.push({ line, code: 'afterEnd', detail: type });
      continue;
    }
    if (!head && type !== '511') {
      errors.push({ line, code: 'header', detail: type });
      continue;
    }
    switch (type) {
      case '511': {
        if (head) {
          errors.push({ line, code: 'header', detail: '511' });
          continue;
        }
        const issueDate = parseTermin(cells[3] ?? '');
        // Vorsatz auch bei ungültigem Datum übernehmen, damit keine Folgefehler entstehen
        if (!issueDate || issueDate.timeS !== undefined)
          errors.push({ line, code: 'date', detail: cells[3] ?? '' });
        head = {
          callOffNo: cells[1] ?? '',
          supplier: cells[2] ?? '',
          issueDate: issueDate?.date ?? '',
        };
        continue;
      }
      case '512': {
        const partNo = cells[1] ?? '';
        if (partNo === '') {
          errors.push({ line, code: 'partNo', detail: '' });
          continue;
        }
        if (items.some((it) => it.partNo === partNo)) {
          errors.push({ line, code: 'duplicatePart', detail: partNo });
          continue;
        }
        const up = cells[2] ?? '';
        items.push({ partNo, ...(up !== '' ? { unloadingPoint: up } : {}), dates: [], line });
        continue;
      }
      case '513':
      case '514': {
        const item = items.at(-1);
        if (!item) {
          errors.push({ line, code: 'orphanPositions', detail: type });
          continue;
        }
        const pairs = cells.slice(1);
        while (pairs.length > 0 && pairs.at(-1) === '') pairs.pop();
        if (pairs.length === 0 || pairs.length % 2 !== 0 || pairs.length > 2 * MAX_PAIRS) {
          errors.push({ line, code: 'pairs', detail: String(pairs.length) });
          continue;
        }
        for (let k = 0; k < pairs.length; k += 2) {
          const termin = parseTermin(pairs[k] ?? '');
          const qtyRaw = pairs[k + 1] ?? '';
          const qty = /^\d+$/.test(qtyRaw) ? Number(qtyRaw) : Number.NaN;
          if (!termin) errors.push({ line, code: 'date', detail: pairs[k] ?? '' });
          else if (!Number.isSafeInteger(qty)) errors.push({ line, code: 'qty', detail: qtyRaw });
          else item.dates.push({ ...termin, qty, line });
        }
        continue;
      }
      case '519':
        ended = true;
        continue;
      default:
        errors.push({ line, code: 'recordType', detail: type });
    }
  }
  if (!head) {
    if (errors.length === 0) errors.push({ line: 1, code: 'empty', detail: '' });
    return { ok: false, errors };
  }
  if (!ended) errors.push({ line: lines.length, code: 'missingEnd', detail: '' });
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, callOff: { ...head, items } };
}

/**
 * Bezugsmontag vorschlagen: Montag der Kalenderwoche des frühesten Termins. Termine vor dem
 * Simulationsbeginn (Kalenderbeginn in Woche 1) fallen damit nur bei Tagen vor `startWeekday` an.
 */
export function defaultReferenceMonday(callOff: CallOff): string {
  const days = callOff.items.flatMap((it) => it.dates.map((d) => dayNumber(d.date) ?? 0));
  const first = days.length > 0 ? Math.min(...days) : (dayNumber(callOff.issueDate) ?? 0);
  // 1970-01-01 war ein Donnerstag: Wochentag ISO = ((Tag + 3) mod 7) + 1
  const weekday = (((first + 3) % 7) + 7) % 7; // 0 = Montag
  return isoOf(first - weekday);
}

export type CallOffWarningCode = 'unknownPart' | 'noWindow' | 'beforeStart' | 'shifted';

export interface CallOffWarning {
  readonly code: CallOffWarningCode;
  readonly partNo: string;
  /** Termin (ISO-Datum) oder Abladestelle bei `noWindow` */
  readonly ref: string;
  readonly qty?: number;
}

export interface CallOffPartSummary {
  readonly partNo: string;
  readonly pcs: number;
  readonly units: number;
  readonly deliveries: number;
  readonly dropped: number;
}

export interface CallOffMapping {
  readonly schedule: CallOffSchedule;
  readonly warnings: readonly CallOffWarning[];
  readonly parts: readonly CallOffPartSummary[];
  /** Letzter Abruftermin in Simulationszeit (s); danach gilt wieder die bisherige Anlieferart. */
  readonly horizonEndS: number;
}

interface Occurrence {
  readonly wi: number;
  readonly occ: number;
  readonly t: number;
}

/**
 * Abrufmengen auf Zeitfensterwiederholungen abbilden (US-405, A-80):
 * - Tagesmenge: gleichmäßig auf die Wiederholungen der zuständigen Zeitfenster an diesem Tag
 *   verteilt (Rest auf die frühesten), nur Wiederholungen innerhalb einer Schicht;
 * - Termin mit Uhrzeit: die späteste Wiederholung zu oder vor dem Termin;
 * - ohne Wiederholung am Tag: die letzte davor (Warnung `shifted`); vor dem Simulationsbeginn
 *   verworfen (Warnung `beforeStart`);
 * - Stück werden je Sachnummer kumuliert auf volle LE aufgerundet (Überlieferung verrechnet).
 * Zuständig sind die Zeitfenster, deren Lager die Sachnummer führt, bevorzugt die, deren Ladung sie
 * bereits enthält; eine Abladestelle (Tor- oder Lager-ID) schränkt weiter ein.
 */
export function mapCallOff(
  scenario: Scenario,
  callOff: CallOff,
  referenceMonday: string,
): CallOffMapping {
  const windows = scenario.inbound?.windows ?? [];
  const ref = dayNumber(referenceMonday) ?? 0;
  const offset = scenario.calendar ? calendarOffsetS(scenario.calendar) : 0;
  const simT = (date: string, timeS: number) =>
    ((dayNumber(date) ?? 0) - ref) * DAY + timeS - offset;
  const allDates = callOff.items.flatMap((it) => it.dates);
  const lastT = Math.max(0, ...allDates.map((d) => simT(d.date, DAY)));
  const shifts = scenario.calendar ? compileCalendar(scenario.calendar, lastT + DAY) : undefined;
  const onShift = (t: number) => !shifts || shifts.some((s) => t >= s.startS && t < s.endS);
  const parts = new Map(scenario.parts.map((p) => [p.partNo, p]));
  const storages = new Map(
    scenario.layout.objects.flatMap((o) => (o.type === 'storage' ? [[o.id, o] as const] : [])),
  );

  const warnings: CallOffWarning[] = [];
  const summary: CallOffPartSummary[] = [];
  const lines: CallOffSchedule['lines'][number][] = [];

  for (const item of callOff.items) {
    const part = parts.get(item.partNo);
    const total = item.dates.reduce((a, d) => a + d.qty, 0);
    const carrying = windows
      .map((w, wi) => ({ w, wi }))
      .filter(
        ({ w }) =>
          storages.get(w.storageId)?.slots.some((s) => s.partNo === item.partNo) === true &&
          (item.unloadingPoint === undefined ||
            item.unloadingPoint === w.dockId ||
            item.unloadingPoint === w.storageId),
      );
    const listed = carrying.filter(({ w }) => w.load.some((l) => l.partNo === item.partNo));
    const candidates = listed.length > 0 ? listed : carrying;
    if (!part || candidates.length === 0) {
      warnings.push({
        code: part ? 'noWindow' : 'unknownPart',
        partNo: item.partNo,
        ref: item.unloadingPoint ?? '',
        qty: total,
      });
      summary.push({ partNo: item.partNo, pcs: 0, units: 0, deliveries: 0, dropped: total });
      continue;
    }
    // Alle Wiederholungen bis zum Ende des Abrufhorizonts, innerhalb einer Schicht
    const occs: Occurrence[] = [];
    for (const { w, wi } of candidates) {
      for (let k = 0; w.startS + k * w.periodS < lastT; k++) {
        const t = w.startS + k * w.periodS;
        if (onShift(t)) occs.push({ wi, occ: k + 1, t });
      }
    }
    occs.sort((a, b) => a.t - b.t || a.wi - b.wi);
    const pcsAt = new Map<Occurrence, number>();
    const add = (o: Occurrence, q: number) => pcsAt.set(o, (pcsAt.get(o) ?? 0) + q);
    let dropped = 0;
    // Menge 0 („an diesem Termin nicht liefern“) belegt die Wiederholungen mit 0 und verlängert so
    // die Wirkung des Abrufs bis zu diesem Termin (Befund Logistik-Review, A-80).
    for (const d of item.dates) {
      const dayStart = simT(d.date, 0);
      const due = d.timeS === undefined ? dayStart + DAY : simT(d.date, d.timeS);
      const sameDay =
        d.timeS === undefined
          ? occs.filter((o) => o.t >= dayStart && o.t < dayStart + DAY)
          : occs.filter((o) => o.t >= dayStart && o.t <= due).slice(-1);
      if (sameDay.length > 0) {
        const base = Math.floor(d.qty / sameDay.length);
        const rest = d.qty - base * sameDay.length;
        sameDay.forEach((o, i) => {
          add(o, base + (i < rest ? 1 : 0));
        });
        continue;
      }
      const before = occs.filter((o) => o.t < dayStart).at(-1);
      if (before) {
        add(before, d.qty);
        if (d.qty > 0)
          warnings.push({ code: 'shifted', partNo: item.partNo, ref: d.date, qty: d.qty });
      } else if (d.qty > 0) {
        dropped += d.qty;
        warnings.push({ code: 'beforeStart', partNo: item.partNo, ref: d.date, qty: d.qty });
      }
    }
    // Kumuliert auf volle LE runden (A-80)
    let cumPcs = 0;
    let cumUnits = 0;
    let deliveries = 0;
    for (const o of occs) {
      const q = pcsAt.get(o);
      if (q === undefined) continue;
      const w = windows[o.wi];
      if (!w) continue;
      const containersPerUnit =
        w.load.find((l) => l.partNo === item.partNo)?.containersPerUnit ?? 1;
      const perUnit = part.qtyPerContainer * containersPerUnit;
      cumPcs += q;
      const units = Math.ceil(cumPcs / perUnit) - cumUnits;
      cumUnits += units;
      if (units > 0) deliveries++;
      lines.push({
        windowId: w.id,
        occurrence: o.occ,
        partNo: item.partNo,
        units,
        containersPerUnit,
      });
    }
    summary.push({
      partNo: item.partNo,
      pcs: total - dropped,
      units: cumUnits,
      deliveries,
      dropped,
    });
  }

  const horizonEndS = Math.max(
    0,
    ...lines.map((l) => {
      const w = windows.find((x) => x.id === l.windowId);
      return w ? w.startS + (l.occurrence - 1) * w.periodS : 0;
    }),
  );
  return {
    schedule: {
      source: [callOff.callOffNo, callOff.supplier, callOff.issueDate].filter(Boolean).join(' · '),
      referenceMonday,
      lines,
    },
    warnings,
    parts: summary,
    horizonEndS,
  };
}

/**
 * Abruf übernehmen: Abrufmengen hinterlegen. Die Anlieferart (`callOff`) bleibt; für die
 * abgerufenen Sachnummern ersetzt der Abruf sie bis zu ihrem letzten Abruftermin (A-80).
 */
export function applyCallOff(scenario: Scenario, schedule: CallOffSchedule): Scenario {
  return {
    ...scenario,
    inbound: {
      windows: scenario.inbound?.windows ?? [],
      ...scenario.inbound,
      callOffSchedule: schedule,
    },
  };
}

/** Geplante Zeit einer Abrufzeile (Simulationszeit in s); `undefined` bei unbekanntem Zeitfenster. */
export function callOffLineS(
  scenario: Scenario,
  line: { readonly windowId: string; readonly occurrence: number },
): number | undefined {
  const w = scenario.inbound?.windows.find((x) => x.id === line.windowId);
  return w ? w.startS + (line.occurrence - 1) * w.periodS : undefined;
}

/** Letzter Abruftermin eines hinterlegten Lieferabrufs (s) oder `undefined` ohne Abruf. */
export function callOffEndS(scenario: Scenario): number | undefined {
  const lines = scenario.inbound?.callOffSchedule?.lines ?? [];
  const times = lines.flatMap((l) => {
    const t = callOffLineS(scenario, l);
    return t === undefined ? [] : [t];
  });
  return times.length > 0 ? Math.max(...times) : undefined;
}

/** Lieferabruf entfernen (eigener Bearbeitungsschritt im Dialog). */
export function removeCallOff(scenario: Scenario): Scenario {
  if (!scenario.inbound) return scenario;
  const inbound = { ...scenario.inbound };
  delete inbound.callOffSchedule;
  return { ...scenario, inbound };
}

/**
 * Musterdatei aus dem Szenario (synthetisch): die Sachnummer mit der größten geplanten Menge der
 * Zeitfenster, je Werktag der Woche ab `monday` die Planladung der Wiederholungen dieses Kalendertags,
 * die nach dem Simulationsbeginn innerhalb einer Schicht liegen. Übernommen entspricht sie damit der
 * bisherigen festen Planladung, sodass erst Änderungen eine Wirkung zeigen (Befund Logistik-Review).
 */
export function callOffTemplate(scenario: Scenario | undefined, monday: string): string {
  const qty = new Map(scenario?.parts.map((p) => [p.partNo, p.qtyPerContainer]) ?? []);
  const windows = scenario?.inbound?.windows ?? [];
  const cal = scenario?.calendar;
  const offset = cal ? calendarOffsetS(cal) : 0;
  const shifts = cal ? compileCalendar(cal, 6 * DAY) : undefined;
  const onShift = (t: number) => !shifts || shifts.some((x) => t >= x.startS && t < x.endS);
  // Stück je Sachnummer und Werktag (0 = Montag)
  const perDay = new Map<string, { pcs: number[]; units: number; dock: string }>();
  for (const w of windows) {
    for (let k = 0; w.startS + k * w.periodS < 5 * DAY - offset; k++) {
      const t = w.startS + k * w.periodS;
      if (!onShift(t)) continue;
      const day = Math.floor((t + offset) / DAY);
      for (const l of w.load) {
        const e = perDay.get(l.partNo) ?? { pcs: [0, 0, 0, 0, 0], units: 0, dock: w.dockId };
        e.pcs[day] = (e.pcs[day] ?? 0) + l.units * l.containersPerUnit * (qty.get(l.partNo) ?? 1);
        e.units += l.units;
        perDay.set(l.partNo, e);
      }
    }
  }
  // die Sachnummer mit den meisten LE: Mengenänderungen zeigen dort sichtbar Wirkung (UI-Review N-M1)
  const [partNo, best] = [...perDay].sort(
    (x, y) => y[1].units - x[1].units || x[0].localeCompare(y[0]),
  )[0] ?? ['81-3001', { pcs: [1152, 1152, 1152, 1152, 1152], units: 0, dock: 'DOCK-1' }];
  const start = dayNumber(monday) ?? 0;
  // VDA-Kurzdatum JJMMTT: bleibt beim Bearbeiten in einer Tabellenkalkulation erhalten (N-M2)
  const days = best.pcs.map((p, d) => `${vdaOf(start + d)};${String(Math.round(p))}`);
  return [
    `511;LAB-0001;LIEF-4711;${vdaOf(start - 3)}`,
    `512;${partNo};${best.dock}`,
    `513;${days.join(';')}`,
    '519',
    '',
  ].join('\n');
}
