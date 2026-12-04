import { expect, it } from "vitest"
import { demoParams, exitPrices, settle, simulate } from "../src/index"

it("reproduz o exemplo de Ana e Bruno em wei", () => {
  const unit = 10n ** 18n
  const trade = settle(30n * unit, 107n * unit / 100n, 25n)
  expect(trade).toEqual({ gross: 32100000000000000000n, fee: 80250000000000000n,
    sellerNet: 32019750000000000000n })
  const q = exitPrices(demoParams, 90)
  expect(q.primary * 30).toBeCloseTo(32.724, 12)
  expect(q.redemption * 30).toBeCloseTo(31.914, 12)
  expect(q.bandMin).toBeCloseTo(1.0476, 12)
  expect(q.bandMax).toBeCloseTo(1.0908, 12)
  expect(settle(401n, unit, 25n).fee).toBe(2n)
})

it("repete a trajetória para a mesma semente", () => {
  const a = simulate(demoParams, 42)
  expect(simulate(demoParams, 42)).toEqual(a)
  expect(simulate(demoParams, 43)).not.toEqual(a)
})

it("preserva ao menos 80% das compras primárias no cenário de referência", () => {
  for (const seed of [1, 42, 2026, 84532]) {
    const { withoutMarket: a, withMarket: b } = simulate(demoParams, seed)
    expect(b.secondaryVolume).toBeGreaterThan(0)
    expect(b.primaryPurchases).toBeGreaterThanOrEqual(0.8 * a.primaryPurchases)
    expect(b.primaryPurchases + b.secondaryVolume).toBe(a.primaryPurchases)
    expect(b.assetsUnderCustody).toBe(b.primaryPurchases - b.redemptions)
    expect(b.exits).toBe(a.exits)
    expect(b.averageExitProceeds).toBeGreaterThanOrEqual(a.averageExitProceeds)
  }
})

it("aplica o câmbio a termo, a banda e o preço de resgate", () => {
  const q = exitPrices(demoParams, 90)
  expect(q.forward).toBeCloseTo(1.08 * (1 + 0.025 * 90 / 365) / (1 + 0.04 * 90 / 365), 14)
  const costly = { ...demoParams, quoteInterest: 1000 }
  const { withMarket, withoutMarket } = simulate(costly, 42)
  expect(withMarket).toEqual(withoutMarket)
})

it("sem entrada ou sem saída, não há negociação", () => {
  const noEntry = simulate({ ...demoParams, dailyEntryRate: 0 }, 42)
  expect(noEntry.withMarket.assetsUnderCustody).toBe(0)
  expect(noEntry.withMarket.averageExitProceeds).toBe(0)
  const noExit = simulate({ ...demoParams, dailyExitRate: 0 }, 42)
  expect(noExit.withMarket).toEqual(noExit.withoutMarket)
  expect(() => simulate({ ...demoParams, termDays: 0 }, 42)).toThrow(RangeError)
})

// Structural bound behind the H5 argument: every secondary trade needs a client who is leaving,
// so the market can only move existing positions; it never removes demand or custody.
it("o secundário só substitui emissão por saída, para qualquer semente e taxa", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const p = { ...demoParams, dailyEntryRate: 0.002 + (seed % 10) * 0.002, dailyExitRate: 0.0005 + (seed % 7) * 0.002 }
    const { withoutMarket: a, withMarket: b } = simulate(p, seed)
    expect(b.primaryPurchases + b.secondaryVolume).toBe(a.primaryPurchases)
    expect(b.secondaryVolume).toBeLessThanOrEqual(a.exits)
    expect(b.exits).toBe(a.exits)
    expect(b.assetsUnderCustody).toBe(a.assetsUnderCustody)
  }
})
