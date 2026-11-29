import { personas } from '../lib/config';
import { useApp } from '../state';
import type { Screen } from '../App';

export function Home({ go }: { go: (s: Screen) => void }) {
  const { setPersona } = useApp();

  const startAsAna = () => {
    setPersona('Ana');
    go('wallet');
  };

  const openPersona = (key: string, screen: Screen = 'wallet') => {
    setPersona(key);
    go(screen);
  };

  return (
    <div className="page home-page">
      <section className="hero">
        <div className="hero-copy">
          <p className="kicker">D-9 · Transferência que só passa se puder</p>
          <h1>As regras moram dentro do próprio ativo, não na interface</h1>
          <p className="hero-sub">
            Em fundos e operações de câmbio tokenizados, bloquear apenas na tela não basta porque qualquer pessoa pode
            chamar o contrato diretamente. Aqui cada transferência, resgate ou liquidação no mercado secundário passa
            pelas 8 regras embutidas no token, devolvendo motivo claro e ação sugerida antes mesmo de assinar.
          </p>
          <div className="hero-actions">
            <button className="btn btn-lg" onClick={startAsAna}>
              Comece como Ana
            </button>
            <button className="btn btn-lg ghost" onClick={() => go('evidence')}>
              Ver evidências
            </button>
          </div>
          <p className="small muted hero-note">
            Sem instalar nada, sem MetaMask e sem cadastro · dados fictícios em rede de teste
          </p>
        </div>

        <aside className="hero-panel" aria-label="Resumo das 8 regras no contrato">
          <div className="hero-panel-head">
            <span>Ordem de avaliação em _update()</span>
            <span className="mono small muted">RestrictedToken</span>
          </div>
          <ol className="rule-ladder">
            <li><span className="rule-id">R0</span><span>Ativo não está pausado</span><code className="rule-err">TokenPaused</code></li>
            <li><span className="rule-id">R1</span><span>Remetente aprovado no registro</span><code className="rule-err">SenderNotApproved</code></li>
            <li><span className="rule-id">R2</span><span>Verificação do remetente válida</span><code className="rule-err">SenderApprovalExpired</code></li>
            <li><span className="rule-id">R3</span><span>Destinatário aprovado (e não revogado)</span><code className="rule-err">RecipientNotApproved</code></li>
            <li><span className="rule-id">R4</span><span>Verificação do destinatário válida</span><code className="rule-err">RecipientApprovalExpired</code></li>
            <li><span className="rule-id">R5</span><span>Jurisdição permitida para este ativo</span><code className="rule-err">JurisdictionNotAllowed</code></li>
            <li><span className="rule-id">R6</span><span>Carência da emissão primária encerrada</span><code className="rule-err">LockupActive</code></li>
            <li><span className="rule-id">R7</span><span>Saldo final dentro do limite por pessoa</span><code className="rule-err">ConcentrationLimitExceeded</code></li>
          </ol>
        </aside>
      </section>

      <section className="section">
        <h2>Como testar em 3 passos</h2>
        <div className="steps-grid">
          <div className="step-card">
            <span className="step-num mono">01</span>
            <h3>Escolha uma persona no topo</h3>
            <p>
              Cada persona usa uma carteira de teste já embutida no navegador. Os nomes existem só na interface; na
              blockchain há apenas endereço, situação, jurisdição e validade.
            </p>
          </div>
          <div className="step-card">
            <span className="step-num mono">02</span>
            <h3>Simule antes de enviar</h3>
            <p>
              Na Carteira, tente enviar COTA de Ana para Bruno (passa até 500, bloqueia acima), para Carla, Diego ou
              Fábio, ou entre como Elisa para ver a carência em dias.
            </p>
          </div>
          <div className="step-card">
            <span className="step-num mono">03</span>
            <h3>Registre ou altere regras</h3>
            <p>
              Use Enviar mesmo assim para gravar uma tentativa recusada no explorador, ou entre como Gestora para
              suspender carteiras, pausar ativos e agendar mudanças com espera de 120 s.
            </p>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Roteiro rápido por persona</h2>
          <span className="small muted">Clique para assumir a carteira e abrir a tela</span>
        </div>
        <div className="ledger">
          <table>
            <thead>
              <tr>
                <th>Persona</th>
                <th>O que demonstra</th>
                <th className="num">Ação</th>
              </tr>
            </thead>
            <tbody>
              {personas
                .filter((p) => p.key !== 'Tesouraria')
                .map((p) => (
                  <tr key={p.key}>
                    <td><strong>{p.name}</strong></td>
                    <td className="secondary">{p.blurb}</td>
                    <td className="num">
                      <button
                        className="btn sm ghost"
                        onClick={() => openPersona(p.key, p.key === 'Gestora' ? 'manager' : 'wallet')}
                      >
                        Entrar como {p.name}
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
