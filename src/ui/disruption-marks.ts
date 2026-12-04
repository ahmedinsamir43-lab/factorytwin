import type { Scenario } from '../domain/schema/scenario';
import type { useT } from './useT';

export interface DisruptionMark {
  readonly at: number;
  readonly text: string;
}

/** Marken näher als dieser Anteil der Laufzeit werden zu einer Gruppe zusammengefasst. */
const CLUSTER_SHARE = 0.02;

type Translate = ReturnType<typeof useT>;

/** Geplante Störereignisse (US-209) als Zeitpunkte mit Beschreibung, zeitlich sortiert. */
export function disruptionMarks(scenario: Scenario | undefined, t: Translate): DisruptionMark[] {
  const marks = (scenario?.disruptions ?? []).flatMap((d): DisruptionMark[] => {
    if (d.kind === 'supplierDelay') {
      const w = scenario?.inbound?.windows.find((x) => x.id === d.inboundWindowId);
      if (!w) return [];
      return [
        {
          at: w.startS + (d.occurrence - 1) * w.periodS,
          text: t('run.disruption.supplierDelay', {
            id: w.id,
            min: Math.round(d.extraDelayS / 60),
          }),
        },
      ];
    }
    const id = d.kind === 'vehicleDown' ? d.vehicleId : d.stationId;
    return [
      {
        at: d.atS,
        text: t(
          d.kind === 'vehicleDown' ? 'run.disruption.vehicleDown' : 'run.disruption.stationDown',
          { id, min: Math.round(d.durationS / 60) },
        ),
      },
    ];
  });
  return marks.sort((a, b) => a.at - b.at);
}

/** Fasst zeitlich benachbarte Marken zusammen, damit sie einzeln bedienbar bleiben. */
export function clusterMarks(
  marks: readonly DisruptionMark[],
  endTime: number,
): DisruptionMark[][] {
  const groups: DisruptionMark[][] = [];
  for (const m of marks) {
    const last = groups[groups.length - 1];
    const head = last?.[0];
    if (last && head && (m.at - head.at) / endTime < CLUSTER_SHARE) last.push(m);
    else groups.push([m]);
  }
  return groups;
}
