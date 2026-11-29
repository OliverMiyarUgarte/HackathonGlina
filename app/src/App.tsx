import { useEffect, useState } from 'react';
import { AppProvider, useApp } from './state';
import { PersonaBar } from './components/PersonaBar';
import { Home } from './screens/Home';
import { Wallet } from './screens/Wallet';
import { Market } from './screens/Market';
import { Manager } from './screens/Manager';
import { Reserves } from './screens/Reserves';
import { Economics } from './screens/Economics';
import { Evidence } from './screens/Evidence';
import { deployment } from './lib/config';

export type Screen = 'home' | 'wallet' | 'market' | 'manager' | 'reserves' | 'economics' | 'evidence';

const NAV: { id: Screen; hash: string; label: string }[] = [
  { id: 'home', hash: 'inicio', label: 'Início' },
  { id: 'wallet', hash: 'carteira', label: 'Carteira' },
  { id: 'market', hash: 'mercado', label: 'Mercado' },
  { id: 'manager', hash: 'gestora', label: 'Gestora' },
  { id: 'reserves', hash: 'lastro', label: 'Lastro' },
  { id: 'economics', hash: 'economia', label: 'Economia' },
  { id: 'evidence', hash: 'evidencias', label: 'Evidências' },
];

function screenFromHash(): Screen {
  const h = window.location.hash.replace(/^#\/?/, '').toLowerCase();
  return NAV.find((n) => n.hash === h || n.id === h)?.id ?? 'home';
}

function Shell() {
  const [screen, setScreen] = useState<Screen>(screenFromHash);
  const [menuOpen, setMenuOpen] = useState(false);
  const { refresh } = useApp();

  useEffect(() => {
    const onHash = () => setScreen(screenFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const go = (s: Screen) => {
    const target = NAV.find((n) => n.id === s);
    if (target) window.location.hash = target.hash;
    setScreen(s);
    setMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <a
            href="#inicio"
            className="brand"
            onClick={(e) => {
              e.preventDefault();
              go('home');
            }}
          >
            <svg className="brand-mark" width="20" height="20" viewBox="0 0 16 16" aria-hidden="true">
              <rect width="16" height="16" rx="3" fill="currentColor" />
              <path d="M4 8.5l2.5 2.5L12 5.5" stroke="#f7f4ee" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="brand-name">Só passa se puder</span>
          </a>

          <nav className={`nav ${menuOpen ? 'open' : ''}`} aria-label="Navegação principal">
            {NAV.map((item) => (
              <a
                key={item.id}
                href={`#${item.hash}`}
                className={`nav-link ${screen === item.id ? 'on' : ''}`}
                aria-current={screen === item.id ? 'page' : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  go(item.id);
                }}
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="topbar-actions">
            <button className="btn sm ghost" onClick={refresh} title="Reler estado da rede">
              Atualizar
            </button>
            <button
              className="btn sm ghost menu-btn"
              aria-expanded={menuOpen}
              aria-label="Abrir menu"
              onClick={() => setMenuOpen((o) => !o)}
            >
              {menuOpen ? 'Fechar' : 'Menu'}
            </button>
          </div>
        </div>
      </header>

      <PersonaBar />

      <main className="main">
        {!deployment ? (
          <div className="callout">
            <p>
              <strong>Nenhum arquivo de deploy encontrado:</strong> rode{' '}
              <code className="mono">forge script script/DeployCore.s.sol --rpc-url anvil --broadcast</code> em{' '}
              <code className="mono">contracts/</code> e depois <code className="mono">npm run abi</code> em{' '}
              <code className="mono">app/</code>.
            </p>
          </div>
        ) : (
          <>
            {screen === 'home' && <Home go={go} />}
            {screen === 'wallet' && <Wallet />}
            {screen === 'market' && <Market />}
            {screen === 'manager' && <Manager />}
            {screen === 'reserves' && <Reserves />}
            {screen === 'economics' && <Economics />}
            {screen === 'evidence' && <Evidence />}
          </>
        )}
      </main>

      <footer className="footer">
        <div className="footer-inner small muted">
          <span>Hacklab Glina 2026 · Desafio D-9 · Dados 100% fictícios, carteiras públicas de teste (sem valor real)</span>
          <span>Nenhum dado pessoal é gravado na blockchain</span>
        </div>
      </footer>
    </div>
  );
}

export function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
