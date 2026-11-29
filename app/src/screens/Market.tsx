import { useEffect, useState } from 'react';
import type { Abi, Address } from 'viem';
import { decodeEventLog } from 'viem';
import { FxOracleAbi, RestrictedTokenAbi, SecondaryMarketAbi } from '../generated/abis';
import {
  CURRENCIES,
  TOKENS,
  deployment,
  labelOf,
  marketAddress,
  oracleAddress,
  tokenAddress,
  type TokenSymbol,
} from '../lib/config';
import { getLogsChunked, read } from '../lib/chain';
import { fmtAmount, fmtBps, fmtDateTime, fmtPrice, parseAmount } from '../lib/format';
import { DESIGN_EXAMPLE, WAD, compareTrade, describeTrade } from '../lib/marketMath';
import { explainUnknown, offerStatusPt, proposalStatusPt, type Explanation } from '../lib/reasons';
import { useApp, useRead } from '../state';
import { ReasonList } from '../components/ReasonList';
import { TxLink, TxStatus, useTx } from '../components/Tx';

const MARKET_ABI = SecondaryMarketAbi as unknown as Abi;
const TOKEN_ABI = RestrictedTokenAbi as unknown as Abi;
const ORACLE_ABI = FxOracleAbi as unknown as Abi;

const MARKET_EVENTS = SecondaryMarketAbi.filter((x) => x.type === 'event') as unknown as Parameters<typeof getLogsChunked>[0]['events'];

function symbolOf(addr: Address): TokenSymbol {
  const found = TOKENS.find((s) => tokenAddress(s)?.toLowerCase() === addr.toLowerCase());
  return found ?? 'tEUR';
}

interface ProposalItem {
  id: bigint;
  offerId: bigint;
  buyer: Address;
  price: bigint;
  createdAt: number;
  expiresAt: number;
  status: number;
}

interface OfferItem {
  id: bigint;
  seller: Address;
  sellToken: Address;
  payToken: Address;
  amount: bigint;
  createdAt: number;
  expiresAt: number;
  status: number;
  acceptedProposalId: bigint;
  proposals: ProposalItem[];
}

interface HistoryItem {
  key: string;
  blockNumber: bigint;
  txHash: `0x${string}`;
  kind: string;
  summary: string;
}

interface PreviewData {
  gross: bigint;
  fee: bigint;
  sellerNet: bigint;
  bandMin: bigint;
  bandMax: bigint;
  screenPrice: bigint;
}

/** The allowed price band as a ruler: floor, screen rate, ceiling and the proposed price. */
function BandRuler({ min, max, screen, price }: { min: bigint; max: bigint; screen: bigint; price: bigint | null }) {
  const lo = Number(min) / 1e18;
  const hi = Number(max) / 1e18;
  const pad = (hi - lo) * 0.35;
  const from = lo - pad;
  const to = hi + pad;
  const pos = (v: number) => `${Math.min(100, Math.max(0, ((v - from) / (to - from)) * 100))}%`;
  const p = price && price > 0n ? Number(price) / 1e18 : null;
  const inside = p !== null && p >= lo && p <= hi;
  return (
    <div className="ruler" aria-label="Banda de preço permitida">
      <div className="ruler-track">
        <div className="ruler-band" style={{ left: pos(lo), right: `calc(100% - ${pos(hi)})` }} />
        <div className="ruler-tick screen" style={{ left: pos(Number(screen) / 1e18) }}>
          <span className="ruler-above mono">tela {fmtPrice(screen)}</span>
        </div>
        {p !== null && <div className={`ruler-tick price ${inside ? 'in' : 'out'}`} style={{ left: pos(p) }} />}
      </div>
      <div className="ruler-labels mono">
        <span style={{ left: pos(lo) }}>piso {fmtPrice(min)}</span>
        <span style={{ left: pos(hi) }}>teto {fmtPrice(max)}</span>
      </div>
      {p !== null && (
        <p className={`small ${inside ? 'good-text' : 'bad-text'}`}>
          {inside ? `Proposta de ${fmtPrice(price!)} dentro da banda` : `Proposta de ${fmtPrice(price!)} fora da banda: o contrato recusa no aceite`}
        </p>
      )}
    </div>
  );
}

