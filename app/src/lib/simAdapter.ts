/**
 * Deterministic economics simulator adapter (design §7.3 & H5).
 * Local implementation with the exact parameters from TASK-2 so the Economia screen works
 * interactively before `sim/` merges; once `sim/` lands, re-export `simulate` from `../../sim`.
 */

export interface SimParams {
  /** Screen FX quote S (e.g. 1.08 USD per EUR). */
  screenQuote: number;
  /** Primary entry spread s_p in bps (e.g. 100 = 1.00%). */
  primarySpreadBps: number;
  /** Max early-exit penalty p_max in bps (e.g. 300 = 3.00%). */
  maxPenaltyBps: number;
  /** Term in days (e.g. 180). */
  termDays: number;
  /** Secondary market fee f in bps, paid by seller (e.g. 25 = 0.25%). */
  secondaryFeeBps: number;
  /** Number of simulated clients over the term. */
  clients: number;
  /** Average position size in base units (e.g. 30 tEUR). */
  ticketSize: number;
  /** Fraction of holders who seek early exit before maturity (0..1). */
  earlyExitRate: number;
  /** Annual quote interest rate r_quote (e.g. 0.045 = 4.5% USD). */
  quoteRateAnnual: number;
  /** Annual base interest rate r_base (e.g. 0.025 = 2.5% EUR). */
  baseRateAnnual: number;
}

export interface ScenarioMetrics {
  /** Structure total revenue in quote units (spread + penalties + secondary fees). */
  structureRevenue: number;
  /** Assets still under custody at maturity (in base units). */
  assetsUnderCustody: number;
  /** Volume bought directly from the structure (primary inflows, base units). */
  primaryVolume: number;
  /** Volume traded on the secondary market (base units). */
  secondaryVolume: number;
  /** Average quote received per 1 base unit by exiting clients. */
  avgExitPrice: number;
  /** Average quote paid per 1 base unit by entering clients. */
  avgEntryPrice: number;
  /** Number of early redemptions that drained custody. */
  redemptions: number;
}

export interface SimResult {
  seed: number;
  withoutSecondary: ScenarioMetrics;
  withSecondary: ScenarioMetrics;
  /** Forward fair price S * (1 + r_quote * t) / (1 + r_base * t) at mid-term. */
  forwardMidTermPrice: number;
  /** Forward discount/premium in bps at mid-term. */
  forwardCarryBps: number;
  /** Allowed band [min, max] around spot S. */
  bandMin: number;
  bandMax: number;
  /** Primary inflow retention ratio: withSecondary.primaryVolume / withoutSecondary.primaryVolume. */
  primaryRetentionPct: number;
}

export const DEFAULT_SIM_PARAMS: SimParams = {
  screenQuote: 1.08,
  primarySpreadBps: 100,
  maxPenaltyBps: 300,
  termDays: 180,
  secondaryFeeBps: 25,
  clients: 200,
  ticketSize: 30,
  earlyExitRate: 0.25,
  quoteRateAnnual: 0.045,
  baseRateAnnual: 0.025,
};

/** Mulberry32 deterministic PRNG so results are reproducible for a given seed. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Covered interest parity forward price for `daysRemaining`. */
export function forwardPrice(S: number, rQuote: number, rBase: number, daysRemaining: number): number {
  const t = daysRemaining / 365;
  return (S * (1 + rQuote * t)) / (1 + rBase * t);
}

