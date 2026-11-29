// Chain access: deployments file, clients and the minimal ABIs the service needs.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, defineChain, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const REPO = resolve(ROOT, "../..");
export const CONTRACTS = resolve(REPO, "contracts");

export const attestorAbi = parseAbi([
  "function attest(address token, uint256 reserveAmount, bytes32 reportHash, uint64 validUntil)",
  "function minCoverageBps() view returns (uint256)",
  "function mintingHalted(address token) view returns (bool)",
  "function coverageBps(address token) view returns (uint256)",
  "function attestationCount(address token) view returns (uint256)",
  "event MintingHalted(address indexed token, uint256 coverageBps)",
  "event MintingResumed(address indexed token, uint256 coverageBps)",
  "error AccessControlUnauthorizedAccount(address account, bytes32 neededRole)",
  "error InvalidAttestation()",
]);

export const erc20Abi = parseAbi(["function totalSupply() view returns (uint256)"]);

export type Deployment = {
  chainId: number;
  contracts: Record<string, Address>;
  personas: Record<string, { address: Address; privateKey: Hex; scenario: string }>;
};

export function rpcUrl(): string {
  return process.env.RPC_URL ?? "http://127.0.0.1:8545";
}

export async function connect() {
  const url = rpcUrl();
  const probe = createPublicClient({ transport: http(url) });
  const chainId = await probe.getChainId();
  const chain = defineChain({
    id: chainId,
    name: chainId === 84532 ? "Base Sepolia" : chainId === 31337 ? "Anvil" : `chain ${chainId}`,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [url] } },
  });
  const deployment = loadDeployment(chainId);
  const account = privateKeyToAccount(attestorKey(deployment));
  const publicClient = createPublicClient({ chain, transport: http(url) });
  const walletClient = createWalletClient({ chain, account, transport: http(url) });
  return { chainId, deployment, account, publicClient, walletClient };
}

export function loadDeployment(chainId: number): Deployment {
  const path = resolve(CONTRACTS, "deployments", `${chainId}.json`);
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Deployment;
  } catch {
    throw new Error(`Nao encontrei ${path}. Rode antes DeployCore + DeployReserve nesta rede.`);
  }
}

/**
 * ATTESTOR_PRIVATE_KEY when set (e.g. a GitHub Actions secret); otherwise the public demo "Gestora" key,
 * which DeployReserve grants the ATTESTOR role (accepted demo risk, design §10).
 */
function attestorKey(d: Deployment): Hex {
  const fromEnv = process.env.ATTESTOR_PRIVATE_KEY;
  if (fromEnv) return fromEnv as Hex;
  const gestora = d.personas?.Gestora?.privateKey;
  if (!gestora) throw new Error("Defina ATTESTOR_PRIVATE_KEY (nenhuma chave de demo encontrada no deployments).");
  return gestora;
}

export function explorerTx(chainId: number, hash: string): string | undefined {
  return chainId === 84532 ? `https://sepolia.basescan.org/tx/${hash}` : undefined;
}
