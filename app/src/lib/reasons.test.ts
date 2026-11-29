import { describe, expect, it } from 'vitest';
import { BaseError, ContractFunctionRevertedError, encodeErrorResult } from 'viem';
import {
  ALL_ERRORS,
  Reason,
  STATUS,
  decodeError,
  explainError,
  explainReasons,
  explainUnknown,
  type ReasonContext,
} from './reasons';
import { RestrictedTokenAbi } from '../generated/abis';
import { codeToBytes2 } from './format';

const WAD = 10n ** 18n;
const ADDR = '0x0000000000000000000000000000000000000001';
// 2026-11-28 15:00:00 UTC (12:00:00 BRT)
const NOW = Math.floor(Date.UTC(2026, 10, 28, 15, 0, 0) / 1000);
// 2026-12-10 15:00:00 UTC -> exactly 12 days after NOW, 10/12/2026 in BRT
const UNLOCKS_12D = NOW + 12 * 86400;
const EXPIRED = Math.floor(Date.UTC(2026, 10, 20, 15, 0, 0) / 1000);

const baseCtx: ReasonContext = {
  now: NOW,
  symbol: 'COTA',
  allowedJurisdictions: ['BR', 'PT', 'ES', 'GB'],
};

describe('explainError — every custom error', () => {
  // ---- Token rules (design §3 / §4)
  it('TokenPaused', () => {
    const r = explainError('TokenPaused', [], baseCtx);
    expect(r.code).toBe('TokenPaused');
    expect(r.reason).toContain('temporariamente suspensas');
    expect(r.action).toContain('saldo não foi alterado');
  });

  it('EnforcedPause (OpenZeppelin)', () => {
    const r = explainError('EnforcedPause', [], baseCtx);
    expect(r.code).toBe('EnforcedPause');
    expect(r.reason).toContain('temporariamente suspensas');
  });

  it('SenderNotApproved', () => {
    const r = explainError('SenderNotApproved', [ADDR, STATUS.None], baseCtx);
    expect(r.code).toBe('SenderNotApproved');
    expect(r.reason).toContain('ainda não está aprovada');
    expect(r.action).toContain('Conclua o cadastro');
  });

  it('SenderApprovalExpired', () => {
    const r = explainError('SenderApprovalExpired', [ADDR, BigInt(EXPIRED)], baseCtx);
    expect(r.code).toBe('SenderApprovalExpired');
    expect(r.reason).toBe('Sua verificação venceu em 20/11/2026.');
    expect(r.action).toContain('Refaça a verificação');
  });

  it('RecipientNotApproved (never registered)', () => {
    const r = explainError('RecipientNotApproved', [ADDR, STATUS.None], baseCtx);
    expect(r.code).toBe('RecipientNotApproved');
    expect(r.reason).toBe('A carteira de destino não está aprovada para receber este ativo.');
    expect(r.action).toContain('concluir o cadastro');
  });

  it('RecipientNotApproved (suspended / revoked)', () => {
    const r = explainError('RecipientNotApproved', [ADDR, STATUS.Suspended], baseCtx);
    expect(r.code).toBe('RecipientNotApproved');
    expect(r.reason).toBe('A carteira de destino precisa de nova aprovação.');
    expect(r.action).toContain('procurar a gestora');
  });

  it('RecipientNotApproved uses custom recipientRole in market settlement', () => {
    const r = explainError('RecipientNotApproved', [ADDR, STATUS.Suspended], { ...baseCtx, recipientRole: 'compradora' });
    expect(r.reason).toBe('A carteira compradora precisa de nova aprovação.');
  });

  it('RecipientApprovalExpired', () => {
    const r = explainError('RecipientApprovalExpired', [ADDR, BigInt(EXPIRED)], baseCtx);
    expect(r.code).toBe('RecipientApprovalExpired');
    expect(r.reason).toBe('A verificação da carteira de destino venceu em 20/11/2026.');
  });

  it('JurisdictionNotAllowed', () => {
    const r = explainError('JurisdictionNotAllowed', [ADDR, codeToBytes2('US')], baseCtx);
    expect(r.code).toBe('JurisdictionNotAllowed');
    expect(r.reason).toContain('Estados Unidos (US)');
    expect(r.action).toContain('Brasil (BR)');
    expect(r.action).toContain('Portugal (PT)');
  });

  it('LockupActive computes days and date', () => {
    const r = explainError('LockupActive', [ADDR, BigInt(UNLOCKS_12D)], baseCtx);
    expect(r.code).toBe('LockupActive');
    expect(r.reason).toBe('Este ativo ainda está em período de carência.');
    expect(r.action).toBe('Faltam 12 dias (liberação em 10/12/2026).');
  });

  it('ConcentrationLimitExceeded computes remaining room', () => {
    const r = explainError('ConcentrationLimitExceeded', [ADDR, 12_000n * WAD, 10_000n * WAD], {
      ...baseCtx,
      symbol: undefined,
      recipientBalance: 8_000n * WAD,
    });
    expect(r.code).toBe('ConcentrationLimitExceeded');
    expect(r.reason).toContain('passaria do limite por pessoa');
    expect(r.action).toBe('O máximo que ela pode receber agora é 2.000.');
  });

  // ---- Token config errors
  it('NoPendingConfig', () => {
    expect(explainError('NoPendingConfig', [], baseCtx).code).toBe('NoPendingConfig');
  });

  it('ConfigNotReady', () => {
    const r = explainError('ConfigNotReady', [BigInt(NOW + 120)], baseCtx);
    expect(r.code).toBe('ConfigNotReady');
    expect(r.reason).toContain('28/11/2026');
  });

  it('LockupTooLong', () => {
    const r = explainError('LockupTooLong', [400n * 86400n, 365n * 86400n], baseCtx);
    expect(r.reason).toContain('365 dias');
  });

  it('InvalidMaxBalance', () => {
    expect(explainError('InvalidMaxBalance', [], baseCtx).reason).toContain('maior que zero');
  });

  it('InvalidAttestor', () => {
    expect(explainError('InvalidAttestor', [], baseCtx).code).toBe('InvalidAttestor');
  });

  it('InvalidJurisdictionList', () => {
    expect(explainError('InvalidJurisdictionList', [], baseCtx).reason).toContain('1 a 32');
  });

  it('InvalidConfigDelay', () => {
    expect(explainError('InvalidConfigDelay', [10n], baseCtx).code).toBe('InvalidConfigDelay');
  });

  it('InvalidAcquisitionDate', () => {
    expect(explainError('InvalidAcquisitionDate', [BigInt(NOW + 100)], baseCtx).reason).toContain('futuro');
  });

  // ---- Registry errors
  it('ZeroAddress', () => {
    expect(explainError('ZeroAddress', [], baseCtx).code).toBe('ZeroAddress');
  });

  it('InvalidJurisdiction', () => {
    expect(explainError('InvalidJurisdiction', [], baseCtx).code).toBe('InvalidJurisdiction');
  });

  it('InvalidValidity', () => {
    expect(explainError('InvalidValidity', [], baseCtx).code).toBe('InvalidValidity');
  });

  it('NotApproved', () => {
    expect(explainError('NotApproved', [ADDR], baseCtx).code).toBe('NotApproved');
  });

  // ---- Market errors (design §5.4)
  it('OfferNotOpen', () => {
    const r = explainError('OfferNotOpen', [1n, 2], baseCtx);
    expect(r.reason).toContain('liquidada');
  });

  it('OfferExpired', () => {
    expect(explainError('OfferExpired', [1n, BigInt(EXPIRED)], baseCtx).reason).toContain('20/11/2026');
  });

  it('ProposalNotPending', () => {
    expect(explainError('ProposalNotPending', [1n, 4], baseCtx).reason).toContain('anulada');
  });

  it('ProposalExpired', () => {
    expect(explainError('ProposalExpired', [1n, BigInt(EXPIRED)], baseCtx).reason).toContain('20/11/2026');
  });

  it('ProposalNotForOffer', () => {
    expect(explainError('ProposalNotForOffer', [1n, 2n], baseCtx).code).toBe('ProposalNotForOffer');
  });

  it('NotOfferOwner', () => {
    expect(explainError('NotOfferOwner', [1n, ADDR], baseCtx).code).toBe('NotOfferOwner');
  });

  it('NotProposalOwner', () => {
    expect(explainError('NotProposalOwner', [1n, ADDR], baseCtx).code).toBe('NotProposalOwner');
  });

  it('SelfTrade', () => {
    expect(explainError('SelfTrade', [], baseCtx).reason).toContain('própria oferta');
  });

  it('SameToken', () => {
    expect(explainError('SameToken', [], baseCtx).code).toBe('SameToken');
  });

  it('InvalidAmount', () => {
    expect(explainError('InvalidAmount', [], baseCtx).code).toBe('InvalidAmount');
  });

  it('InvalidExpiry', () => {
    expect(explainError('InvalidExpiry', [BigInt(EXPIRED)], baseCtx).code).toBe('InvalidExpiry');
  });

  it('InvalidPrice', () => {
    expect(explainError('InvalidPrice', [], baseCtx).code).toBe('InvalidPrice');
  });

  it('PriceOutOfBand formats price and bounds', () => {
    const r = explainError('PriceOutOfBand', [102n * 10n ** 16n, 10476n * 10n ** 14n, 10908n * 10n ** 14n], baseCtx);
    expect(r.reason).toContain('1,0200');
    expect(r.reason).toContain('1,0476');
    expect(r.reason).toContain('1,0908');
  });

  it('NoPendingMarketConfig', () => {
    expect(explainError('NoPendingMarketConfig', [], baseCtx).code).toBe('NoPendingMarketConfig');
  });

  it('MarketConfigNotReady', () => {
    expect(explainError('MarketConfigNotReady', [BigInt(NOW + 120)], baseCtx).reason).toContain('28/11/2026');
  });

  it('MarketConfigOutOfBounds', () => {
    expect(explainError('MarketConfigOutOfBounds', [], baseCtx).reason).toContain('1%');
  });

  // ---- Oracle errors
  it('QuoteStale', () => {
    const r = explainError('QuoteStale', [ADDR, ADDR, BigInt(EXPIRED)], baseCtx);
    expect(r.reason).toContain('desatualizada');
    expect(r.reason).toContain('20/11/2026');
  });

  it('QuoteMissing', () => {
    expect(explainError('QuoteMissing', [ADDR, ADDR], baseCtx).code).toBe('QuoteMissing');
  });

  it('InvalidMaxQuoteAge', () => {
    expect(explainError('InvalidMaxQuoteAge', [10n], baseCtx).code).toBe('InvalidMaxQuoteAge');
  });

  // ---- ReserveAttestor errors (design §8)
  it('AttestationMissing', () => {
    expect(explainError('AttestationMissing', [ADDR], baseCtx).code).toBe('AttestationMissing');
  });

  it('AttestationExpired', () => {
    const r = explainError('AttestationExpired', [ADDR, BigInt(EXPIRED)], baseCtx);
    expect(r.reason).toContain('Lastro sem atestação válida desde 20/11/2026');
  });

  it('CoverageBelowMinimum computes remaining mint room', () => {
    const r = explainError('CoverageBelowMinimum', [ADDR, 1_500n * WAD, 1_200n * WAD], {
      ...baseCtx,
      amount: 500n * WAD,
    });
    expect(r.action).toContain('200 COTA');
  });

  it('MintingIsHalted explains transfers keep working', () => {
    const r = explainError('MintingIsHalted', [ADDR], baseCtx);
    expect(r.reason).toContain('emissões estão suspensas');
    expect(r.action).toContain('Transferências entre clientes seguem normais');
  });

  it('InvalidAttestation', () => {
    expect(explainError('InvalidAttestation', [], baseCtx).code).toBe('InvalidAttestation');
  });

  // ---- OpenZeppelin errors
  it('AccessControlUnauthorizedAccount', () => {
    expect(explainError('AccessControlUnauthorizedAccount', [ADDR, '0x00'], baseCtx).action).toContain('Gestora');
  });

  it('ExpectedPause', () => {
    expect(explainError('ExpectedPause', [], baseCtx).code).toBe('ExpectedPause');
  });

  it('ERC20InsufficientBalance', () => {
    const r = explainError('ERC20InsufficientBalance', [ADDR, 10n * WAD, 30n * WAD], {
      ...baseCtx,
      symbol: 'tEUR',
      senderRole: 'vendedora',
    });
    expect(r.reason).toContain('A pessoa vendedora não tem mais saldo suficiente');
    expect(r.reason).toContain('10 tEUR');
    expect(r.reason).toContain('30 tEUR');
  });

  it('ERC20InsufficientAllowance', () => {
    expect(explainError('ERC20InsufficientAllowance', [ADDR, 0n, 30n * WAD], baseCtx).code).toBe('ERC20InsufficientAllowance');
  });

  it('ERC20InvalidReceiver & ERC20InvalidSender', () => {
    expect(explainError('ERC20InvalidReceiver', [ADDR], baseCtx).code).toBe('ERC20InvalidReceiver');
    expect(explainError('ERC20InvalidSender', [ADDR], baseCtx).code).toBe('ERC20InvalidSender');
  });

  it('ReentrancyGuardReentrantCall', () => {
    expect(explainError('ReentrancyGuardReentrantCall', [], baseCtx).code).toBe('ReentrancyGuardReentrantCall');
  });

  it('covers every custom error declared in ALL_ERRORS', () => {
    for (const item of ALL_ERRORS) {
      if (item.type !== 'error') continue;
      // Supply safe dummy args of matching arity
      const args = item.inputs.map((inp) => {
        if (inp.type === 'address') return ADDR;
        if (inp.type === 'bytes2') return codeToBytes2('US');
        if (inp.type.startsWith('bytes')) return '0x00';
        return 1n;
      });
      const explained = explainError(item.name, args, baseCtx);
      expect(explained.reason, `unmapped ABI error: ${item.name}`).not.toContain('não mapeado');
    }
  });
});

