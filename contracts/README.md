# Contracts (Foundry)

Solidity 0.8.28 · Foundry 1.10.x · OpenZeppelin Contracts v5.6.1 (MIT) · forge-std v1.17.0 (MIT/Apache-2.0).

## Setup
```bash
curl -L https://foundry.paradigm.xyz | bash && foundryup   # once per machine
git submodule update --init --recursive                    # pinned libraries
cd contracts
forge build
forge test            # unit + fuzz (1000 runs) + invariants
forge test -vvv --match-contract TransferRulesTest   # one suite, with traces
forge test --gas-report
```

## Local demo chain
```bash
anvil                                                                  # terminal 1
forge script script/DeployCore.s.sol --rpc-url anvil --broadcast       # terminal 2
```
Then the market (Task 2), same chain:
```bash
forge script script/DeployMarket.s.sol --rpc-url anvil --broadcast
```
It adds `FxOracle` and `SecondaryMarket` to the JSON, publishes fictitious quotes in both directions
(EUR/USD 1.08, GBP/USD 1.27, EUR/GBP 0.85 and inverses, valid 14 days), and seeds offer #1 (Ana sells 30 tEUR)
with proposal #1 (Bruno bids 1.07). Ana accepting it reproduces the worked example exactly:
Ana +32.01975 tUSD, Bruno −32.1 tUSD, Tesouraria +0.08025 tUSD.

`DeployCore` writes `deployments/31337.json` with every contract address and the demo personas
(address, **public** test private key, scenario). Restarting anvil and re-running gives the same addresses.

Useful checks with `cast` (anvil on `http://127.0.0.1:8545`):
```bash
cast call <COTA> "checkTransfer(address,address,uint256)(uint256)" <from> <to> <amount>   # 0 = allowed, else reason bitmask
cast call <COTA> "lockedUntil(address)(uint64)" <holder>
cast send <COTA> "transfer(address,uint256)" <to> <amount> --private-key <persona key>   # blocked ones show the decoded error
```

Reason bitmask (`TransferReasons`, also the revert order):

| bit | value | rule | custom error |
|---|---|---|---|
| 0 | 1 | paused | `TokenPaused()` |
| 1 | 2 | sender approved | `SenderNotApproved(from, status)` |
| 2 | 4 | sender verification valid | `SenderApprovalExpired(from, expiredAt)` |
| 3 | 8 | recipient approved | `RecipientNotApproved(to, status)` |
| 4 | 16 | recipient verification valid | `RecipientApprovalExpired(to, expiredAt)` |
| 5 | 32 | recipient jurisdiction allowed | `JurisdictionNotAllowed(to, jurisdiction)` |
| 6 | 64 | sender lock-up over | `LockupActive(from, unlocksAt)` |
| 7 | 128 | recipient under concentration limit | `ConcentrationLimitExceeded(to, resultingBalance, maxBalance)` |

## Demo personas (seeded by `DeployCore`)

| Persona | On-chain state | COTA | Demonstrates |
|---|---|---|---|
| Ana | approved BR | 1,000 (unlocked), also tEUR 100, tGBP 50, tUSD 200 | happy path, market seller |
| Bruno | approved PT | 9,500 of the 10,000 limit, tUSD 1,000 | concentration limit, market buyer |
| Carla | never registered | 0 | not approved |
| Diego | suspended | 200 | needs new approval |
| Elisa | approved BR | 300 freshly issued (30-day lock-up), tEUR 50 (7 days) | lock-up countdown |
| Fábio | approved US | 0 | jurisdiction not allowed |
| Gabriel | approved BR, verification expired yesterday | 100 | expired verification |
| Gestora | roles: compliance officer, issuer, rule manager, pauser | — | manager panel |
| Tesouraria | approved BR | — | receives market fees |

Token rules: COTA lock-up 30 days, limit 10,000; tEUR/tGBP/tUSD lock-up 7 days, limit 50,000; allowed jurisdictions BR, PT, ES, GB. Rule changes take 120 s (schedule → apply).

`DEFAULT_ADMIN_ROLE` stays with the deployer, whose key is private (`.env`), so the public Gestora key can't take over the contracts.

## Base Sepolia
```bash
set -a; source ../.env; set +a
forge script script/DeployCore.s.sol --rpc-url base_sepolia --broadcast --verify
```
The deployer needs Base Sepolia ETH. Each persona gets `PERSONA_GAS_WEI` (default 0.002 ETH) for gas.

## Layout
- `src/interfaces/`: **frozen** APIs (registry, token, oracle, market, attestor). Ask the team before changing them.
- `src/IdentityRegistry.sol`, `src/RestrictedToken.sol`: Task 1.
- `test/unit/token/`: rule, governance and registry tests. `test/mocks/MockReserveAttestor.sol` stands in for Task 3.
- `script/Personas.sol`, `script/DeployCore.s.sol`: personas and local/testnet deploy.
- `src/FxOracle.sol`, `src/SecondaryMarket.sol`, `test/unit/market/`, `test/invariant/market/`, `script/DeployMarket.s.sol`: Task 2.

Note: the Tesouraria wallet is subject to the tUSD concentration limit (50,000) like any holder. Demo fees are cents,
so it never gets close; a production setup would give the treasury its own limit or a dedicated fee token.
