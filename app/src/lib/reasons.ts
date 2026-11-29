/**
 * Error translator: turns every custom error (token, registry, market, oracle, attestor) and the
 * `checkTransfer` bitmask into { título, motivo, ação } in pt-BR, as in the decision table of design §4.
 * Pure functions only, so each case is unit-tested in reasons.test.ts.
 */
import { BaseError, ContractFunctionRevertedError, decodeErrorResult, type Abi, type Hex } from 'viem';
import { countryName, fmtAmount, fmtDate, fmtDateTime, fmtPrice, listPt, lockupCountdown, bytes2ToCode } from './format';
import { IdentityRegistryAbi, RestrictedTokenAbi, FxOracleAbi, SecondaryMarketAbi, ReserveAttestorAbi } from '../generated/abis';

export interface Explanation {
  /** Stable code: the custom error name (or bitmask flag name). */
  code: string;
  title: string;
  reason: string;
  action: string;
}

/** Values the messages need. Everything is optional; messages degrade gracefully. */
export interface ReasonContext {
  /** Current chain time, unix seconds. */
  now: number;
  symbol?: string;
  amount?: bigint;
  allowedJurisdictions?: string[];
  senderValidUntil?: number;
  senderUnlocksAt?: number;
  recipientStatus?: number;
  recipientValidUntil?: number;
  recipientJurisdiction?: string;
  recipientBalance?: bigint;
  maxBalance?: bigint;
  /** How the UI refers to the recipient: "de destino" (default), "compradora", "vendedora", "da tesouraria". */
  recipientRole?: string;
  /** For ERC20InsufficientBalance in a market settlement. */
  senderRole?: string;
}

// ------------------------------------------------------------------ bitmask (TransferReasons)

export const Reason = {
  PAUSED: 1n << 0n,
  SENDER_NOT_APPROVED: 1n << 1n,
  SENDER_EXPIRED: 1n << 2n,
  RECIPIENT_NOT_APPROVED: 1n << 3n,
  RECIPIENT_EXPIRED: 1n << 4n,
  JURISDICTION_NOT_ALLOWED: 1n << 5n,
  LOCKUP_ACTIVE: 1n << 6n,
  CONCENTRATION_LIMIT: 1n << 7n,
} as const;

export const STATUS = { None: 0, Approved: 1, Suspended: 2 } as const;

const unit = (ctx: ReasonContext) => (ctx.symbol ? ` ${ctx.symbol}` : '');
const role = (ctx: ReasonContext) => ctx.recipientRole ?? 'de destino';

function allowedList(ctx: ReasonContext): string {
  return ctx.allowedJurisdictions?.length ? listPt(ctx.allowedJurisdictions.map(countryName)) : 'veja a lista na tela da gestora';
}

function tokenPaused(): Explanation {
  return {
    code: 'TokenPaused',
    title: 'Ativo pausado',
    reason: 'As operações com este ativo estão temporariamente suspensas pela gestora.',
    action: 'Aguarde o aviso de retomada. Seu saldo não foi alterado.',
  };
}

function senderNotApproved(): Explanation {
  return {
    code: 'SenderNotApproved',
    title: 'Carteira não aprovada',
    reason: 'Sua carteira ainda não está aprovada para operar este ativo.',
    action: 'Conclua o cadastro e a verificação para liberar sua carteira.',
  };
}

function senderExpired(expiredAt?: number): Explanation {
  return {
    code: 'SenderApprovalExpired',
    title: 'Verificação vencida',
    reason: expiredAt ? `Sua verificação venceu em ${fmtDate(expiredAt)}.` : 'Sua verificação venceu.',
    action: 'Refaça a verificação para voltar a operar.',
  };
}

function recipientNotApproved(ctx: ReasonContext, status?: number): Explanation {
  if (status === STATUS.Suspended) {
    return {
      code: 'RecipientNotApproved',
      title: 'Destino precisa de nova aprovação',
      reason: `A carteira ${role(ctx)} precisa de nova aprovação.`,
      action: 'A pessoa deve procurar a gestora para revisar o cadastro.',
    };
  }
  return {
    code: 'RecipientNotApproved',
    title: 'Destino não aprovado',
    reason: `A carteira ${role(ctx)} não está aprovada para receber este ativo.`,
    action: 'Peça para a pessoa concluir o cadastro, ou escolha outra carteira aprovada.',
  };
}

