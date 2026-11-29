import { formatUnits } from 'viem';

export const TZ = 'America/Sao_Paulo';

const COUNTRY: Record<string, string> = {
  BR: 'Brasil',
  PT: 'Portugal',
  ES: 'Espanha',
  GB: 'Reino Unido',
  US: 'Estados Unidos',
  XX: 'XX (fictícia)',
};

export function countryName(code: string): string {
  return COUNTRY[code] ? `${COUNTRY[code]} (${code})` : code;
}

/** "Brasil, Portugal e Espanha" */
export function listPt(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`;
}

/** bytes2 hex ("0x4252") -> "BR". Accepts plain strings too. */
export function bytes2ToCode(value: string): string {
  if (!value.startsWith('0x')) return value;
  const hex = value.slice(2).padEnd(4, '0');
  const chars = [hex.slice(0, 2), hex.slice(2, 4)].map((h) => parseInt(h, 16)).filter((c) => c > 0);
  return String.fromCharCode(...chars);
}

/** "BR" -> "0x4252" */
export function codeToBytes2(code: string): `0x${string}` {
  const c = code.trim().toUpperCase();
  return `0x${[...c.padEnd(2, '\0').slice(0, 2)].map((ch) => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('')}`;
}

/** 18-decimal bigint -> pt-BR number, e.g. 2000e18 -> "2.000", 32.01975e18 -> "32,01975". */
export function fmtAmount(value: bigint, maxDecimals = 6, decimals = 18): string {
  const negative = value < 0n;
  const raw = formatUnits(negative ? -value : value, decimals);
  const [int, frac = ''] = raw.split('.');
  const intPt = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const fracTrim = frac.slice(0, maxDecimals).replace(/0+$/, '');
  return `${negative ? '−' : ''}${intPt}${fracTrim ? `,${fracTrim}` : ''}`;
}

/** Price with a fixed number of decimals, e.g. 1.07e18 -> "1,0700". */
export function fmtPrice(value: bigint, decimals = 4): string {
  const scale = 10n ** BigInt(18 - decimals);
  const rounded = (value + scale / 2n) / scale;
  const s = rounded.toString().padStart(decimals + 1, '0');
  const int = s.slice(0, -decimals).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${int},${s.slice(-decimals)}`;
}

/** Basis points -> "0,25%" */
export function fmtBps(bps: bigint | number): string {
  const n = Number(bps) / 100;
  return `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
}

/** Parses "1.234,56" or "1234.56" into an 18-decimal bigint. Returns null when invalid. */
export function parseAmount(input: string, decimals = 18): bigint | null {
  let s = input.trim().replace(/\s/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [int, frac = ''] = s.split('.');
  if (frac.length > decimals) return null;
  return BigInt(int) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0');
}

export function fmtDate(unix: number | bigint): string {
  return new Date(Number(unix) * 1000).toLocaleDateString('pt-BR', { timeZone: TZ });
}

export function fmtDateTime(unix: number | bigint): string {
  return new Date(Number(unix) * 1000).toLocaleString('pt-BR', {
    timeZone: TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Whole days left until `target`, rounded up (a lock-up ending tomorrow morning is "1 dia"). */
export function daysLeft(now: number, target: number): number {
  return Math.max(0, Math.ceil((target - now) / 86400));
}

/** "Faltam 12 dias (liberação em 10/12/2026)" */
export function lockupCountdown(now: number, unlocksAt: number): string {
  const d = daysLeft(now, unlocksAt);
  const when = `liberação em ${fmtDate(unlocksAt)}`;
  if (unlocksAt - now < 86400) return `Falta menos de 1 dia (${when} às ${fmtDateTime(unlocksAt).split(' ').pop()})`;
  return `${d === 1 ? 'Falta 1 dia' : `Faltam ${d} dias`} (${when})`;
}

/** "1 min 05 s" style countdown for the 120 s rule delay. */
export function fmtCountdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  if (s >= 3600) return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min`;
  if (s >= 60) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
  return `${s} s`;
}

export function shortAddr(a: string): string {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}
