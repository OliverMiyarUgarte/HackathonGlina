// Reads the custodian position and on-chain totalSupply, computes coverage, hashes the report and calls attest().
//
//   npm run attest               attest every token in custodian.json
//   npm run attest -- tEUR COTA  only these
//
// Env: RPC_URL (default anvil), ATTESTOR_PRIVATE_KEY (default: demo Gestora key), VALIDITY_HOURS (default 24).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { BaseError, ContractFunctionRevertedError, parseUnits, type Address } from "viem";
import { attestorAbi, connect, erc20Abi, explorerTx, ROOT } from "./chain.js";
import { buildReport, coverageBps, reportHash, summaryLine, validateCustodian, wouldHalt, type CustodianFile } from "./lib.js";

export const CUSTODIAN_FILE = resolve(ROOT, process.env.CUSTODIAN_FILE ?? "custodian.json");

export function readCustodian(): CustodianFile {
  const file = JSON.parse(readFileSync(CUSTODIAN_FILE, "utf8")) as CustodianFile;
  validateCustodian(file);
  return file;
}

export async function attestTokens(symbols?: string[]): Promise<void> {
  const { chainId, deployment, account, publicClient, walletClient } = await connect();
  const custodian = readCustodian();
  const attestor = deployment.contracts.ReserveAttestor as Address;
  const wanted = symbols?.length ? symbols : Object.keys(custodian.positions);
  const validityHours = Number(process.env.VALIDITY_HOURS ?? 24);
  if (!(validityHours > 0 && validityHours <= 30 * 24)) throw new Error("VALIDITY_HOURS deve estar entre 1 e 720 (30 dias).");

  console.log(`Custodiante: ${custodian.custodian} · rede ${chainId} · atestador ${account.address}`);
  const minCoverage = await publicClient.readContract({ address: attestor, abi: attestorAbi, functionName: "minCoverageBps" });

  for (const symbol of wanted) {
    const position = custodian.positions[symbol];
    const token = deployment.contracts[symbol] as Address | undefined;
    if (!position || !token) throw new Error(`Token ${symbol} sem posicao no custodiante ou sem endereco no deployments.`);

    const supply = await publicClient.readContract({ address: token, abi: erc20Abi, functionName: "totalSupply" });
    const reserve = parseUnits(position.amount, 18);
    const block = await publicClient.getBlock();
    const now = Number(block.timestamp);
    const validUntil = now + Math.round(validityHours * 3600);

    const report = buildReport({ custodian: custodian.custodian, chainId, token, symbol, position, asOf: new Date(now * 1000) });
    const hash = reportHash(report);
    const dir = resolve(ROOT, "reports", String(chainId));
    mkdirSync(dir, { recursive: true });
    const reportPath = resolve(dir, `${symbol}-${report.asOf.replace(/[:]/g, "")}.json`);
    writeFileSync(reportPath, JSON.stringify({ ...report, reportHash: hash }, null, 2) + "\n");

    if (wouldHalt(reserve, supply, minCoverage)) {
      console.log(`! ${symbol}: cobertura ${coverageBps(reserve, supply)} bps abaixo do minimo: esta atestacao vai pausar a emissao.`);
    }

    try {
      const txHash = await walletClient.writeContract({
        address: attestor,
        abi: attestorAbi,
        functionName: "attest",
        args: [token, reserve, hash, BigInt(validUntil)],
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      if (receipt.status !== "success") throw new Error(`transacao ${txHash} falhou`);
      const halted = await publicClient.readContract({ address: attestor, abi: attestorAbi, functionName: "mintingHalted", args: [token] });
      console.log("✓ " + summaryLine({ symbol, reserve, supply, minCoverageBps: minCoverage, halted, validUntil }));
      console.log(`  relatorio ${reportPath} · hash ${hash}`);
      console.log(`  tx ${explorerTx(chainId, txHash) ?? txHash}`);
    } catch (err) {
      throw new Error(`${symbol}: atestacao recusada pelo contrato (${describe(err)})`);
    }
  }
}

function describe(err: unknown): string {
  if (err instanceof BaseError) {
    const revert = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName;
      if (name === "AccessControlUnauthorizedAccount") return "esta chave nao tem o papel ATTESTOR";
      if (name === "InvalidAttestation") return "dados invalidos (validade, token ou hash)";
      return name ?? revert.shortMessage;
    }
    return err.shortMessage;
  }
  return String(err);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  attestTokens(process.argv.slice(2)).catch((err) => {
    console.error(`Erro: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  });
}
