import { selectChips } from '../lib/reasonChips';
import type { PredictionReasons } from '../lib/supabase';

const STYLE = {
  up: { color: 'var(--color-success)', mark: '▲' },
  down: { color: 'var(--color-accent-pink)', mark: '▼' },
  ref: { color: 'var(--color-accent-cyan)', mark: 'ⓘ' },
} as const;

export function ReasonChips({ reasons }: { reasons: PredictionReasons | null | undefined }) {
  const chips = selectChips(reasons);
  if (chips.length === 0) return null;
  return (
    <div className="px-4 py-2 border-b border-[var(--color-bg-elevated)] space-y-1">
      {chips.map((c, i) => (
        <div key={i} className="text-xs flex gap-1.5" style={{ color: STYLE[c.kind].color }}>
          <span className="flex-shrink-0">{STYLE[c.kind].mark}</span>
          <span>{c.text}</span>
        </div>
      ))}
    </div>
  );
}
