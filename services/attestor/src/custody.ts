// Simulates changes at the (fictitious) custodian, then re-attests so the effect shows on-chain.
//
//   npm run custody -- drop tEUR 50     custody falls to 50% of the tEUR issued -> minting halts (MintingHalted)
//   npm run custody -- set tEUR 750000  set an exact position
//   npm run custody -- reset            back to custodian.default.json -> minting resumes (MintingResumed)
import { copyFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { formatUnits, type Address } from "viem";
import { attestTokens, CUSTODIAN_FILE, readCustodian } from "./attest.js";
import { connect, erc20Abi, ROOT } from "./chain.js";

async function main(): Promise<void> {
  const [cmd, symbol, value] = process.argv.slice(2);

  if (cmd === "reset") {
    copyFileSync(resolve(ROOT, "custodian.default.json"), CUSTODIAN_FILE);
    console.log("Custodia restabelecida para as posicoes padrao.");
    return attestTokens();
  }

  if ((cmd !== "drop" && cmd !== "set") || !symbol || !value) {
    console.log("Uso: npm run custody -- drop <TOKEN> <percentual do emitido> | set <TOKEN> <quantidade> | reset");
    process.exit(1);
  }

  const file = readCustodian();
  const position = file.positions[symbol];
  if (!position) throw new Error(`Sem posicao para ${symbol} em custodian.json`);

  if (cmd === "set") {
    position.amount = value;
  } else {
    const pct = Number(value);
    if (!(pct >= 0 && pct <= 1000)) throw new Error("Percentual invalido (0 a 1000).");
    const { deployment, publicClient } = await connect();
    const supply = await publicClient.readContract({
      address: deployment.contracts[symbol] as Address,
      abi: erc20Abi,
      functionName: "totalSupply",
    });
    position.amount = formatUnits((supply * BigInt(Math.round(pct * 100))) / 10_000n, 18);
  }

  writeFileSync(CUSTODIAN_FILE, JSON.stringify(file, null, 2) + "\n");
  console.log(`Custodia de ${symbol} agora: ${position.amount} ${position.asset}. Reatestando...`);
  await attestTokens([symbol]);
}

main().catch((err) => {
  console.error(`Erro: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
