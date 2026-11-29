// Pure logic of the attestor service: no I/O, unit-tested in test/lib.test.ts.
import { keccak256, parseUnits, stringToBytes, formatUnits, type Hex } from "viem";

export const BPS = 10_000n;
export const MAX_UINT256 = 2n ** 256n - 1n;

export type Position = { asset: string; amount: string };
export type CustodianFile = {
  custodian: string;
  note?: string;
  positions: Record<string, Position>;
};

/** reserve * 10_000 / supply, rounded down; "infinite" (max uint) when nothing was issued. Mirrors ReserveAttestor. */
export function coverageBps(reserve: bigint, supply: bigint): bigint {
  if (supply === 0n) return MAX_UINT256;
  return (reserve * BPS) / supply;
}

/** Largest total supply the reserve covers at `minCoverageBps` (rounded down). Mirrors ReserveAttestor.maxSupplyFor. */
export function maxSupply(reserve: bigint, minCoverageBps: bigint): bigint {
  return (reserve * BPS) / minCoverageBps;
}

/** Same decision the contract takes in `attest`. */
export function wouldHalt(reserve: bigint, supply: bigint, minCoverageBps: bigint): boolean {
  return coverageBps(reserve, supply) < minCoverageBps;
}

/** JSON with keys sorted at every level and no whitespace, so the same report always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export type CustodyReport = {
  schema: "glina-d9/custody-report/v1";
  custodian: string;
  chainId: number;
  token: string; // address
  symbol: string;
  asset: string;
  amount: string; // decimal, human units
  amountWei: string; // 18 decimals
  asOf: string; // ISO-8601, UTC, second precision
};

export function buildReport(args: {
  custodian: string;
  chainId: number;
  token: string;
  symbol: string;
  position: Position;
  asOf: Date;
}): CustodyReport {
  return {
    schema: "glina-d9/custody-report/v1",
    custodian: args.custodian,
    chainId: args.chainId,
    token: args.token.toLowerCase(),
    symbol: args.symbol,
    asset: args.position.asset,
    amount: args.position.amount,
    amountWei: parseUnits(args.position.amount, 18).toString(),
    asOf: args.asOf.toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
}

/** keccak256 of the canonical JSON: what goes on-chain as `reportHash`. Anyone holding the report can recompute it. */
export function reportHash(report: CustodyReport): Hex {
  return keccak256(stringToBytes(canonicalJson(report)));
}

export function validateCustodian(file: CustodianFile): void {
  if (!file.custodian) throw new Error("custodian.json: campo 'custodian' ausente");
  for (const [symbol, p] of Object.entries(file.positions ?? {})) {
    if (!/^\d+(\.\d{1,18})?$/.test(p.amount)) {
      throw new Error(`custodian.json: posicao de ${symbol} invalida ("${p.amount}"); use numero decimal, ex. "1000000"`);
    }
  }
}

// ------------------------------------------------------------------ pt-BR formatting

const nf2 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function fmtAmount(wei: bigint): string {
  const [int, frac = ""] = formatUnits(wei, 18).split(".");
  const n = Number(`${int}.${frac.slice(0, 6)}`);
  return nf2.format(n);
}

export function fmtBps(bps: bigint): string {
  if (bps === MAX_UINT256) return "infinita (nada emitido)";
  return `${nf2.format(Number(bps) / 100)}%`;
}

export function fmtDate(unixSeconds: number): string {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(unixSeconds * 1000));
}

export function summaryLine(args: {
  symbol: string;
  reserve: bigint;
  supply: bigint;
  minCoverageBps: bigint;
  halted: boolean;
  validUntil: number;
}): string {
  const cov = coverageBps(args.reserve, args.supply);
  const status = args.halted
    ? "EMISSAO PAUSADA (lastro abaixo do minimo; transferencias entre clientes continuam normais)"
    : "emissao liberada";
  return (
    `${args.symbol}: reserva ${fmtAmount(args.reserve)} · emitido ${fmtAmount(args.supply)} · ` +
    `cobertura ${fmtBps(cov)} (minimo ${fmtBps(args.minCoverageBps)}) → ${status}. ` +
    `Atestacao valida ate ${fmtDate(args.validUntil)} (horario de Brasilia). ` +
    `Ainda pode ser emitido: ${fmtAmount(remainingMintable(args))}.`
  );
}

export function remainingMintable(args: { reserve: bigint; supply: bigint; minCoverageBps: bigint; halted: boolean }): bigint {
  if (args.halted) return 0n;
  const max = maxSupply(args.reserve, args.minCoverageBps);
  return max > args.supply ? max - args.supply : 0n;
}