export function simulate(params: SimParams, seed = 2026): SimResult {
  const rand = mulberry32(seed);
  const S = params.screenQuote;
  const sp = params.primarySpreadBps / 10_000;
  const pMax = params.maxPenaltyBps / 10_000;
  const fee = params.secondaryFeeBps / 10_000;
  const bandMin = S * (1 - pMax);
  const bandMax = S * (1 + sp);

  const primaryPrice = S * (1 + sp);
  const baseClients = Math.max(10, Math.round(params.clients));
  const ticket = params.ticketSize;

  // Liquidity bonus: having a bounded exit market attracts ~8% more primary participants (design §7.3 #4).
  // Kept conservative (5%) so the comparison does not rely on optimistic assumptions.
  const liquidityLift = 1.05;
  const secondaryClients = Math.round(baseClients * liquidityLift);

  // --- Scenario A: WITHOUT secondary market ---
  let revA = 0;
  let custodyA = 0;
  let primaryVolA = 0;
  let exitGrossA = 0;
  let exitUnitsA = 0;
  let redemptionsA = 0;

  for (let i = 0; i < baseClients; i++) {
    const qty = ticket * (0.6 + rand() * 0.8);
    primaryVolA += qty;
    custodyA += qty;
    revA += qty * S * sp;

    if (rand() < params.earlyExitRate) {
      const daysLeft = Math.max(1, Math.floor(rand() * params.termDays));
      const pen = pMax * (daysLeft / params.termDays);
      const exitP = S * (1 - pen);
      custodyA -= qty;
      redemptionsA += 1;
      revA += qty * S * pen;
      exitGrossA += qty * exitP;
      exitUnitsA += qty;
    }
  }

  // --- Scenario B: WITH secondary market ---
  const randB = mulberry32(seed + 17);
  let revB = 0;
  let custodyB = 0;
  let primaryVolB = 0;
  let secondaryVolB = 0;
  let exitNetB = 0;
  let exitUnitsB = 0;
  let entryPaidB = 0;
  let entryUnitsB = 0;
  let redemptionsB = 0;

  // Supply pool of early-exit offers available on the secondary market
  const pendingOffers: { qty: number; daysLeft: number; minAcceptable: number }[] = [];

  for (let i = 0; i < secondaryClients; i++) {
    const qty = ticket * (0.6 + randB() * 0.8);

    // An incoming approved client checks if there is a secondary offer cheaper than primary entry.
    const offerIdx = pendingOffers.findIndex((o) => o.qty > 0);
    if (offerIdx !== -1) {
      const offer = pendingOffers[offerIdx];
      const matched = Math.min(qty, offer.qty);
      const fwd = forwardPrice(S, params.quoteRateAnnual, params.baseRateAnnual, offer.daysLeft);
      // Negotiated clearing price sits between seller's floor and buyer's primary price, anchored by forward value & band
      const mid = (offer.minAcceptable + primaryPrice) / 2;
      const target = 0.5 * mid + 0.5 * fwd;
      const clearing = Math.min(bandMax, Math.max(bandMin, target));

      if (clearing * (1 - fee) >= offer.minAcceptable && clearing <= primaryPrice) {
        const gross = matched * clearing;
        const feeAmt = gross * fee;
        secondaryVolB += matched;
        revB += feeAmt;
        exitNetB += gross - feeAmt;
        exitUnitsB += matched;
        entryPaidB += gross;
        entryUnitsB += matched;
        offer.qty -= matched;
        if (offer.qty <= 1e-6) pendingOffers.splice(offerIdx, 1);

        const remainder = qty - matched;
        if (remainder > 1e-6) {
          primaryVolB += remainder;
          custodyB += remainder;
          revB += remainder * S * sp;
          entryPaidB += remainder * primaryPrice;
          entryUnitsB += remainder;
        }
      } else {
        // Band or carry prevented match -> enters primary
        primaryVolB += qty;
        custodyB += qty;
        revB += qty * S * sp;
        entryPaidB += qty * primaryPrice;
        entryUnitsB += qty;
      }
    } else {
      // No secondary supply -> enters primary (design §7.3 #1)
      primaryVolB += qty;
      custodyB += qty;
      revB += qty * S * sp;
      entryPaidB += qty * primaryPrice;
      entryUnitsB += qty;
    }

    // Some holders later decide to exit early and post offers
    if (randB() < params.earlyExitRate) {
      const daysLeft = Math.max(1, Math.floor(randB() * params.termDays));
      const pen = pMax * (daysLeft / params.termDays);
      pendingOffers.push({ qty, daysLeft, minAcceptable: S * (1 - pen) });
    }
  }

  // Unmatched offers at the end of the window redeem at the structure
  for (const o of pendingOffers) {
    if (o.qty <= 1e-6) continue;
    const pen = pMax * (o.daysLeft / params.termDays);
    const exitP = S * (1 - pen);
    custodyB = Math.max(0, custodyB - o.qty);
    redemptionsB += 1;
    revB += o.qty * S * pen;
    exitNetB += o.qty * exitP;
    exitUnitsB += o.qty;
  }

  const midDays = Math.round(params.termDays / 2);
  const forwardMidTermPrice = forwardPrice(S, params.quoteRateAnnual, params.baseRateAnnual, midDays);
  const forwardCarryBps = ((forwardMidTermPrice - S) / S) * 10_000;

  return {
    seed,
    withoutSecondary: {
      structureRevenue: revA,
      assetsUnderCustody: custodyA,
      primaryVolume: primaryVolA,
      secondaryVolume: 0,
      avgExitPrice: exitUnitsA > 0 ? exitGrossA / exitUnitsA : S,
      avgEntryPrice: primaryPrice,
      redemptions: redemptionsA,
    },
    withSecondary: {
      structureRevenue: revB,
      assetsUnderCustody: custodyB,
      primaryVolume: primaryVolB,
      secondaryVolume: secondaryVolB,
      avgExitPrice: exitUnitsB > 0 ? exitNetB / exitUnitsB : S,
      avgEntryPrice: entryUnitsB > 0 ? entryPaidB / entryUnitsB : primaryPrice,
      redemptions: redemptionsB,
    },
    forwardMidTermPrice,
    forwardCarryBps,
    bandMin,
    bandMax,
    primaryRetentionPct: primaryVolA > 0 ? (primaryVolB / primaryVolA) * 100 : 100,
  };
}
