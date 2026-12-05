import type { Violation } from '../domain/layout-rules/collisions';
import type { Scenario } from '../domain/schema/scenario';
import type { MessageKey } from '../i18n';

/** Übersetzte Meldung eines Regelverstoßes mit Objektnamen (Befund M4). */
export function violationText(
  v: Violation,
  scenario: Scenario | undefined,
  t: (key: MessageKey, params?: Record<string, string | number>) => string,
): string {
  const name = (id: string | undefined) => {
    if (id === undefined) return '';
    const o = scenario?.layout.objects.find((x) => x.id === id);
    if (o) return o.name;
    const obs = scenario?.layout.obstacles.find((x) => x.id === id);
    return obs ? `${obs.id} (${obs.kind})` : id;
  };
  const [a, b] = v.ids;
  if (v.kind === 'unreachableAccessPoint')
    return t('rule.unreachableAccessPoint', { a: name(a), b: b ?? '' });
  if (v.kind === 'wayBlocked') return t('rule.wayBlocked', { a: a ?? '', b: name(b) });
  if (v.kind === 'objectOverlap') return t('rule.objectOverlap', { a: name(a), b: name(b) });
  if (v.kind === 'wayTooNarrow') {
    const num = (k: string) =>
      Number(v.detail?.[k] ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
    return t('rule.wayTooNarrow', {
      a: a ?? '',
      actual: num('actualM'),
      required: num('requiredM'),
    });
  }
  if (v.kind === 'unreachableForVehicle') {
    const kind = String(v.detail?.['vehicle'] ?? 'forklift');
    const key =
      kind === 'tugger' ? 'vehicle.tugger' : kind === 'agv' ? 'vehicle.agv' : 'vehicle.forklift';
    return t('rule.unreachableForVehicle', { vehicle: t(key), a: name(a), b: name(b) });
  }
  return t('rule.outsideHall', { a: name(a) });
}

/** Objekt, das zur Behebung ausgewählt werden soll (bei verstellten Wegen das blockierende Objekt). */
export function violationTarget(
  v: Violation,
  scenario: Scenario | undefined,
): { kind: 'object' | 'way'; id: string } | undefined {
  const objectId = v.ids.find((id) => scenario?.layout.objects.some((o) => o.id === id));
  if (objectId) return { kind: 'object', id: objectId };
  const wayId = v.ids.find((id) => scenario?.layout.ways.some((w) => w.id === id));
  return wayId ? { kind: 'way', id: wayId } : undefined;
}
