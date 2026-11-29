import { useEffect, useState } from 'react';
import { isAddress, type Abi, type Address } from 'viem';
import { FxOracleAbi, IdentityRegistryAbi, RestrictedTokenAbi, SecondaryMarketAbi } from '../generated/abis';
import {
  TOKENS,
  labelOf,
  marketAddress,
  oracleAddress,
  personas,
  registryAddress,
  tokenAddress,
  type TokenSymbol,
} from '../lib/config';
import { read } from '../lib/chain';
import { codeToBytes2, countryName, fmtAmount, fmtBps, fmtCountdown, fmtDate, fmtDateTime, fmtPrice, parseAmount } from '../lib/format';
import { investorOf, isPaused, pendingTokenConfig, tokenConfig, type InvestorInfo } from '../lib/reads';
import { useApp, useRead } from '../state';
import { AddressPicker } from '../components/AddressPicker';
import { TxStatus, useTx } from '../components/Tx';

const REG_ABI = IdentityRegistryAbi as unknown as Abi;
const TOK_ABI = RestrictedTokenAbi as unknown as Abi;
const MKT_ABI = SecondaryMarketAbi as unknown as Abi;
const ORC_ABI = FxOracleAbi as unknown as Abi;

const COMMON_COUNTRIES = ['BR', 'PT', 'ES', 'GB', 'US'];

interface MarketCfg {
  feeBps: number;
  maxDiscountBps: number;
  maxPremiumBps: number;
  treasury: Address;
}

