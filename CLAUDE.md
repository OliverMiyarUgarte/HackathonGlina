# HackathonGlina — D-9 "Transferência que só passa se puder"

Team project for Hacklab Glina 2026. Full challenge text and requirement checklist: `docs/desafio-D9.md` (R1–R9, H1–H6). Goal: deliver **every** item, including the Difícil level.

## Hard deadline
**Fri 04/12/2026 23h59 (Brasília, GMT-3).** The project page on hacklabglina.com/times locks then. Judging is 05–07/12.

## Disqualifiers (Edital 9.2-A). Never violate these.
- Public GitHub repo, linked on the project page.
- Public pitch video ≤ 3 min (unlisted YouTube is OK, private is not), or slides.
- All links open in an incognito tab with no login or permission request.
- **The demo runs in the browser with zero install, zero signup and no MetaMask.** We must ship a built-in test wallet / "entrar como Investidor A" demo personas.
- No profanity or offensive language anywhere (code, comments, commits, UI, video).
- Every project-page field filled in: name, summary, video, repo, demo, technical details (what it does, how to test, tech, tests run, limitations, fictitious data, third-party components + licenses), AI-use declaration.
- **No copyleft dependencies** in the solution (no GPL/AGPL/LGPL). Use MIT/Apache/BSD only, and list them in the README. Dev-only tools that are not shipped (e.g. Slither) are OK.
- Fictitious data only. No real personal data, credentials or secrets committed.

## Scoring (Anexo III)
Five criteria, 0–20 each: Impacto, Criatividade, Validação, Relevância, Apresentação. **Relevância or Validação below 12 = not ranked.** Judges include Glina's tech team, so correctness and test evidence matter.

## Stack
- Contracts: Solidity + Foundry (forge/cast/anvil, in `~/.foundry/bin`) + OpenZeppelin Contracts (pin the exact version).
- Frontend: Vite + React + TypeScript, viem, with an embedded demo wallet. Hosted static (e.g. Vercel / GitHub Pages).
- Testnet: **Base Sepolia** (chain id 84532), explorer sepolia.basescan.org; contracts verified on it.
- Static analysis: `slither` (installed via `uv tool`).

## Domain rules
- On-chain identity = address → yes/no plus technical state (jurisdiction code, approval timestamp). **Never put personal data on-chain.**
- Rules must be enforced inside the token for **every** path (`transfer`, `transferFrom`, mint, marketplace settlement). The UI is not a security boundary.
- Marketplace settlement re-checks eligibility at execution time. Approval may have been revoked since the offer was posted.
- Every block reason has: a stable code (custom error), a Portuguese message and a suggested action. The UI should show the reason *before* the user signs when possible (simulate / `canTransfer` view).
- All user-facing text is in Portuguese (pt-BR). Code and identifiers are in English.

## Working agreements
- The team reviews and approves AI output. Keep changes small and reviewable, with tests alongside the code.
- Each rule gets unit tests at the boundary (exactly at the limit, limit + 1; lock-up before / at / after). Invariants are documented in `docs/` with the test that proves each one.
- Record AI tool usage as we go (needed for the AI-use declaration).
