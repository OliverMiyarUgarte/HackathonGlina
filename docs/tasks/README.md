# Work split: 4 mega tasks

Read first: `CLAUDE.md` (rules and disqualifiers), `docs/desafio-D9.md` (requirements R1–R9, H1–H6), `docs/design.md` (approved design, in Portuguese).

```
            TASK 1 — Core (registry + token + rules + interfaces + local demo)
                 │  done & merged to main before anything else starts
     ┌───────────┼─────────────────────────┐
     ▼           ▼                         ▼
  TASK 2      TASK 3                    TASK 4
  Market +    Reserves + security +     Web app (all screens,
  oracle +    token invariants + gas +  embedded demo wallets,
  economics   Base Sepolia deploy &     pt-BR messages)
  simulator   evidence
     └───────────┴──────────┬──────────────┘
                            ▼
                 INTEGRATION (all together, Thu 03/12)
```

| Task | Owner | Branch | Owns these paths (only edit these) | Target |
|---|---|---|---|---|
| 1 | us | `main` | `contracts/` (setup), `contracts/src/IdentityRegistry.sol`, `contracts/src/RestrictedToken.sol`, `contracts/src/interfaces/**`, `contracts/test/unit/token/**`, `contracts/script/DeployCore.s.sol`, `contracts/script/Personas.sol` | Sun 29/11 night |
| 2 | friend A | `task/2-market` | `contracts/src/SecondaryMarket.sol`, `contracts/src/FxOracle.sol`, `contracts/test/unit/market/**`, `contracts/test/invariant/market/**`, `contracts/script/DeployMarket.s.sol`, `sim/**`, `docs/economia.md` | Wed 02/12 |
| 3 | friend B | `task/3-reserves-security` | `contracts/src/ReserveAttestor.sol`, `contracts/test/unit/reserve/**`, `contracts/test/invariant/token/**`, `contracts/script/DeployReserve.s.sol`, `contracts/script/Evidence.s.sol`, `services/attestor/**`, `docs/invariantes.md`, `docs/seguranca.md`, `docs/gas.md`, `docs/evidencias.md`, `.github/workflows/**` | Wed 02/12 |
| 4 | friend C | `task/4-app` | `app/**` | Wed 02/12 |

## Rules for everyone
- **Interfaces are frozen after Task 1** (`contracts/src/interfaces/`). If you need to change one, say so in the team chat first. Everyone else codes against them.
- Only edit the paths you own. Need something from someone else's area? Ask, or open a small PR to their branch.
- Open a PR to `main` when your task's acceptance checklist passes. Someone else on the team reviews it before merge.
- `forge test` and (for `app/`, `sim/`) `npm test` must pass on your PR.
- Follow `CLAUDE.md`: no copyleft dependencies, no secrets in git, no real personal data, no profanity, pt-BR user-facing text.
- Write down what you used AI for in your PR description (we need it for the AI-use declaration).
- Each friend: start your Claude Code session in the repo root and tell it: *"Read CLAUDE.md, docs/design.md and docs/tasks/TASK-N.md, then do TASK-N."*

## Integration (Thu 03/12, everyone)
1. Merge 2, 3, 4 into `main`. Fix conflicts in `DeployAll.s.sol` (combines the three deploy scripts).
2. Deploy everything to Base Sepolia, verify on Basescan, run `Evidence.s.sol`.
3. Point the app at Base Sepolia addresses, publish it (Vercel / GitHub Pages).
4. End-to-end run with every persona. Fix what breaks.
5. Write the README (how to reproduce, tests, limitations, fictitious data, licenses, AI use), record the ≤3 min pitch video, fill in the project page. **Submit by Fri 04/12 20h.**
