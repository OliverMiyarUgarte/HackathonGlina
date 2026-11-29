#!/usr/bin/env bash
# Proof-of-reserves demo on a fresh local chain: attest -> mint ok -> custody drops -> mint halted (transfers still
# fine) -> custody restored -> mint ok again. Uses its own anvil on port 8546 and leaves no state behind
# (contracts/deployments/31337.json is restored at the end).
#
#   cd services/attestor && npm install && npm run demo:anvil
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTRACTS="$HERE/../../contracts"
export PATH="$HOME/.foundry/bin:$PATH"
PORT="${DEMO_PORT:-8546}"
export RPC_URL="http://127.0.0.1:$PORT"
DEPLOY_JSON="$CONTRACTS/deployments/31337.json"
BACKUP="$(mktemp)"
CUSTODY_BACKUP="$(mktemp)"
cp "$DEPLOY_JSON" "$BACKUP"
cp "$HERE/custodian.json" "$CUSTODY_BACKUP"

anvil --port "$PORT" --silent &
ANVIL_PID=$!
cleanup() {
  kill "$ANVIL_PID" 2>/dev/null || true
  cp "$BACKUP" "$DEPLOY_JSON"
  cp "$CUSTODY_BACKUP" "$HERE/custodian.json"
  rm -f "$BACKUP" "$CUSTODY_BACKUP"
}
trap cleanup EXIT
for _ in $(seq 1 50); do cast chain-id --rpc-url "$RPC_URL" >/dev/null 2>&1 && break; sleep 0.1; done

step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
field() { node -p "require('$DEPLOY_JSON')$1"; }

step "1. Deploy: registro, 4 tokens (DeployCore) e ReserveAttestor (DeployReserve)"
(cd "$CONTRACTS" && forge script script/DeployCore.s.sol --rpc-url "$RPC_URL" --broadcast >/dev/null)
(cd "$CONTRACTS" && forge script script/DeployReserve.s.sol --rpc-url "$RPC_URL" --broadcast | grep -E "ReserveAttestor:|scheduled")
cast rpc evm_increaseTime 121 --rpc-url "$RPC_URL" >/dev/null && cast rpc evm_mine --rpc-url "$RPC_URL" >/dev/null
(cd "$CONTRACTS" && forge script script/DeployReserve.s.sol --sig "applyConfig()" --rpc-url "$RPC_URL" --broadcast | grep "now consult")

TEUR="$(field .contracts.tEUR)"
ATTESTOR="$(field .contracts.ReserveAttestor)"
GESTORA_KEY="$(field .personas.Gestora.privateKey)"
ANA_KEY="$(field .personas.Ana.privateKey)"
TESOURARIA="$(field .personas.Tesouraria.address)"
BRUNO="$(field .personas.Bruno.address)"

mint() {
  if out="$(cast send "$TEUR" "mint(address,uint256)" "$TESOURARIA" 10ether --private-key "$GESTORA_KEY" --rpc-url "$RPC_URL" 2>&1)"; then
    echo "   emissao de 10 tEUR: APROVADA"
  else
    local reason="desconhecido"
    for sig in "MintingIsHalted(address)" "CoverageBelowMinimum(address,uint256,uint256)" \
               "AttestationExpired(address,uint64)" "AttestationMissing(address)"; do
      if echo "$out" | grep -q "$(cast sig "$sig")\|${sig%%(*}"; then reason="${sig%%(*}"; break; fi
    done
    echo "   emissao de 10 tEUR: BLOQUEADA -> $reason"
  fi
}
halted() { echo "   mintingHalted(tEUR) = $(cast call "$ATTESTOR" "mintingHalted(address)(bool)" "$TEUR" --rpc-url "$RPC_URL")"; }

step "2. Servico atestador publica a posicao do custodiante (custodian.json)"
(cd "$HERE" && npx tsx src/attest.ts)
mint; halted

step "3. Queda na custodia: posicao de EUR cai para 50% do tEUR emitido"
(cd "$HERE" && npx tsx src/custody.ts drop tEUR 50)
halted
mint
echo "   transferencia entre clientes continua normal:"
cast send "$TEUR" "transfer(address,uint256)" "$BRUNO" 1ether --private-key "$ANA_KEY" --rpc-url "$RPC_URL" >/dev/null && echo "   Ana -> Bruno 1 tEUR: APROVADA"

step "4. Custodia restabelecida"
(cd "$HERE" && npx tsx src/custody.ts reset >/dev/null)
halted
mint

step "Fim: emissao pausou e voltou on-chain; transferencias nunca foram bloqueadas pelo lastro."
