import type { Address } from 'viem';
import { personas, tokenAddress, NETWORK_LABEL, addressUrl } from '../lib/config';
import { countryName, fmtDate } from '../lib/format';
import { investorOf, lockedUntil } from '../lib/reads';
import { useApp, useRead } from '../state';

export function useInvestorState(address: Address | undefined) {
  return useRead(async () => {
    if (!address) return undefined;
    const [inv, cotaLock] = await Promise.all([investorOf(address), tokenAddress('COTA') ? lockedUntil('COTA', address) : Promise.resolve(0)]);
    return { ...inv, cotaLock };
  }, [address]);
}

/** One-line on-chain state: aprovada / suspensa / sem cadastro, validity, lock-up, jurisdiction. */
export function InvestorBadges({ address }: { address: Address }) {
  const { now } = useApp();
  const { data, error } = useInvestorState(address);
  if (error && !data) return <span className="badge muted">estado indisponível</span>;
  if (!data) return <span className="badge muted">carregando…</span>;
  const expired = data.status === 1 && now > data.validUntil;
  return (
    <span className="badges">
      {data.status === 0 && <span className="badge bad">sem cadastro</span>}
      {data.status === 2 && <span className="badge bad">suspensa</span>}
      {data.status === 1 && !expired && <span className="badge good">aprovada</span>}
      {expired && <span className="badge bad">verificação vencida em {fmtDate(data.validUntil)}</span>}
      {data.status !== 0 && <span className="badge">{countryName(data.jurisdiction)}</span>}
      {data.cotaLock > now && <span className="badge warn">COTA em carência até {fmtDate(data.cotaLock)}</span>}
      {data.status === 1 && !expired && <span className="badge muted">válida até {fmtDate(data.validUntil)}</span>}
    </span>
  );
}

export function PersonaBar() {
  const { persona, setPersona, chainOk } = useApp();
  return (
    <section className="persona-bar" aria-label="Persona ativa">
      <div className="persona-row">
        <span className="persona-label">Entrar como</span>
        <div className="persona-list" role="radiogroup">
          {personas.map((p) => (
            <button
              key={p.key}
              role="radio"
              aria-checked={persona?.key === p.key}
              className={`persona-chip ${persona?.key === p.key ? 'on' : ''}`}
              onClick={() => setPersona(p.key)}
              title={p.blurb}
            >
              {p.name}
            </button>
          ))}
        </div>
      </div>
      {persona && (
        <div className="persona-state">
          <strong>{persona.name}</strong>
          <span className="persona-blurb">{persona.blurb}</span>
          <InvestorBadges address={persona.address} />
          <span className="persona-addr mono">
            {addressUrl(persona.address) ? (
              <a href={addressUrl(persona.address)!} target="_blank" rel="noreferrer">
                {persona.address}
              </a>
            ) : (
              persona.address
            )}
          </span>
          <span className={`net ${chainOk === false ? 'down' : ''}`}>{chainOk === false ? `Sem conexão: ${NETWORK_LABEL}` : NETWORK_LABEL}</span>
        </div>
      )}
    </section>
  );
}
