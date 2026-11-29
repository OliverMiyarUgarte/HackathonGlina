// Runs contracts/script/Evidence.s.sol end to end and writes the evidence table (R5).
//
//   RPC_URL=https://sepolia.base.org npm run evidence      writes docs/evidencias.md + out/evidence-84532.json
//   npm run evidence                                        anvil: prints the table, writes out/evidence-31337.json
//
// Forge stops broadcasting at the first failed transaction, so: setup() (approved ops, --slow), then one run per
// blocked op (each lands as a failed tx thanks to the fixed gas limit), then restore(). Labels come from the
// `EVIDENCE|...` lines the script logs before each broadcast tx, zipped in order with the broadcast receipts.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { createPublicClient, http, type Hex } from "viem";
import { CONTRACTS, explorerTx, REPO, ROOT, rpcUrl } from "./chain.js";

type Row = {
  id: string;
  expected: "aprovada" | "bloqueada";
  rule: string;
  description: string;
  hash: Hex;
  status: "success" | "reverted";
  block: string;
  gasUsed: string;
  link?: string;
};

const FORGE = existsSync(resolve(homedir(), ".foundry/bin/forge")) ? resolve(homedir(), ".foundry/bin/forge") : "forge";
const SCRIPT = "script/Evidence.s.sol";

function forge(sig: string[], broadcast: "slow" | "skip-sim" | "none"): { out: string; code: number } {
  const args = ["script", SCRIPT, "--sig", ...sig, "--rpc-url", rpcUrl()];
  if (broadcast === "slow") args.push("--broadcast", "--slow");
  if (broadcast === "skip-sim") args.push("--broadcast", "--skip-simulation");
  const r = spawnSync(FORGE, args, { cwd: CONTRACTS, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { out: `${r.stdout}\n${r.stderr}`, code: r.status ?? 1 };
}

function labels(out: string) {
  return out
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("EVIDENCE|"))
    .map((l) => {
      const [, id, expected, rule, description] = l.split("|");
      return { id: id!, expected: expected as Row["expected"], rule: rule!, description: description! };
    });
}

function broadcastFile(chainId: number, fn: string) {
  return resolve(CONTRACTS, "broadcast", "Evidence.s.sol", String(chainId), `${fn}-latest.json`);
}

function clearBroadcast(chainId: number, fn: string) {
  for (const dir of ["broadcast", "cache"]) {
    const base = resolve(CONTRACTS, dir, "Evidence.s.sol", String(chainId));
    rmSync(resolve(base, `${fn}-latest.json`), { force: true });
    rmSync(resolve(base, `${fn}-latest.recovery.lock`), { force: true });
  }
}

function txHashes(chainId: number, fn: string): Hex[] {
  const j = JSON.parse(readFileSync(broadcastFile(chainId, fn), "utf8")) as { transactions: { hash: Hex | null }[] };
  return j.transactions.map((t) => {
    if (!t.hash) throw new Error(`${fn}: transacao sem hash no broadcast`);
    return t.hash;
  });
}

async function main() {
  const client = createPublicClient({ transport: http(rpcUrl()) });
  const chainId = await client.getChainId();
  const rows: Row[] = [];

  const collect = async (fn: string, sig: string[], mode: "slow" | "skip-sim") => {
    clearBroadcast(chainId, fn);
    const r = forge(sig, mode);
    const ls = labels(r.out);
    if (!existsSync(broadcastFile(chainId, fn))) throw new Error(`${sig[0]} nao gerou broadcast:\n${r.out}`);
    const hashes = txHashes(chainId, fn);
    if (hashes.length !== ls.length) throw new Error(`${sig[0]}: ${ls.length} rotulos para ${hashes.length} transacoes`);
    for (const [i, l] of ls.entries()) {
      const receipt = await client.waitForTransactionReceipt({ hash: hashes[i]! });
      const row: Row = {
        ...l,
        hash: hashes[i]!,
        status: receipt.status,
        block: receipt.blockNumber.toString(),
        gasUsed: receipt.gasUsed.toString(),
        link: explorerTx(chainId, hashes[i]!),
      };
      const wanted = l.expected === "aprovada" ? "success" : "reverted";
      if (receipt.status !== wanted) throw new Error(`${l.id}: esperado ${wanted}, veio ${receipt.status} (${hashes[i]})`);
      rows.push(row);
      console.log(`${row.status === "success" ? "✓" : "✗"} ${l.id} ${l.description} → ${row.link ?? row.hash}`);
    }
  };

  console.log(`Evidencias na rede ${chainId} (${rpcUrl()})`);
  await collect("setup", ["setup()"], "slow");

  const countOut = forge(["blockedCount()"], "none").out;
  const count = Number(/COUNT\|(\d+)/.exec(countOut)?.[1] ?? NaN);
  if (!Number.isInteger(count)) throw new Error(`blockedCount() falhou:\n${countOut}`);
  for (let i = 0; i < count; i++) await collect("blocked", ["blocked(uint256)", String(i)], "skip-sim");

  await collect("restore", ["restore()"], "slow");

  const outDir = resolve(ROOT, "out");
  mkdirSync(outDir, { recursive: true });
  const jsonPath = resolve(outDir, `evidence-${chainId}.json`);
  writeFileSync(jsonPath, JSON.stringify({ chainId, generatedAt: new Date().toISOString(), rows }, null, 2) + "\n");
  console.log(`\n${rows.length} transacoes (${rows.filter((r) => r.status === "reverted").length} bloqueadas). JSON: ${jsonPath}`);

  const table = renderTable(rows);
  if (chainId === 84532 || process.env.WRITE_DOC === "1") {
    const docPath = resolve(REPO, "docs", "evidencias.md");
    const doc = readFileSync(docPath, "utf8");
    const start = "<!-- evidencias:inicio -->";
    const end = "<!-- evidencias:fim -->";
    const a = doc.indexOf(start);
    const b = doc.indexOf(end);
    if (a < 0 || b < a) throw new Error("docs/evidencias.md sem os marcadores da tabela");
    const stamp = `Gerado por \`npm run evidence\` em ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC, rede ${chainId}.`;
    writeFileSync(docPath, `${doc.slice(0, a + start.length)}\n${stamp}\n\n${table}\n${doc.slice(b)}`);
    console.log(`Tabela gravada em ${docPath}`);
  } else {
    console.log(`\n${table}`);
  }
}

function renderTable(rows: Row[]): string {
  const head = "| # | Operacao | Resultado esperado | Resultado on-chain | Regra acionada | Transacao |\n|---|---|---|---|---|---|";
  const body = rows.map((r) => {
    const tx = r.link ? `[${r.hash.slice(0, 10)}…](${r.link})` : `\`${r.hash.slice(0, 10)}…\``;
    const got = r.status === "success" ? "sucesso" : "falhou (revert)";
    return `| ${r.id} | ${r.description} | ${r.expected} | ${got} | ${r.rule} | ${tx} |`;
  });
  return [head, ...body].join("\n");
}

main().catch((err) => {
  console.error(`Erro: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
