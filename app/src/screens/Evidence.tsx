import { decodeEventLog, type Abi, type Address } from 'viem';
import { IdentityRegistryAbi, RestrictedTokenAbi } from '../generated/abis';
import { TOKENS, deployment, labelOf, registryAddress, tokenAddress } from '../lib/config';
import { getLogsChunked } from '../lib/chain';
import { fmtAmount, fmtDateTime } from '../lib/format';
import { useApp, useRead } from '../state';
import { TxLink } from '../components/Tx';

// Optional files populated by Task 3 (`docs/evidencias.md`) and `npm run abi -- --tests` (`test-summary.json`).
const mdFiles = import.meta.glob<string>('../../../docs/evidencias.md', { eager: true, query: '?raw', import: 'default' });
const evidenciasMd: string | undefined = Object.values(mdFiles)[0];

interface TestSummary {
  generatedAt: string;
  suites: { suite: string; file: string; passed: number; failed: number; tests: { name: string; ok: boolean }[] }[];
}
const summaryFiles = import.meta.glob<TestSummary>('../generated/test-summary.json', { eager: true, import: 'default' });
const testSummary: TestSummary | undefined = Object.values(summaryFiles)[0];

interface ParsedEvidenceRow {
  operation: string;
  expected: string;
  link: string;
  rule: string;
}

function parseEvidenceTable(md: string): ParsedEvidenceRow[] {
  const rows: ParsedEvidenceRow[] = [];
  for (const line of md.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) continue;
    const cols = trimmed
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (cols.length < 4) continue;
    if (/^[-:\s]+$/.test(cols[0]) || /opera[çc][ãa]o/i.test(cols[0])) continue;
    rows.push({ operation: cols[0], expected: cols[1], link: cols[2], rule: cols[3] });
  }
  return rows;
}

function renderMarkdownLink(cell: string) {
  const m = cell.match(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/);
  if (m) {
    return (
      <a href={m[2]} target="_blank" rel="noreferrer" className="mono">
        {m[1]} ↗
      </a>
    );
  }
  return <span className="mono small">{cell}</span>;
}

interface ChainEvent {
  key: string;
  block: bigint;
  txHash: `0x${string}`;
  contract: string;
  event: string;
  detail: string;
}

const ZERO = '0x0000000000000000000000000000000000000000';
const TOKEN_EVENTS = RestrictedTokenAbi.filter((x) => x.type === 'event') as unknown as Parameters<typeof getLogsChunked>[0]['events'];
const REG_EVENTS = IdentityRegistryAbi.filter((x) => x.type === 'event') as unknown as Parameters<typeof getLogsChunked>[0]['events'];

