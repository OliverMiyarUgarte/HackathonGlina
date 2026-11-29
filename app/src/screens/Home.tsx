import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { parseEther } from 'viem';
import { personas } from '../lib/config';
import { precheckTransfer } from '../lib/reads';
import type { Explanation } from '../lib/reasons';
import { useApp } from '../state';
import { RuleGate } from '../components/RuleGate';
import { Seal } from '../components/Seal';
import type { Screen } from '../App';

const SCENARIOS: { id: string; from: string; to: string; amount: string; label: string }[] = [
  { id: 'ok', from: 'Ana', to: 'Bruno', amount: '10', label: 'Ana envia 10 COTA para Bruno' },
  { id: 'carla', from: 'Ana', to: 'Carla', amount: '10', label: 'Ana envia 10 COTA para Carla' },
  { id: 'elisa', from: 'Elisa', to: 'Ana', amount: '10', label: 'Elisa envia 10 COTA para Ana' },
  { id: 'fabio', from: 'Ana', to: 'Fabio', amount: '10', label: 'Ana envia 10 COTA para Fábio' },
  { id: 'limit', from: 'Ana', to: 'Bruno', amount: '600', label: 'Ana envia 600 COTA para Bruno' },
];

const byKey = (k: string) => personas.find((p) => p.key === k);

function LiveGate({ go }: { go: (s: Screen) => void }) {
  const { now, setPersona, version } = useApp();
  const [id, setId] = useState('ok');
  const [result, setResult] = useState<{ id: string; reasons: Explanation[] } | null>(null);
  const sc = SCENARIOS.find((s) => s.id === id)!;
  const from = byKey(sc.from);
  const to = byKey(sc.to);

  useEffect(() => {
    if (!from || !to) return;
    let alive = true;
    precheckTransfer('COTA', from.address, to.address, parseEther(sc.amount), now, { recipientRole: 'de destino' })
      .then((reasons) => alive && setResult({ id, reasons }))
      .catch(() => alive && setResult(null));
    return () => {
      alive = false;
    };
    // `now` ticks every second; the check only needs the scenario and chain changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, version, from, to]);

  const current = result?.id === id ? result : null;
  const first = current?.reasons[0];

  return (
    <aside className="live" aria-label="Teste ao vivo das regras">
      <div className="live-head">
        <p className="live-title">Teste ao vivo, direto no contrato</p>
        <p className="live-sub">A consulta roda em <code>checkTransfer</code>, sem assinar nada</p>
      </div>
      <div className="scenario-list" role="radiogroup" aria-label="Cenário">
        {SCENARIOS.map((s) => (
          <button key={s.id} role="radio" aria-checked={s.id === id} className={`scenario ${s.id === id ? 'on' : ''}`} onClick={() => setId(s.id)}>
            {s.label}
          </button>
        ))}
      </div>
      <RuleGate reasons={current?.reasons ?? null} checking={!current} />
      <div className={`verdict ${current ? (current.reasons.length ? 'block' : 'pass') : 'idle'}`} aria-live="polite">
        {current ? <Seal verdict={current.reasons.length ? 'block' : 'pass'} size={76} /> : <span className="seal-slot" aria-hidden="true" />}
        <div className="verdict-text">
          {!current && <p className="verdict-title">Consultando as regras…</p>}
          {current && !first && (
            <>
              <p className="verdict-title">Transferência permitida</p>
              <p className="verdict-body">As 8 regras passam para esta operação</p>
            </>
          )}
          {first && (
            <>
              <p className="verdict-title">{first.title}</p>
              <p className="verdict-body">{first.action}</p>
            </>
          )}
        </div>
      </div>
      <button
        className="btn ghost live-cta"
        onClick={() => {
          setPersona(sc.from);
          go('wallet');
        }}
      >
        Tentar na carteira de {from?.name ?? sc.from}
        <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </aside>
  );
}

export function Home({ go }: { go: (s: Screen) => void }) {
  const { setPersona } = useApp();

  const openPersona = (key: string, screen: Screen = 'wallet') => {
    setPersona(key);
    go(screen);
  };

  return (
    <div className="page home-page">
      <section className="hero">
        <div className="hero-copy">
          <p className="hero-meta">Cotas e câmbio tokenizados · Base Sepolia</p>
          <h1>Cada transferência passa pelas regras do próprio ativo</h1>
          <p className="hero-sub">
            Esconder um botão não impede ninguém de chamar o contrato. Aqui as 8 regras moram dentro do token: valem para
            transferência, autorização delegada, emissão e liquidação no mercado secundário, e explicam em português o
            motivo do bloqueio e o que fazer antes de você assinar.
          </p>
          <div className="hero-actions">
            <button className="btn btn-lg" onClick={() => openPersona('Ana')}>
              Começar como Ana
            </button>
            <button className="btn btn-lg ghost" onClick={() => go('evidence')}>
              Ver evidências on-chain
            </button>
          </div>
          <p className="hero-note">Sem instalar nada, sem MetaMask e sem cadastro</p>
        </div>
        <LiveGate go={go} />
      </section>

      <section className="section">
        <h2>Como testar</h2>
        <ol className="steps">
          <li>
            <h3>Escolha uma persona</h3>
            <p>
              Cada uma usa uma carteira de teste embutida no navegador. Os nomes existem só na interface; na blockchain há
              apenas endereço, situação, jurisdição e validade.
            </p>
          </li>
          <li>
            <h3>Simule antes de enviar</h3>
            <p>
              Na Carteira, envie COTA de Ana para Bruno (passa até o limite dele), para Carla, Diego ou Fábio, ou entre como
              Elisa para ver a carência em dias.
            </p>
          </li>
          <li>
            <h3>Registre ou altere regras</h3>
            <p>
              Use Enviar mesmo assim para gravar uma tentativa recusada no explorador, ou entre como Gestora para suspender
              carteiras, pausar ativos e agendar mudanças com espera de 120 s.
            </p>
          </li>
        </ol>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Roteiro por persona</h2>
          <span className="small muted">Assume a carteira e abre a tela certa</span>
        </div>
        <ul className="roster">
          {personas
            .filter((p) => p.key !== 'Tesouraria')
            .map((p) => (
              <li key={p.key}>
                <span className="roster-name">{p.name}</span>
                <span className="roster-blurb">{p.blurb}</span>
                <button className="btn sm ghost" onClick={() => openPersona(p.key, p.key === 'Gestora' ? 'manager' : 'wallet')}>
                  Entrar como {p.name}
                </button>
              </li>
            ))}
        </ul>
      </section>
    </div>
  );
}
