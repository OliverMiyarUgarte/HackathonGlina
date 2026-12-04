import { useMemo, useState } from 'react';
import { DESIGN_EXAMPLE, describeTrade } from '../lib/marketMath';
import { DEFAULT_SIM_PARAMS, simulate, type SimParams } from '../lib/simAdapter';

const fmtN = (n: number, d = 2) => n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtInt = (n: number) => Math.round(n).toLocaleString('pt-BR');

interface BarRow {
  label: string;
  unit: string;
  withoutVal: number;
  withVal: number;
  decimals?: number;
  note: string;
}

export function Economics() {
  const [params, setParams] = useState<SimParams>(DEFAULT_SIM_PARAMS);
  const [seed, setSeed] = useState(2026);

  const exampleRows = useMemo(() => describeTrade(DESIGN_EXAMPLE, 'tEUR', 'tUSD'), []);
  const res = useMemo(() => simulate(params, seed), [params, seed]);

  const set = <K extends keyof SimParams>(k: K, v: SimParams[K]) => setParams((p) => ({ ...p, [k]: v }));

  const bars: BarRow[] = [
    {
      label: 'Ativo sob custódia no vencimento',
      unit: 'tEUR',
      withoutVal: res.withoutSecondary.assetsUnderCustody,
      withVal: res.withSecondary.assetsUnderCustody,
      decimals: 0,
      note: 'Quem sai pelo secundário transfere a posição a outro cliente aprovado sem resgatar caixa',
    },
    {
      label: 'Compras primárias (entrada direta)',
      unit: 'tEUR',
      withoutVal: res.withoutSecondary.primaryVolume,
      withVal: res.withSecondary.primaryVolume,
      decimals: 0,
      note: `Retenção de ${fmtN(res.primaryRetentionPct, 1)}% da entrada primária; a oferta secundária depende só de quem sai`,
    },
    {
      label: 'Receita total da estrutura',
      unit: 'tUSD',
      withoutVal: res.withoutSecondary.structureRevenue,
      withVal: res.withSecondary.structureRevenue,
      decimals: 2,
      note: 'Soma de spread de entrada, taxas do secundário e eventuais penalidades de resgate',
    },
    {
      label: 'Preço médio recebido por quem sai',
      unit: 'tUSD / tEUR',
      withoutVal: res.withoutSecondary.avgExitPrice,
      withVal: res.withSecondary.avgExitPrice,
      decimals: 4,
      note: 'Sair no secundário paga menos desconto do que a penalidade de resgate antecipado',
    },
  ];

  const bandSpan = Math.max(0.0001, res.bandMax - res.bandMin);
  const clampPct = (v: number) => Math.max(0, Math.min(100, ((v - res.bandMin) / bandSpan) * 100));
  const fwdInBand = res.forwardMidTermPrice >= res.bandMin && res.forwardMidTermPrice <= res.bandMax;

  return (
    <div className="page">
      <header className="page-head">
        <h1>Economia</h1>
        <p className="lede">
          Como a banda de preço e a taxa do secundário melhoram a saída de quem precisa de liquidez, dão desconto a quem
          compra e mantêm o ativo sob custódia sem esvaziar a entrada primária.
        </p>
      </header>

      <section className="section">
        <div className="section-head">
          <h2>Exemplo numérico aberto (desenho §7.2)</h2>
          <span className="small muted">Ana vende 30 tEUR faltando 90 de 180 dias · dados fictícios</span>
        </div>
        <div className="ledger">
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th>Conta</th>
                <th className="num">Resultado</th>
              </tr>
            </thead>
            <tbody>
              {exampleRows.map((row) => (
                <tr key={row.label}>
                  <td><strong>{row.label}</strong></td>
                  <td className="secondary small mono">{row.formula}</td>
                  <td className="num mono"><strong>{row.value}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="stat-row">
          <div className="stat-card">
            <span className="stat-label">Ganho de Ana vs. resgate</span>
            <span className="stat-value mono good-text">+0,10575 tUSD</span>
            <span className="small muted">32,01975 contra 31,914 tUSD</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Economia de Bruno vs. estrutura</span>
            <span className="stat-value mono good-text">0,624 tUSD</span>
            <span className="small muted">32,100 contra 32,724 tUSD</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Receita da estrutura</span>
            <span className="stat-value mono">0,08025 tUSD</span>
            <span className="small muted">Taxa 0,25% e 30 tEUR continuam sob custódia</span>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Simulador interativo: sem secundário vs. com secundário</h2>
          <span className="small muted mono">semente {seed} · determinístico</span>
        </div>

        <div className="sim-layout">
          <div className="card sim-controls">
            <h3>Parâmetros</h3>

            <div className="slider-field">
              <div className="slider-head">
                <label htmlFor="s-quote">Cotação de tela S (tUSD/tEUR)</label>
                <span className="mono">{fmtN(params.screenQuote, 4)}</span>
              </div>
              <input
                id="s-quote"
                type="range"
                min={0.95}
                max={1.25}
                step={0.01}
                value={params.screenQuote}
                onChange={(e) => set('screenQuote', Number(e.target.value))}
              />
            </div>

            <div className="slider-field">
              <div className="slider-head">
                <label htmlFor="s-spread">Spread de entrada s_p</label>
                <span className="mono">{fmtN(params.primarySpreadBps / 100, 2)}%</span>
              </div>
              <input
                id="s-spread"
                type="range"
                min={25}
                max={300}
                step={25}
                value={params.primarySpreadBps}
                onChange={(e) => set('primarySpreadBps', Number(e.target.value))}
              />
            </div>

            <div className="slider-field">
              <div className="slider-head">
                <label htmlFor="s-pen">Penalidade máxima p_max (piso da banda)</label>
                <span className="mono">{fmtN(params.maxPenaltyBps / 100, 2)}%</span>
              </div>
              <input
                id="s-pen"
                type="range"
                min={50}
                max={600}
                step={25}
                value={params.maxPenaltyBps}
                onChange={(e) => set('maxPenaltyBps', Number(e.target.value))}
              />
            </div>

            <div className="slider-field">
              <div className="slider-head">
                <label htmlFor="s-fee">Taxa do secundário f</label>
                <span className="mono">{fmtN(params.secondaryFeeBps / 100, 2)}%</span>
              </div>
              <input
                id="s-fee"
                type="range"
                min={5}
                max={100}
                step={5}
                value={params.secondaryFeeBps}
                onChange={(e) => set('secondaryFeeBps', Number(e.target.value))}
              />
            </div>

            <div className="slider-field">
              <div className="slider-head">
                <label htmlFor="s-exit">Taxa de saída antecipada</label>
                <span className="mono">{fmtN(params.earlyExitRate * 100, 0)}%</span>
              </div>
              <input
                id="s-exit"
                type="range"
                min={5}
                max={60}
                step={5}
                value={Math.round(params.earlyExitRate * 100)}
                onChange={(e) => set('earlyExitRate', Number(e.target.value) / 100)}
              />
            </div>

            <div className="slider-field">
              <div className="slider-head">
                <label htmlFor="s-clients">Clientes no prazo ({params.termDays} dias)</label>
                <span className="mono">{params.clients}</span>
              </div>
              <input
                id="s-clients"
                type="range"
                min={50}
                max={500}
                step={25}
                value={params.clients}
                onChange={(e) => set('clients', Number(e.target.value))}
              />
            </div>

            <div className="slider-field">
              <div className="slider-head">
                <label htmlFor="s-rusd">Juros USD vs. EUR (paridade coberta)</label>
                <span className="mono">
                  {fmtN(params.quoteRateAnnual * 100, 1)}% / {fmtN(params.baseRateAnnual * 100, 1)}% a.a.
                </span>
              </div>
              <input
                id="s-rusd"
                type="range"
                min={0}
                max={10}
                step={0.5}
                value={params.quoteRateAnnual * 100}
                onChange={(e) => set('quoteRateAnnual', Number(e.target.value) / 100)}
              />
            </div>

            <div className="row">
              <button className="btn sm ghost" onClick={() => setParams(DEFAULT_SIM_PARAMS)}>
                Voltar ao padrão
              </button>
              <button className="btn sm ghost" onClick={() => setSeed((s) => s + 1)}>
                Nova semente
              </button>
            </div>
          </div>

          <div className="sim-results">
            <div className="card chart-card">
              <div className="chart-head">
                <h3>Comparação no fim do prazo</h3>
                <div className="chart-legend small">
                  <span><i className="swatch muted-sw" />Sem secundário</span>
                  <span><i className="swatch accent-sw" />Com secundário</span>
                </div>
              </div>

              <div className="bars">
                {bars.map((b) => {
                  const max = Math.max(b.withoutVal, b.withVal, 0.0001);
                  const wA = (b.withoutVal / max) * 100;
                  const wB = (b.withVal / max) * 100;
                  const dec = b.decimals ?? 2;
                  const diff = b.withVal - b.withoutVal;
                  return (
                    <div key={b.label} className="bar-group">
                      <div className="bar-meta">
                        <strong>{b.label}</strong>
                        <span className="mono small">
                          {diff >= 0 ? '+' : '−'}
                          {fmtN(Math.abs(diff), dec)} {b.unit}
                        </span>
                      </div>
                      <div className="bar-pair">
                        <div className="bar-line">
                          <div className="bar-track">
                            <div className="bar-fill base" style={{ width: `${wA}%` }} />
                          </div>
                          <span className="bar-num mono">
                            {fmtN(b.withoutVal, dec)} {b.unit}
                          </span>
                        </div>
                        <div className="bar-line">
                          <div className="bar-track">
                            <div className="bar-fill accent" style={{ width: `${wB}%` }} />
                          </div>
                          <span className="bar-num mono">
                            {fmtN(b.withVal, dec)} {b.unit}
                          </span>
                        </div>
                      </div>
                      <p className="small muted">{b.note}</p>
                    </div>
                  );
                })}
              </div>

              <div className="sim-foot small">
                <span>
                  Volume secundário: <strong className="mono">{fmtInt(res.withSecondary.secondaryVolume)} tEUR</strong>
                </span>
                <span>
                  Resgates que drenaram caixa: <strong className="mono">{res.withoutSecondary.redemptions}</strong> →{' '}
                  <strong className="mono">{res.withSecondary.redemptions}</strong>
                </span>
              </div>
            </div>

            <div className="card">
              <h3>Deságio de câmbio futuro na banda</h3>
              <p className="small secondary">
                Posição com vencimento em {Math.round(params.termDays / 2)} dias vale hoje pela paridade coberta{' '}
                <code className="mono">S × (1 + r_USD·t) / (1 + r_EUR·t)</code> ={' '}
                <strong className="mono">{fmtN(res.forwardMidTermPrice, 4)}</strong> (
                {res.forwardCarryBps >= 0 ? '+' : ''}
                {fmtN(res.forwardCarryBps / 100, 2)}% sobre a tela).
              </p>
              <div className="band-viz" aria-label="Posição da cotação futura dentro da banda">
                <div className="band-rail">
                  <div className="band-mark spot" style={{ left: `${clampPct(params.screenQuote)}%` }} title="Cotação de tela S" />
                  <div className="band-mark fwd" style={{ left: `${clampPct(res.forwardMidTermPrice)}%` }} title="Preço justo a termo" />
                </div>
                <div className="band-labels mono small">
                  <span>Piso {fmtN(res.bandMin, 4)}</span>
                  <span>Tela {fmtN(params.screenQuote, 4)}</span>
                  <span>Teto {fmtN(res.bandMax, 4)}</span>
                </div>
              </div>
              <p className="small muted">
                {fwdInBand
                  ? 'O preço a termo cai dentro da banda de preço: há espaço para negociação entre quem sai e quem entra.'
                  : 'Com este diferencial de juros, o preço a termo encosta no limite da banda e a estrutura pode precisar ajustar s_p ou p_max.'}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="section">
        <h2>Por que o secundário não esvazia a entrada de novos clientes</h2>
        <ol className="arg-list">
          <li>
            <strong>A oferta secundária é limitada a quem está saindo</strong>
            <p>
              Todo negócio precisa de um cliente que está saindo. Cada venda no secundário troca uma emissão por um
              resgate evitado: primárias com secundário + volume secundário = primárias sem secundário. O teste da
              simulação confere essa soma em 200 trajetórias.
            </p>
          </li>
          <li>
            <strong>Comprar no secundário exige ser cliente aprovado</strong>
            <p>
              As regras moram no token: qualquer comprador precisa estar aprovado no registro de identidade e em
              jurisdição permitida. O secundário funciona como funil de cadastro, nunca como atalho.
            </p>
          </li>
          <li>
            <strong>A banda limita o desconto máximo</strong>
            <p>
              O preço aceito fica travado em <span className="mono">[S × (1 − p_max), S × (1 + s_p)]</span>. O mercado
              nunca fica arbitrariamente mais barato que a entrada da estrutura.
            </p>
          </li>
          <li>
            <strong>A custódia não diminui</strong>
            <p>
              Quem entra pelo secundário recebe uma posição que já existia. A custódia no fim do prazo é a mesma nos
              dois cenários, e quem sai não consome caixa da estrutura.
            </p>
          </li>
          <li>
            <strong>O custo é margem, não clientes</strong>
            <p>
              A estrutura troca o spread da entrada e a penalidade do resgate pela taxa do secundário, então a receita
              cai. A gestora ajusta essa taxa pelo painel. Um possível aumento de procura pela liquidez de saída não
              está modelado e não entra no argumento.
            </p>
          </li>
        </ol>
      </section>
    </div>
  );
}
