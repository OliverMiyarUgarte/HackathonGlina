import { defineChain, type Address, type Chain, type Hex } from 'viem';
import { baseSepolia, foundry } from 'viem/chains';

export interface PersonaEntry {
  address: Address;
  privateKey: Hex;
  scenario: string;
}

export interface Deployment {
  chainId: number;
  configDelay: number;
  deployedAtBlock: number;
  deployer: Address;
  contracts: Record<string, Address>;
  personas: Record<string, PersonaEntry>;
}

const files = import.meta.glob<Deployment>('../generated/deployments/*.json', { eager: true, import: 'default' });
const deployments: Record<number, Deployment> = {};
for (const d of Object.values(files)) deployments[d.chainId] = d;

function pickChainId(): number {
  const fromEnv = Number(import.meta.env.VITE_CHAIN_ID);
  if (fromEnv) return fromEnv;
  if (!import.meta.env.DEV && deployments[84532]) return 84532;
  return 31337;
}

export const CHAIN_ID = pickChainId();
export const deployment: Deployment | undefined = deployments[CHAIN_ID];

export const chain: Chain =
  CHAIN_ID === 84532
    ? baseSepolia
    : CHAIN_ID === 31337
      ? foundry
      : defineChain({ id: CHAIN_ID, name: `Rede ${CHAIN_ID}`, nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [] } } });

/** Keyless public endpoints, tried in order. sepolia.base.org is last: it caps eth_getLogs at 200 blocks. */
export const RPC_URLS: string[] = import.meta.env.VITE_RPC_URL
  ? [import.meta.env.VITE_RPC_URL]
  : CHAIN_ID === 84532
    ? ['https://base-sepolia-rpc.publicnode.com', 'https://base-sepolia.gateway.tenderly.co', 'https://sepolia.base.org']
    : ['http://127.0.0.1:8545'];
export const RPC_URL: string = RPC_URLS[0]!;

export const EXPLORER = CHAIN_ID === 84532 ? 'https://sepolia.basescan.org' : null;
export const NETWORK_LABEL = CHAIN_ID === 84532 ? 'Base Sepolia (rede de teste)' : CHAIN_ID === 31337 ? 'Rede local (anvil)' : chain.name;

export const txUrl = (hash: string) => (EXPLORER ? `${EXPLORER}/tx/${hash}` : null);
export const addressUrl = (a: string) => (EXPLORER ? `${EXPLORER}/address/${a}` : null);

export const TOKENS = ['COTA', 'tEUR', 'tGBP', 'tUSD'] as const;
export type TokenSymbol = (typeof TOKENS)[number];

export const TOKEN_NAME: Record<TokenSymbol, string> = {
  COTA: 'Cota do fundo (fictício)',
  tEUR: 'Euro tokenizado',
  tGBP: 'Libra tokenizada',
  tUSD: 'Dólar tokenizado',
};

export const CURRENCIES = ['tEUR', 'tGBP', 'tUSD'] as const;

export function tokenAddress(s: TokenSymbol): Address | undefined {
  return deployment?.contracts[s];
}

export const marketAddress: Address | undefined = deployment?.contracts.SecondaryMarket ?? deployment?.contracts.Market;
export const oracleAddress: Address | undefined = deployment?.contracts.FxOracle ?? deployment?.contracts.Oracle;
export const registryAddress: Address | undefined = deployment?.contracts.IdentityRegistry;
export const attestorAddress: Address | undefined = deployment?.contracts.ReserveAttestor;

/** Display names with accents (the deployment file stores ASCII keys). */
const DISPLAY: Record<string, string> = { Fabio: 'Fábio' };
/** Short pt-BR labels for the switcher (the JSON scenario is ASCII). */
const BLURB: Record<string, string> = {
  Ana: 'Aprovada, fora da carência. Caminho feliz e vendedora no mercado.',
  Bruno: 'Aprovado (PT), quase no limite de COTA. Comprador no mercado.',
  Carla: 'Sem cadastro. Não pode enviar nem receber.',
  Diego: 'Aprovação revogada. Precisa de nova aprovação.',
  Elisa: 'Aprovada, mas em período de carência.',
  Fabio: 'Aprovado, mas de jurisdição não permitida (US).',
  Gabriel: 'Verificação vencida. Precisa refazer.',
  Gestora: 'Aprova carteiras, muda regras, pausa, emite, publica cotação e lastro.',
  Tesouraria: 'Recebe as taxas do mercado secundário.',
};
const ORDER = ['Ana', 'Bruno', 'Carla', 'Diego', 'Elisa', 'Fabio', 'Gabriel', 'Gestora', 'Tesouraria'];

export interface Persona extends PersonaEntry {
  key: string;
  name: string;
  blurb: string;
}

const rank = (key: string) => (ORDER.includes(key) ? ORDER.indexOf(key) : ORDER.length);

export const personas: Persona[] = Object.entries(deployment?.personas ?? {})
  .map(([key, p]) => ({ ...p, key, name: DISPLAY[key] ?? key, blurb: BLURB[key] ?? p.scenario }))
  .sort((a, b) => rank(a.key) - rank(b.key));

export function personaByAddress(a?: string): Persona | undefined {
  if (!a) return undefined;
  return personas.find((p) => p.address.toLowerCase() === a.toLowerCase());
}

export function labelOf(a?: string): string {
  if (!a) return '—';
  const p = personaByAddress(a);
  if (p) return p.name;
  if (deployment && a.toLowerCase() === marketAddress?.toLowerCase()) return 'Mercado';
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}
