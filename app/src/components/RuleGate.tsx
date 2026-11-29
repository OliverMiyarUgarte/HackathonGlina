import { Check, X } from 'lucide-react';
import type { Explanation } from '../lib/reasons';

/** The eight rules in the order RestrictedToken._update() evaluates them. */
export const RULES: { code: string; label: string }[] = [
  { code: 'TokenPaused', label: 'Ativo não está pausado' },
  { code: 'SenderNotApproved', label: 'Remetente aprovado no registro' },
  { code: 'SenderApprovalExpired', label: 'Verificação do remetente válida' },
  { code: 'RecipientNotApproved', label: 'Destinatário aprovado' },
  { code: 'RecipientApprovalExpired', label: 'Verificação do destinatário válida' },
  { code: 'JurisdictionNotAllowed', label: 'Jurisdição permitida' },
  { code: 'LockupActive', label: 'Carência encerrada' },
  { code: 'ConcentrationLimitExceeded', label: 'Saldo final dentro do limite' },
];

const RULE_CODES = new Set(RULES.map((r) => r.code));

/** Splits the reasons into failed rule codes and other reasons (e.g. insufficient balance). */
export function splitReasons(reasons: Explanation[]) {
  const failed = new Set(reasons.filter((r) => RULE_CODES.has(r.code)).map((r) => r.code));
  const other = reasons.filter((r) => !RULE_CODES.has(r.code));
  return { failed, other };
}

/**
 * The rule ledger. `reasons === null` shows the rules unchecked; otherwise each row is stamped
 * pass or fail, top to bottom, in evaluation order.
 */
export function RuleGate({ reasons, checking = false }: { reasons: Explanation[] | null; checking?: boolean }) {
  const failed = reasons ? splitReasons(reasons).failed : null;
  return (
    <ol className={`gate ${checking ? 'checking' : ''}`} aria-label="Regras avaliadas pelo contrato">
      {RULES.map((r, i) => {
        const state = failed === null ? 'idle' : failed.has(r.code) ? 'fail' : 'pass';
        return (
          <li key={r.code} className={`gate-row ${state}`} style={{ transitionDelay: `${i * 40}ms` }}>
            <span className="gate-n">{i + 1}</span>
            <span className="gate-label">{r.label}</span>
            <code className="gate-code">{r.code}</code>
            <span className="gate-mark" aria-label={state === 'idle' ? 'não avaliada' : state === 'pass' ? 'passa' : 'falha'}>
              {state === 'pass' && <Check size={16} strokeWidth={2} />}
              {state === 'fail' && <X size={16} strokeWidth={2} />}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