function recipientExpired(ctx: ReasonContext, expiredAt?: number): Explanation {
  return {
    code: 'RecipientApprovalExpired',
    title: 'Verificação do destino vencida',
    reason: expiredAt
      ? `A verificação da carteira ${role(ctx)} venceu em ${fmtDate(expiredAt)}.`
      : `A verificação da carteira ${role(ctx)} venceu.`,
    action: 'A pessoa precisa refazer a verificação.',
  };
}

function jurisdiction(ctx: ReasonContext, code?: string): Explanation {
  return {
    code: 'JurisdictionNotAllowed',
    title: 'Jurisdição não permitida',
    reason: code
      ? `Este ativo não pode ser enviado para investidores da jurisdição ${countryName(code)}.`
      : 'Este ativo não pode ser enviado para investidores desta jurisdição.',
    action: `Escolha uma carteira de uma jurisdição permitida: ${allowedList(ctx)}.`,
  };
}

function lockup(ctx: ReasonContext, unlocksAt?: number): Explanation {
  return {
    code: 'LockupActive',
    title: 'Em carência',
    reason: 'Este ativo ainda está em período de carência.',
    action: unlocksAt ? `${lockupCountdown(ctx.now, unlocksAt)}.` : 'Aguarde o fim da carência.',
  };
}

function concentration(ctx: ReasonContext, balance?: bigint, max?: bigint): Explanation {
  const room = balance !== undefined && max !== undefined ? (max > balance ? max - balance : 0n) : undefined;
  return {
    code: 'ConcentrationLimitExceeded',
    title: 'Limite por pessoa',
    reason: `Com esta operação, a carteira ${role(ctx)} passaria do limite por pessoa.`,
    action:
      room === undefined
        ? 'Envie um valor menor.'
        : room === 0n
          ? 'Ela já está no limite e não pode receber mais agora.'
          : `O máximo que ela pode receber agora é ${fmtAmount(room)}${unit(ctx)}.`,
  };
}

/** All reasons in a `checkTransfer` / `checkIssue` bitmask, in evaluation order. Empty = allowed. */
export function explainReasons(mask: bigint, ctx: ReasonContext): Explanation[] {
  const out: Explanation[] = [];
  if (mask & Reason.PAUSED) out.push(tokenPaused());
  if (mask & Reason.SENDER_NOT_APPROVED) out.push(senderNotApproved());
  if (mask & Reason.SENDER_EXPIRED) out.push(senderExpired(ctx.senderValidUntil));
  if (mask & Reason.RECIPIENT_NOT_APPROVED) out.push(recipientNotApproved(ctx, ctx.recipientStatus));
  if (mask & Reason.RECIPIENT_EXPIRED) out.push(recipientExpired(ctx, ctx.recipientValidUntil));
  if (mask & Reason.JURISDICTION_NOT_ALLOWED) out.push(jurisdiction(ctx, ctx.recipientJurisdiction));
  if (mask & Reason.LOCKUP_ACTIVE) out.push(lockup(ctx, ctx.senderUnlocksAt));
  if (mask & Reason.CONCENTRATION_LIMIT) out.push(concentration(ctx, ctx.recipientBalance, ctx.maxBalance));
  return out;
}

// ------------------------------------------------------------------ custom errors

const OFFER_STATUS = ['inexistente', 'aberta', 'liquidada', 'cancelada', 'vencida'];
const PROPOSAL_STATUS = ['inexistente', 'pendente', 'aceita', 'retirada', 'anulada', 'vencida'];

export const offerStatusPt = (s: number | bigint) => OFFER_STATUS[Number(s)] ?? 'desconhecido';
export const proposalStatusPt = (s: number | bigint) => PROPOSAL_STATUS[Number(s)] ?? 'desconhecido';

const n = (v: unknown) => Number(v as bigint);
const b = (v: unknown) => v as bigint;

const simple = (code: string, title: string, reason: string, action: string): Explanation => ({ code, title, reason, action });