describe('explainReasons — checkTransfer bitmask', () => {
  it('returns empty list when mask is 0', () => {
    expect(explainReasons(0n, baseCtx)).toEqual([]);
  });

  it('decodes multiple simultaneous reasons in evaluation order (suspended + lockup + concentration)', () => {
    const mask = Reason.SENDER_NOT_APPROVED | Reason.LOCKUP_ACTIVE | Reason.CONCENTRATION_LIMIT;
    const list = explainReasons(mask, {
      ...baseCtx,
      senderUnlocksAt: UNLOCKS_12D,
      recipientBalance: 9_500n * WAD,
      maxBalance: 10_000n * WAD,
    });
    expect(list.map((x) => x.code)).toEqual(['SenderNotApproved', 'LockupActive', 'ConcentrationLimitExceeded']);
    expect(list[1].action).toBe('Faltam 12 dias (liberação em 10/12/2026).');
    expect(list[2].action).toBe('O máximo que ela pode receber agora é 500 COTA.');
  });

  it('decodes all 8 flags when every bit is set', () => {
    const all =
      Reason.PAUSED |
      Reason.SENDER_NOT_APPROVED |
      Reason.SENDER_EXPIRED |
      Reason.RECIPIENT_NOT_APPROVED |
      Reason.RECIPIENT_EXPIRED |
      Reason.JURISDICTION_NOT_ALLOWED |
      Reason.LOCKUP_ACTIVE |
      Reason.CONCENTRATION_LIMIT;
    const list = explainReasons(all, {
      ...baseCtx,
      senderValidUntil: EXPIRED,
      recipientStatus: STATUS.Suspended,
      recipientValidUntil: EXPIRED,
      recipientJurisdiction: 'US',
      senderUnlocksAt: UNLOCKS_12D,
      recipientBalance: 10_000n * WAD,
      maxBalance: 10_000n * WAD,
    });
    expect(list).toHaveLength(8);
    expect(list[3].reason).toContain('precisa de nova aprovação');
    expect(list[7].action).toContain('já está no limite');
  });
});

describe('decodeError & explainUnknown', () => {
  it('decodes raw encoded custom error inside a viem ContractFunctionRevertedError', () => {
    const raw = encodeErrorResult({
      abi: RestrictedTokenAbi,
      errorName: 'LockupActive',
      args: [ADDR, BigInt(UNLOCKS_12D)],
    });
    const reverted = new ContractFunctionRevertedError({
      abi: RestrictedTokenAbi,
      data: raw,
      functionName: 'transfer',
    });
    const wrapped = new BaseError('outer', { cause: reverted });
    const dec = decodeError(wrapped);
    expect(dec?.name).toBe('LockupActive');
    const exp = explainUnknown(wrapped, baseCtx);
    expect(exp.action).toBe('Faltam 12 dias (liberação em 10/12/2026).');
  });

  it('maps network errors cleanly', () => {
    const exp = explainUnknown(new Error('HTTP request failed: fetch timeout'), baseCtx);
    expect(exp.code).toBe('NetworkError');
  });
});
