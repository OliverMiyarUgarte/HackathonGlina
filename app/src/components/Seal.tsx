/**
 * The verdict stamp: a round registry seal, Cossack green when the operation passes,
 * Eugenia red when the contract would refuse it. Used only on verdicts.
 */
export function Seal({ verdict, size = 88 }: { verdict: 'pass' | 'block'; size?: number }) {
  const label = verdict === 'pass' ? 'passa' : 'barrado';
  return (
    <svg
      className={`seal seal-${verdict}`}
      width={size}
      height={size}
      viewBox="0 0 100 100"
      role="img"
      aria-label={verdict === 'pass' ? 'Selo: passa' : 'Selo: barrado'}
    >
      <g transform="rotate(-9 50 50)">
        <circle cx="50" cy="50" r="46" fill="none" stroke="currentColor" strokeWidth="3.5" />
        <circle cx="50" cy="50" r="39" fill="none" stroke="currentColor" strokeWidth="1.25" />
        <text x="50" y="47" textAnchor="middle" className="seal-word">
          {label}
        </text>
        <line x1="26" y1="57" x2="74" y2="57" stroke="currentColor" strokeWidth="1.25" />
        <text x="50" y="71" textAnchor="middle" className="seal-meta">
          D-9
        </text>
      </g>
    </svg>
  );
}