/** Translates one decoded custom error into a message. */
export function explainError(name: string, args: readonly unknown[] = [], ctx: ReasonContext): Explanation {
  switch (name) {
    // ---- token rules (design §3/§4)
    case 'TokenPaused':
    case 'EnforcedPause':
      return { ...tokenPaused(), code: name };
    case 'SenderNotApproved':
      return senderNotApproved();
    case 'SenderApprovalExpired':
      return senderExpired(n(args[1]));
    case 'RecipientNotApproved':
      return recipientNotApproved(ctx, n(args[1]));
    case 'RecipientApprovalExpired':
      return recipientExpired(ctx, n(args[1]));
    case 'JurisdictionNotAllowed':
      return jurisdiction(ctx, bytes2ToCode(String(args[1])));
    case 'LockupActive':
      return lockup(ctx, n(args[1]));
    case 'ConcentrationLimitExceeded': {
      const resulting = b(args[1]);
      const max = b(args[2]);
      const balance = ctx.recipientBalance ?? (ctx.amount !== undefined ? resulting - ctx.amount : undefined);
      return concentration(ctx, balance, max);
    }

    // ---- token configuration
    case 'NoPendingConfig':
    case 'NoPendingMarketConfig':
    case 'NoPendingMinCoverage':
      return simple(name, 'Nada agendado', 'Não há mudança de regra agendada.', 'Agende uma mudança antes de aplicar ou cancelar.');
    case 'ConfigNotReady':
    case 'MarketConfigNotReady':
    case 'MinCoverageNotReady':
      return simple(
        name,
        'Ainda em espera',
        `A mudança só pode ser aplicada a partir de ${fmtDateTime(n(args[0]))}.`,
        'Aguarde a contagem regressiva terminar e aplique de novo.',
      );
    case 'InvalidMinCoverage':
      return simple(
        name,
        'Cobertura mínima fora do limite',
        `A cobertura mínima de ${(n(args[0]) / 100).toFixed(2).replace('.', ',')}% está fora do intervalo permitido (90% a 200%).`,
        'Escolha um valor entre 90% e 200%.',
      );
    case 'LockupTooLong':
      return simple(name, 'Carência longa demais', `A carência máxima permitida é de ${Math.floor(n(args[1]) / 86400)} dias.`, 'Escolha um prazo menor.');
    case 'InvalidMaxBalance':
      return simple(name, 'Limite inválido', 'O limite por pessoa precisa ser maior que zero.', 'Informe um limite positivo.');
    case 'InvalidAttestor':
      return simple(name, 'Atestador inválido', 'O endereço do atestador de lastro não pode ser vazio.', 'Mantenha o atestador atual.');
    case 'InvalidJurisdictionList':
      return simple(
        name,
        'Lista de jurisdições inválida',
        'A lista precisa ter de 1 a 32 códigos de país, sem repetição.',
        'Marque ao menos uma jurisdição.',
      );
    case 'InvalidConfigDelay':
      return simple(name, 'Atraso inválido', 'O tempo de espera para mudanças está fora do intervalo permitido.', 'Use o valor padrão.');
    case 'InvalidAcquisitionDate':
      return simple(name, 'Data inválida', 'A data de aquisição não pode estar no futuro.', 'Informe uma data passada.');

    // ---- registry
    case 'ZeroAddress':
      return simple(name, 'Endereço vazio', 'O endereço da carteira não pode ser vazio.', 'Cole um endereço válido (0x…).');
    case 'InvalidJurisdiction':
      return simple(name, 'Jurisdição inválida', 'O código de jurisdição é inválido.', 'Use duas letras, por exemplo BR.');
    case 'InvalidValidity':
      return simple(name, 'Validade inválida', 'A data de validade da verificação é inválida.', 'Escolha outra data.');
    case 'NotApproved':
      return simple(name, 'Carteira não aprovada', 'Esta carteira não está aprovada.', 'Aprove a carteira antes.');

    // ---- market (design §5.4)
    case 'OfferNotOpen':
      return simple(
        name,
        'Oferta fechada',
        `Esta oferta não está mais aberta (situação: ${offerStatusPt(n(args[1]))}).`,
        'Atualize a lista e escolha uma oferta aberta.',
      );
    case 'OfferExpired':
      return simple(name, 'Oferta vencida', `Esta oferta venceu em ${fmtDateTime(n(args[1]))}.`, 'A pessoa vendedora pode publicar uma nova oferta.');
    case 'ProposalNotPending':
      return simple(
        name,
        'Proposta encerrada',
        `Esta proposta não está mais pendente (situação: ${proposalStatusPt(n(args[1]))}).`,
        'Atualize a lista de propostas.',
      );
    case 'ProposalExpired':
      return simple(name, 'Proposta vencida', `Esta proposta venceu em ${fmtDateTime(n(args[1]))}.`, 'A pessoa compradora pode fazer uma nova proposta.');
    case 'ProposalNotForOffer':
      return simple(name, 'Proposta de outra oferta', 'Esta proposta pertence a outra oferta.', 'Escolha uma proposta desta oferta.');
    case 'NotOfferOwner':
      return simple(name, 'Oferta de outra pessoa', 'Só quem publicou a oferta pode aceitar propostas ou cancelá-la.', 'Entre como a pessoa vendedora.');
    case 'NotProposalOwner':
      return simple(name, 'Proposta de outra pessoa', 'Só quem fez a proposta pode retirá-la.', 'Entre como a pessoa compradora.');
    case 'SelfTrade':
      return simple(name, 'Oferta própria', 'Você não pode comprar a sua própria oferta.', 'Entre com outra persona para fazer a proposta.');
    case 'SameToken':
      return simple(name, 'Mesma moeda', 'A moeda vendida e a moeda de pagamento precisam ser diferentes.', 'Escolha outra moeda de pagamento.');
    case 'InvalidAmount':
      return simple(name, 'Quantidade inválida', 'A quantidade precisa ser maior que zero.', 'Informe uma quantidade positiva.');
    case 'InvalidExpiry':
      return simple(name, 'Validade inválida', 'A validade precisa ser uma data futura.', 'Escolha uma validade a partir de agora.');
    case 'InvalidPrice':
      return simple(name, 'Preço inválido', 'O preço precisa ser maior que zero.', 'Informe um preço positivo.');
    case 'PriceOutOfBand': {
      const [price, min, max] = [b(args[0]), b(args[1]), b(args[2])];
      return simple(
        name,
        'Preço fora da banda',
        `O preço ${fmtPrice(price)} está fora da banda permitida (${fmtPrice(min)} a ${fmtPrice(max)}).`,
        `Proponha um preço entre ${fmtPrice(min)} e ${fmtPrice(max)}.`,
      );
    }
    case 'MarketConfigOutOfBounds':
      return simple(
        name,
        'Fora dos limites fixos',
        'Os valores passam dos limites fixos do contrato (taxa até 1%, banda até 10%) ou a tesouraria é inválida.',
        'Ajuste os valores para dentro dos limites.',
      );

    // ---- oracle
    case 'QuoteStale':
      return simple(
        name,
        'Cotação desatualizada',
        `A cotação de tela está desatualizada (última atualização em ${fmtDateTime(n(args[2]))}).`,
        'Peça à gestora para publicar uma cotação nova.',
      );
    case 'QuoteMissing':
      return simple(name, 'Sem cotação', 'Ainda não há cotação de tela para este par de moedas.', 'Peça à gestora para publicar a cotação.');
    case 'InvalidMaxQuoteAge':
      return simple(name, 'Idade máxima inválida', 'A idade máxima da cotação está fora do intervalo permitido.', 'Escolha outro valor.');

    // ---- reserves (design §8)
    case 'AttestationMissing':
      return simple(name, 'Sem atestação', 'Ainda não há atestação de lastro para este ativo.', 'Publique a primeira atestação para liberar as emissões.');
    case 'AttestationExpired':
      return simple(
        name,
        'Atestação vencida',
        `Lastro sem atestação válida desde ${fmtDateTime(n(args[1]))}.`,
        'Publique uma nova atestação para retomar as emissões.',
      );
    case 'CoverageBelowMinimum': {
      const [newSupply, maxSupply] = [b(args[1]), b(args[2])];
      const current = ctx.amount !== undefined ? newSupply - ctx.amount : undefined;
      const room = current !== undefined && maxSupply > current ? maxSupply - current : 0n;
      return simple(
        name,
        'Lastro insuficiente',
        'A emissão deixaria o ativo com menos lastro do que o mínimo exigido.',
        current !== undefined ? `O máximo que ainda pode ser emitido agora é ${fmtAmount(room)}${unit(ctx)}.` : 'Emita um valor menor ou atualize a atestação.',
      );
    }
    case 'MintingIsHalted':
      return simple(
        name,
        'Emissão suspensa',
        'As emissões estão suspensas porque a última atestação mostrou lastro abaixo do mínimo.',
        'Uma nova atestação com cobertura suficiente retoma as emissões. Transferências entre clientes seguem normais.',
      );
    case 'InvalidAttestation':
      return simple(name, 'Atestação inválida', 'A atestação foi recusada pelo contrato.', 'Confira a quantidade e a validade informadas.');

    // ---- OpenZeppelin
    case 'AccessControlUnauthorizedAccount':
      return simple(name, 'Sem permissão', 'Esta persona não tem permissão para esta ação.', 'Entre como Gestora para fazer esta operação.');
    case 'AccessControlBadConfirmation':
      return simple(name, 'Confirmação inválida', 'A confirmação da conta para renunciar ao papel não confere.', 'Confirme com o endereço da conta ativa.');
    case 'ExpectedPause':
      return simple(name, 'Ativo já em operação', 'Este ativo não está pausado.', 'Nada a fazer.');
    case 'ERC20InsufficientBalance': {
      const who = ctx.senderRole ? `A pessoa ${ctx.senderRole}` : 'A carteira';
      return simple(
        name,
        'Saldo insuficiente',
        `${who} não tem mais saldo suficiente: tem ${fmtAmount(b(args[1]))}${unit(ctx)} e a operação precisa de ${fmtAmount(b(args[2]))}${unit(ctx)}.`,
        'Escolha um valor menor ou recarregue o saldo.',
      );
    }
    case 'ERC20InsufficientAllowance':
      return simple(
        name,
        'Autorização insuficiente',
        'A autorização de gasto dada ao mercado é menor que o valor da operação.',
        'Autorize o mercado de novo (o botão faz isso por você) e tente outra vez.',
      );
    case 'ERC20InvalidReceiver':
    case 'ERC20InvalidSender':
    case 'ERC20InvalidApprover':
    case 'ERC20InvalidSpender':
      return simple(name, 'Endereço inválido', 'O endereço informado não pode ser usado nesta operação.', 'Confira o endereço.');
    case 'ReentrancyGuardReentrantCall':
      return simple(name, 'Operação repetida', 'Uma operação tentou executar duas vezes ao mesmo tempo.', 'Tente novamente.');
    case 'SafeERC20FailedOperation':
      return simple(
        name,
        'Transferência recusada pelo ativo',
        'Um dos tokens da troca recusou a transferência sem informar o motivo. Nenhum saldo foi alterado.',
        'Confira os saldos e as autorizações das duas carteiras e tente de novo.',
      );
  }
  return simple(name || 'Desconhecido', 'Operação recusada', 'A rede recusou a operação por um motivo não mapeado.', `Avise a equipe com o código "${name || 'sem código'}".`);
}

