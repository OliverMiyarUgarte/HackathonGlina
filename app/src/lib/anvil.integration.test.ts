/**
 * End-to-end verification of every persona scenario from design §10 against a live local anvil
 * seeded with `DeployCore.s.sol`. Skipped by default so `npm test` stays offline/fast;
 * run with `RUN_ANVIL_TESTS=1 npm test`. It sends transactions (mints, transfers), so run it on a throwaway
 * anvil, not on the chain you demo from.
 */
import { describe, expect, it } from 'vitest';
import { createPublicClient, createWalletClient, http, parseEther, type Abi, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { foundry } from 'viem/chains';
import dep from '../generated/deployments/31337.json';
import { IdentityRegistryAbi, RestrictedTokenAbi } from '../generated/abis';
import { explainReasons, explainUnknown, withErrors } from './reasons';
import { bytes2ToCode, codeToBytes2 } from './format';

const enabled = process.env.RUN_ANVIL_TESTS === '1';

describe.runIf(enabled)('live anvil + DeployCore persona scenarios (design §10)', () => {
  const client = createPublicClient({ chain: foundry, transport: http('http://127.0.0.1:8545') });
  const personas = dep.personas as Record<string, { address: Address; privateKey: Hex }>;
  const wallet = (name: string) =>
    createWalletClient({ account: privateKeyToAccount(personas[name].privateKey), chain: foundry, transport: http('http://127.0.0.1:8545') });
  const addr = (name: string) => personas[name].address;
  const COTA = dep.contracts.COTA as Address;
  const REG = dep.contracts.IdentityRegistry as Address;
  const ATT = dep.contracts.ReserveAttestor as Address;
  const TOKEN_ABI = withErrors(RestrictedTokenAbi as unknown as Abi);
  const REG_ABI = IdentityRegistryAbi as unknown as Abi;

  async function check(fromName: string, toName: string, amount: bigint) {
    const from = addr(fromName);
    const to = addr(toName);
    const [block, mask, sender, recipient, cfg, recipientBalance, unlocksAt] = await Promise.all([
      client.getBlock(),
      client.readContract({ address: COTA, abi: TOKEN_ABI, functionName: 'checkTransfer', args: [from, to, amount] }) as Promise<bigint>,
      client.readContract({ address: REG, abi: REG_ABI, functionName: 'investorOf', args: [from] }) as Promise<{ status: number; jurisdiction: string; validUntil: bigint }>,
      client.readContract({ address: REG, abi: REG_ABI, functionName: 'investorOf', args: [to] }) as Promise<{ status: number; jurisdiction: string; validUntil: bigint }>,
      client.readContract({ address: COTA, abi: TOKEN_ABI, functionName: 'config' }) as Promise<{ maxBalancePerHolder: bigint; allowedJurisdictions: string[] }>,
      client.readContract({ address: COTA, abi: TOKEN_ABI, functionName: 'balanceOf', args: [to] }) as Promise<bigint>,
      client.readContract({ address: COTA, abi: TOKEN_ABI, functionName: 'lockedUntil', args: [from] }) as Promise<bigint>,
    ]);
    return explainReasons(mask, {
      now: Number(block.timestamp),
      symbol: 'COTA',
      amount,
      allowedJurisdictions: cfg.allowedJurisdictions.map(bytes2ToCode),
      senderValidUntil: Number(sender.validUntil),
      senderUnlocksAt: Number(unlocksAt),
      recipientStatus: Number(recipient.status),
      recipientValidUntil: Number(recipient.validUntil),
      recipientJurisdiction: bytes2ToCode(recipient.jurisdiction),
      recipientBalance,
      maxBalance: cfg.maxBalancePerHolder,
    });
  }

  it('exercises every persona, force-send, pause, timelocked config, and reserve halt', async () => {
    const now = Number((await client.getBlock()).timestamp);

    // 1. Ana -> Bruno 100 COTA (happy path)
    expect(await check('Ana', 'Bruno', parseEther('100'))).toEqual([]);
    const h1 = await wallet('Ana').writeContract({
      address: COTA,
      abi: TOKEN_ABI,
      functionName: 'transfer',
      args: [addr('Bruno'), parseEther('100')],
    });
    expect((await client.waitForTransactionReceipt({ hash: h1 })).status).toBe('success');

    // 2. Ana -> Bruno 600 COTA (exceeds 10,000 limit; Bruno now holds 9,600)
    const r2 = await check('Ana', 'Bruno', parseEther('600'));
    expect(r2[0]?.code).toBe('ConcentrationLimitExceeded');
    expect(r2[0]?.action).toBe('O máximo que ela pode receber agora é 400 COTA.');

    // 3. Ana -> Carla (never registered)
    const r3 = await check('Ana', 'Carla', parseEther('10'));
    expect(r3[0]?.code).toBe('RecipientNotApproved');
    expect(r3[0]?.reason).toBe('A carteira de destino não está aprovada para receber este ativo.');

    // 4. Ana -> Diego (suspended)
    const r4 = await check('Ana', 'Diego', parseEther('10'));
    expect(r4[0]?.code).toBe('RecipientNotApproved');
    expect(r4[0]?.reason).toBe('A carteira de destino precisa de nova aprovação.');

    // 5. Carla & Diego sending
    expect((await check('Carla', 'Ana', parseEther('10')))[0]?.code).toBe('SenderNotApproved');
    expect((await check('Diego', 'Ana', parseEther('10')))[0]?.code).toBe('SenderNotApproved');

    // 6. Elisa -> Ana (lockup)
    const r6 = await check('Elisa', 'Ana', parseEther('10'));
    expect(r6[0]?.code).toBe('LockupActive');
    expect(r6[0]?.action).toMatch(/^Faltam \d+ dias \(liberação em \d{2}\/\d{2}\/\d{4}\)\.$/);

    // 7. Ana -> Fabio (jurisdiction US)
    const r7 = await check('Ana', 'Fabio', parseEther('10'));
    expect(r7[0]?.code).toBe('JurisdictionNotAllowed');
    expect(r7[0]?.reason).toContain('Estados Unidos (US)');

    // 8. Gabriel -> Ana (expired verification)
    const r8 = await check('Gabriel', 'Ana', parseEther('10'));
    expect(r8[0]?.code).toBe('SenderApprovalExpired');
    expect(r8[0]?.reason).toContain('Sua verificação venceu em');

    // 9. "Enviar mesmo assim" with fixed gas mines and reverts on-chain (R5)
    const hForce = await wallet('Ana').writeContract({
      address: COTA,
      abi: TOKEN_ABI,
      functionName: 'transfer',
      args: [addr('Carla'), parseEther('10')],
      gas: 400_000n,
    });
    expect((await client.waitForTransactionReceipt({ hash: hForce })).status).toBe('reverted');

    // 10. Gestora pause -> blocks -> unpause -> allows
    await client.waitForTransactionReceipt({
      hash: await wallet('Gestora').writeContract({ address: COTA, abi: TOKEN_ABI, functionName: 'pause' }),
    });
    expect((await check('Ana', 'Bruno', parseEther('10')))[0]?.code).toBe('TokenPaused');
    await client.waitForTransactionReceipt({
      hash: await wallet('Gestora').writeContract({ address: COTA, abi: TOKEN_ABI, functionName: 'unpause' }),
    });
    expect(await check('Ana', 'Bruno', parseEther('10'))).toEqual([]);

    // 11. Gestora schedule -> early apply reverts ConfigNotReady -> cancel
    await client.waitForTransactionReceipt({
      hash: await wallet('Gestora').writeContract({
        address: COTA,
        abi: TOKEN_ABI,
        functionName: 'scheduleConfig',
        args: [
          {
            lockupPeriod: 15n * 86400n,
            maxBalancePerHolder: parseEther('12000'),
            reserveAttestor: ATT,
            allowedJurisdictions: [codeToBytes2('BR'), codeToBytes2('PT')],
          },
        ],
      }),
    });
    let earlyErr: unknown;
    try {
      await client.simulateContract({
        account: privateKeyToAccount(personas.Gestora.privateKey),
        address: COTA,
        abi: TOKEN_ABI,
        functionName: 'applyConfig',
      });
    } catch (e) {
      earlyErr = e;
    }
    expect(explainUnknown(earlyErr, { now }).code).toBe('ConfigNotReady');
    await client.waitForTransactionReceipt({
      hash: await wallet('Gestora').writeContract({ address: COTA, abi: TOKEN_ABI, functionName: 'cancelConfig' }),
    });
    const [, , exists] = (await client.readContract({ address: COTA, abi: TOKEN_ABI, functionName: 'pendingConfig' })) as readonly [unknown, bigint, boolean];
    expect(exists).toBe(false);

    // 12. MockReserveAttestor halt blocks mint with MintingIsHalted, then resumes
    const MOCK_ABI = [{ type: 'function', name: 'setBlockAll', inputs: [{ name: 'value', type: 'bool' }], outputs: [], stateMutability: 'nonpayable' }] as const satisfies Abi;
    await client.waitForTransactionReceipt({
      hash: await wallet('Gestora').writeContract({ address: ATT, abi: MOCK_ABI, functionName: 'setBlockAll', args: [true] }),
    });
    let haltErr: unknown;
    try {
      await client.simulateContract({
        account: privateKeyToAccount(personas.Gestora.privateKey),
        address: COTA,
        abi: TOKEN_ABI,
        functionName: 'mint',
        args: [addr('Ana'), parseEther('10')],
      });
    } catch (e) {
      haltErr = e;
    }
    expect(explainUnknown(haltErr, { now }).code).toBe('MintingIsHalted');
    await client.waitForTransactionReceipt({
      hash: await wallet('Gestora').writeContract({ address: ATT, abi: MOCK_ABI, functionName: 'setBlockAll', args: [false] }),
    });
    const hMint = await wallet('Gestora').writeContract({
      address: COTA,
      abi: TOKEN_ABI,
      functionName: 'mint',
      args: [addr('Ana'), parseEther('10')],
    });
    expect((await client.waitForTransactionReceipt({ hash: hMint })).status).toBe('success');
  });
});
