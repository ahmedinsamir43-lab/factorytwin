import type { Scenario } from '../domain/schema/scenario';
import type { useT } from './useT';

export interface DisruptionMark {
  readonly at: number;
  readonly text: string;
}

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

/**
 * Fasst zeitlich benachbarte Marken zusammen, damit sie sich nicht überdecken (Befund M-1): Eine Marke
 * kommt in die vorige Gruppe, wenn ihr Abstand zum letzten Element der Gruppe kleiner ist als
 * `minShare` der Laufzeit (Markenbreite plus Abstand, bezogen auf die Breite der Zeitleiste).
 */
export function clusterMarks(
  marks: readonly DisruptionMark[],
  endTime: number,
  minShare: number,
): DisruptionMark[][] {
  const groups: DisruptionMark[][] = [];
  for (const m of marks) {
    const last = groups[groups.length - 1];
    const tail = last?.[last.length - 1];
    if (last && tail && (m.at - tail.at) / endTime < minShare) last.push(m);
    else groups.push([m]);
  }
  return groups;
}