// ------------------------------------------------------------------ decoding viem errors

function onlyErrors(abi: Abi): Abi {
  return abi.filter((x) => x.type === 'error');
}

/** Every custom error any of our contracts (or the tokens they call) can raise. */
export const ALL_ERRORS: Abi = (() => {
  const seen = new Set<string>();
  const out: Abi[number][] = [];
  for (const abi of [RestrictedTokenAbi, IdentityRegistryAbi, SecondaryMarketAbi, FxOracleAbi, ReserveAttestorAbi] as Abi[]) {
    for (const e of onlyErrors(abi)) {
      if (e.type !== 'error') continue;
      const sig = `${e.name}(${e.inputs.map((i) => i.type).join(',')})`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      out.push(e);
    }
  }
  return out as Abi;
})();

/** Appends every known error to an ABI so viem can decode errors bubbled up from nested calls. */
export function withErrors<T extends Abi>(abi: T): T {
  return [...abi, ...ALL_ERRORS] as unknown as T;
}

export interface DecodedError {
  name: string;
  args: readonly unknown[];
}

/** Finds the custom error inside a viem error (simulate / write / call). */
export function decodeError(err: unknown): DecodedError | null {
  if (err instanceof BaseError) {
    const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError) {
      if (reverted.data?.errorName) return { name: reverted.data.errorName, args: reverted.data.args ?? [] };
      if (reverted.raw) {
        try {
          const d = decodeErrorResult({ abi: ALL_ERRORS, data: reverted.raw });
          return { name: d.errorName, args: d.args ?? [] };
        } catch {
          /* fall through */
        }
      }
    }
    const withData = err.walk((e) => typeof (e as { data?: unknown }).data === 'string') as { data?: Hex } | null;
    if (withData?.data && withData.data.length >= 10) {
      try {
        const d = decodeErrorResult({ abi: ALL_ERRORS, data: withData.data });
        return { name: d.errorName, args: d.args ?? [] };
      } catch {
        /* fall through */
      }
    }
  }
  return null;
}

/** Explains any thrown error; network failures get their own message. */
export function explainUnknown(err: unknown, ctx: ReasonContext): Explanation {
  const decoded = decodeError(err);
  if (decoded) return explainError(decoded.name, decoded.args, ctx);
  const msg = err instanceof Error ? err.message : String(err);
  if (/fetch|network|timeout|HTTP request failed/i.test(msg)) {
    return simple('NetworkError', 'Sem conexão com a rede', 'Não foi possível falar com a rede de teste agora.', 'Verifique a conexão e tente de novo em alguns segundos.');
  }
  if (/insufficient funds/i.test(msg)) {
    return simple('InsufficientGas', 'Sem saldo para taxa de rede', 'A carteira de teste ficou sem ETH de teste para pagar a taxa de rede.', 'Avise a equipe para recarregar as carteiras da demonstração.');
  }
  return explainError('', [], ctx);
}
