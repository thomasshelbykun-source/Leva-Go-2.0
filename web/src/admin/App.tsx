import { RegisterCourier } from './RegisterCourier';
import { lazy, useEffect, useRef, useState } from 'react';
import { NavLink, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { Avatar, Icon, Logo, type IconName } from '../shared/brand';
import { ResetPassword } from '../shared/Auth';
import { RequireAuth, SessionProvider, useSession } from '../shared/session';
import { Bairros, Pricing, Payments, Reports, Settings, Subscriptions, TicketDetail, Tickets, Zones } from './Business';
import './admin.css';
import { PaySuitePage } from './PaySuiteSettings';
import { Commission } from './Commission';
import { IncidentDossier, SecurityCenter } from './Security';
import { AdminOrderDetail, AdminOrders, CourierDetail, Couriers, CustomerDetail, Customers, Dashboard } from './Operations';

const Wallet = lazy(() => import('../shared/Wallet'));
const BASE = '/admin';
type Entry = [string, IconName, string];
const GROUPS: { name: string; icon: IconName; items: Entry[] }[] = [
  { name: 'Operações', icon: 'truck', items: [
    ['encomendas', 'box', 'Encomendas'], ['seguranca', 'shield', 'Segurança e ocorrências'], ['suporte', 'chat', 'Apoio'],
  ] },
  { name: 'Pessoas', icon: 'users', items: [
    ['estafetas', 'scooter', 'Estafetas'], ['clientes', 'users', 'Clientes'],
  ] },
  { name: 'Financeiro', icon: 'wallet', items: [
    ['carteira', 'wallet', 'Carteira principal'], ['tarifas', 'tag', 'Tarifas de entrega'], ['comissao', 'coins', 'Comissão da LevaGo'], ['paysuite', 'card', 'PaySuite'],
    ['pagamentos', 'wallet', 'Pagamentos'], ['subscricoes', 'shield', 'Subscrições'],
  ] },
  { name: 'Gestão', icon: 'gear', items: [
    ['zonas', 'map', 'Zonas e cobertura'], ['bairros', 'pin', 'Bairros'], ['relatorios', 'chart', 'Relatórios'], ['definicoes', 'gear', 'Definições'],
  ] },
];
const QUICK: Entry[] = [
  ['', 'home', 'Início'], ['encomendas', 'box', 'Encomendas'], ['estafetas', 'scooter', 'Estafetas'], ['clientes', 'users', 'Clientes'],
];

function Shell() {
  const s = useSession();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const section = loc.pathname.split('/')[2] || '';
  const activeGroup = GROUPS.find(group => group.items.some(([path]) => path === section));
  const [closed, setClosed] = useState<string[]>([]);
  const aside = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { if (activeGroup) setClosed(groups => groups.filter(name => name !== activeGroup.name)); }, [activeGroup]);
  useEffect(() => {
    if (!open) return;
    aside.current?.querySelector<HTMLButtonElement>('.aside-close')?.focus();
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
      if (event.key !== 'Tab') return;
      const items = Array.from(aside.current?.querySelectorAll<HTMLElement>('a,button') ?? []).filter(el => el.offsetParent !== null);
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    document.addEventListener('keydown', handleKey);
    return () => { document.removeEventListener('keydown', handleKey); trigger.current?.focus(); };
  }, [open]);
  const showMenu = (button: HTMLButtonElement) => { trigger.current = button; setOpen(true); };
  const role = s.me?.roles.includes('super_admin') ? 'Super administrador' : 'Administrador';
  // Fecha o menu do telemóvel quando a pessoa muda de página.
  useEffect(() => setOpen(false), [loc.pathname]);
  return (
    <div className={`admin-shell ${open ? 'menu-open' : ''}`}>
      {open && <div className="admin-scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
      <aside id="admin-menu" ref={aside} aria-label="Menu administrativo">
        <div className="aside-head">
          <Logo size={26} light />
          <button className="icon-btn aside-close" aria-label="Fechar menu" onClick={() => setOpen(false)}>
            ✕
          </button>
        </div>
        <nav aria-label="Secções da administração">
          <NavLink to={BASE} end onClick={() => setOpen(false)}>
            <Icon name="dashboard" size={19} /> Visão geral
          </NavLink>
          {GROUPS.map((group, index) => (
            <div className="admin-group" key={group.name}>
              <button type="button" className={group === activeGroup ? 'current' : ''} aria-expanded={!closed.includes(group.name)}
                aria-controls={`admin-group-${index}`} onClick={() => setClosed(groups => groups.includes(group.name) ? groups.filter(name => name !== group.name) : [...groups, group.name])}>
                <Icon name={group.icon} size={19} /><span>{group.name}</span><Icon name="chevronRight" size={15} />
              </button>
              <div id={`admin-group-${index}`} hidden={closed.includes(group.name)}>
                {group.items.filter(([path]) => path !== 'carteira' || s.me?.roles.includes('super_admin')).map(([path, , label]) => <NavLink key={path} to={`${BASE}/${path}`} onClick={() => setOpen(false)}>{label}</NavLink>)}
              </div>
            </div>
          ))}
        </nav>
        <button className="aside-out" onClick={() => s.signOut()}>
          <Icon name="logout" size={19} /> Sair
        </button>
      </aside>
      <div className="admin-main">
        <header className="admin-top">
          <button className="icon-btn admin-burger" aria-label="Abrir menu" aria-controls="admin-menu" aria-expanded={open} onClick={event => showMenu(event.currentTarget)}>
            <Icon name="menu" />
          </button>
          <span className="admin-top-title">Administração <Icon name="chevronRight" size={14} /> <strong>{activeGroup?.name ?? 'Visão geral'}</strong></span>
          <div className="admin-user">
            <Avatar name={s.me?.name} />
            <div>
              <strong>{s.me?.name}</strong>
              <small>{role}</small>
            </div>
          </div>
        </header>
        <main>
          <Outlet />
        </main>
      </div>
      <nav className="bottom-nav admin-bottom" aria-label="Navegação rápida">
        {QUICK.map(([p, icon, l]) => (
          <NavLink key={p} to={`${BASE}/${p}`} end={p === ''}>
            <Icon name={icon} />
            {l}
          </NavLink>
        ))}
        <button type="button" aria-controls="admin-menu" aria-expanded={open} className={open || (section && !QUICK.some(([path]) => path === section)) ? 'current' : ''} onClick={event => showMenu(event.currentTarget)}>
          <Icon name="menu" />
          Mais
        </button>
      </nav>
    </div>
  );
}

export default function AdminApp() {
  return (
    <SessionProvider app="admin" base={BASE}>
      <Routes>
        <Route path="entrar" element={<Navigate to="/estafeta/entrar" replace />} />
        <Route path="recuperar" element={<ResetPassword />} />
        <Route
          element={
            <RequireAuth>
              <Shell />
            </RequireAuth>
          }
        >
          <Route path="carteira" element={<Wallet />} />
          <Route index element={<Dashboard />} />
          <Route path="encomendas" element={<AdminOrders />} />
          <Route path="encomendas/:id" element={<AdminOrderDetail />} />
          <Route path="clientes" element={<Customers />} />
          <Route path="clientes/:id" element={<CustomerDetail />} />
          <Route path="estafetas" element={<Couriers />} />
          <Route path="estafetas/novo" element={<RegisterCourier />} />
          <Route path="estafetas/:id" element={<CourierDetail />} />
          <Route path="subscricoes" element={<Subscriptions />} />
          <Route path="pagamentos" element={<Payments />} />
          <Route path="tarifas" element={<Pricing />} />
          <Route path="paysuite" element={<PaySuitePage />} />
          <Route path="comissao" element={<Commission />} />
          <Route path="zonas" element={<Zones />} />
          <Route path="bairros" element={<Bairros />} />
          <Route path="seguranca" element={<SecurityCenter />} />
          <Route path="seguranca/:id" element={<IncidentDossier />} />
          <Route path="suporte" element={<Tickets />} />
          <Route path="suporte/:id" element={<TicketDetail />} />
          <Route path="relatorios" element={<Reports />} />
          <Route path="definicoes" element={<Settings />} />
        </Route>
        <Route path="*" element={<Navigate to={BASE} replace />} />
      </Routes>
    </SessionProvider>
  );
}
