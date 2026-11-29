/**
 * The secondary-market numbers shown before signing (design §7). All values are 18-decimal bigints.
 * Fee is rounded UP in favour of the structure; sellerNet = gross − fee (same as the contract).
 */
import { fmtAmount, fmtBps, fmtPrice } from './format';

export const WAD = 10n ** 18n;
const BPS = 10_000n;

const ceilDiv = (a: bigint, b: bigint) => (a === 0n ? 0n : (a - 1n) / b + 1n);

export interface TradeInput {
  amount: bigint; // sellToken units
  price: bigint; // payToken per 1 sellToken, 1e18 scaled
  feeBps: bigint;
}

export function tradeNumbers({ amount, price, feeBps }: TradeInput) {
  const gross = (amount * price) / WAD;
  const fee = ceilDiv(gross * feeBps, BPS);
  return { gross, fee, sellerNet: gross - fee };
}

/** Band [S × (1 − maxDiscount), S × (1 + maxPremium)]. */
export function priceBand(screen: bigint, maxDiscountBps: bigint, maxPremiumBps: bigint) {
  return { min: (screen * (BPS - maxDiscountBps)) / BPS, max: (screen * (BPS + maxPremiumBps)) / BPS };
}

/** Early-exit penalty p(t) = p_max × days left / term, in bps (kept as a fraction: numerator over term). */
export function penaltyBps(pMaxBps: bigint, daysRemaining: bigint, termDays: bigint): { num: bigint; den: bigint } {
  return { num: pMaxBps * daysRemaining, den: termDays };
}

export interface Comparison extends TradeInput {
  screen: bigint;
  primarySpreadBps: bigint; // s_p, also the band ceiling
  maxPenaltyBps: bigint; // p_max, also the band floor
  daysRemaining: bigint;
  termDays: bigint;
}

/** Everything in the worked example of design §7.2. */
export function compareTrade(c: Comparison) {
  const t = tradeNumbers(c);
  const p = penaltyBps(c.maxPenaltyBps, c.daysRemaining, c.termDays);
  const atScreen = (c.amount * c.screen) / WAD;
  // redeem = amount × S × (1 − p)
  const redeemValue = (atScreen * (BPS * p.den - p.num)) / (BPS * p.den);
  // buy from the structure = amount × S × (1 + s_p)
  const buyFromStructure = (atScreen * (BPS + c.primarySpreadBps)) / BPS;
  const band = priceBand(c.screen, c.maxPenaltyBps, c.primarySpreadBps);
  return {
    ...t,
    atScreen,
    redeemValue,
    buyFromStructure,
    band,
    inBand: c.price >= band.min && c.price <= band.max,
    sellerGain: t.sellerNet - redeemValue,
    buyerSaving: buyFromStructure - t.gross,
    /** discount vs screen in millionths (9259 = 0,9259% below screen; negative = above) */
    discountBps: ((c.screen - c.price) * BPS * 100n) / c.screen,
    penalty: p,
  };
}

export interface Row {
  label: string;
  formula: string;
  value: string;
}

/** The step-by-step rows shown on the Mercado and Economia screens. */
export function describeTrade(c: Comparison, sell = 'tEUR', pay = 'tUSD'): Row[] {
  const r = compareTrade(c);
  const penaltyPct = Number(r.penalty.num) / Number(r.penalty.den) / 100;
  const pctPt = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}%`;
  const amt = fmtAmount(c.amount);
  const S = fmtPrice(c.screen);
  const discount = Number(r.discountBps) / 10_000;
  return [
    { label: 'Cotação de tela', formula: `1 ${sell} = ${S} ${pay}`, value: `${S}` },
    {
      label: 'Banda aceita',
      formula: `[${S} × (1 − ${fmtBps(c.maxPenaltyBps)}) ; ${S} × (1 + ${fmtBps(c.primarySpreadBps)})]`,
      value: `${fmtPrice(r.band.min)} a ${fmtPrice(r.band.max)}`,
    },
    {
      label: 'Preço proposto',
      formula: `${fmtPrice(c.price)} (${pctPt(Math.abs(discount))} ${discount >= 0 ? 'abaixo' : 'acima'} da tela)`,
      value: r.inBand ? 'dentro da banda' : 'fora da banda',
    },
    { label: 'Valor bruto', formula: `${amt} × ${fmtPrice(c.price)}`, value: `${fmtAmount(r.gross)} ${pay}` },
    { label: 'Taxa da estrutura (vendedor paga)', formula: `${fmtAmount(r.gross)} × ${fmtBps(c.feeBps)}, arredondada para cima`, value: `${fmtAmount(r.fee, 18)} ${pay}` },
    { label: 'Vendedor recebe', formula: `${fmtAmount(r.gross)} − ${fmtAmount(r.fee, 18)}`, value: `${fmtAmount(r.sellerNet, 18)} ${pay}` },
    {
      label: 'Se resgatasse na estrutura',
      formula: `${amt} × ${S} × (1 − ${pctPt(penaltyPct)}) · penalidade ${fmtBps(c.maxPenaltyBps)} × ${c.daysRemaining}/${c.termDays} dias`,
      value: `${fmtAmount(r.redeemValue, 18)} ${pay}`,
    },
    {
      label: 'Se o comprador comprasse da estrutura',
      formula: `${amt} × ${S} × (1 + ${fmtBps(c.primarySpreadBps)})`,
      value: `${fmtAmount(r.buyFromStructure, 18)} ${pay}`,
    },
    { label: 'Vendedor ganha vendendo em vez de resgatar', formula: 'recebe − resgate', value: `${fmtAmount(r.sellerGain, 18)} ${pay}` },
    { label: 'Comprador economiza', formula: 'compra na estrutura − valor bruto', value: `${fmtAmount(r.buyerSaving, 18)} ${pay}` },
  ];
}

/** Design §7.2 constants (fictitious), used as defaults in the UI. */
export const DESIGN_EXAMPLE: Comparison = {
  amount: 30n * WAD,
  price: 107n * 10n ** 16n, // 1.0700
  feeBps: 25n,
  screen: 108n * 10n ** 16n, // 1.0800
  primarySpreadBps: 100n,
  maxPenaltyBps: 300n,
  daysRemaining: 90n,
  termDays: 180n,
};