export function Manager() {
  const { persona, setPersona, now } = useApp();
  const [tab, setTab] = useState<'wallets' | 'token' | 'market'>('wallets');

  // --- Wallets form
  const [walletAddr, setWalletAddr] = useState<string>(personas.find((p) => p.key === 'Carla')?.address ?? '');
  const [jur, setJur] = useState('BR');
  const [validDays, setValidDays] = useState('365');

  // --- Token rules form
  const [symbol, setSymbol] = useState<TokenSymbol>('COTA');
  const [lockupDays, setLockupDays] = useState('30');
  const [maxBalText, setMaxBalText] = useState('10000');
  const [jurs, setJurs] = useState<string[]>(['BR', 'PT', 'ES', 'GB']);
  const [extraJur, setExtraJur] = useState('');

  // --- Mint form
  const [mintTo, setMintTo] = useState<string>(personas.find((p) => p.key === 'Ana')?.address ?? '');
  const [mintAmount, setMintAmount] = useState('100');

  // --- Market config & oracle form
  const [feeBps, setFeeBps] = useState('25');
  const [maxDiscBps, setMaxDiscBps] = useState('300');
  const [maxPremBps, setMaxPremBps] = useState('100');
  const [treasury, setTreasury] = useState<string>(personas.find((p) => p.key === 'Tesouraria')?.address ?? '');
  const [quotePair, setQuotePair] = useState<'tEUR/tUSD' | 'tGBP/tUSD' | 'tEUR/tGBP'>('tEUR/tUSD');
  const [quoteText, setQuoteText] = useState('1,0800');

  const tx = useTx(() => ({ now, symbol }));

  // Read all personas' on-chain registry state
  const roster = useRead(async () => {
    if (!registryAddress) return [];
    return Promise.all(
      personas
        .filter((p) => p.key !== 'Gestora')
        .map(async (p) => ({ persona: p, info: await investorOf(p.address) })),
    );
  }, []);

  // Read active token config, pending config, paused state
  const tokenState = useRead(async () => {
    if (!tokenAddress(symbol)) return undefined;
    const [cfg, pending, paused] = await Promise.all([
      tokenConfig(symbol),
      pendingTokenConfig(symbol),
      isPaused(symbol),
    ]);
    return { cfg, pending, paused };
  }, [symbol]);

  // Sync token form defaults when switching token
  useEffect(() => {
    const c = tokenState.data?.cfg;
    if (!c) return;
    setLockupDays(String(Math.round(c.lockupPeriod / 86400)));
    setMaxBalText(fmtAmount(c.maxBalancePerHolder, 0).replace(/\./g, ''));
    setJurs(c.allowedJurisdictions);
  }, [symbol, tokenState.data?.cfg.lockupPeriod, tokenState.data?.cfg.maxBalancePerHolder]);

  // Read market config & oracle quotes
  const marketState = useRead(async () => {
    const out: {
      cfg?: MarketCfg;
      pending?: { cfg: MarketCfg; executableAt: number; exists: boolean };
      quotes: { pair: string; price: bigint; updatedAt: number }[];
    } = { quotes: [] };

    if (marketAddress) {
      const [cfg, [pCfg, execAt, exists]] = await Promise.all([
        read<MarketCfg>(marketAddress, MKT_ABI, 'config'),
        read<readonly [MarketCfg, bigint, boolean]>(marketAddress, MKT_ABI, 'pendingConfig'),
      ]);
      out.cfg = {
        feeBps: Number(cfg.feeBps),
        maxDiscountBps: Number(cfg.maxDiscountBps),
        maxPremiumBps: Number(cfg.maxPremiumBps),
        treasury: cfg.treasury,
      };
      out.pending = {
        cfg: {
          feeBps: Number(pCfg.feeBps),
          maxDiscountBps: Number(pCfg.maxDiscountBps),
          maxPremiumBps: Number(pCfg.maxPremiumBps),
          treasury: pCfg.treasury,
        },
        executableAt: Number(execAt),
        exists,
      };
    }

    if (oracleAddress) {
      const orc = oracleAddress;
      const pairs: [TokenSymbol, TokenSymbol][] = [
        ['tEUR', 'tUSD'],
        ['tGBP', 'tUSD'],
        ['tEUR', 'tGBP'],
      ];
      out.quotes = await Promise.all(
        pairs.map(async ([b, q]) => {
          const [price, updatedAt] = await read<readonly [bigint, bigint]>(orc, ORC_ABI, 'peekQuote', [
            tokenAddress(b)!,
            tokenAddress(q)!,
          ]);
          return { pair: `${b}/${q}`, price, updatedAt: Number(updatedAt) };
        }),
      );
    }

    return out;
  }, []);

  useEffect(() => {
    const c = marketState.data?.cfg;
    if (!c) return;
    setFeeBps(String(c.feeBps));
    setMaxDiscBps(String(c.maxDiscountBps));
    setMaxPremBps(String(c.maxPremiumBps));
    setTreasury(c.treasury);
  }, [marketState.data?.cfg?.feeBps, marketState.data?.cfg?.maxDiscountBps, marketState.data?.cfg?.maxPremiumBps]);

  // --- Actions: IdentityRegistry
  const approveWallet = async (addr: Address, country: string, days: number) => {
    if (!registryAddress) return;
    const validUntil = BigInt(now + days * 86400);
    await tx.run([
      {
        address: registryAddress,
        abi: REG_ABI,
        functionName: 'approveInvestor',
        args: [addr, codeToBytes2(country), validUntil],
        label: `Aprovar/renovar ${labelOf(addr)} (${country}, +${days} dias)`,
      },
    ]);
  };

  const suspendWallet = async (addr: Address) => {
    if (!registryAddress) return;
    await tx.run([
      {
        address: registryAddress,
        abi: REG_ABI,
        functionName: 'suspendInvestor',
        args: [addr],
        label: `Suspender ${labelOf(addr)}`,
      },
    ]);
  };

  // --- Actions: RestrictedToken
  const toggleJur = (code: string) =>
    setJurs((prev) => (prev.includes(code) ? prev.filter((x) => x !== code) : [...prev, code]));

  const addExtraJur = () => {
    const c = extraJur.trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(c) && !jurs.includes(c)) setJurs((prev) => [...prev, c]);
    setExtraJur('');
  };

  const scheduleTokenRules = async () => {
    const addr = tokenAddress(symbol);
    const current = tokenState.data?.cfg;
    const maxBal = parseAmount(maxBalText);
    if (!addr || !current || maxBal === null) return;
    const lockupSec = BigInt(Math.max(0, Math.round((Number(lockupDays) || 0) * 86400)));
    await tx.run([
      {
        address: addr,
        abi: TOK_ABI,
        functionName: 'scheduleConfig',
        args: [
          {
            lockupPeriod: lockupSec,
            maxBalancePerHolder: maxBal,
            reserveAttestor: current.reserveAttestor,
            allowedJurisdictions: jurs.map(codeToBytes2),
          },
        ],
        label: `Agendar novas regras de ${symbol}`,
      },
    ]);
  };

  const applyTokenRules = async () => {
    const addr = tokenAddress(symbol);
    if (!addr) return;
    await tx.run([
      {
        address: addr,
        abi: TOK_ABI,
        functionName: 'applyConfig',
        args: [],
        label: `Aplicar regras agendadas de ${symbol}`,
      },
    ]);
  };

  const cancelTokenRules = async () => {
    const addr = tokenAddress(symbol);
    if (!addr) return;
    await tx.run([
      {
        address: addr,
        abi: TOK_ABI,
        functionName: 'cancelConfig',
        args: [],
        label: `Cancelar agendamento de ${symbol}`,
      },
    ]);
  };

  const togglePause = async () => {
    const addr = tokenAddress(symbol);
    const paused = tokenState.data?.paused;
    if (!addr || paused === undefined) return;
    await tx.run([
      {
        address: addr,
        abi: TOK_ABI,
        functionName: paused ? 'unpause' : 'pause',
        args: [],
        label: paused ? `Retomar operações de ${symbol}` : `Pausar operações de ${symbol}`,
      },
    ]);
  };

  const doMint = async () => {
    const addr = tokenAddress(symbol);
    const amt = parseAmount(mintAmount);
    if (!addr || !isAddress(mintTo) || !amt || amt <= 0n) return;
    await tx.run([
      {
        address: addr,
        abi: TOK_ABI,
        functionName: 'mint',
        args: [mintTo, amt],
        label: `Emitir ${fmtAmount(amt)} ${symbol} para ${labelOf(mintTo)}`,
      },
    ]);
  };

  // --- Actions: Market & Oracle
  const scheduleMarketRules = async () => {
    if (!marketAddress || !isAddress(treasury)) return;
    await tx.run([
      {
        address: marketAddress,
        abi: MKT_ABI,
        functionName: 'scheduleConfig',
        args: [
          {
            feeBps: Number(feeBps) || 0,
            maxDiscountBps: Number(maxDiscBps) || 0,
            maxPremiumBps: Number(maxPremBps) || 0,
            treasury,
          },
        ],
        label: 'Agendar novas regras do mercado secundário',
      },
    ]);
  };

  const updateQuote = async () => {
    if (!oracleAddress) return;
    const [b, q] = quotePair.split('/') as [TokenSymbol, TokenSymbol];
    const price = parseAmount(quoteText);
    const bAddr = tokenAddress(b);
    const qAddr = tokenAddress(q);
    if (!price || price <= 0n || !bAddr || !qAddr) return;
    await tx.run([
      {
        address: oracleAddress,
        abi: ORC_ABI,
        functionName: 'setQuote',
        args: [bAddr, qAddr, price],
        label: `Publicar cotação ${quotePair} = ${fmtPrice(price)}`,
      },
    ]);
  };

  const statusTag = (inv: InvestorInfo) => {
    if (inv.status === 0) return <span className="badge bad">sem cadastro</span>;
    if (inv.status === 2) return <span className="badge bad">suspensa</span>;
    if (now > inv.validUntil) return <span className="badge bad">vencida</span>;
    return <span className="badge good">aprovada</span>;
  };

  const pendingTok = tokenState.data?.pending;
  const tokWait = pendingTok?.exists ? pendingTok.executableAt - now : 0;
  const pendingMkt = marketState.data?.pending;
  const mktWait = pendingMkt?.exists ? pendingMkt.executableAt - now : 0;

  return (
    <div className="page">
      <header className="page-head">
        <h1>Gestora</h1>
        <p className="lede">
          Painel sem código para aprovar ou suspender carteiras, pausar ativos em emergência, atualizar cotações e
          agendar mudanças de regra com atraso obrigatório de 120 s.
        </p>
      </header>

      {persona?.key !== 'Gestora' && (
        <div className="callout row-between">
          <p>
            Você está operando como <strong>{persona?.name}</strong>. Ações administrativas exigem os papéis da{' '}
            <strong>Gestora</strong> (tentar sem papel mostra o bloqueio de permissão do contrato).
          </p>
          <button className="btn sm" onClick={() => setPersona('Gestora')}>
            Entrar como Gestora
          </button>
        </div>
      )}

      <div className="seg" role="tablist" aria-label="Áreas da gestora">
        <button role="tab" aria-selected={tab === 'wallets'} className={tab === 'wallets' ? 'on' : ''} onClick={() => setTab('wallets')}>
          Carteiras (KYC)
        </button>
        <button role="tab" aria-selected={tab === 'token'} className={tab === 'token' ? 'on' : ''} onClick={() => setTab('token')}>
          Regras dos ativos
        </button>
        <button role="tab" aria-selected={tab === 'market'} className={tab === 'market' ? 'on' : ''} onClick={() => setTab('market')}>
          Mercado e cotação
        </button>
      </div>

      <TxStatus tx={tx} />

      {tab === 'wallets' && (
        <>
          <section className="section">
            <h2>Registro de identidade (sem dado pessoal on-chain)</h2>
            <div className="ledger">
              <table>
                <thead>
                  <tr>
                    <th>Persona (rótulo local)</th>
                    <th>Situação</th>
                    <th>Jurisdição</th>
                    <th>Validade</th>
                    <th className="num">Ações rápidas</th>
                  </tr>
                </thead>
                <tbody>
                  {roster.data?.map(({ persona: p, info }) => (
                    <tr key={p.key}>
                      <td>
                        <strong>{p.name}</strong>
                        <span className="block mono small muted">{p.address.slice(0, 8)}…{p.address.slice(-4)}</span>
                      </td>
                      <td>{statusTag(info)}</td>
                      <td className="mono">{info.status === 0 ? '—' : info.jurisdiction}</td>
                      <td className="mono small">{info.status === 0 ? '—' : fmtDate(info.validUntil)}</td>
                      <td className="num">
                        <div className="row end">
                          <button
                            className="btn sm ghost"
                            disabled={tx.busy}
                            onClick={() => approveWallet(p.address, info.jurisdiction || 'BR', 365)}
                          >
                            {info.status === 1 ? 'Renovar (+1 ano)' : 'Aprovar (BR)'}
                          </button>
                          {info.status === 1 && (
                            <button
                              className="btn sm ghost danger"
                              disabled={tx.busy}
                              onClick={() => suspendWallet(p.address)}
                            >
                              Suspender
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card">
            <h2>Aprovar, renovar ou alterar jurisdição de qualquer carteira</h2>
            <AddressPicker value={walletAddr} onChange={setWalletAddr} label="Carteira" />
            <div className="grid-2">
              <div className="field">
                <label htmlFor="m-jur">Jurisdição (ISO-3166 alfa-2)</label>
                <input
                  id="m-jur"
                  maxLength={2}
                  value={jur}
                  onChange={(e) => setJur(e.target.value.toUpperCase())}
                  placeholder="BR"
                />
              </div>
              <div className="field">
                <label htmlFor="m-days">Validade (dias a partir de agora)</label>
                <input
                  id="m-days"
                  inputMode="numeric"
                  value={validDays}
                  onChange={(e) => setValidDays(e.target.value)}
                />
              </div>
            </div>
            <div className="row">
              <button
                className="btn"
                disabled={tx.busy || !isAddress(walletAddr) || !/^[A-Z]{2}$/.test(jur)}
                onClick={() => approveWallet(walletAddr as Address, jur, Math.max(1, Number(validDays) || 365))}
              >
                Aprovar / renovar
              </button>
              <button
                className="btn ghost danger"
                disabled={tx.busy || !isAddress(walletAddr)}
                onClick={() => suspendWallet(walletAddr as Address)}
              >
                Suspender carteira
              </button>
            </div>
          </section>
        </>
      )}

      {tab === 'token' && (
        <>
          <div className="seg">
            {TOKENS.map((s) => (
              <button key={s} className={symbol === s ? 'on' : ''} onClick={() => setSymbol(s)}>
                {s}
              </button>
            ))}
          </div>

          {tokenState.data && (
            <section className="card">
              <div className="row-between">
                <div>
                  <h2>Estado atual de {symbol}</h2>
                  <p className="small muted">
                    Carência: <strong className="mono">{Math.round(tokenState.data.cfg.lockupPeriod / 86400)} dias</strong> · Limite:{' '}
                    <strong className="mono">{fmtAmount(tokenState.data.cfg.maxBalancePerHolder, 0)} {symbol}</strong> · Jurisdições:{' '}
                    <strong className="mono">{tokenState.data.cfg.allowedJurisdictions.join(', ')}</strong>
                  </p>
                </div>
                <div className="row">
                  <span className={`badge ${tokenState.data.paused ? 'bad' : 'good'}`}>
                    {tokenState.data.paused ? 'Pausado' : 'Em operação'}
                  </span>
                  <button
                    className={`btn sm ${tokenState.data.paused ? '' : 'ghost danger'}`}
                    disabled={tx.busy}
                    onClick={togglePause}
                  >
                    {tokenState.data.paused ? `Retomar ${symbol}` : `Pausar ${symbol}`}
                  </button>
                </div>
              </div>
            </section>
          )}

          {pendingTok?.exists && (
            <section className="card pending-card">
              <div className="row-between">
                <div>
                  <span className="badge warn">Mudança agendada · {symbol}</span>
                  <h3>
                    {tokWait > 0
                      ? `Disponível para aplicar em ${fmtCountdown(tokWait)}`
                      : 'Espera concluída — pronta para aplicar'}
                  </h3>
                  <p className="small secondary">
                    Nova carência: <strong className="mono">{Math.round(pendingTok.cfg.lockupPeriod / 86400)} dias</strong> · Novo limite:{' '}
                    <strong className="mono">{fmtAmount(pendingTok.cfg.maxBalancePerHolder, 0)} {symbol}</strong> · Jurisdições:{' '}
                    <strong className="mono">{pendingTok.cfg.allowedJurisdictions.join(', ')}</strong>
                  </p>
                  <p className="small muted">Executável a partir de {fmtDateTime(pendingTok.executableAt)}</p>
                </div>
                <div className="row">
                  <button className="btn" disabled={tx.busy} onClick={applyTokenRules}>
                    Aplicar mudança
                  </button>
                  <button className="btn ghost danger" disabled={tx.busy} onClick={cancelTokenRules}>
                    Cancelar
                  </button>
                </div>
              </div>
            </section>
          )}

          <section className="card">
            <h2>Agendar mudança de regras ({symbol})</h2>
            <p className="small muted">
              Limites rígidos no contrato: carência até 365 dias, limite positivo e de 1 a 32 jurisdições. Entra em
              vigor somente após a espera de 120 s e chamada de aplicar.
            </p>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="t-lock">Carência (dias, 0 a 365)</label>
                <input id="t-lock" inputMode="numeric" value={lockupDays} onChange={(e) => setLockupDays(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="t-max">Limite por pessoa ({symbol})</label>
                <input id="t-max" inputMode="decimal" value={maxBalText} onChange={(e) => setMaxBalText(e.target.value)} />
              </div>
            </div>
            <div className="field">
              <label>Jurisdições permitidas</label>
              <div className="picker">
                {Array.from(new Set([...COMMON_COUNTRIES, ...jurs])).map((c) => (
                  <button
                    type="button"
                    key={c}
                    className={`pick ${jurs.includes(c) ? 'on' : ''}`}
                    onClick={() => toggleJur(c)}
                  >
                    {countryName(c)}
                  </button>
                ))}
              </div>
              <div className="inline-form">
                <input
                  maxLength={2}
                  placeholder="Outro país (ex.: UY)"
                  value={extraJur}
                  onChange={(e) => setExtraJur(e.target.value.toUpperCase())}
                />
                <button type="button" className="btn sm ghost" onClick={addExtraJur}>
                  Adicionar
                </button>
              </div>
            </div>
            <div className="row">
              <button className="btn" disabled={tx.busy || jurs.length === 0} onClick={scheduleTokenRules}>
                Agendar mudança (espera 120 s)
              </button>
            </div>
          </section>

          <section className="card">
            <h2>Emissão primária ({symbol})</h2>
            <p className="small muted">
              Emite novos tokens para uma carteira aprovada, inicia a carência e verifica o lastro no atestador.
            </p>
            <AddressPicker value={mintTo} onChange={setMintTo} label="Destinatário" />
            <div className="inline-form">
              <input
                inputMode="decimal"
                placeholder={`Quantidade de ${symbol}`}
                value={mintAmount}
                onChange={(e) => setMintAmount(e.target.value)}
              />
              <button className="btn" disabled={tx.busy || !isAddress(mintTo)} onClick={doMint}>
                Emitir {symbol}
              </button>
            </div>
          </section>
        </>
      )}

      {tab === 'market' && (
        <>
          {!marketAddress && !oracleAddress ? (
            <div className="callout">
              <p>
                <strong>Mercado e oráculo ainda não publicados nesta rede:</strong> rode{' '}
                <code className="mono">DeployMarket.s.sol</code> (Tarefa 2) para gerenciar taxa, banda de preço e
                cotação de tela por aqui.
              </p>
            </div>
          ) : (
            <>
              {oracleAddress && (
                <section className="card">
                  <h2>Cotação de tela (FxOracle)</h2>
                  {marketState.data && marketState.data.quotes.length > 0 && (
                    <div className="stat-row compact">
                      {marketState.data.quotes.map((q) => (
                        <div className="stat-card" key={q.pair}>
                          <span className="stat-label">{q.pair}</span>
                          <span className="stat-value mono">{q.price > 0n ? fmtPrice(q.price) : '—'}</span>
                          <span className="small muted">{q.updatedAt > 0 ? fmtDateTime(q.updatedAt) : 'sem cotação'}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="grid-2">
                    <div className="field">
                      <label htmlFor="o-pair">Par</label>
                      <select
                        id="o-pair"
                        value={quotePair}
                        onChange={(e) => setQuotePair(e.target.value as 'tEUR/tUSD' | 'tGBP/tUSD' | 'tEUR/tGBP')}
                      >
                        <option value="tEUR/tUSD">tEUR / tUSD</option>
                        <option value="tGBP/tUSD">tGBP / tUSD</option>
                        <option value="tEUR/tGBP">tEUR / tGBP</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="o-price">Nova cotação de tela</label>
                      <input id="o-price" inputMode="decimal" value={quoteText} onChange={(e) => setQuoteText(e.target.value)} />
                    </div>
                  </div>
                  <div className="row">
                    <button className="btn" disabled={tx.busy} onClick={updateQuote}>
                      Publicar cotação
                    </button>
                  </div>
                </section>
              )}

              {marketAddress && (
                <>
                  {pendingMkt?.exists && (
                    <section className="card pending-card">
                      <div className="row-between">
                        <div>
                          <span className="badge warn">Mudança agendada · Mercado</span>
                          <h3>
                            {mktWait > 0 ? `Disponível em ${fmtCountdown(mktWait)}` : 'Pronta para aplicar'}
                          </h3>
                          <p className="small secondary">
                            Taxa: <strong className="mono">{fmtBps(pendingMkt.cfg.feeBps)}</strong> · Banda:{' '}
                            <strong className="mono">
                              −{fmtBps(pendingMkt.cfg.maxDiscountBps)} / +{fmtBps(pendingMkt.cfg.maxPremiumBps)}
                            </strong>
                          </p>
                        </div>
                        <div className="row">
                          <button
                            className="btn"
                            disabled={tx.busy}
                            onClick={() =>
                              tx.run([
                                {
                                  address: marketAddress!,
                                  abi: MKT_ABI,
                                  functionName: 'applyConfig',
                                  args: [],
                                  label: 'Aplicar regras do mercado',
                                },
                              ])
                            }
                          >
                            Aplicar
                          </button>
                          <button
                            className="btn ghost danger"
                            disabled={tx.busy}
                            onClick={() =>
                              tx.run([
                                {
                                  address: marketAddress!,
                                  abi: MKT_ABI,
                                  functionName: 'cancelConfig',
                                  args: [],
                                  label: 'Cancelar agendamento do mercado',
                                },
                              ])
                            }
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    </section>
                  )}

                  <section className="card">
                    <h2>Regras do mercado secundário</h2>
                    <p className="small muted">Limites rígidos no contrato: taxa até 1% (100 bps), banda até 10% (1.000 bps).</p>
                    <div className="grid-3">
                      <div className="field">
                        <label htmlFor="mc-fee">Taxa (bps, ex.: 25 = 0,25%)</label>
                        <input id="mc-fee" inputMode="numeric" value={feeBps} onChange={(e) => setFeeBps(e.target.value)} />
                      </div>
                      <div className="field">
                        <label htmlFor="mc-disc">Desconto máximo (bps)</label>
                        <input id="mc-disc" inputMode="numeric" value={maxDiscBps} onChange={(e) => setMaxDiscBps(e.target.value)} />
                      </div>
                      <div className="field">
                        <label htmlFor="mc-prem">Prêmio máximo (bps)</label>
                        <input id="mc-prem" inputMode="numeric" value={maxPremBps} onChange={(e) => setMaxPremBps(e.target.value)} />
                      </div>
                    </div>
                    <AddressPicker value={treasury} onChange={setTreasury} label="Tesouraria (recebe taxas)" />
                    <div className="row">
                      <button className="btn" disabled={tx.busy} onClick={scheduleMarketRules}>
                        Agendar mudança (espera 120 s)
                      </button>
                    </div>
                  </section>
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
