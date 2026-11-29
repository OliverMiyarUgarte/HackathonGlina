import type { Explanation } from '../lib/reasons';

export function ReasonList({ items, compact = false }: { items: Explanation[]; compact?: boolean }) {
  return (
    <ul className={`reasons ${compact ? 'compact' : ''}`}>
      {items.map((r, i) => (
        <li key={`${r.code}-${i}`}>
          <p className="reason-title">
            {r.title} <code>{r.code}</code>
          </p>
          <p>{r.reason}</p>
          <p className="reason-action">{r.action}</p>
        </li>
      ))}
    </ul>
  );
}
