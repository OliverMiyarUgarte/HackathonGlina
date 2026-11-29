# TASK 1 — Core: identity registry, restricted token, rules, interfaces, local demo

**Owner:** us (critical path, everything else depends on this). **Branch:** `main`. **Target:** Sun 29/11.
Design reference: `docs/design.md` sections 2, 3, 4, 6, 10.

## Goal
A Foundry project where tokens physically cannot move unless all 8 rules pass, on every path. Plus the frozen interfaces for the market, oracle and attestor, and a one-command local demo (anvil) with the personas, so Tasks 2–4 can start in parallel.

## Deliverables

### 1. Project setup (`contracts/`)
- `forge init` in `contracts/`, OpenZeppelin Contracts installed at a **pinned** version (MIT).
- `foundry.toml`: solc pinned, optimizer on, `fuzz.runs = 1000`, `invariant.runs = 256` / `depth = 64`, Base Sepolia RPC + Basescan verification config read from `.env`.
- `make`-free: document commands in `contracts/README.md` (`forge build`, `forge test`, `anvil`, local deploy).

### 2. Interfaces — `contracts/src/interfaces/` (frozen after this task)
- `IIdentityRegistry.sol`: `Status {None, Approved, Suspended}`, `Investor {status, jurisdiction (bytes2), validUntil (uint64)}`, `investorOf(addr)`, `isVerified(addr)` (approved and not expired), events.
- `IRestrictedToken.sol`: all 8 custom errors (design §3), `Reason` bit constants, `checkTransfer(from,to,amount) → uint256 reasons`, `lockedUntil(addr)`, `Config` struct + `config()`, `scheduleConfig / applyConfig / cancelConfig / pendingConfig`, `mint`, `redeem`, `pause / unpause`, events.
- `IFxOracle.sol` (implemented by Task 2): `getQuote(base, quote) → (price1e18, updatedAt)`, `setQuote`, `maxQuoteAge()`, `QuoteUpdated` event, `QuoteStale` error.
- `ISecondaryMarket.sol` (implemented by Task 2): `Offer`/`Proposal` structs and status enums (design §5.2), `createOffer(sellToken, amount, payToken, expiresAt) → offerId`, `propose(offerId, price1e18, expiresAt) → proposalId`, `accept(offerId, proposalId)`, `cancelOffer`, `withdrawProposal`, `previewTrade(offerId, price) → (gross, fee, sellerNet, bandMin, bandMax)`, `getOffer`, `getProposal`, `offerCount`, all market errors (design §5.4), all events.
- `IReserveAttestor.sol` (implemented by Task 3): `Attestation {reserveAmount, reportHash, attestedAt, validUntil, attestor}`, `attest(token, reserveAmount, reportHash, validUntil)`, `latest(token)`, `coverageBps(token)`, `checkMint(token, newTotalSupply)` (view, reverts with `AttestationMissing / AttestationExpired / CoverageBelowMinimum / MintingHalted`), events.
- A `MockReserveAttestor` in `contracts/test/mocks/` that always allows minting, so the token works before Task 3 lands.

### 3. `IdentityRegistry.sol`
- AccessControl: `COMPLIANCE_OFFICER` approves, suspends, updates jurisdiction and validity. **No personal data**, only the struct above.

### 4. `RestrictedToken.sol`
- ERC-20 (OZ) + AccessControl + Pausable. Roles: `DEFAULT_ADMIN`, `RULE_MANAGER`, `ISSUER`, `PAUSER`.
- **All rules inside `_update`**, so `transfer`, `transferFrom`, `mint`, `redeem` and anything added later go through them. Evaluation order and boundaries exactly as design §3.
- Mint: recipient rules + concentration + sets lock-up (`lockedUntil[to] = max(current, now + lockupPeriod)`) + `attestor.checkMint(...)`.
- Redeem (burn by `ISSUER`): pause + lock-up on the holder.
- `checkTransfer` returns the bitmask of **all** failing rules (for the UI); revert uses the first failing rule.
- Config `{lockupPeriod, maxBalancePerHolder, allowed jurisdictions}` changed only by schedule → wait `configDelay` (120 s in the demo) → apply. Hard bounds in code (lock-up ≤ 365 days, delay ≥ 60 s). Pause/unpause immediate.

### 5. Unit tests — `contracts/test/unit/token/`
- Each rule alone: the blocked case, the allowed case, the exact boundary (limit passes, limit + 1 blocks; lock-up `t-1` blocks, `t` passes; validity `validUntil` passes, `+1` blocks).
- **Every rule tested through `transfer`, `transferFrom` and `mint`** (not bypassable).
- Combined failures: `checkTransfer` returns all bits; the revert is the first in order.
- Config lifecycle: schedule, apply too early (reverts), apply after delay, cancel, out-of-bounds values rejected, non-role callers rejected.
- Registry: only the officer writes; events emitted.

### 6. Local demo — `contracts/script/`
- `Personas.sol`: the 7 personas from design §10 (Ana, Bruno, Carla, Diego, Elisa, Fábio, Gestora) with **deterministic keys** derived from a fixed test mnemonic (public by design, testnet only). Exported to `app/` later.
- `DeployCore.s.sol`: deploys the registry, 4 tokens (COTA, tEUR, tGBP, tUSD) with the mock attestor, seeds the personas into their states (approved / none / suspended / in lock-up / disallowed jurisdiction), mints starting balances, writes `contracts/deployments/<chainId>.json` with all addresses.
- Works on `anvil` with one command.

## Acceptance checklist
- [ ] `forge build` and `forge test` green; every rule has boundary tests through all 3 paths.
- [ ] Interfaces in `contracts/src/interfaces/` committed and announced as frozen.
- [ ] `anvil` + `DeployCore.s.sol` produces `deployments/31337.json`, and the persona states are correct (spot-check with `cast`).
- [ ] `contracts/README.md` explains how to build, test and deploy locally.
- [ ] Pushed to `main`; friends told to start Tasks 2–4.
