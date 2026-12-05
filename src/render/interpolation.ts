/**
 * Interpolation der Fahrzeugbewegung zwischen zwei Snapshots (Architektur, Abschn. 5.2).
 * Der Worker überträgt Segmentfahrten (x0, y0, x1, y1, t0, t1); der Hauptthread schätzt die
 * aktuelle Simulationszeit aus Snapshot-Zeit, Wanduhr und erreichtem Zeitraffer.
 */
export interface MotionLike {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly t0: number;
  readonly t1: number;
}

/** Geschätzte Simulationszeit; ohne laufende Simulation bleibt sie auf dem Snapshot stehen. */
export function estimateSimTime(
  snapshotTime: number,
  snapshotWallMs: number,
  nowWallMs: number,
  actualSpeed: number,
  running: boolean,
): number {
  if (!running) return snapshotTime;
  // Höchstens zwei Bildintervalle vorausrechnen, damit Fahrzeuge bei Verzögerungen nicht „springen“.
  const ahead = Math.min(Math.max(0, nowWallMs - snapshotWallMs), 66) / 1000;
  return snapshotTime + ahead * actualSpeed;
}

/** Lage auf dem Segment zum Zeitpunkt t (geklemmt auf [t0, t1]); ohne Bewegung der Ruhepunkt. */
export function positionAt(
  motion: MotionLike | undefined,
  t: number,
  rest: { x: number; y: number },
): { x: number; y: number; angle: number } {
  if (!motion) return { ...rest, angle: 0 };
  const span = motion.t1 - motion.t0;
  const f = span > 0 ? Math.min(1, Math.max(0, (t - motion.t0) / span)) : 1;
  return {
    x: motion.x0 + f * (motion.x1 - motion.x0),
    y: motion.y0 + f * (motion.y1 - motion.y0),
    angle: Math.atan2(motion.y1 - motion.y0, motion.x1 - motion.x0),
  };
}

/** Simulationszeit als „Tag n, hh:mm“ ab Kalenderbeginn (Montag 06:00, Annahme bis US-206). */
/**
 * Kalenderuhr (US-206, Befund H5): Wochentag und Uhrzeit ab Kalenderbeginn, optional Schicht.
 * `weekdayNames` beginnt mit Montag (ISO 8601).
 */
export function formatCalendarClock(
  seconds: number,
  startWeekday: number,
  startTime: string,
  weekdayNames: readonly string[],
  shiftName?: string,
): string {
  const [h, m] = startTime.split(':').map(Number);
  const total = Math.floor(seconds) + (startWeekday - 1) * 86400 + (h ?? 0) * 3600 + (m ?? 0) * 60;
  const weekday = Math.floor(total / 86400) % 7;
  const rem = total % 86400;
  const hh = String(Math.floor(rem / 3600)).padStart(2, '0');
  const mm = String(Math.floor((rem % 3600) / 60)).padStart(2, '0');
  const base = `${weekdayNames[weekday] ?? ''} ${hh}:${mm}`;
  return shiftName ? `${base} · ${shiftName}` : base;
}

export function formatSimClock(seconds: number, startHour = 6, dayLabel = 'Tag'): string {
  const total = Math.floor(seconds) + startHour * 3600;
  const day = Math.floor(total / 86400) + 1;
  const rem = total % 86400;
  const hh = String(Math.floor(rem / 3600)).padStart(2, '0');
  const mm = String(Math.floor((rem % 3600) / 60)).padStart(2, '0');
  return `${dayLabel} ${String(day)}, ${hh}:${mm}`;
}
