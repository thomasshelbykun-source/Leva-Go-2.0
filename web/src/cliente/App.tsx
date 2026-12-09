import { lazy } from 'react';
import { NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { Icon, type IconName } from '../shared/brand';
import { Login, Register, ResetPassword } from '../shared/Auth';
import { RequireAuth, SessionProvider } from '../shared/session';
import { Navigate } from 'react-router-dom';
import { Home, Notifications, Orders, Plans, Profile, Support } from './Screens';

const NewOrder = lazy(() => import('./NewOrder').then(m => ({ default: m.NewOrder })));
const Payment = lazy(() => import('./Payment').then(m => ({ default: m.Payment })));
const Receipt = lazy(() => import('./Track').then(m => ({ default: m.Receipt })));
const Track = lazy(() => import('./Track').then(m => ({ default: m.Track })));
const IncidentDetail = lazy(() => import('./Incidents').then(m => ({ default: m.IncidentDetail })));
const MyIncidents = lazy(() => import('./Incidents').then(m => ({ default: m.MyIncidents })));

const BASE = '/cliente';
const TABS: [string, IconName, string][] = [
  [BASE, 'home', 'Início'],
  [`${BASE}/encomendas`, 'list', 'Pedidos'],
  [`${BASE}/planos`, 'shield', 'Subscrição'],
  [`${BASE}/notificacoes`, 'bell', 'Notificações'],
  [`${BASE}/perfil`, 'user', 'Perfil'],
];

function Shell() {
  // Em "Nova encomenda" o botão Continuar fica em baixo, sem a barra de navegação.
  const full = useLocation().pathname.startsWith(`${BASE}/nova`);
  return (
    <div className={`app-shell ${full ? 'app-shell-full' : ''}`}>
      <main>
        <Outlet />
      </main>
      <nav className="bottom-nav" aria-label="Navegação">
        {TABS.map(([to, icon, label]) => (
          <NavLink key={to} to={to} end={to === BASE}>
            <Icon name={icon} />
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

export default function ClienteApp() {
  return (
    <SessionProvider app="cliente" base={BASE}>
      <Routes>
        <Route path="entrar" element={<Login />} />
        <Route path="registo" element={<Register />} />
        <Route path="recuperar" element={<ResetPassword />} />
        <Route
          element={
            <RequireAuth>
              <Shell />
            </RequireAuth>
          }
        >
          <Route index element={<Home />} />
          <Route path="nova" element={<NewOrder />} />
          <Route path="pagar/:id" element={<Payment kind="order" />} />
          <Route path="pagar-plano/:id" element={<Payment kind="subscription" />} />
          <Route path="encomendas" element={<Orders />} />
          <Route path="encomendas/:id" element={<Track />} />
          <Route path="encomendas/:id/comprovativo" element={<Receipt />} />
          <Route path="planos" element={<Plans />} />
          <Route path="notificacoes" element={<Notifications base={BASE} />} />
          <Route path="perfil" element={<Profile base={BASE} />} />
          <Route path="apoio" element={<Support base={BASE} />} />
          <Route path="ocorrencias" element={<MyIncidents />} />
          <Route path="ocorrencias/:id" element={<IncidentDetail />} />
        </Route>
        <Route path="*" element={<Navigate to={BASE} replace />} />
      </Routes>
    </SessionProvider>
  );
}
