# TASK 3 — Proof of reserves, security, token invariants, gas, Base Sepolia deploy & evidence

**Branch:** `task/3-reserves-security`. **Target:** Wed 02/12. **Starts after Task 1 is on `main`.**
Design reference: `docs/design.md` sections 6, 8, 9. Requirements: R5, R7, R9, H2, H3, H4, H6.

Start your Claude session in the repo root and say:
> Read CLAUDE.md, docs/design.md and docs/tasks/TASK-3.md, then do TASK-3. Only edit the paths this task owns.

## You own
`contracts/src/ReserveAttestor.sol`, `contracts/test/unit/reserve/**`, `contracts/test/invariant/token/**`, `contracts/script/DeployReserve.s.sol`, `contracts/script/Evidence.s.sol`, `services/attestor/**`, `docs/invariantes.md`, `docs/seguranca.md`, `docs/gas.md`, `docs/evidencias.md`, `.github/workflows/**`.

## You consume (do not change, ask first)
`contracts/src/interfaces/*`, `RestrictedToken`, `IdentityRegistry`, `script/Personas.sol`, `deployments/<chainId>.json`. Once Task 2 merges: the market and oracle, for evidence and the combined invariants.

## Deliverables

### 1. `ReserveAttestor.sol` (implements `IReserveAttestor`)
- `ATTESTOR` role publishes `{reserveAmount, reportHash, attestedAt, validUntil}` per token.
- `checkMint(token, newTotalSupply)` reverts when: no attestation, attestation expired, `newTotalSupply > reserve × 10_000 / minCoverageBps`, or minting halted.
- When an attestation shows coverage below the minimum, set `mintingHalted[token] = true` and emit `MintingHalted(token, coverageBps)`. A later healthy attestation resumes it (emit `MintingResumed`). Transfers between clients are **never** blocked by reserves, only new issuance.
- `minCoverageBps` with bounds (e.g. 9_000–20_000), same schedule → apply pattern.
- Unit tests at every boundary (exactly at minimum passes, 1 wei over blocks; `validUntil` passes, `+1` blocks; halt then resume).

### 2. Custodian + attestor service — `services/attestor/` (Node/TS, MIT deps)
- `custodian.json`: fictitious position per currency (e.g. EUR 1,000,000).
- `attest.ts`: reads the position and `totalSupply` from the chain, computes coverage, hashes the report (`keccak256` of the JSON), calls `attest(...)`. Prints a pt-BR summary.
- Command to simulate a custody drop (edit the position and re-attest), showing minting halts on-chain.
- Optional: GitHub Actions cron that re-attests on Base Sepolia every few hours, so attestations stay valid during judging (05–07/12).

### 3. Token invariants — `test/invariant/token/` (H2)
Foundry handler with random sequences of mint, transfer, transferFrom, approve, registry approve/suspend/expire, time warp, config schedule/apply, attest. Prove:
- **I1** sum of balances == totalSupply
- **I2** every successful transfer's recipient was approved, valid and in an allowed jurisdiction at that moment
- **I3** no transfer pushes a balance above the current concentration limit
- **I4** no tokens leave a wallet before its lock-up ends
- **I8** no mint with coverage below minimum or expired attestation
- **I9** an address without the role never changes rules, registry, quotes or attestations
After Task 2 merges, add a combined handler that also drives the market.

`docs/invariantes.md` (pt-BR): table "o que nunca pode acontecer → teste que prova → como rodar", plus fuzz run counts and results.

### 4. Security — `docs/seguranca.md`
- Run `slither` (dev tool, already installed) on `contracts/`, triage every finding (fixed / false positive and why). Report findings in core code to the Task 1 owner instead of editing it.
- Use the installed Trail of Bits skills: `entry-point-analyzer` (every state-changing function and who can call it, i.e. the roles table), `sharp-edges`, `building-secure-contracts:secure-workflow-guide`.
- Document roles, the trust model (who can do what, what a compromised key can do), the safe rule-update process, and why there's no proxy/upgrade.

### 5. Gas — `docs/gas.md` (H4)
`forge snapshot` plus `forge test --gas-report`: cost of transfer, a blocked transfer, mint, createOffer, propose, accept, attest. Estimated cost in USD on Base Sepolia/Base mainnet. Note the cost of each rule check and any optimisation made.

### 6. Base Sepolia deploy + evidence (R5)
- `DeployReserve.s.sol`: deploys the attestor, wires it into the tokens (replacing the mock), first attestation.
- `Evidence.s.sol`: on Base Sepolia, sends a fixed list of **approved and blocked** operations (each rule blocked at least once, approved transfer, approved trade, revoked buyer at accept, minting halted). Blocked ones are sent with a fixed gas limit, so they land on-chain as failed transactions.
- `docs/evidencias.md` (pt-BR): table of each operation → expected result → Basescan link → rule triggered.
- Contracts verified on Basescan (`forge verify-contract` with `ETHERSCAN_API_KEY`).
- The deployer needs Base Sepolia ETH (address in `.env`, ask Oliver). Faucets that don't require mainnet ETH: Coinbase Developer Platform faucet, Superchain faucet (console.optimism.io/faucet).

### 7. CI — `.github/workflows/`
Run `forge build`, `forge test` and `npm test` (`sim/`, `app/`) on every PR.

## Acceptance checklist
- [ ] `forge test` green, including I1–I4, I8, I9 with ≥ 256 runs and depth ≥ 64.
- [ ] Attestor service halts and resumes minting in a demo on anvil.
- [ ] `docs/invariantes.md`, `docs/seguranca.md`, `docs/gas.md` written.
- [ ] CI runs on PRs.
- [ ] Deploy + evidence scripts ready (final run happens at integration).
- [ ] PR to `main`, reviewed by a teammate.
