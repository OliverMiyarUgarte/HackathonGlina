import type { Address } from 'viem';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { personas, tokenAddress, NETWORK_LABEL, addressUrl, type Persona } from '../lib/config';
import { countryName, fmtDate, shortAddr } from '../lib/format';
import { investorOf, lockedUntil } from '../lib/reads';
import { useApp, useRead } from '../state';

export function useInvestorState(address: Address | undefined) {
  return useRead(async () => {
    if (!address) return undefined;
    const [inv, cotaLock] = await Promise.all([investorOf(address), tokenAddress('COTA') ? lockedUntil('COTA', address) : Promise.resolve(0)]);
    return { ...inv, cotaLock };
  }, [address]);
}

/** What makes each approved persona interesting, when the registry alone says "approved". */
const HINT: Record<string, string> = {
  Ana: 'caminho feliz',
  Bruno: 'perto do limite',
  Fabio: 'jurisdição US',
  Gestora: 'papéis de gestão',
  Tesouraria: 'recebe as taxas',
};

type Tone = 'good' | 'bad' | 'warn' | 'role' | 'idle';

function usePersonaStatus(p: Persona): { tone: Tone; text: string } {
  const { now } = useApp();
  const { data } = useInvestorState(p.address);
  if (p.key === 'Gestora') return { tone: 'role', text: HINT.Gestora };
  if (!data) return { tone: 'idle', text: '…' };
  if (data.status === 0) return { tone: 'bad', text: 'sem cadastro' };
  if (data.status === 2) return { tone: 'bad', text: 'aprovação revogada' };
  if (now > data.validUntil) return { tone: 'bad', text: 'verificação vencida' };
  if (data.cotaLock > now) return { tone: 'warn', text: 'em carência' };
  return { tone: p.key === 'Fabio' ? 'warn' : 'good', text: HINT[p.key] ?? 'aprovada' };
}

function PersonaRow({ p, onPick }: { p: Persona; onPick?: () => void }) {
  const { persona, setPersona } = useApp();
  const status = usePersonaStatus(p);
  const on = persona?.key === p.key;
  return (
    <button
      role="radio"
      aria-checked={on}
      aria-label={p.name}
      className={`persona-row ${on ? 'on' : ''}`}
      onClick={() => {
        setPersona(p.key);
        onPick?.();
      }}
      title={p.blurb}
    >
      <span className={`dot ${status.tone}`} aria-hidden="true" />
      <span className="persona-name">{p.name}</span>
      <span className="persona-hint">{status.text}</span>
    </button>
  );
}

/** Sidebar list: every demo wallet with its live registry state. */
export function PersonaList({ onPick }: { onPick?: () => void }) {
  return (
    <div className="persona-list" role="radiogroup" aria-label="Entrar como">
      {personas.map((p) => (
        <PersonaRow key={p.key} p={p} onPick={onPick} />
      ))}
    </div>
  );
}

/** The active persona above every page: who you are on-chain right now. */
export function PersonaContext() {
  const { persona, now, chainOk, refresh } = useApp();
  const { data } = useInvestorState(persona?.address);
  if (!persona) return null;
  const facts: { text: string; tone?: Tone }[] = [];
  if (data) {
    const expired = data.status === 1 && now > data.validUntil;
    if (data.status === 0) facts.push({ text: 'Sem cadastro no registro', tone: 'bad' });
    if (data.status === 2) facts.push({ text: 'Aprovação revogada', tone: 'bad' });
    if (expired) facts.push({ text: `Verificação vencida em ${fmtDate(data.validUntil)}`, tone: 'bad' });
    if (data.status === 1 && !expired) facts.push({ text: `Aprovada até ${fmtDate(data.validUntil)}`, tone: 'good' });
    if (data.status !== 0) facts.push({ text: countryName(data.jurisdiction) });
    if (data.cotaLock > now) facts.push({ text: `COTA em carência até ${fmtDate(data.cotaLock)}`, tone: 'warn' });
  }
  const url = addressUrl(persona.address);
  return (
    <section className="context" aria-label="Persona ativa">
      <div className="context-who">
        <span className="context-label">Operando como</span>
        <strong className="context-name" title={persona.blurb}>
          {persona.name}
        </strong>
      </div>
      <ul className="context-facts">
        {facts.map((f) => (
          <li key={f.text}>
            {f.tone && <span className={`dot ${f.tone}`} aria-hidden="true" />}
            {f.text}
          </li>
        ))}
        <li className="mono">
          {url ? (
            <a href={url} target="_blank" rel="noreferrer" title={persona.address}>
              {shortAddr(persona.address)} <ExternalLink size={12} strokeWidth={1.5} aria-hidden="true" />
            </a>
          ) : (
            <span title={persona.address}>{shortAddr(persona.address)}</span>
          )}
        </li>
      </ul>
      <div className="context-net">
        <span className={`net ${chainOk === false ? 'down' : ''}`}>
          <span className={`dot ${chainOk === false ? 'bad' : chainOk ? 'good' : 'idle'}`} aria-hidden="true" />
          {chainOk === false ? `Sem conexão: ${NETWORK_LABEL}` : NETWORK_LABEL}
        </span>
        <button className="btn sm ghost icon-btn" onClick={refresh} title="Reler estado da rede" aria-label="Atualizar">
          <RefreshCw size={14} strokeWidth={1.5} aria-hidden="true" />
          Atualizar
        </button>
      </div>
    </section>
  );
}
