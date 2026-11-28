import { useRunStore } from '../store/run-store';
import { useScenarioStore } from '../store/scenario-store';
import { useT } from './useT';

/** Hinweis „Band steht – Fehlteil an …“ mit Sachnummer und Benennung (Befund H4). */
export function StopBanner() {
  const t = useT();
  const info = useRunStore((s) => s.stopInfo);
  const parts = useScenarioStore((s) => s.scenario?.parts);
  if (!info) return null;
  const text =
    info.cause === 'missingPart'
      ? t('run.stopBanner.missing', {
          station: info.station,
          parts: info.parts
            .map((p) => `${p} ${parts?.find((x) => x.partNo === p)?.description ?? ''}`.trim())
            .join(', '),
        })
      : info.cause === 'failure'
        ? t('run.stopBanner.failure', { station: info.station })
        : t('run.stopBanner.overrun', { station: info.station });
  return (
    <p className={`stop-banner ${info.cause}`} role="status">
      {info.cause === 'missingPart' ? '!' : info.cause === 'failure' ? '✕' : '⏱'} {text}
    </p>
  );
}
