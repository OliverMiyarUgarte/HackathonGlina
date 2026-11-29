import { useState } from 'react';
import { keccak256, toBytes, type Abi, type Address } from 'viem';
import { ReserveAttestorAbi, RestrictedTokenAbi } from '../generated/abis';
import { TOKENS, TOKEN_NAME, attestorAddress, labelOf, personas, tokenAddress, type TokenSymbol } from '../lib/config';
import { fmtAmount, fmtBps, fmtDateTime, parseAmount } from '../lib/format';
import { read } from '../lib/chain';
import { contextFor, totalSupply } from '../lib/reads';
import { useApp, useRead } from '../state';
import { TxStatus, useTx } from '../components/Tx';

const MOCK_ATTESTOR_ABI = [
  { type: 'function', name: 'blockAll', inputs: [], outputs: [{ type: 'bool' }], stateMutability: 'view' },
  { type: 'function', name: 'setBlockAll', inputs: [{ name: 'value', type: 'bool' }], outputs: [], stateMutability: 'nonpayable' },
] as const satisfies Abi;

interface AttestationRow {
  index: number;
  reserveAmount: bigint;
  reportHash: `0x${string}`;
  attestedAt: number;
  validUntil: number;
  attestor: Address;
}

const MAX_U256 = (1n << 256n) - 1n;

