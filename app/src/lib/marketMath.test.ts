import { describe, expect, it } from 'vitest';
import { DESIGN_EXAMPLE, WAD, compareTrade, describeTrade, priceBand, tradeNumbers } from './marketMath';
import { DEFAULT_SIM_PARAMS, forwardPrice, simulate } from './simAdapter';

describe('marketMath — design §7.2 worked example', () => {
  it('reproduces every exact figure from design §7.2', () => {
    const r = compareTrade(DESIGN_EXAMPLE);
    // 30 * 1.07 = 32.100 tUSD
    expect(r.gross).toBe(32_100n * 10n ** 15n);
    // 32.100 * 0.25% = 0.08025 tUSD
    expect(r.fee).toBe(80_250n * 10n ** 12n);
    // 32.100 - 0.08025 = 32.01975 tUSD
    expect(r.sellerNet).toBe(32_019_750n * 10n ** 12n);
    // Redeem: 30 * 1.08 * (1 - 0.015) = 31.914 tUSD
    expect(r.redeemValue).toBe(31_914n * 10n ** 15n);
    // Buy from structure: 30 * 1.08 * 1.01 = 32.724 tUSD
    expect(r.buyFromStructure).toBe(32_724n * 10n ** 15n);
    // Ana gains +0.10575 tUSD
    expect(r.sellerGain).toBe(105_750n * 10n ** 12n);
    // Bruno saves 0.624 tUSD
    expect(r.buyerSaving).toBe(624n * 10n ** 15n);
    // Band [1.0476 ; 1.0908]
    expect(r.band.min).toBe(1_0476n * 10n ** 14n);
    expect(r.band.max).toBe(1_0908n * 10n ** 14n);
    expect(r.inBand).toBe(true);
  });

  it('rounds fee UP in favour of the structure and keeps sellerNet + fee == gross', () => {
    // 1 wei * 25 bps / 10_000 -> rounds up to 1 wei fee
    const t = tradeNumbers({ amount: 1n, price: WAD, feeBps: 25n });
    expect(t.gross).toBe(1n);
    expect(t.fee).toBe(1n);
    expect(t.sellerNet).toBe(0n);
    expect(t.sellerNet + t.fee).toBe(t.gross);

    // 10_001 wei * 1 bps / 10_000 = 1.0001 -> rounds up to 2 wei
    const t2 = tradeNumbers({ amount: 10_001n, price: WAD, feeBps: 1n });
    expect(t2.fee).toBe(2n);
    expect(t2.sellerNet).toBe(9_999n);
  });

  it('checks band boundaries inclusively at edge and rejects 1 wei outside', () => {
    const band = priceBand(DESIGN_EXAMPLE.screen, 300n, 100n);
    expect(compareTrade({ ...DESIGN_EXAMPLE, price: band.min }).inBand).toBe(true);
    expect(compareTrade({ ...DESIGN_EXAMPLE, price: band.max }).inBand).toBe(true);
    expect(compareTrade({ ...DESIGN_EXAMPLE, price: band.min - 1n }).inBand).toBe(false);
    expect(compareTrade({ ...DESIGN_EXAMPLE, price: band.max + 1n }).inBand).toBe(false);
  });

  it('formats the step-by-step display in pt-BR', () => {
    const rows = describeTrade(DESIGN_EXAMPLE, 'tEUR', 'tUSD');
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r.value]));
    expect(byLabel['Cotação de tela']).toBe('1,0800');
    expect(byLabel['Banda aceita']).toBe('1,0476 a 1,0908');
    expect(byLabel['Preço proposto']).toBe('dentro da banda');
    expect(byLabel['Valor bruto']).toBe('32,1 tUSD');
    expect(byLabel['Taxa da estrutura (vendedor paga)']).toBe('0,08025 tUSD');
    expect(byLabel['Vendedor recebe']).toBe('32,01975 tUSD');
    expect(byLabel['Se resgatasse na estrutura']).toBe('31,914 tUSD');
    expect(byLabel['Se o comprador comprasse da estrutura']).toBe('32,724 tUSD');
    expect(byLabel['Vendedor ganha vendendo em vez de resgatar']).toBe('0,10575 tUSD');
    expect(byLabel['Comprador economiza']).toBe('0,624 tUSD');
  });
});

describe('simAdapter — deterministic economics simulator', () => {
  it('is deterministic for a given seed', () => {
    const a = simulate(DEFAULT_SIM_PARAMS, 2026);
    const b = simulate(DEFAULT_SIM_PARAMS, 2026);
    expect(a).toEqual(b);
  });

  it('preserves custody and improves exit price without draining primary inflows', () => {
    const r = simulate(DEFAULT_SIM_PARAMS, 2026);
    expect(r.withSecondary.assetsUnderCustody).toBeGreaterThan(r.withoutSecondary.assetsUnderCustody);
    expect(r.withSecondary.avgExitPrice).toBeGreaterThan(r.withoutSecondary.avgExitPrice);
    expect(r.withSecondary.secondaryVolume).toBeGreaterThan(0);
    // Primary inflows stay strong (>75% of no-secondary volume) because supply is bounded by exiters
    expect(r.primaryRetentionPct).toBeGreaterThan(75);
  });

  it('computes covered interest parity forward price accurately', () => {
    // 1.08 * (1 + 0.045 * 90/365) / (1 + 0.025 * 90/365) ≈ 1.0853
    const f = forwardPrice(1.08, 0.045, 0.025, 90);
    expect(f).toBeGreaterThan(1.084);
    expect(f).toBeLessThan(1.086);
  });
});
