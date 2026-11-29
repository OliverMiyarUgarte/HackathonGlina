import { createPublicClient, createWalletClient, fallback, http, type Abi, type Address, type Hex, type Log, parseAbiItem, type AbiEvent } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { chain, RPC_URLS } from './config';
import { withErrors } from './reasons';

const transport = () => (RPC_URLS.length > 1 ? fallback(RPC_URLS.map((u) => http(u))) : http(RPC_URLS[0]));

export const publicClient = createPublicClient({ chain, transport: transport() });

const wallets = new Map<string, ReturnType<typeof makeWallet>>();
function makeWallet(pk: Hex) {
  return createWalletClient({ account: privateKeyToAccount(pk), chain, transport: transport() });
}
export function walletFor(pk: Hex) {
  if (!wallets.has(pk)) wallets.set(pk, makeWallet(pk));
  return wallets.get(pk)!;
}

/** Fixed gas for "Enviar mesmo assim": the transaction is mined and fails on-chain, so it shows on the explorer (R5). */
export const FORCE_GAS = 400_000n;

export interface WriteRequest {
  address: Address;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
  /** pt-BR description for the transaction log, e.g. "Enviar 10 COTA para Bruno". */
  label: string;
}

/** Dry-run with the persona as sender. Throws the viem error when the call would revert. */
export async function simulate(pk: Hex, req: WriteRequest): Promise<void> {
  const account = privateKeyToAccount(pk);
  await publicClient.simulateContract({
    account,
    address: req.address,
    abi: withErrors(req.abi),
    functionName: req.functionName,
    args: req.args ?? [],
  } as never);
}

export interface SentTx {
  hash: Hex;
  status: 'success' | 'reverted';
  blockNumber: bigint;
}

export async function send(pk: Hex, req: WriteRequest, force = false): Promise<SentTx> {
  const wallet = walletFor(pk);
  const hash = await wallet.writeContract({
    address: req.address,
    abi: withErrors(req.abi),
    functionName: req.functionName,
    args: req.args ?? [],
    ...(force ? { gas: FORCE_GAS } : {}),
  } as never);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return { hash, status: receipt.status, blockNumber: receipt.blockNumber };
}

export async function read<T>(address: Address, abi: Abi, functionName: string, args: readonly unknown[] = []): Promise<T> {
  return (await publicClient.readContract({ address, abi: withErrors(abi), functionName, args } as never)) as T;
}

/** getLogs in chunks, because public RPCs cap the block range per request. */
export async function getLogsChunked(params: { address: Address | Address[]; events: AbiEvent[]; fromBlock: bigint }): Promise<Log[]> {
  const latest = await publicClient.getBlockNumber({ cacheTime: 0 }); // no cache: include the tx we just mined
  const step = 45_000n; // publicnode caps the range at 50,000 blocks
  const out: Log[] = [];
  for (let from = params.fromBlock; from <= latest; from += step + 1n) {
    const to = from + step > latest ? latest : from + step;
    const logs = await publicClient.getLogs({ address: params.address, events: params.events, fromBlock: from, toBlock: to } as never);
    out.push(...(logs as Log[]));
  }
  return out;
}

export { parseAbiItem };
