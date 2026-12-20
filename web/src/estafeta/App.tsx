import { lazy } from 'react';
import { Link, Navigate, NavLink, Outlet, Route, Routes } from 'react-router-dom';
import { Icon, type IconName } from '../shared/brand';
import { Notifications, Profile, Support } from '../cliente/Screens';
import { RequireAuth } from '../shared/session';
import { Apply, CourierHome, Earnings, History, Task, Vehicle } from './Screens';

const Wallet = lazy(() => import('../shared/Wallet'));
const BASE = '/estafeta';
const TABS: [string, IconName, string][] = [
  [BASE, 'home', 'Início'],
  [`${BASE}/ganhos`, 'wallet', 'Ganhos'],
  [`${BASE}/veiculo`, 'scooter', 'Veículo'],
  [`${BASE}/notificacoes`, 'bell', 'Avisos'],
  [`${BASE}/perfil`, 'user', 'Perfil'],
];

function Shell() {
  return (
    <div className="app-shell courier">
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

function CourierProfile() {
  return (
    <>
      <div className="page stack">
        <Link className="btn btn-secondary" to={`${BASE}/candidatura`}>Candidatura e documentos</Link>
        <Link className="btn btn-secondary" to={`${BASE}/veiculo`}>
          O meu veículo
        </Link>
      </div>
      <Profile base={BASE} />
    </>
  );
}

export default function EstafetaApp() {
  return (
    <Routes>
      <Route
        element={
          <RequireAuth>
            <Shell />
          </RequireAuth>
        }
      >
        <Route path="carteira" element={<Wallet />} />
        <Route index element={<CourierHome />} />
        <Route path="candidatura" element={<Apply />} />
        <Route path="tarefa/:id" element={<Task />} />
        <Route path="historico" element={<History />} />
        <Route path="ganhos" element={<Earnings />} />
        <Route path="veiculo" element={<Vehicle />} />
        <Route path="notificacoes" element={<Notifications base={BASE} />} />
        <Route path="perfil" element={<CourierProfile />} />
        <Route path="apoio" element={<Support base={BASE} />} />
      </Route>
      <Route path="*" element={<Navigate to={BASE} replace />} />
    </Routes>
  );
}
