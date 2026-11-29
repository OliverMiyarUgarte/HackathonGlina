import { useEffect, useState } from 'react';
import { ArrowLeftRight, BookCheck, Calculator, Landmark, Menu, ScrollText, Stamp, Wallet as WalletIcon, X } from 'lucide-react';
import { AppProvider } from './state';
import { PersonaContext, PersonaList } from './components/PersonaBar';
import { Home } from './screens/Home';
import { Wallet } from './screens/Wallet';
import { Market } from './screens/Market';
import { Manager } from './screens/Manager';
import { Reserves } from './screens/Reserves';
import { Economics } from './screens/Economics';
import { Evidence } from './screens/Evidence';
import { deployment } from './lib/config';

export type Screen = 'home' | 'wallet' | 'market' | 'manager' | 'reserves' | 'economics' | 'evidence';

const NAV: { id: Screen; hash: string; label: string; icon: typeof Stamp }[] = [
  { id: 'home', hash: 'inicio', label: 'Início', icon: Stamp },
  { id: 'wallet', hash: 'carteira', label: 'Carteira', icon: WalletIcon },
  { id: 'market', hash: 'mercado', label: 'Mercado', icon: ArrowLeftRight },
  { id: 'manager', hash: 'gestora', label: 'Gestora', icon: Landmark },
  { id: 'reserves', hash: 'lastro', label: 'Lastro', icon: BookCheck },
  { id: 'economics', hash: 'economia', label: 'Economia', icon: Calculator },
  { id: 'evidence', hash: 'evidencias', label: 'Evidências', icon: ScrollText },
];

function screenFromHash(): Screen {
  const h = window.location.hash.replace(/^#\/?/, '').toLowerCase();
  return NAV.find((n) => n.hash === h || n.id === h)?.id ?? 'home';
}

function BrandMark() {
  return (
    <svg className="brand-mark" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="14" cy="14" r="12.5" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="14" cy="14" r="9" fill="none" stroke="currentColor" strokeWidth="0.9" />
      <path d="M9.5 14.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Shell() {
  const [screen, setScreen] = useState<Screen>(screenFromHash);
  const [drawer, setDrawer] = useState(false);

  useEffect(() => {
    const onHash = () => setScreen(screenFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer]);

  const go = (s: Screen) => {
    const target = NAV.find((n) => n.id === s);
    if (target) window.location.hash = target.hash;
    setScreen(s);
    setDrawer(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const brand = (
    <a
      href="#inicio"
      className="brand"
      onClick={(e) => {
        e.preventDefault();
        go('home');
      }}
    >
      <BrandMark />
      <span className="brand-text">
        <span className="brand-name">Só passa se puder</span>
        <span className="brand-sub">Desafio D-9 · Hacklab Glina</span>
      </span>
    </a>
  );

  return (
    <div className={`shell ${drawer ? 'drawer-open' : ''}`}>
      <header className="mobilebar">
        {brand}
        <button className="btn sm ghost icon-btn" aria-expanded={drawer} aria-controls="sidebar" onClick={() => setDrawer((o) => !o)}>
          {drawer ? <X size={16} strokeWidth={1.5} aria-hidden="true" /> : <Menu size={16} strokeWidth={1.5} aria-hidden="true" />}
          {drawer ? 'Fechar' : 'Menu'}
        </button>
      </header>

      <aside id="sidebar" className="sidebar">
        <div className="sidebar-brand">{brand}</div>

        <nav className="nav" aria-label="Navegação principal">
          {NAV.map(({ id, hash, label, icon: Icon }) => (
            <a
              key={id}
              href={`#${hash}`}
              className={`nav-link ${screen === id ? 'on' : ''}`}
              aria-current={screen === id ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault();
                go(id);
              }}
            >
              <Icon size={18} strokeWidth={1.5} aria-hidden="true" />
              {label}
            </a>
          ))}
        </nav>

        <div className="sidebar-group">
          <p className="sidebar-label">Entrar como</p>
          <PersonaList onPick={() => setDrawer(false)} />
        </div>

        <p className="sidebar-foot">
          Carteiras de teste públicas, dados fictícios. Na blockchain só há endereço, situação, jurisdição e validade.
        </p>
      </aside>
      {drawer && <div className="scrim" onClick={() => setDrawer(false)} aria-hidden="true" />}

      <div className="content">
        {deployment && <PersonaContext />}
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
            <div className="screen" key={screen}>
              {screen === 'home' && <Home go={go} />}
              {screen === 'wallet' && <Wallet />}
              {screen === 'market' && <Market />}
              {screen === 'manager' && <Manager />}
              {screen === 'reserves' && <Reserves />}
              {screen === 'economics' && <Economics />}
              {screen === 'evidence' && <Evidence />}
            </div>
          )}
        </main>
        <footer className="footer">
          <span>Hacklab Glina 2026 · Desafio D-9 · Dados fictícios, carteiras públicas de teste sem valor real</span>
          <span>Nenhum dado pessoal é gravado na blockchain</span>
        </footer>
      </div>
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