export function Reserves() {
  const { persona, setPersona, now } = useApp();
  const [symbol, setSymbol] = useState<TokenSymbol>('COTA');
  const [customReserve, setCustomReserve] = useState('');
  const token = tokenAddress(symbol);

  const info = useRead(async () => {
    if (!attestorAddress || !token) return undefined;
    const abi = ReserveAttestorAbi as unknown as Abi;

    let isMock = false;
    try {
      await read<boolean>(attestorAddress, MOCK_ATTESTOR_ABI, 'blockAll');
      isMock = true;
    } catch {
      isMock = false;
    }

    const [supply, halted, minCov, covBps, latest, count] = await Promise.all([
      totalSupply(symbol),
      read<boolean>(attestorAddress, abi, 'mintingHalted', [token]),
      read<bigint>(attestorAddress, abi, 'minCoverageBps'),
      read<bigint>(attestorAddress, abi, 'coverageBps', [token]),
      read<{ reserveAmount: bigint; reportHash: `0x${string}`; attestedAt: bigint; validUntil: bigint; attestor: Address }>(
        attestorAddress,
        abi,
        'latest',
        [token],
      ),
      read<bigint>(attestorAddress, abi, 'attestationCount', [token]),
    ]);

    const history: AttestationRow[] = [];
    const total = Number(count);
    const start = Math.max(0, total - 15);
    for (let i = total - 1; i >= start; i--) {
      const a = await read<{ reserveAmount: bigint; reportHash: `0x${string}`; attestedAt: bigint; validUntil: bigint; attestor: Address }>(
        attestorAddress,
        abi,
        'attestationAt',
        [token, BigInt(i)],
      );
      history.push({
        index: i,
        reserveAmount: a.reserveAmount,
        reportHash: a.reportHash,
        attestedAt: Number(a.attestedAt),
        validUntil: Number(a.validUntil),
        attestor: a.attestor,
      });
    }

    return {
      isMock,
      supply,
      halted,
      minCov,
      covBps,
      latest: {
        reserveAmount: latest.reserveAmount,
        reportHash: latest.reportHash,
        attestedAt: Number(latest.attestedAt),
        validUntil: Number(latest.validUntil),
        attestor: latest.attestor,
      },
      count: total,
      history,
    };
  }, [symbol, token]);

  const ana = personas.find((p) => p.key === 'Ana')?.address;
  const tx = useTx(() => contextFor(symbol, ana ?? persona?.address, 10n * 10n ** 18n, now));

  const d = info.data;
  const hasAttestation = d ? d.latest.attestedAt > 0 : false;
  const expired = d && hasAttestation ? now > d.latest.validUntil : false;

  // Coverage percentage for the visual gauge (clamped 0..140% visually, marker at minCoverage)
  const covPct = (() => {
    if (!d) return 0;
    if (d.isMock) return d.halted ? 78 : 105;
    if (d.covBps === MAX_U256) return 120;
    return Number(d.covBps) / 100;
  })();
  const minPct = d ? Number(d.minCov) / 100 : 100;
  const gaugeWidth = Math.min(100, (covPct / 130) * 100);
  const thresholdLeft = Math.min(100, (minPct / 130) * 100);

  const attestNow = async (ratioNum: bigint, ratioDen: bigint, customLabel: string) => {
    if (!attestorAddress || !token || !d) return;
    if (d.isMock) {
      const shouldHalt = ratioNum < ratioDen;
      await tx.run([
        {
          address: attestorAddress,
          abi: MOCK_ATTESTOR_ABI,
          functionName: 'setBlockAll',
          args: [shouldHalt],
          label: customLabel,
        },
      ]);
      return;
    }

    const parsedCustom = ratioNum === 0n ? parseAmount(customReserve) : null;
    const reserve =
      parsedCustom ?? (d.supply > 0n ? (d.supply * ratioNum) / ratioDen : 10_000n * 10n ** 18n);
    const validUntil = BigInt(now + 3600);
    const report = JSON.stringify({
      token: symbol,
      reserve: reserve.toString(),
      supply: d.supply.toString(),
      at: now,
      custodian: 'Custodiante Fictício Glina',
    });
    const reportHash = keccak256(toBytes(report));

    await tx.run([
      {
        address: attestorAddress,
        abi: ReserveAttestorAbi as unknown as Abi,
        functionName: 'attest',
        args: [token, reserve, reportHash, validUntil],
        label: customLabel,
      },
    ]);
  };

  const testMint = async () => {
    if (!token) return;
    const target = ana ?? persona?.address;
    if (!target) return;
    await tx.run([
      {
        address: token,
        abi: RestrictedTokenAbi as unknown as Abi,
        functionName: 'mint',
        args: [target, 10n * 10n ** 18n],
        label: `Testar emissão de 10 ${symbol} para ${labelOf(target)}`,
      },
    ]);
  };

  const statusTone = !d ? 'muted' : d.halted || (!d.isMock && (!hasAttestation || expired)) ? 'bad' : 'good';
  const statusLabel = !d
    ? 'Carregando…'
    : d.halted
      ? 'Emissão suspensa (cobertura abaixo do mínimo)'
      : !d.isMock && !hasAttestation
        ? 'Emissão bloqueada (sem atestação)'
        : !d.isMock && expired
          ? 'Emissão bloqueada (atestação vencida)'
          : 'Emissão liberada (lastro regular)';

  return (
    <div className="page">
      <header className="page-head">
        <h1>Lastro</h1>
        <p className="lede">
          Prova de reserva on-chain. Se o custodiante atestar cobertura abaixo do mínimo ou a atestação vencer, novas
          emissões travam automaticamente; transferências entre clientes continuam normais.
        </p>
      </header>

      <div className="seg" role="tablist" aria-label="Selecionar ativo">
        {TOKENS.map((s) => (
          <button key={s} role="tab" aria-selected={symbol === s} className={symbol === s ? 'on' : ''} onClick={() => setSymbol(s)}>
            {s}
          </button>
        ))}
      </div>

      {d?.isMock && (
        <div className="callout">
          <p>
            <strong>Modo de desenvolvimento local:</strong> esta rede está usando o atestador simplificado da Tarefa 1 (
            <code className="mono">MockReserveAttestor</code>). Os botões abaixo já alternam a trava de emissão no
            contrato; o histórico completo de atestações com hash de relatório entra com o{' '}
            <code className="mono">DeployReserve.s.sol</code> (Tarefa 3).
          </p>
        </div>
      )}

      <section className="card gauge-card">
        <div className="gauge-top">
          <div>
            <p className="small muted">
              {symbol} · {TOKEN_NAME[symbol]}
            </p>
            <h2 className="gauge-figure mono">
              {!d ? '…' : d.isMock ? (d.halted ? 'Abaixo do mínimo (simulado)' : '≥ 100% (simulado)') : d.covBps === MAX_U256 ? 'Sem emissão' : `${covPct.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`}
            </h2>
          </div>
          <span className={`badge ${statusTone}`}>{statusLabel}</span>
        </div>

        <div className="gauge-track" aria-label="Medidor de cobertura de lastro">
          <div className={`gauge-fill ${statusTone}`} style={{ width: `${gaugeWidth}%` }} />
          <div className="gauge-cut" style={{ left: `${thresholdLeft}%` }} title={`Cobertura mínima ${fmtBps(d?.minCov ?? 10_000n)}`}>
            <span className="mono small">mín. {fmtBps(d?.minCov ?? 10_000n)}</span>
          </div>
        </div>

        <div className="stat-row compact">
          <div className="stat-card">
            <span className="stat-label">Emitido em circulação</span>
            <span className="stat-value mono">{d ? `${fmtAmount(d.supply, 2)} ${symbol}` : '…'}</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Reserva atestada</span>
            <span className="stat-value mono">
              {!d ? '…' : d.isMock ? (d.halted ? 'Abaixo do mínimo' : 'Regular (mock)') : hasAttestation ? `${fmtAmount(d.latest.reserveAmount, 2)} ${symbol}` : 'Nenhuma'}
            </span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Validade da última atestação</span>
            <span className="stat-value mono small-val">
              {!d ? '…' : d.isMock ? 'Simulada' : hasAttestation ? fmtDateTime(d.latest.validUntil) : '—'}
            </span>
          </div>
        </div>

        <div className="divider" />

        <div className="row wrap">
          <button
            className="btn"
            disabled={tx.busy || !d}
            onClick={() => attestNow(105n, 100n, d?.isMock ? `Retomar lastro de ${symbol}` : `Atestar lastro regular (105%) de ${symbol}`)}
          >
            Atestar agora
          </button>
          <button
            className="btn ghost danger"
            disabled={tx.busy || !d}
            onClick={() => attestNow(80n, 100n, `Simular queda na custódia de ${symbol} (80%)`)}
          >
            Simular queda na custódia
          </button>
          <button className="btn ghost" disabled={tx.busy || !d} onClick={testMint}>
            Testar emissão de 10 {symbol} (Ana)
          </button>
          {persona?.key !== 'Gestora' && (
            <button className="btn link" onClick={() => setPersona('Gestora')}>
              Entrar como Gestora
            </button>
          )}
        </div>

        {!d?.isMock && d && (
          <div className="inline-form">
            <input
              inputMode="decimal"
              placeholder={`Reserva customizada em ${symbol}`}
              value={customReserve}
              onChange={(e) => setCustomReserve(e.target.value)}
            />
            <button
              className="btn sm ghost"
              disabled={tx.busy || parseAmount(customReserve) === null}
              onClick={() => attestNow(0n, 1n, `Atestar ${customReserve} ${symbol}`)}
            >
              Atestar valor
            </button>
          </div>
        )}

        <TxStatus tx={tx} />
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Histórico de atestações ({symbol})</h2>
          <span className="small muted">{d ? `${d.count} registro(s) on-chain` : ''}</span>
        </div>
        <div className="ledger">
          {!d || d.history.length === 0 ? (
            <p className="empty">
              {d?.isMock
                ? 'Sem histórico on-chain enquanto o atestador local (mock) estiver ativo.'
                : 'Nenhuma atestação publicada ainda para este ativo. Clique em Atestar agora para registrar a primeira.'}
            </p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Data</th>
                  <th>Validade</th>
                  <th className="num">Reserva</th>
                  <th>Hash do relatório</th>
                  <th>Atestador</th>
                </tr>
              </thead>
              <tbody>
                {d.history.map((a) => (
                  <tr key={a.index}>
                    <td className="mono">{a.index + 1}</td>
                    <td className="mono small">{fmtDateTime(a.attestedAt)}</td>
                    <td className="mono small">{fmtDateTime(a.validUntil)}</td>
                    <td className="num mono">
                      {fmtAmount(a.reserveAmount, 2)} {symbol}
                    </td>
                    <td className="mono small" title={a.reportHash}>
                      {a.reportHash.slice(0, 12)}…{a.reportHash.slice(-6)}
                    </td>
                    <td>{labelOf(a.attestor)}</td>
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
