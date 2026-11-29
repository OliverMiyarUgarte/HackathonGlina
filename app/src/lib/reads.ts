import type { Address } from 'viem';
import { IdentityRegistryAbi, RestrictedTokenAbi } from '../generated/abis';
import { read } from './chain';
import { registryAddress, tokenAddress, type TokenSymbol } from './config';
import { bytes2ToCode } from './format';
import { explainReasons, type Explanation, type ReasonContext } from './reasons';

const TOKEN = RestrictedTokenAbi as never;

export interface InvestorInfo {
  status: number; // 0 None, 1 Approved, 2 Suspended
  jurisdiction: string;
  validUntil: number;
}

export async function investorOf(wallet: Address): Promise<InvestorInfo> {
  const r = await read<{ status: number; jurisdiction: string; validUntil: bigint }>(registryAddress!, IdentityRegistryAbi as never, 'investorOf', [wallet]);
  return { status: Number(r.status), jurisdiction: bytes2ToCode(r.jurisdiction), validUntil: Number(r.validUntil) };
}

export interface TokenConfig {
  lockupPeriod: number;
  maxBalancePerHolder: bigint;
  reserveAttestor: Address;
  allowedJurisdictions: string[];
}

export async function tokenConfig(sym: TokenSymbol): Promise<TokenConfig> {
  const c = await read<{ lockupPeriod: bigint; maxBalancePerHolder: bigint; reserveAttestor: Address; allowedJurisdictions: readonly string[] }>(
    tokenAddress(sym)!,
    TOKEN,
    'config',
  );
  return {
    lockupPeriod: Number(c.lockupPeriod),
    maxBalancePerHolder: c.maxBalancePerHolder,
    reserveAttestor: c.reserveAttestor,
    allowedJurisdictions: c.allowedJurisdictions.map(bytes2ToCode),
  };
}

export async function pendingTokenConfig(sym: TokenSymbol): Promise<{ cfg: TokenConfig; executableAt: number; exists: boolean }> {
  const [cfg, executableAt, exists] = await read<readonly [{ lockupPeriod: bigint; maxBalancePerHolder: bigint; reserveAttestor: Address; allowedJurisdictions: readonly string[] }, bigint, boolean]>(
    tokenAddress(sym)!,
    TOKEN,
    'pendingConfig',
  );
  return {
    cfg: {
      lockupPeriod: Number(cfg.lockupPeriod),
      maxBalancePerHolder: cfg.maxBalancePerHolder,
      reserveAttestor: cfg.reserveAttestor,
      allowedJurisdictions: cfg.allowedJurisdictions.map(bytes2ToCode),
    },
    executableAt: Number(executableAt),
    exists,
  };
}

export const balanceOf = (sym: TokenSymbol, a: Address) => read<bigint>(tokenAddress(sym)!, TOKEN, 'balanceOf', [a]);
export const lockedUntil = async (sym: TokenSymbol, a: Address) => Number(await read<bigint>(tokenAddress(sym)!, TOKEN, 'lockedUntil', [a]));
export const isPaused = (sym: TokenSymbol) => read<boolean>(tokenAddress(sym)!, TOKEN, 'paused');
export const totalSupply = (sym: TokenSymbol) => read<bigint>(tokenAddress(sym)!, TOKEN, 'totalSupply');

/**
 * Runs `checkTransfer` and gathers every value the messages need (dates, limit, balance, jurisdictions).
 * Returns the list of reasons (empty = allowed).
 */
export async function precheckTransfer(
  sym: TokenSymbol,
  from: Address,
  to: Address,
  amount: bigint,
  now: number,
  extra: Partial<ReasonContext> = {},
): Promise<Explanation[]> {
  const token = tokenAddress(sym)!;
  const [mask, sender, recipient, cfg, recipientBalance, unlocksAt] = await Promise.all([
    read<bigint>(token, TOKEN, 'checkTransfer', [from, to, amount]),
    investorOf(from),
    investorOf(to),
    tokenConfig(sym),
    balanceOf(sym, to),
    lockedUntil(sym, from),
  ]);
  if (mask === 0n) return [];
  return explainReasons(mask, {
    now,
    symbol: sym,
    amount,
    allowedJurisdictions: cfg.allowedJurisdictions,
    senderValidUntil: sender.validUntil,
    senderUnlocksAt: unlocksAt,
    recipientStatus: recipient.status,
    recipientValidUntil: recipient.validUntil,
    recipientJurisdiction: recipient.jurisdiction,
    recipientBalance,
    maxBalance: cfg.maxBalancePerHolder,
    ...extra,
  });
}

/** Context for decoding a reverted call on `sym` sent to `to` (dates and limits come from the error itself). */
export async function contextFor(sym: TokenSymbol, to: Address | undefined, amount: bigint | undefined, now: number): Promise<ReasonContext> {
  const [cfg, recipientBalance] = await Promise.all([tokenConfig(sym), to ? balanceOf(sym, to) : Promise.resolve(undefined)]);
  return { now, symbol: sym, amount, allowedJurisdictions: cfg.allowedJurisdictions, recipientBalance, maxBalance: cfg.maxBalancePerHolder };
}
