import { isAddress, type Address } from 'viem';
import { personas } from '../lib/config';

/** Pick another persona or paste any address. */
export function AddressPicker({
  value,
  onChange,
  exclude,
  label = 'Para',
}: {
  value: string;
  onChange: (v: string) => void;
  exclude?: Address;
  label?: string;
}) {
  const match = personas.find((p) => p.address.toLowerCase() === value.toLowerCase());
  const options = personas.filter((p) => p.address !== exclude && p.key !== 'Gestora');
  return (
    <div className="field">
      <label>{label}</label>
      <div className="picker">
        {options.map((p) => (
          <button type="button" key={p.key} className={`pick ${match?.key === p.key ? 'on' : ''}`} onClick={() => onChange(p.address)}>
            {p.name}
          </button>
        ))}
      </div>
      <input
        className="mono"
        placeholder="ou cole um endereço 0x…"
        value={value}
        onChange={(e) => onChange(e.target.value.trim())}
        spellCheck={false}
        aria-invalid={value !== '' && !isAddress(value)}
      />
      {value !== '' && !isAddress(value) && <p className="hint bad">Endereço inválido</p>}
    </div>
  );
}
