import { DeleteAccount, DeletionInfo } from './shared/DeleteAccount';
import { Legal } from './shared/Legal';
import { IN_APP } from './shared/inapp';
import { Component, lazy, StrictMode, Suspense, type ComponentType, type ReactNode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { appOfPath, getToken, lastPlace, rememberPlace } from './shared/api';
import { Loading } from './shared/ui';
import { RequireAuth, SessionProvider } from './shared/session';
import { Welcome } from './cliente/Welcome';
import { CourierWelcome } from './estafeta/Welcome';
import './styles.css';

// Cada aplicação carrega à parte: o cliente não descarrega o código do painel Admin.
// Depois de uma nova versão do site, um ficheiro antigo pode já não existir: recarrega uma vez.
function lazyRetry(load: () => Promise<{ default: ComponentType }>) {
  return lazy(async () => {
    try {
      return await load();
    } catch (err) {
      const key = 'levago.reloaded';
      let last = 0;
      try {
        last = Number(sessionStorage.getItem(key) ?? 0);
        if (Date.now() - last > 30_000) {
          sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
          return new Promise<never>(() => undefined);
        }
      } catch {
        /* sem armazenamento: mostra o erro */
      }
      throw err;
    }
  });
}

const Login = lazyRetry(() => import('./shared/Auth').then(m => ({ default: m.Login })));
const Register = lazyRetry(() => import('./shared/Auth').then(m => ({ default: m.Register })));
const ResetPassword = lazyRetry(() => import('./shared/Auth').then(m => ({ default: m.ResetPassword })));

const ClienteApp = lazyRetry(() => import('./cliente/App'));
const EstafetaApp = lazyRetry(() => import('./estafeta/App'));
const AdminApp = lazyRetry(() => import('./admin/App'));

/** Se algo falhar ao abrir, mostra uma mensagem e um botão, nunca um ecrã vazio. */
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="state">
        <p>
          <strong>Não foi possível abrir a LevaGo.</strong>
        </p>
        <p className="small">Verifique a internet e tente de novo.</p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
          Tentar de novo
        </button>
      </div>
    );
  }
}

/**
 * A primeira página. Quem já tem sessão volta ao sítio onde estava (cliente, estafeta ou admin).
 * Sem sessão, mostra a página inicial (boas-vindas, com Criar conta e Entrar).
 */
function Landing() {
  const last = lastPlace();
  const lastApp = last ? appOfPath(last) : null;
  if (last && lastApp && getToken(lastApp)) return <Navigate to={last} replace />;
  for (const app of ['cliente', 'estafeta', 'admin'] as const) if (getToken(app)) return <Navigate to={`/${app}`} replace />;
  return <Navigate to="/cliente/boas-vindas" replace />;
}

/** Guarda a página actual, para voltar a ela depois de sair da app. */
function PlaceTracker() {
  const loc = useLocation();
  useEffect(() => rememberPlace(loc.pathname + loc.search), [loc.pathname, loc.search]);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Boundary>
    <BrowserRouter>
      <PlaceTracker />
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          {(['cliente', 'estafeta'] as const).map(area => {
            const app = area === 'cliente' ? <ClienteApp /> : <EstafetaApp />;
            return (
              <Route key={area} path={area} element={<SessionProvider key={area} app={area} base={`/${area}`}><Outlet /></SessionProvider>}>
                <Route path="boas-vindas" element={area === 'cliente' ? <Welcome /> : <CourierWelcome />} />
                <Route path="eliminar-conta" element={<RequireAuth><DeleteAccount /></RequireAuth>} />
                <Route path="entrar" element={<Login />} />
                <Route path="registo" element={<Register />} />
                <Route path="recuperar" element={<ResetPassword />} />
                <Route index element={app} />
                <Route path="*" element={app} />
              </Route>
            );
          })}
          <Route path="/admin/*" element={<AdminApp />} />
          <Route path="/termos" element={<Legal kind="termos" />} />
          <Route path="/eliminar-conta" element={<DeletionInfo />} />
          <Route path="/privacidade" element={<Legal kind="privacidade" />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
    </Boundary>
  </StrictMode>,
);

if ('serviceWorker' in navigator && IN_APP) {
  // Dentro da app Android a WebView já guarda o necessário; um service worker antigo pode prender a app num ecrã.
  navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => null);
  if ('caches' in window) caches.keys().then((ks) => ks.forEach((k) => caches.delete(k))).catch(() => null);
} else if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => null));
}

// Dentro da app Android não há consola: um erro inesperado aparece no ecrã para podermos ver a causa.
if (IN_APP) {
  const show = (msg: string) => {
    if (document.getElementById('app-err')) return;
    const d = document.createElement('div');
    d.id = 'app-err';
    d.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:99999;background:#fff;color:#0f1b2d;border:2px solid #f26a12;border-radius:12px;padding:10px;font:13px/1.4 sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.3)';
    d.textContent = 'Erro na app: ' + msg.slice(0, 300) + ' (toque para fechar)';
    d.onclick = () => d.remove();
    document.body.appendChild(d);
  };
  window.addEventListener('error', (e) => show(String(e.message || e.error)));
  window.addEventListener('unhandledrejection', (e) => show(String((e.reason && e.reason.message) || e.reason)));
}
