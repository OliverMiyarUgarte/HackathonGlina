/** Monetary amounts per client in the simulation are for one base token.
 * Rates are fractions (0.01 = 1%). Time uses calendar days and an ACT/365 year.
 */
export interface SimulationParams {
  screenQuote: number
  primarySpread: number
  maxPenalty: number
  termDays: number
  secondaryFee: number
  clients: number
  dailyEntryRate: number
  dailyExitRate: number
  baseInterest: number
  quoteInterest: number
}

export const demoParams: Readonly<SimulationParams> = {
  screenQuote: 1.08, primarySpread: 0.01, maxPenalty: 0.03, termDays: 180,
  secondaryFee: 0.0025, clients: 1000, dailyEntryRate: 0.008,
  dailyExitRate: 0.0015, baseInterest: 0.04, quoteInterest: 0.025,
}

export interface Scenario {
  structureRevenue: number
  assetsUnderCustody: number
  primaryPurchases: number
  averageExitProceeds: number
  secondaryVolume: number
  redemptions: number
  exits: number
}

/** EVM-equivalent settlement, including upward fee rounding in quote-token wei. */
export function settle(amountWei: bigint, priceWad: bigint, feeBps: bigint) {
  if (amountWei <= 0n || priceWad <= 0n || feeBps < 0n || feeBps > 100n)
    throw new RangeError("Quantidade, preço ou taxa inválidos.")
  const gross = amountWei * priceWad / 10n ** 18n
  if (gross === 0n) throw new RangeError("Valor bruto inferior a um wei.")
  const fee = (gross * feeBps + 9999n) / 10000n
  return { gross, fee, sellerNet: gross - fee }
}

export function exitPrices(p: SimulationParams, remainingDays: number) {
  const t = remainingDays / 365
  const forward = p.screenQuote * (1 + p.quoteInterest * t) / (1 + p.baseInterest * t)
  const redemption = p.screenQuote * (1 - p.maxPenalty * remainingDays / p.termDays)
  const primary = p.screenQuote * (1 + p.primarySpread)
  const bandMin = p.screenQuote * (1 - p.maxPenalty)
  // Bid halfway between the seller's redemption value and the forward valuation.
  const bid = (redemption + forward) / 2
  return { forward, redemption, primary, bid, bandMin, bandMax: primary }
}

function scenario(): Scenario {
  return { structureRevenue: 0, assetsUnderCustody: 0, primaryPurchases: 0,
    averageExitProceeds: 0, secondaryVolume: 0, redemptions: 0, exits: 0 }
}

function validate(p: SimulationParams, seed: number) {
  const fraction = (value: number, max: number) => value >= 0 && value <= max
  if (!Object.values(p).every(Number.isFinite) || !Number.isSafeInteger(seed) ||
      !Number.isSafeInteger(p.termDays) || p.termDays < 1 ||
      !Number.isSafeInteger(p.clients) || p.clients < 0 || p.screenQuote <= 0 ||
      !fraction(p.primarySpread, 0.1) || !fraction(p.maxPenalty, 0.1) ||
      !fraction(p.secondaryFee, 0.01) || !fraction(p.dailyEntryRate, 1) ||
      !fraction(p.dailyExitRate, 1) || 1 + p.baseInterest * p.termDays / 365 <= 0 ||
      1 + p.quoteInterest * p.termDays / 365 <= 0)
    throw new RangeError("Parâmetros de simulação inválidos.")
}

/** Both scenarios see the same approved clients and the same dates of entry and exit.
 * Each client enters once, seeks one unit and may exit starting the next day.
 */
export function simulate(p: SimulationParams, seed: number) {
  validate(p, seed)
  let state = seed >>> 0
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 2 ** 32
  }
  const withoutMarket = scenario()
  const withMarket = scenario()
  const entries = new Array<number>(p.clients).fill(-1)
  for (let day = 0; day < p.termDays; day++) {
    let buyers = 0
    const sellers: number[] = []
    for (let i = 0; i < entries.length; i++) {
      if (entries[i] === -1 && random() < p.dailyEntryRate) {
        buyers++
        entries[i] = day
      } else if (entries[i] >= 0 && entries[i] < day && random() < p.dailyExitRate) {
        sellers.push(p.termDays - (day - entries[i]))
        entries[i] = -2
      }
    }
    for (const s of [withoutMarket, withMarket]) {
      let unmatched = buyers
      for (const remaining of sellers) {
        const price = exitPrices(p, remaining)
        const fee = price.bid * p.secondaryFee
        const net = price.bid - fee
        s.exits++
        if (s === withMarket && unmatched > 0 && price.bid >= price.bandMin &&
            price.bid <= price.bandMax && net >= price.redemption) {
          unmatched--
          s.secondaryVolume++
          s.structureRevenue += fee
          s.averageExitProceeds += net
        } else {
          s.redemptions++
          s.assetsUnderCustody--
          s.structureRevenue += p.screenQuote - price.redemption
          s.averageExitProceeds += price.redemption
        }
      }
      s.primaryPurchases += unmatched
      s.assetsUnderCustody += unmatched
      s.structureRevenue += unmatched * p.screenQuote * p.primarySpread
    }
  }
  for (const s of [withoutMarket, withMarket]) {
    if (s.exits > 0) s.averageExitProceeds /= s.exits
  }
  return { withoutMarket, withMarket }
}
