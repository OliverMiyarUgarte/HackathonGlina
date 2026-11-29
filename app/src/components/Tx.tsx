import { useCallback, useState } from 'react';
import type { Explanation, ReasonContext } from '../lib/reasons';
import { explainUnknown } from '../lib/reasons';
import { send, simulate, type WriteRequest } from '../lib/chain';
import { txUrl } from '../lib/config';
import { useApp } from '../state';
import { ReasonList } from './ReasonList';

type Phase =
  | { kind: 'idle' }
  | { kind: 'working'; label: string }
  | { kind: 'blocked'; reason: Explanation; step: WriteRequest }
  | { kind: 'done'; hash: `0x${string}`; ok: boolean; label: string; reason?: Explanation }
  | { kind: 'error'; reason: Explanation };

/**
 * Every write goes through here: simulate first (reason shown BEFORE signing), then send.
 * When blocked, "Enviar mesmo assim" sends with a fixed gas limit so the failure is recorded on-chain (R5).
 */
export function useTx(context?: () => Promise<ReasonContext> | ReasonContext) {
  const { persona, addTx, now } = useApp();
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });

  const ctx = useCallback(async (): Promise<ReasonContext> => {
    try {
      return context ? await context() : { now };
    } catch {
      return { now };
    }
  }, [context, now]);

  const run = useCallback(
    async (steps: WriteRequest[]) => {
      if (!persona) return false;
      for (const step of steps) {
        setPhase({ kind: 'working', label: `Verificando: ${step.label}` });
        try {
          await simulate(persona.privateKey, step);
        } catch (err) {
          setPhase({ kind: 'blocked', reason: explainUnknown(err, await ctx()), step });
          return false;
        }
        setPhase({ kind: 'working', label: `Enviando: ${step.label}` });
        try {
          const r = await send(persona.privateKey, step);
          addTx({ hash: r.hash, label: step.label, persona: persona.name, status: r.status });
          setPhase({ kind: 'done', hash: r.hash, ok: r.status === 'success', label: step.label });
          if (r.status !== 'success') return false;
        } catch (err) {
          setPhase({ kind: 'error', reason: explainUnknown(err, await ctx()) });
          return false;
        }
      }
      return true;
    },
    [persona, addTx, ctx],
  );

  const force = useCallback(async () => {
    if (!persona || phase.kind !== 'blocked') return;
    const { step, reason } = phase;
    setPhase({ kind: 'working', label: `Enviando mesmo assim: ${step.label}` });
    try {
      const r = await send(persona.privateKey, step, true);
      addTx({ hash: r.hash, label: step.label, persona: persona.name, status: r.status, reason });
      setPhase({ kind: 'done', hash: r.hash, ok: r.status === 'success', label: step.label, reason });
    } catch (err) {
      setPhase({ kind: 'error', reason: explainUnknown(err, await ctx()) });
    }
  }, [persona, phase, addTx, ctx]);

  const reset = useCallback(() => setPhase({ kind: 'idle' }), []);
  return { phase, run, force, reset, busy: phase.kind === 'working' };
}

export function TxLink({ hash }: { hash: string }) {
  const url = txUrl(hash);
  const short = `${hash.slice(0, 10)}…${hash.slice(-6)}`;
  return url ? (
    <a href={url} target="_blank" rel="noreferrer" className="mono">
      {short} ↗
    </a>
  ) : (
    <span className="mono" title="Rede local: não há explorador público">
      {short}
    </span>
  );
}

export function TxStatus({ tx }: { tx: ReturnType<typeof useTx> }) {
  const { phase } = tx;
  if (phase.kind === 'idle') return null;
  if (phase.kind === 'working') return <p className="tx-note working">{phase.label}…</p>;
  if (phase.kind === 'blocked')
    return (
      <div className="tx-box blocked" role="alert">
        <p className="tx-head">A rede vai recusar esta operação. Nada foi assinado.</p>
        <ReasonList items={[phase.reason]} />
        <div className="row">
          <button className="btn ghost" onClick={tx.force} title="Manda a transação com gás fixo para a falha ficar registrada no explorador">
            Enviar mesmo assim
          </button>
          <button className="btn link" onClick={tx.reset}>
            Fechar
          </button>
        </div>
      </div>
    );
  if (phase.kind === 'error')
    return (
      <div className="tx-box blocked" role="alert">
        <ReasonList items={[phase.reason]} />
        <button className="btn link" onClick={tx.reset}>
          Fechar
        </button>
      </div>
    );
  return (
    <div className={`tx-box ${phase.ok ? 'ok' : 'blocked'}`}>
      <p className="tx-head">
        {phase.ok ? 'Confirmada' : 'Recusada pela rede (registrada no explorador)'}: {phase.label}
      </p>
      {!phase.ok && phase.reason && <ReasonList items={[phase.reason]} />}
      <p className="small">
        Transação <TxLink hash={phase.hash} />
      </p>
    </div>
  );
}
