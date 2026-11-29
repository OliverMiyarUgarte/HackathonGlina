import { useEffect, useState } from 'react';
import { isAddress, type Address } from 'viem';
import { RestrictedTokenAbi } from '../generated/abis';
import { TOKENS, TOKEN_NAME, labelOf, tokenAddress, type TokenSymbol } from '../lib/config';
import { fmtAmount, fmtDate, lockupCountdown, parseAmount } from '../lib/format';
import { balanceOf, contextFor, lockedUntil, precheckTransfer } from '../lib/reads';
import type { Explanation } from '../lib/reasons';
import { useApp, useRead } from '../state';
import { AddressPicker } from '../components/AddressPicker';
import { ReasonList } from '../components/ReasonList';
import { TxStatus, useTx } from '../components/Tx';

export function Wallet() {
  const { persona, now } = useApp();
  const me = persona?.address;

  const holdings = useRead(async () => {
    if (!me) return [];
    return Promise.all(
      TOKENS.map(async (s) => ({ symbol: s, balance: await balanceOf(s, me), lockedUntil: await lockedUntil(s, me) })),
    );
  }, [me]);

  const [symbol, setSymbol] = useState<TokenSymbol>('COTA');
  const [to, setTo] = useState('');
  const [amountText, setAmountText] = useState('');
  const amount = parseAmount(amountText);
  const ready = !!me && isAddress(to) && amount !== null && amount > 0n;

  // Live eligibility check as the user types (debounced).
  const [check, setCheck] = useState<{ key: string; reasons: Explanation[] } | null>(null);
  const key = `${symbol}|${to}|${amountText}|${me}`;
  useEffect(() => {
    if (!ready) {
      setCheck(null);
      return;
    }
    const id = setTimeout(() => {
      precheckTransfer(symbol, me!, to as Address, amount!, now, { recipientRole: 'de destino' })
        .then((reasons) => setCheck({ key, reasons }))
        .catch(() => setCheck(null));
    }, 250);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready]);

  const tx = useTx(() => contextFor(symbol, isAddress(to) ? to : undefined, amount ?? undefined, now));

  const submit = async () => {
    if (!ready) return;
    const ok = await tx.run([
      {
        address: tokenAddress(symbol)!,
        abi: RestrictedTokenAbi as never,
        functionName: 'transfer',
        args: [to, amount],
        label: `Enviar ${fmtAmount(amount!)} ${symbol} para ${labelOf(to)}`,
      },
    ]);
    if (ok) setAmountText('');
  };

  const current = check?.key === key ? check : null;

  return (
    <div className="page">
      <header className="page-head">
        <h1>Carteira</h1>
        <p className="lede">Saldos de {persona?.name}. Antes de assinar, o próprio token diz se a transferência passa e, se não passar, por quê.</p>
      </header>

      <section className="ledger" aria-label="Saldos">
        <table>
          <thead>
            <tr>
              <th>Ativo</th>
              <th className="num">Saldo</th>
              <th>Carência</th>
            </tr>
          </thead>
          <tbody>
            {(holdings.data ?? TOKENS.map((s) => ({ symbol: s, balance: undefined, lockedUntil: 0 }))).map((h) => (
              <tr key={h.symbol}>
                <td>
                  <strong>{h.symbol}</strong> <span className="muted small">{TOKEN_NAME[h.symbol]}</span>
                </td>
                <td className="num mono">{h.balance === undefined ? '…' : fmtAmount(h.balance, 4)}</td>
                <td>{h.lockedUntil > now ? <span className="warn-text">{lockupCountdown(now, h.lockedUntil)}</span> : <span className="muted">livre</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {holdings.error != null && !holdings.data && <p className="hint bad">Não foi possível ler os saldos. A rede está acessível?</p>}
      </section>

      <section className="card">
        <h2>Transferir</h2>
        <div className="field">
          <label>Ativo</label>
          <div className="seg">
            {TOKENS.map((s) => (
              <button key={s} className={symbol === s ? 'on' : ''} onClick={() => setSymbol(s)}>
                {s}
              </button>
            ))}
          </div>
        </div>
        <AddressPicker value={to} onChange={setTo} exclude={me} />
        <div className="field">
          <label htmlFor="amount">Quantidade</label>
          <input id="amount" inputMode="decimal" placeholder="ex.: 100" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
          {amountText && amount === null && <p className="hint bad">Use números, com vírgula para decimais</p>}
        </div>

        <div className="precheck" aria-live="polite">
          {!ready && <p className="muted small">Escolha destino e quantidade para ver se a transferência passa.</p>}
          {ready && !current && <p className="muted small">Consultando as regras do token…</p>}
          {current && current.reasons.length === 0 && (
            <p className="ok-text">
              Pode enviar: {persona?.name} → {labelOf(to)} passa em todas as regras de {symbol}.
            </p>
          )}
          {current && current.reasons.length > 0 && (
            <>
              <p className="bad-text">
                {current.reasons.length === 1 ? 'Esta transferência seria recusada:' : `Esta transferência seria recusada por ${current.reasons.length} motivos:`}
              </p>
              <ReasonList items={current.reasons} />
            </>
          )}
        </div>

        <div className="row">
          <button className="btn" disabled={!ready || tx.busy} onClick={submit}>
            Enviar {symbol}
          </button>
        </div>
        <TxStatus tx={tx} />
      </section>

      {holdings.data?.some((h) => h.lockedUntil > now) && (
        <p className="small muted">
          A carência começa na emissão primária e não reinicia em compras no mercado secundário. Libera no instante exato da data:{' '}
          {holdings.data
            .filter((h) => h.lockedUntil > now)
            .map((h) => `${h.symbol} em ${fmtDate(h.lockedUntil)}`)
            .join(', ')}
          .
        </p>
      )}
    </div>
  );
}
