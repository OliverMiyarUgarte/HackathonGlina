# TASK 2 — Secondary FX market, price oracle, economics simulator

**Branch:** `task/2-market`. **Target:** Wed 02/12. **Starts after Task 1 is on `main`.**
Design reference: `docs/design.md` sections 5 and 7. Requirements: R3, R4, H2 (market part), H5.

Start your Claude session in the repo root and say:
> Read CLAUDE.md, docs/design.md and docs/tasks/TASK-2.md, then do TASK-2. Only edit the paths this task owns.

## You own
`contracts/src/SecondaryMarket.sol`, `contracts/src/FxOracle.sol`, `contracts/test/unit/market/**`, `contracts/test/invariant/market/**`, `contracts/script/DeployMarket.s.sol`, `sim/**`, `docs/economia.md`.

## You consume (do not change, ask first)
`contracts/src/interfaces/ISecondaryMarket.sol`, `IFxOracle.sol`, `IRestrictedToken.sol`, `IIdentityRegistry.sol`; `RestrictedToken`; `script/Personas.sol`; `deployments/<chainId>.json`.

## Deliverables

### 1. `FxOracle.sol` (implements `IFxOracle`)
- `ORACLE` role publishes the fictitious screen quote per pair (e.g. tEUR/tUSD = 1.0800e18) with a timestamp. `maxQuoteAge` is configurable within bounds; stale reads revert with `QuoteStale(updatedAt)`.

### 2. `SecondaryMarket.sol` (implements `ISecondaryMarket`)
- Flow exactly as design §5: offer (seller, **full fill only**, no escrow, seller grants allowance) → proposal (buyer gives the price, grants allowance on the pay token) → seller accepts one proposal → **atomic settlement**: `sellToken.transferFrom(seller→buyer)`, `payToken.transferFrom(buyer→seller, net)`, `payToken.transferFrom(buyer→treasury, fee)`.
- Cancel offer, withdraw proposal, expiry by time. States are final (design §5.2). Accepting one proposal voids the others.
- **Re-validate everything at accept time**: offer open and not expired, proposal pending and not expired, oracle quote fresh, price inside the band `[S×(1−d_max), S×(1+s_p)]`, and the token rules (these come free through `transferFrom`, so a revoked buyer makes settlement revert with the token's error).
- Fee in basis points (0.25% demo), rounded **up** in favour of the structure; `sellerNet = gross − fee`. Market config (fee, band, treasury) uses the same schedule → 120 s → apply pattern as the token, with hard bounds (fee ≤ 1%, band ≤ 10%).
- `previewTrade` returns the numbers the UI shows *before* signing.
- `ReentrancyGuard`, checks-effects-interactions (mark `Filled` before transfers). The market must never hold a token balance.
- Rich events for the offer history (`OfferCreated`, `ProposalMade`, `ProposalWithdrawn`, `OfferCancelled`, `TradeSettled` with all amounts).

### 3. Tests
- Unit (`test/unit/market/`): every happy path; every market error; settle twice (second reverts); two proposals, accept one, the other can't be accepted; cancel then accept; expiry at `t`/`t+1`; **buyer revoked between proposal and accept** (guide example); seller spent the balance; stale quote; price at band edge passes, 1 wei outside blocks; fee rounding; worked example from design §7.2 reproduced exactly (30 tEUR @ 1.07 → fee 0.08025, seller 32.01975).
- Invariants (`test/invariant/market/`), handler with random sequences of create/propose/accept/cancel/withdraw/warp/revoke/quote change: **I5** an offer settles at most once and final states never change; **I6** `balanceOf(market) == 0` for every token; **I7** seller + treasury receive exactly what the buyer paid. Document each in the test's NatSpec.

### 4. `DeployMarket.s.sol`
Reads `deployments/<chainId>.json`, deploys the oracle and market, sets initial quotes (EUR/USD 1.08, GBP/USD 1.27, EUR/GBP 0.85 — fictitious), grants roles to Gestora, adds addresses back to the JSON. Seeds one open offer from Ana (30 tEUR → tUSD) and one proposal from Bruno, so the demo isn't empty.

### 5. Economics simulator — `sim/` (H5)
- Standalone TypeScript package (Vitest, MIT deps only). A pure deterministic function `simulate(params, seed) → results`, importable by the app (Task 4 builds the page around it).
- Parameters: screen quote, primary spread `s_p`, max early-exit penalty `p_max`, term (days), secondary fee `f`, number of clients, entry/exit rates, interest rates for the FX forward discount (`S × (1 + r_quote·t)/(1 + r_base·t)`).
- Compares **without** vs **with** the secondary market over the term: structure revenue, assets under custody, primary purchases (new client entry), average outcome for exiting clients, secondary volume.
- Tests: deterministic for a seed; the design §7.2 example as a unit test; with the band in place, primary purchases don't drop more than X% versus no market (the "doesn't drain new client entry" claim, written as a test).
- `docs/economia.md` (pt-BR): the formula, the worked example, simulation results (table or chart), and the argument from design §7.3 backed by those numbers.

## Acceptance checklist
- [ ] `forge test` green, including invariants I5–I7 with ≥ 256 runs.
- [ ] `cd sim && npm test` green.
- [ ] `DeployMarket.s.sol` works on anvil after `DeployCore.s.sol`.
- [ ] `docs/economia.md` written.
- [ ] PR to `main`, reviewed by a teammate.
