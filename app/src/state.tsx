import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Address, Hex } from 'viem';
import { CHAIN_ID, personas, type Persona } from './lib/config';
import { publicClient } from './lib/chain';
import type { Explanation } from './lib/reasons';

export interface TxRecord {
  hash: Hex;
  label: string;
  persona: string;
  status: 'success' | 'reverted';
  /** Reason shown before sending (for "Enviar mesmo assim"). */
  reason?: Explanation;
  time: number;
  chainId: number;
}

interface AppState {
  persona: Persona | undefined;
  setPersona: (key: string) => void;
  /** Chain time in unix seconds, ticking every second. */
  now: number;
  /** Increments after every transaction or manual refresh; reads depend on it. */
  version: number;
  refresh: () => void;
  txs: TxRecord[];
  addTx: (t: Omit<TxRecord, 'time' | 'chainId'>) => void;
  chainOk: boolean | null;
}

const Ctx = createContext<AppState | null>(null);
const TX_KEY = `glina-d9:txs:${CHAIN_ID}`;
const PERSONA_KEY = 'glina-d9:persona';

export function AppProvider({ children }: { children: ReactNode }) {
  const [personaKey, setPersonaKey] = useState<string>(() => localStorage.getItem(PERSONA_KEY) ?? 'Ana');
  const [version, setVersion] = useState(0);
  const [txs, setTxs] = useState<TxRecord[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(TX_KEY) ?? '[]');
    } catch {
      return [];
    }
  });
  const [chainOk, setChainOk] = useState<boolean | null>(null);
  const base = useRef({ block: Math.floor(Date.now() / 1000), at: Date.now() });
  const [now, setNow] = useState(base.current.block);

  // Sync with the chain's clock (anvil may be warped ahead of the wall clock).
  useEffect(() => {
    let alive = true;
    const sync = async () => {
      try {
        const block = await publicClient.getBlock();
        if (!alive) return;
        const wall = Math.floor(Date.now() / 1000);
        // On a quiet local chain the last block can be old; never show a time earlier than the wall clock.
        base.current = { block: Math.max(Number(block.timestamp), wall), at: Date.now() };
        setChainOk(true);
      } catch {
        if (alive) setChainOk(false);
      }
    };
    sync();
    const id = setInterval(sync, 15_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [version]);

  useEffect(() => {
    const id = setInterval(() => setNow(base.current.block + Math.floor((Date.now() - base.current.at) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const setPersona = useCallback((key: string) => {
    localStorage.setItem(PERSONA_KEY, key);
    setPersonaKey(key);
  }, []);

  const addTx = useCallback((t: Omit<TxRecord, 'time' | 'chainId'>) => {
    setTxs((prev) => {
      const next = [{ ...t, time: Math.floor(Date.now() / 1000), chainId: CHAIN_ID }, ...prev].slice(0, 200);
      localStorage.setItem(TX_KEY, JSON.stringify(next, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
      return next;
    });
    setVersion((v) => v + 1);
  }, []);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const persona = personas.find((p) => p.key === personaKey) ?? personas[0];

  const value = useMemo(
    () => ({ persona, setPersona, now, version, refresh, txs, addTx, chainOk }),
    [persona, setPersona, now, version, refresh, txs, addTx, chainOk],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside AppProvider');
  return v;
}

/** Runs an async read whenever deps or the global `version` change. */
export function useRead<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | undefined; error: unknown; loading: boolean } {
  const { version } = useApp();
  const [state, setState] = useState<{ data: T | undefined; error: unknown; loading: boolean }>({ data: undefined, error: null, loading: true });
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    fn().then(
      (data) => alive && setState({ data, error: null, loading: false }),
      (error) => alive && setState((s) => ({ data: s.data, error, loading: false })),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);
  return state;
}

export type { Address };
