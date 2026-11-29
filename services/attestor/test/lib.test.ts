import { describe, expect, it } from "vitest";
import { keccak256, parseUnits, stringToBytes } from "viem";
import {
  MAX_UINT256,
  buildReport,
  canonicalJson,
  coverageBps,
  fmtBps,
  maxSupply,
  remainingMintable,
  reportHash,
  validateCustodian,
  wouldHalt,
} from "../src/lib.js";

const e18 = (n: string) => parseUnits(n, 18);

describe("coverage (mirrors ReserveAttestor)", () => {
  it("is infinite with zero supply", () => {
    expect(coverageBps(0n, 0n)).toBe(MAX_UINT256);
    expect(fmtBps(MAX_UINT256)).toContain("infinita");
  });

  it("rounds down", () => {
    expect(coverageBps(e18("1000") - 1n, e18("1000"))).toBe(9_999n);
    expect(coverageBps(e18("1000"), e18("1000"))).toBe(10_000n);
    expect(coverageBps(e18("1000000"), e18("150"))).toBe(66_666_666n);
  });

  it("halts exactly below the minimum, not at it", () => {
    expect(wouldHalt(e18("1000"), e18("1000"), 10_000n)).toBe(false);
    expect(wouldHalt(e18("1000") - 1n, e18("1000"), 10_000n)).toBe(true);
    expect(wouldHalt(0n, 0n, 10_000n)).toBe(false);
  });

  it("max supply matches the contract formula", () => {
    expect(maxSupply(e18("1100"), 11_000n)).toBe(e18("1000"));
    expect(maxSupply(e18("1000"), 10_000n)).toBe(e18("1000"));
    expect(remainingMintable({ reserve: e18("1000"), supply: e18("400"), minCoverageBps: 10_000n, halted: false })).toBe(
      e18("600"),
    );
    expect(remainingMintable({ reserve: e18("1000"), supply: e18("400"), minCoverageBps: 10_000n, halted: true })).toBe(0n);
  });
});

describe("report hash", () => {
  const base = {
    custodian: "Custodiante Ficticio",
    chainId: 31337,
    token: "0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9",
    symbol: "tEUR",
    position: { asset: "EUR", amount: "1000000" },
    asOf: new Date("2026-12-03T12:00:00.123Z"),
  };

  it("canonical JSON sorts keys and drops whitespace", () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 0 }], c: "x" } })).toBe('{"a":{"c":"x","d":[2,{"y":0,"z":1}]},"b":1}');
  });

  it("is deterministic and independent of key order", () => {
    const r = buildReport(base);
    const shuffled = Object.fromEntries(Object.entries(r).reverse()) as typeof r;
    expect(reportHash(shuffled)).toBe(reportHash(r));
    expect(reportHash(r)).toBe(keccak256(stringToBytes(canonicalJson(r))));
  });

  it("changes when the position changes", () => {
    const a = reportHash(buildReport(base));
    const b = reportHash(buildReport({ ...base, position: { asset: "EUR", amount: "999999" } }));
    expect(a).not.toBe(b);
  });

  it("normalises address case and time precision", () => {
    const r = buildReport(base);
    expect(r.token).toBe(base.token.toLowerCase());
    expect(r.asOf).toBe("2026-12-03T12:00:00Z");
    expect(r.amountWei).toBe(e18("1000000").toString());
  });
});

describe("custodian.json validation", () => {
  it("accepts decimals and rejects garbage", () => {
    expect(() => validateCustodian({ custodian: "x", positions: { tEUR: { asset: "EUR", amount: "10.5" } } })).not.toThrow();
    expect(() => validateCustodian({ custodian: "x", positions: { tEUR: { asset: "EUR", amount: "-1" } } })).toThrow();
    expect(() => validateCustodian({ custodian: "x", positions: { tEUR: { asset: "EUR", amount: "1e6" } } })).toThrow();
  });
});
