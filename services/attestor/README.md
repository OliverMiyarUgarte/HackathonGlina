# Custodiante simulado + serviço atestador (R9, H6)

Off-chain tooling for proof of reserves and on-chain evidence. All data is **fictitious** (test network only).

- `custodian.json`: the simulated custodian's position per token (`custodian.default.json` = initial values).
- `src/attest.ts`: reads the position and on-chain `totalSupply`, computes coverage, writes the report to `reports/<chainId>/`, hashes it (`keccak256` of canonical JSON) and calls `ReserveAttestor.attest`. Prints a pt-BR summary.
- `src/custody.ts`: simulates a custody drop or restore, then re-attests, so minting halts or resumes on-chain.
- `src/evidence.ts`: runs `contracts/script/Evidence.s.sol` end to end and writes `docs/evidencias.md`.
- `scripts/demo-anvil.sh`: the whole halt → resume story on a throwaway anvil.

## Use

```bash
npm ci
npm test                         # unit tests (coverage maths, report hash)
npm run demo:anvil               # full demo on a fresh anvil (port 8546), no side effects

# against a deployed chain (default RPC_URL=http://127.0.0.1:8545):
npm run attest                   # attest all 4 tokens from custodian.json
npm run custody -- drop tEUR 50  # custody = 50% of tEUR issued -> MintingHalted
npm run custody -- set tEUR 750000
npm run custody -- reset         # back to defaults -> MintingResumed
RPC_URL=https://sepolia.base.org npm run evidence
```

Env: `RPC_URL`, `ATTESTOR_PRIVATE_KEY` (default: the **public** demo Gestora key from `contracts/deployments/<chainId>.json`, which `DeployReserve` grants `ATTESTOR`), `VALIDITY_HOURS` (default 24, max 720).

Verifying a report: recompute `keccak256(canonicalJson(report))` (sorted keys, no whitespace, without the `reportHash` field) and compare it with `latest(token).reportHash` on-chain.

`.github/workflows/attest-cron.yml` re-attests on Base Sepolia every 6 hours, so attestations stay valid during judging.

## Dependencies (all permissive)

| Package | License | Shipped? |
|---|---|---|
| viem 2.57.17 (+ @noble/*, @scure/*, abitype, ox, ws, isows, eventemitter3) | MIT | runtime |
| typescript 5.9.3 | Apache-2.0 | dev |
| tsx 4.23.15, vitest 5.1.0, vite 7.3.8, @types/node 26.6.6 | MIT | dev |

The full tree has no GPL, LGPL, AGPL or MPL package (vite 8 was avoided because it pulls in lightningcss, which is MPL-2.0). `.npmrc` sets `legacy-peer-deps` to work around an npm 10.9 crash on vitest 5's optional peers; `vite` is listed explicitly for that reason.