export function Market() {
  const { persona, now } = useApp();
  const me = persona?.address;

  // Create offer form
  const [sellSym, setSellSym] = useState<TokenSymbol>('tEUR');
  const [paySym, setPaySym] = useState<TokenSymbol>('tUSD');
  const [amountText, setAmountText] = useState('30');
  const [offerHours, setOfferHours] = useState('24');

  // Proposal form (per selected offer)
  const [selectedOfferId, setSelectedOfferId] = useState<bigint | null>(null);
  const [priceText, setPriceText] = useState('1,0700');
  const [propHours, setPropHours] = useState('12');
  const [preview, setPreview] = useState<{ data?: PreviewData; error?: Explanation } | null>(null);

  // Offline calculator fallback while Task 2 is not deployed
  const [calcAmount, setCalcAmount] = useState('30');
  const [calcPrice, setCalcPrice] = useState('1,0700');
  const [calcDays, setCalcDays] = useState('90');

  const marketState = useRead(async () => {
    if (!marketAddress) return undefined;
    const mkt = marketAddress;
    const orc = oracleAddress;
    const [count, cfg] = await Promise.all([
      read<bigint>(mkt, MARKET_ABI, 'offerCount'),
      read<{ feeBps: number; maxDiscountBps: number; maxPremiumBps: number; treasury: Address }>(mkt, MARKET_ABI, 'config'),
    ]);

    const offers: OfferItem[] = [];
    for (let i = count; i >= 1n; i--) {
      const [o, st, propIds] = await Promise.all([
        read<{
          seller: Address;
          sellToken: Address;
          payToken: Address;
          amount: bigint;
          createdAt: bigint;
          expiresAt: bigint;
          status: number;
          acceptedProposalId: bigint;
        }>(mkt, MARKET_ABI, 'getOffer', [i]),
        read<number>(mkt, MARKET_ABI, 'offerStatus', [i]),
        read<readonly bigint[]>(mkt, MARKET_ABI, 'proposalsOf', [i]),
      ]);

      const proposals = await Promise.all(
        propIds.map(async (pid) => {
          const [p, pst] = await Promise.all([
            read<{ offerId: bigint; buyer: Address; price: bigint; createdAt: bigint; expiresAt: bigint; status: number }>(
              mkt,
              MARKET_ABI,
              'getProposal',
              [pid],
            ),
            read<number>(mkt, MARKET_ABI, 'proposalStatus', [pid]),
          ]);
          return {
            id: pid,
            offerId: p.offerId,
            buyer: p.buyer,
            price: p.price,
            createdAt: Number(p.createdAt),
            expiresAt: Number(p.expiresAt),
            status: Number(pst),
          };
        }),
      );

      offers.push({
        id: i,
        seller: o.seller,
        sellToken: o.sellToken,
        payToken: o.payToken,
        amount: o.amount,
        createdAt: Number(o.createdAt),
        expiresAt: Number(o.expiresAt),
        status: Number(st),
        acceptedProposalId: o.acceptedProposalId,
        proposals,
      });
    }

    // Quotes for main pairs
    const pairs: [TokenSymbol, TokenSymbol][] = [
      ['tEUR', 'tUSD'],
      ['tGBP', 'tUSD'],
      ['tEUR', 'tGBP'],
    ];
    const quotes = orc
      ? await Promise.all(
          pairs.map(async ([b, q]) => {
            const [price, updatedAt] = await read<readonly [bigint, bigint]>(orc, ORACLE_ABI, 'peekQuote', [
              tokenAddress(b)!,
              tokenAddress(q)!,
            ]);
            return { pair: `${b}/${q}`, price, updatedAt: Number(updatedAt) };
          }),
        )
      : [];

    // Full history from market events
    const logs = await getLogsChunked({
      address: marketAddress,
      events: MARKET_EVENTS,
      fromBlock: BigInt(deployment?.deployedAtBlock ?? 0),
    });

    const history: HistoryItem[] = [];
    for (const log of logs) {
      if (!log.transactionHash) continue;
      try {
        const dec = decodeEventLog({ abi: MARKET_ABI, data: log.data, topics: log.topics });
        const a = (dec.args ?? {}) as Record<string, unknown>;
        let kind = dec.eventName ?? 'Evento';
        let summary = '';
        if (dec.eventName === 'OfferCreated') {
          kind = 'Oferta criada';
          summary = `#${a.offerId} · ${labelOf(a.seller as Address)} vende ${fmtAmount(a.amount as bigint)} ${symbolOf(a.sellToken as Address)} por ${symbolOf(a.payToken as Address)}`;
        } else if (dec.eventName === 'ProposalMade') {
          kind = 'Proposta';
          summary = `Proposta #${a.proposalId} na oferta #${a.offerId} · ${labelOf(a.buyer as Address)} oferece ${fmtPrice(a.price as bigint)}`;
        } else if (dec.eventName === 'ProposalWithdrawn') {
          kind = 'Proposta retirada';
          summary = `Proposta #${a.proposalId} retirada da oferta #${a.offerId}`;
        } else if (dec.eventName === 'OfferCancelled') {
          kind = 'Oferta cancelada';
          summary = `Oferta #${a.offerId} cancelada`;
        } else if (dec.eventName === 'TradeSettled') {
          kind = 'Liquidada';
          summary = `Oferta #${a.offerId} · ${labelOf(a.seller as Address)} → ${labelOf(a.buyer as Address)} · bruto ${fmtAmount(a.gross as bigint, 5)}, taxa ${fmtAmount(a.fee as bigint, 5)}, líquido ${fmtAmount(a.sellerNet as bigint, 5)}`;
        } else {
          continue;
        }
        history.push({
          key: `${log.transactionHash}-${log.logIndex}`,
          blockNumber: log.blockNumber ?? 0n,
          txHash: log.transactionHash,
          kind,
          summary,
        });
      } catch {
        /* ignore undecodable */
      }
    }
    history.reverse();

    return {
      offers,
      config: {
        feeBps: BigInt(cfg.feeBps),
        maxDiscountBps: BigInt(cfg.maxDiscountBps),
        maxPremiumBps: BigInt(cfg.maxPremiumBps),
        treasury: cfg.treasury,
      },
      quotes,
      history,
    };
  }, []);

  const selectedOffer = marketState.data?.offers.find((o) => o.id === selectedOfferId) ?? null;
  const parsedPrice = parseAmount(priceText);

  // Live previewTrade call when proposing
  useEffect(() => {
    if (!marketAddress || !selectedOffer || !parsedPrice || parsedPrice <= 0n) {
      setPreview(null);
      return;
    }
    const mkt = marketAddress;
    let alive = true;
    const id = setTimeout(async () => {
      try {
        const [gross, fee, sellerNet, bandMin, bandMax, screenPrice] = await read<
          readonly [bigint, bigint, bigint, bigint, bigint, bigint]
        >(mkt, MARKET_ABI, 'previewTrade', [selectedOffer.id, parsedPrice]);
        if (alive) setPreview({ data: { gross, fee, sellerNet, bandMin, bandMax, screenPrice } });
      } catch (err) {
        if (alive) setPreview({ error: explainUnknown(err, { now }) });
      }
    }, 200);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [selectedOffer, parsedPrice, now]);

  const tx = useTx(() => ({
    now,
    recipientRole: 'compradora',
    senderRole: 'vendedora',
  }));

  const createOffer = async () => {
    if (!marketAddress || !me) return;
    const amount = parseAmount(amountText);
    const sellAddr = tokenAddress(sellSym);
    const payAddr = tokenAddress(paySym);
    if (!amount || amount <= 0n || !sellAddr || !payAddr) return;
    const expiresAt = BigInt(now + Math.max(1, Number(offerHours) || 24) * 3600);

    // ERC-20 approve replaces the allowance, so add to what other open offers already rely on.
    const steps = [];
    const allowance = await read<bigint>(sellAddr, TOKEN_ABI, 'allowance', [me, marketAddress]);
    steps.push({
      address: sellAddr,
      abi: TOKEN_ABI,
      functionName: 'approve',
      args: [marketAddress, allowance + amount],
      label: `Autorizar mercado a movimentar mais ${fmtAmount(amount)} ${sellSym}`,
    });
    steps.push({
      address: marketAddress,
      abi: MARKET_ABI,
      functionName: 'createOffer',
      args: [sellAddr, payAddr, amount, expiresAt],
      label: `Criar oferta de ${fmtAmount(amount)} ${sellSym} por ${paySym}`,
    });
    await tx.run(steps);
  };

  const makeProposal = async () => {
    if (!marketAddress || !me || !selectedOffer || !parsedPrice || parsedPrice <= 0n) return;
    const expiresAt = BigInt(now + Math.max(1, Number(propHours) || 12) * 3600);
    const gross = preview?.data?.gross ?? (selectedOffer.amount * parsedPrice) / WAD;

    // ERC-20 approve replaces the allowance, so add to what other pending proposals already rely on.
    const steps = [];
    const allowance = await read<bigint>(selectedOffer.payToken, TOKEN_ABI, 'allowance', [me, marketAddress]);
    steps.push({
      address: selectedOffer.payToken,
      abi: TOKEN_ABI,
      functionName: 'approve',
      args: [marketAddress, allowance + gross],
      label: `Autorizar mercado a pagar mais ${fmtAmount(gross, 4)} ${symbolOf(selectedOffer.payToken)}`,
    });
    steps.push({
      address: marketAddress,
      abi: MARKET_ABI,
      functionName: 'propose',
      args: [selectedOffer.id, parsedPrice, expiresAt],
      label: `Propor ${fmtPrice(parsedPrice)} na oferta #${selectedOffer.id}`,
    });
    const ok = await tx.run(steps);
    if (ok) setSelectedOfferId(null);
  };

  const acceptProposal = async (offer: OfferItem, prop: ProposalItem) => {
    if (!marketAddress) return;
    await tx.run([
      {
        address: marketAddress,
        abi: MARKET_ABI,
        functionName: 'accept',
        args: [offer.id, prop.id],
        label: `Aceitar proposta #${prop.id} de ${labelOf(prop.buyer)} na oferta #${offer.id}`,
      },
    ]);
  };

  const cancelOffer = async (offerId: bigint) => {
    if (!marketAddress) return;
    await tx.run([
      {
        address: marketAddress,
        abi: MARKET_ABI,
        functionName: 'cancelOffer',
        args: [offerId],
        label: `Cancelar oferta #${offerId}`,
      },
    ]);
  };

  const withdrawProposal = async (proposalId: bigint) => {
    if (!marketAddress) return;
    await tx.run([
      {
        address: marketAddress,
        abi: MARKET_ABI,
        functionName: 'withdrawProposal',
        args: [proposalId],
        label: `Retirar proposta #${proposalId}`,
      },
    ]);
  };

  // Fallback screen when Task 2 is not yet deployed on this chain
  if (!marketAddress) {
    const amt = parseAmount(calcAmount) ?? DESIGN_EXAMPLE.amount;
    const pr = parseAmount(calcPrice) ?? DESIGN_EXAMPLE.price;
    const days = BigInt(Math.max(0, Math.min(180, Number(calcDays) || 90)));
    const cmpInput = { ...DESIGN_EXAMPLE, amount: amt, price: pr, daysRemaining: days };
    const cmp = compareTrade(cmpInput);
    const rows = describeTrade(cmpInput, 'tEUR', 'tUSD');

    return (
      <div className="page">
        <header className="page-head">
          <h1>Mercado secundário</h1>
          <p className="lede">
            Troca atômica de moedas tokenizadas entre carteiras aprovadas, sem custódia intermediária: o contrato chama{' '}
            <code className="mono">transferFrom</code> nos próprios tokens e revalida todas as regras no aceite.
          </p>
        </header>

        <div className="callout">
          <p>
            <strong>Contrato ainda não publicado nesta rede:</strong> o <code className="mono">SecondaryMarket</code> e
            o <code className="mono">FxOracle</code> entram no arquivo de deploy assim que o{' '}
            <code className="mono">DeployMarket.s.sol</code> (Tarefa 2) for executado. Quando estiverem publicados, esta
            tela carrega automaticamente ofertas, propostas, aceite, cancelamento e histórico on-chain.
          </p>
        </div>

        <section className="card">
          <h2>Simulador de pré-visualização da troca (mesma conta de previewTrade)</h2>
          <div className="grid-3">
            <div className="field">
              <label htmlFor="m-amt">Quantidade (tEUR)</label>
              <input id="m-amt" inputMode="decimal" value={calcAmount} onChange={(e) => setCalcAmount(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="m-pr">Preço proposto (tUSD por tEUR)</label>
              <input id="m-pr" inputMode="decimal" value={calcPrice} onChange={(e) => setCalcPrice(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="m-days">Dias restantes no prazo (de 180)</label>
              <input id="m-days" inputMode="numeric" value={calcDays} onChange={(e) => setCalcDays(e.target.value)} />
            </div>
          </div>
          <p className={cmp.inBand ? 'ok-text' : 'bad-text'}>
            {cmp.inBand
              ? `Preço dentro da banda [${fmtPrice(cmp.band.min)} ; ${fmtPrice(cmp.band.max)}].`
              : `Preço fora da banda permitida [${fmtPrice(cmp.band.min)} ; ${fmtPrice(cmp.band.max)}].`}
          </p>
          <div className="ledger">
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Conta</th>
                  <th className="num">Valor</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.label}>
                    <td><strong>{r.label}</strong></td>
                    <td className="small secondary mono">{r.formula}</td>
                    <td className="num mono">{r.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    );
  }

  const m = marketState.data;
  const parsedAmount = parseAmount(amountText);

  return (
    <div className="page">
      <header className="page-head">
        <h1>Mercado secundário</h1>
        <p className="lede">
          Oferta → proposta → aceite com liquidação atômica em uma única transação. Se a carteira compradora for
          suspensa entre a proposta e o aceite, a liquidação reverte e os saldos ficam intactos.
        </p>
      </header>

      {m && (
        <div className="stat-row">
          {m.quotes.map((q) => (
            <div className="stat-card" key={q.pair}>
              <span className="stat-label">Cotação de tela {q.pair}</span>
              <span className="stat-value mono">{q.price > 0n ? fmtPrice(q.price) : 'Sem cotação'}</span>
              <span className="small muted">{q.updatedAt > 0 ? `Atualizada em ${fmtDateTime(q.updatedAt)}` : 'Aguardando oráculo'}</span>
            </div>
          ))}
          <div className="stat-card">
            <span className="stat-label">Parâmetros do mercado</span>
            <span className="stat-value mono">{fmtBps(m.config.feeBps)} taxa</span>
            <span className="small muted">
              Banda −{fmtBps(m.config.maxDiscountBps)} / +{fmtBps(m.config.maxPremiumBps)} · tesouraria {labelOf(m.config.treasury)}
            </span>
          </div>
        </div>
      )}

      <TxStatus tx={tx} />

      <section className="section">
        <div className="section-head">
          <h2>Ofertas</h2>
          <span className="small muted">{m ? `${m.offers.length} oferta(s) registrada(s)` : 'carregando…'}</span>
        </div>

        {m && m.offers.length === 0 && <p className="empty">Nenhuma oferta publicada ainda. Crie a primeira abaixo.</p>}

        <div className="offer-list">
          {m?.offers.map((offer) => {
            const sSym = symbolOf(offer.sellToken);
            const pSym = symbolOf(offer.payToken);
            const isSeller = me?.toLowerCase() === offer.seller.toLowerCase();
            const isOpen = offer.status === 1;
            const expanded = selectedOfferId === offer.id;

            return (
              <article key={offer.id.toString()} className="card offer-card">
                <div className="offer-top">
                  <div>
                    <span className="mono small muted">Oferta #{offer.id.toString()}</span>
                    <h3>
                      {labelOf(offer.seller)} vende <span className="mono">{fmtAmount(offer.amount)} {sSym}</span> por{' '}
                      <span className="mono">{pSym}</span>
                    </h3>
                    <p className="small muted">Válida até {fmtDateTime(offer.expiresAt)} · preenchimento total</p>
                  </div>
                  <div className="row">
                    <span className={`badge ${isOpen ? 'good' : offer.status === 2 ? 'ok' : 'muted'}`}>
                      {offerStatusPt(offer.status)}
                    </span>
                    {isOpen && isSeller && (
                      <button className="btn sm ghost danger" disabled={tx.busy} onClick={() => cancelOffer(offer.id)}>
                        Cancelar oferta
                      </button>
                    )}
                    {isOpen && !isSeller && (
                      <button
                        className="btn sm"
                        onClick={() => setSelectedOfferId(expanded ? null : offer.id)}
                      >
                        {expanded ? 'Fechar proposta' : 'Fazer proposta'}
                      </button>
                    )}
                  </div>
                </div>

                {expanded && (
                  <div className="proposal-drawer">
                    <div className="grid-2">
                      <div className="field">
                        <label htmlFor={`price-${offer.id}`}>
                          Preço proposto ({pSym} por 1 {sSym})
                        </label>
                        <input
                          id={`price-${offer.id}`}
                          inputMode="decimal"
                          value={priceText}
                          onChange={(e) => setPriceText(e.target.value)}
                          placeholder="ex.: 1,0700"
                        />
                      </div>
                      <div className="field">
                        <label htmlFor={`hours-${offer.id}`}>Validade da proposta (horas)</label>
                        <input
                          id={`hours-${offer.id}`}
                          inputMode="numeric"
                          value={propHours}
                          onChange={(e) => setPropHours(e.target.value)}
                        />
                      </div>
                    </div>

                    {preview?.error && <ReasonList items={[preview.error]} compact />}

                    {preview?.data && (
                      <BandRuler min={preview.data.bandMin} max={preview.data.bandMax} screen={preview.data.screenPrice} price={parsedPrice} />
                    )}

                    {preview?.data && m && (
                      <div className="preview-box">
                        <p className="small muted">Pré-visualização retornada por <code className="mono">previewTrade()</code></p>
                        {(() => {
                          const rows = describeTrade(
                            {
                              amount: offer.amount,
                              price: parsedPrice ?? 0n,
                              feeBps: m.config.feeBps,
                              screen: preview.data.screenPrice,
                              primarySpreadBps: m.config.maxPremiumBps,
                              maxPenaltyBps: m.config.maxDiscountBps,
                              daysRemaining: 90n,
                              termDays: 180n,
                            },
                            sSym,
                            pSym,
                          );
                          return (
                            <div className="ledger">
                              <table>
                                <tbody>
                                  {rows.map((r) => (
                                    <tr key={r.label}>
                                      <td><strong>{r.label}</strong></td>
                                      <td className="small secondary mono">{r.formula}</td>
                                      <td className="num mono">{r.value}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    <div className="row">
                      <button
                        className="btn"
                        disabled={tx.busy || !parsedPrice || parsedPrice <= 0n}
                        onClick={makeProposal}
                      >
                        Enviar proposta como {persona?.name}
                      </button>
                    </div>
                  </div>
                )}

                {offer.proposals.length > 0 && (
                  <div className="proposals-sub">
                    <p className="small muted">Propostas ({offer.proposals.length})</p>
                    <div className="ledger">
                      <table>
                        <thead>
                          <tr>
                            <th>#</th>
                            <th>Comprador</th>
                            <th className="num">Preço</th>
                            <th className="num">Valor bruto</th>
                            <th>Validade</th>
                            <th>Situação</th>
                            <th className="num">Ação</th>
                          </tr>
                        </thead>
                        <tbody>
                          {offer.proposals.map((prop) => {
                            const gross = (offer.amount * prop.price) / WAD;
                            const isBuyer = me?.toLowerCase() === prop.buyer.toLowerCase();
                            const pending = prop.status === 1;
                            return (
                              <tr key={prop.id.toString()}>
                                <td className="mono">#{prop.id.toString()}</td>
                                <td><strong>{labelOf(prop.buyer)}</strong></td>
                                <td className="num mono">{fmtPrice(prop.price)}</td>
                                <td className="num mono">
                                  {fmtAmount(gross, 4)} {pSym}
                                </td>
                                <td className="mono small">{fmtDateTime(prop.expiresAt)}</td>
                                <td>
                                  <span className={`badge ${pending ? 'warn' : prop.status === 2 ? 'good' : 'muted'}`}>
                                    {proposalStatusPt(prop.status)}
                                  </span>
                                </td>
                                <td className="num">
                                  {isOpen && pending && isSeller && (
                                    <button
                                      className="btn sm"
                                      disabled={tx.busy}
                                      onClick={() => acceptProposal(offer, prop)}
                                    >
                                      Aceitar
                                    </button>
                                  )}
                                  {pending && isBuyer && (
                                    <button
                                      className="btn sm ghost"
                                      disabled={tx.busy}
                                      onClick={() => withdrawProposal(prop.id)}
                                    >
                                      Retirar
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <section className="card">
        <h2>Publicar nova oferta</h2>
        <div className="grid-4">
          <div className="field">
            <label htmlFor="c-sell">Vender</label>
            <select id="c-sell" value={sellSym} onChange={(e) => setSellSym(e.target.value as TokenSymbol)}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="c-pay">Receber em</label>
            <select id="c-pay" value={paySym} onChange={(e) => setPaySym(e.target.value as TokenSymbol)}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="c-amt">Quantidade ({sellSym})</label>
            <input id="c-amt" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="c-hrs">Validade (horas)</label>
            <input id="c-hrs" inputMode="numeric" value={offerHours} onChange={(e) => setOfferHours(e.target.value)} />
          </div>
        </div>
        <div className="row">
          <button
            className="btn"
            disabled={tx.busy || !parsedAmount || parsedAmount <= 0n || sellSym === paySym}
            onClick={createOffer}
          >
            Criar oferta como {persona?.name}
          </button>
          {sellSym === paySym && <span className="hint bad">Escolha moedas diferentes.</span>}
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Histórico de eventos do mercado</h2>
          <span className="small muted">{m ? `${m.history.length} evento(s)` : ''}</span>
        </div>
        <div className="ledger">
          {!m || m.history.length === 0 ? (
            <p className="empty">Nenhum evento registrado no contrato de mercado até o momento.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Evento</th>
                  <th>Resumo</th>
                  <th className="num">Transação</th>
                </tr>
              </thead>
              <tbody>
                {m.history.map((h) => (
                  <tr key={h.key}>
                    <td><strong>{h.kind}</strong></td>
                    <td className="small secondary">{h.summary}</td>
                    <td className="num"><TxLink hash={h.txHash} /></td>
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