export function Evidence() {
  const { txs } = useApp();

  const onChain = useRead(async () => {
    const fromBlock = BigInt(deployment?.deployedAtBlock ?? 0);
    const out: ChainEvent[] = [];

    const tokenAddrs = TOKENS.map((s) => ({ sym: s, addr: tokenAddress(s) })).filter((x): x is { sym: (typeof TOKENS)[number]; addr: Address } => !!x.addr);

    await Promise.all([
      ...tokenAddrs.map(async ({ sym, addr }) => {
        const logs = await getLogsChunked({ address: addr, events: TOKEN_EVENTS, fromBlock });
        for (const l of logs) {
          if (!l.transactionHash) continue;
          try {
            const dec = decodeEventLog({ abi: RestrictedTokenAbi as unknown as Abi, data: l.data, topics: l.topics });
            const a = (dec.args ?? {}) as Record<string, unknown>;
            let detail = '';
            if (dec.eventName === 'Transfer') {
              const from = a.from as Address;
              const to = a.to as Address;
              const val = a.value as bigint;
              detail =
                from === ZERO
                  ? `Emissão de ${fmtAmount(val, 2)} ${sym} para ${labelOf(to)}`
                  : to === ZERO
                    ? `Resgate de ${fmtAmount(val, 2)} ${sym} de ${labelOf(from)}`
                    : `${labelOf(from)} → ${labelOf(to)}: ${fmtAmount(val, 2)} ${sym}`;
            } else if (dec.eventName === 'Paused') {
              detail = `Operações pausadas por ${labelOf(a.account as Address)}`;
            } else if (dec.eventName === 'Unpaused') {
              detail = `Operações retomadas por ${labelOf(a.account as Address)}`;
            } else if (dec.eventName === 'ConfigScheduled') {
              detail = `Mudança agendada para ${fmtDateTime(Number(a.executableAt as bigint))}`;
            } else if (dec.eventName === 'ConfigApplied') {
              detail = 'Nova configuração aplicada';
            } else if (dec.eventName === 'ConfigCancelled') {
              detail = 'Agendamento cancelado';
            } else {
              continue;
            }
            out.push({
              key: `${l.transactionHash}-${l.logIndex}`,
              block: l.blockNumber ?? 0n,
              txHash: l.transactionHash,
              contract: sym,
              event: dec.eventName,
              detail,
            });
          } catch {
            /* ignore */
          }
        }
      }),
      (async () => {
        if (!registryAddress) return;
        const logs = await getLogsChunked({ address: registryAddress, events: REG_EVENTS, fromBlock });
        for (const l of logs) {
          if (!l.transactionHash) continue;
          try {
            const dec = decodeEventLog({ abi: IdentityRegistryAbi as unknown as Abi, data: l.data, topics: l.topics });
            const a = (dec.args ?? {}) as Record<string, unknown>;
            let detail = '';
            if (dec.eventName === 'InvestorApproved') {
              detail = `${labelOf(a.wallet as Address)} aprovada até ${fmtDateTime(Number(a.validUntil as bigint))}`;
            } else if (dec.eventName === 'InvestorSuspended') {
              detail = `${labelOf(a.wallet as Address)} suspensa`;
            } else {
              continue;
            }
            out.push({
              key: `${l.transactionHash}-${l.logIndex}`,
              block: l.blockNumber ?? 0n,
              txHash: l.transactionHash,
              contract: 'Registro',
              event: dec.eventName,
              detail,
            });
          } catch {
            /* ignore */
          }
        }
      })(),
    ]);

    out.sort((a, b) => Number(b.block - a.block));
    return out.slice(0, 40);
  }, []);

  const staticRows = evidenciasMd ? parseEvidenceTable(evidenciasMd) : [];
  const totalPassed = testSummary?.suites.reduce((acc, s) => acc + s.passed, 0) ?? 0;
  const totalFailed = testSummary?.suites.reduce((acc, s) => acc + s.failed, 0) ?? 0;

  return (
    <div className="page">
      <header className="page-head">
        <h1>Evidências</h1>
        <p className="lede">
          Transações aprovadas e recusadas nesta sessão, eventos registrados on-chain e resumo dos testes automatizados
          dos contratos.
        </p>
      </header>

      <section className="section">
        <div className="section-head">
          <h2>Transações desta sessão (aprovadas e bloqueadas)</h2>
          <span className="small muted">{txs.length} registro(s)</span>
        </div>
        <div className="ledger">
          {txs.length === 0 ? (
            <p className="empty">
              Nenhuma transação enviada nesta sessão ainda. Vá na Carteira, faça um envio válido ou clique em Enviar
              mesmo assim numa operação bloqueada para gravar a falha na rede.
            </p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Hora</th>
                  <th>Persona</th>
                  <th>Operação</th>
                  <th>Resultado</th>
                  <th>Regra / código</th>
                  <th className="num">Transação</th>
                </tr>
              </thead>
              <tbody>
                {txs.map((t) => (
                  <tr key={`${t.hash}-${t.time}`}>
                    <td className="mono small">{fmtDateTime(t.time)}</td>
                    <td><strong>{t.persona}</strong></td>
                    <td>{t.label}</td>
                    <td>
                      <span className={`badge ${t.status === 'success' ? 'good' : 'bad'}`}>
                        {t.status === 'success' ? 'Aprovada' : 'Bloqueada'}
                      </span>
                    </td>
                    <td className="mono small">{t.reason ? t.reason.code : '—'}</td>
                    <td className="num"><TxLink hash={t.hash} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {staticRows.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2>Evidências publicadas em Base Sepolia (docs/evidencias.md)</h2>
            <span className="small muted">{staticRows.length} caso(s)</span>
          </div>
          <div className="ledger">
            <table>
              <thead>
                <tr>
                  <th>Operação</th>
                  <th>Resultado esperado</th>
                  <th>Regra acionada</th>
                  <th className="num">Explorador</th>
                </tr>
              </thead>
              <tbody>
                {staticRows.map((r, i) => (
                  <tr key={i}>
                    <td><strong>{r.operation}</strong></td>
                    <td>{r.expected}</td>
                    <td className="mono small">{r.rule}</td>
                    <td className="num">{renderMarkdownLink(r.link)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="section">
        <div className="section-head">
          <h2>Resumo dos testes (Foundry)</h2>
          <span className="small muted">
            {testSummary ? `gerado em ${new Date(testSummary.generatedAt).toLocaleDateString('pt-BR')}` : 'rode npm run abi -- --tests'}
          </span>
        </div>
        {testSummary ? (
          <>
            <div className="stat-row compact">
              <div className="stat-card">
                <span className="stat-label">Suítes</span>
                <span className="stat-value mono">{testSummary.suites.length}</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Testes aprovados</span>
                <span className="stat-value mono good-text">{totalPassed}</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">Falhas</span>
                <span className={`stat-value mono ${totalFailed > 0 ? 'bad-text' : ''}`}>{totalFailed}</span>
              </div>
            </div>
            <div className="ledger">
              <table>
                <thead>
                  <tr>
                    <th>Suíte</th>
                    <th>Arquivo</th>
                    <th className="num">Passaram</th>
                    <th className="num">Falharam</th>
                  </tr>
                </thead>
                <tbody>
                  {testSummary.suites.map((s) => (
                    <tr key={s.suite}>
                      <td><strong>{s.suite}</strong></td>
                      <td className="mono small muted">{s.file}</td>
                      <td className="num mono good-text">{s.passed}</td>
                      <td className="num mono">{s.failed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="empty">
            Resumo ainda não gerado. Execute <code className="mono">npm run abi -- --tests</code> em{' '}
            <code className="mono">app/</code> para capturar os resultados do <code className="mono">forge test</code>.
          </p>
        )}
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Eventos recentes on-chain</h2>
          <span className="small muted">{onChain.data ? `${onChain.data.length} evento(s)` : 'carregando…'}</span>
        </div>
        <div className="ledger">
          {!onChain.data || onChain.data.length === 0 ? (
            <p className="empty">Nenhum evento lido da rede ainda.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Bloco</th>
                  <th>Contrato</th>
                  <th>Evento</th>
                  <th>Detalhe</th>
                  <th className="num">Transação</th>
                </tr>
              </thead>
              <tbody>
                {onChain.data.map((ev) => (
                  <tr key={ev.key}>
                    <td className="mono small">#{ev.block.toString()}</td>
                    <td><strong>{ev.contract}</strong></td>
                    <td className="mono small">{ev.event}</td>
                    <td className="small secondary">{ev.detail}</td>
                    <td className="num"><TxLink hash={ev.txHash} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
