import { AccountAvatar, ProfilePhoto } from '../shared/ProfilePhoto';
import { IN_APP } from '../shared/inapp';
import { newIdempotencyKey } from '../shared/api';
import { HeroSheet } from '../shared/Hero';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Icon, Logo, type IconName } from '../shared/brand';
import { useConfig } from '../shared/config';
import { dateTime, mt, SERVICE, WEEKDAYS } from '../shared/format';
import { useSession } from '../shared/session';
import {
  Button, ButtonLink, Card, Confirm, Empty, ErrorBox, Field, KV, Loaded, Notice, Page, StatusBadge, Tabs, useAction, useLoad,
} from '../shared/ui';

// ------------------------------------------------------------------ Início
const MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
/** "20 Dez 2026", na hora de Maputo. */
function shortDate(iso: string) {
  const d = new Date(new Date(iso).getTime() + 2 * 3_600_000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Topo azul do Início: logótipo, slogan e notificações. */
function HomeTop({ unread }: { unread: number }) {
  return (
    <header className="cx-top">
      <Logo size={30} light slogan />
      <Link to="/cliente/notificacoes" className="cx-bell" aria-label={`Notificações${unread ? `: ${unread} por ler` : ''}`}>
        <Icon name="bell" size={28} />
        {unread > 0 && <span className="cx-bell-n">{unread > 9 ? '9+' : unread}</span>}
      </Link>
    </header>
  );
}

/** Linha de acção: ícone, título, subtítulo e seta. */
function ActionRow({ to, icon, title, sub, primary }: { to: string; icon: IconName; title: string; sub: string; primary?: boolean }) {
  return (
    <Link to={to} className={`cx-row ${primary ? 'cx-row-primary' : ''}`}>
      <span className="cx-row-icon"><Icon name={icon} size={30} /></span>
      <span className="cx-row-text">
        <strong>{title}</strong>
        <small>{sub}</small>
      </span>
      <Icon name="chevronRight" size={20} />
    </Link>
  );
}

function ShortcutTile({ to, icon, label, accent }: { to: string; icon: IconName; label: string; accent?: boolean }) {
  return (
    <Link to={to} className={`cx-tile ${accent ? 'cx-tile-accent' : ''}`}>
      <Icon name={icon} size={30} />
      <strong>{label}</strong>
    </Link>
  );
}

/** Cliente novo ou sem saldo vê os planos. Cliente com plano vê o saldo e as acções principais. */
export function Home() {
  const { api } = useSession();
  const cfg = useConfig();
  const q = useLoad(() => api.get('/home'), [], 20_000);
  return (
    <div className="cx">
      <HomeTop unread={q.data?.unread_notifications ?? 0} />
      <div className="cx-sheet">
        <Loaded q={q}>
          {(h) => (
            <>
              {cfg && !cfg.open_now && <Notice tone="warn">Estamos fora do horário. Podes agendar uma entrega.</Notice>}
              {h.needs_plan ? <HomeNoPlan h={h} /> : <HomeWithPlan h={h} />}
            </>
          )}
        </Loaded>
      </div>
    </div>
  );
}

function ActiveOrder({ o }: { o: any }) {
  if (!o) return null;
  return (
    <Link to={`/cliente/encomendas/${o.id}`} className="cx-card cx-active">
      <small>Encomenda em curso</small>
      <span className="row-between">
        <strong>{o.code}</strong>
        <StatusBadge status={o.status} />
      </span>
    </Link>
  );
}

function HomeWithPlan({ h }: { h: any }) {
  const s = h.subscription;
  return (
    <>
      <div className="cx-hello">
        <AccountAvatar name={h.name} />
        <div className="cx-hello-text">
          <h2>Olá, {String(h.name).split(' ')[0]}!</h2>
          <p className="cx-hello-plan">Plano {s.plan_name}</p>
        </div>
        <span className="cx-pill-ok">Activo</span>
      </div>
      <Link to="/cliente/planos" className="cx-card cx-balance">
        <span className="cx-row-icon cx-orange"><Icon name="box" size={34} /></span>
        <span className="cx-row-text">
          <strong>{s.remaining} de {s.total} viagens disponíveis</strong>
          <small>Válido até: {shortDate(s.period_end)}</small>
        </span>
        <Icon name="chevronRight" size={20} />
      </Link>
      <small className="cx-note">Cada envio ou recolha incluído usa 1 viagem, sem pagamento adicional.</small>
      <ActiveOrder o={h.active_order} />
      <h3 className="cx-h">O que desejas fazer?</h3>
      <div className="cx-rows">
        <ActionRow to="/cliente/nova" icon="boxSend" title="Enviar encomenda" sub="Pedir um estafeta para entrega" primary />
        <ActionRow to="/cliente/nova?tipo=recolha" icon="bag" title="Pedir recolha" sub="Restaurante, farmácia ou loja" />
        <ActionRow
          to={h.active_order ? `/cliente/encomendas/${h.active_order.id}` : '/cliente/encomendas'}
          icon="truck"
          title="Acompanhar entrega"
          sub="Ver o estado da tua encomenda"
        />
      </div>
      <div className="cx-tiles">
        <ShortcutTile to="/cliente/planos" icon="tag" label="Planos de subscrição" accent />
        <ShortcutTile to="/cliente/apoio" icon="help" label="Preciso de ajuda" />
      </div>
    </>
  );
}

function HomeNoPlan({ h }: { h: any }) {
  const cfg = useConfig();
  const rates = cfg?.trip_rates;
  const ended = !!h.subscription;
  return (
    <>
      <div className="cx-hello">
        <AccountAvatar name={h.name} />
        <div className="cx-hello-text">
          <h2>Olá, {String(h.name).split(' ')[0]}!</h2>
          <p>{ended ? `Esgotaste as viagens do pacote ${h.subscription.plan_name}.` : 'Escolhe como queres enviar.'}</p>
        </div>
      </div>
      <ActiveOrder o={h.active_order} />
      <Link className="cx-promo" to="/cliente/planos">
        <Icon name="tag" size={28} />
        <span className="cx-row-text"><strong>Ver pacotes</strong><small>Paga uma vez e usa as viagens incluídas.</small></span>
        <Icon name="chevronRight" size={18} />
      </Link>
      <h3 className="cx-h">Pagar por viagem</h3>
      <div className="cx-rows">
        <ActionRow to="/cliente/nova" icon="boxSend" title="Enviar encomenda" sub="Vê o preço antes de confirmar" primary />
        <ActionRow to="/cliente/nova?tipo=recolha" icon="bag" title="Pedir recolha" sub="Restaurante, farmácia ou loja" />
        {cfg?.pricing_published === false && <Notice tone="warn">O tarifário por viagem ainda não está disponível.</Notice>}
        {!!rates?.length && (
          <details className="cx-card cx-rates">
            <summary>Tarifas por viagem</summary>
            {rates.map(r => <div key={r.service_type}>
              <strong>{SERVICE[r.service_type]}</strong>
              <span>Base de {mt(r.base_cents)} + {mt(r.per_km_cents)}/km</span>
              <span>{mt(r.per_kg_cents)} por kg adicional · Mínimo de {mt(r.min_total_cents)}</span>
            </div>)}
            <small>O primeiro kg está incluído. O peso adicional é arredondado para cima.</small>
          </details>
        )}
      </div>
      <PlanGrid plans={h.plans} recommended={h.recommended_plan_id} />
      <div className="cx-tiles">
        <ShortcutTile to={h.active_order ? `/cliente/encomendas/${h.active_order.id}` : '/cliente/encomendas'} icon="truck" label="Acompanhar entrega" />
        <ShortcutTile to="/cliente/apoio" icon="help" label="Preciso de ajuda" />
      </div>
    </>
  );
}

/** Grelha de planos publicada pelo Admin. «Contratar» cria a subscrição e abre o pagamento. */
export function PlanGrid({ plans, recommended }: { plans: any[]; recommended?: string }) {
  const { api, me } = useSession();
  const nav = useNavigate();
  const a = useAction();
  const cfg = useConfig();
  const canPay = cfg && (cfg.payment_methods.paysuite || cfg.payment_methods.mpesa || cfg.payment_methods.emola || cfg.payment_methods.sandbox);
  if (!plans?.length) return <Empty title="Sem planos publicados" text="Os planos ainda não estão disponíveis." />;
  return (
    <div className="cx-plans">
      <h3 className="cx-h">Planos de subscrição</h3>
      {cfg && !canPay && <Notice>As compras de pacotes estão temporariamente indisponíveis. Contacta o Apoio.</Notice>}
      <div className="cx-plan-grid">
        {plans.map((p) => (
          <div key={p.id} className={`cx-plan ${p.id === recommended ? 'cx-plan-rec' : ''}`}>
            {p.id === recommended && <span className="cx-plan-flag">Recomendado</span>}
            <span className="cx-plan-name">
              <Icon name="box" size={22} /> {p.name}
            </span>
            {p.description && <small>{p.description}</small>}
            <span className="cx-plan-price">{mt(p.price_cents)}</span>
            <span className="cx-plan-qty">{p.deliveries_included} {p.deliveries_included === 1 ? 'viagem' : 'viagens'}</span>
            {!!p.service_types?.length && <small>{p.service_types.map((v: string) => SERVICE[v]).join(' e ')}{p.max_weight_kg ? ` até ${p.max_weight_kg} kg` : ''}</small>}
            <span className="cx-plan-days">Válido por {p.period_days} dias</span>
            <button
              type="button"
              className={`cx-btn ${p.id === recommended ? 'cx-btn-primary' : ''}`}
              disabled={a.busy || !canPay}
              onClick={() => a.run(async () => {
                const sub = await api.post<{ id: string; payment_id?: string; checkout_url?: string }>('/subscriptions', { plan_id: p.id });
                let checkout = sub.checkout_url;
                if (!sub.payment_id && cfg?.payment_methods.paysuite && me) {
                  const intent = await api.post<{ checkout_url?: string }>('/payments/intents', {
                    provider: 'paysuite', subscription_id: sub.id, msisdn: me.phone,
                  }, newIdempotencyKey());
                  checkout = intent.checkout_url;
                }
                // No Android a carteira abre no navegador externo. Ao voltar à app,
                // o ecrã do pagamento retoma a consulta desta mesma subscrição.
                if (!checkout || IN_APP) nav(`/cliente/pagar-plano/${sub.id}`);
                if (checkout) window.location.assign(checkout);
              })}
            >
              {a.busy ? 'Aguarde…' : 'Contratar'}
            </button>
          </div>
        ))}
      </div>
      <small className="cx-note center">Cada entrega incluída usa 1 viagem do pacote, sem custo adicional.</small>
      <ErrorBox error={a.error} />
    </div>
  );
}

// ------------------------------------------------------------------ Minhas encomendas
type Filter = 'todas' | 'recolhas' | 'envios' | 'em_curso' | 'concluidas' | 'canceladas';
export function Orders() {
  const { api } = useSession();
  const nav = useNavigate();
  const [filter, setFilter] = useState<Filter>('todas');
  const [page, setPage] = useState(1);
  const q = useLoad(() => api.get(`/orders?filter=${filter}&page=${page}`), [filter, page]);
  return (
    <Page title="Histórico">
      <Tabs
        value={filter}
        onChange={(f) => {
          setFilter(f);
          setPage(1);
        }}
        options={[['todas', 'Todas'], ['recolhas', 'Recolhas'], ['envios', 'Envios'], ['em_curso', 'Em curso'], ['concluidas', 'Concluídas']]}
      />
      <Loaded q={q}>
        {(d) =>
          d.items.length === 0 ? (
            <Empty title="Sem encomendas" text="Quando enviar uma encomenda, ela aparece aqui." action={<ButtonLink to="/cliente/nova">Enviar encomenda</ButtonLink>} />
          ) : (
            <div className="stack">
              {d.items.map((o: any) => (
                <Card key={o.id} onClick={() => nav(`/cliente/encomendas/${o.id}`)}>
                  <div className="row-between">
                    <strong>{o.code}</strong>
                    <StatusBadge status={o.status} label={o.status_label} />
                  </div>
                  <small className="ellipsis">{o.order_kind === 'recolha' ? 'Recolha' : 'Envio'} → {o.dropoff?.text}</small>
                  <div className="row-between small">
                    <span>{dateTime(o.created_at)}</span>
                    <span>{o.payment_method === 'subscricao' ? 'Incluída no pacote' : mt(o.price_cents)}</span>
                  </div>
                </Card>
              ))}
              <div className="row-between">
                <Button kind="ghost" disabled={page === 1} onClick={() => setPage(page - 1)}>
                  Anteriores
                </Button>
                <Button kind="ghost" disabled={d.items.length < 20} onClick={() => setPage(page + 1)}>
                  Seguintes
                </Button>
              </div>
            </div>
          )
        }
      </Loaded>
    </Page>
  );
}

// ------------------------------------------------------------------ Planos e subscrição
export function Plans() {
  const { api } = useSession();
  const q = useLoad(() => api.get('/plans'), []);
  return (
    <Page title="Planos" back="/cliente">
      <Loaded q={q}>
        {(d) => (
          <div className="stack">
            {d.active && (
              <Card>
                <h3>Plano {d.active.plan_name} {d.active.remaining > 0 ? '(activo)' : '(sem viagens)'}</h3>
                <KV
                  items={[
                    ['Viagens disponíveis', `${d.active.remaining} de ${d.active.total}`],
                    ['Válida até', dateTime(d.active.period_end)],
                    ['Modalidades', d.active.service_types.map((s: string) => SERVICE[s]).join(', ')],
                    ['Peso máximo', `${d.active.max_weight_kg} kg`],
                    ['Renovação', 'Manual. Volta a Planos no fim do período.'],
                  ]}
                />
              </Card>
            )}
            {(!d.active || d.active.remaining <= 0) && <PlanGrid plans={d.plans} recommended={d.recommended_plan_id} />}
          </div>
        )}
      </Loaded>
    </Page>
  );
}

// ------------------------------------------------------------------ Notificações
export function Notifications({ base }: { base: string }) {
  const { api } = useSession();
  const nav = useNavigate();
  const q = useLoad(() => api.get<any[]>('/notifications'), []);
  return (
    <Page
      title="Notificações"
      actions={
        <Button kind="ghost" onClick={async () => (await api.post('/notifications/read')) && q.reload()}>
          Marcar todas como lidas
        </Button>
      }
    >
      <Loaded q={q}>
        {(items) =>
          items.length === 0 ? (
            <Empty title="Sem notificações" />
          ) : (
            <div className="stack">
              {items.map((n) => (
                <Card
                  key={n.id}
                  className={n.read_at ? '' : 'unread'}
                  onClick={async () => {
                    if (!n.read_at) await api.post('/notifications/read', { ids: [n.id] }).catch(() => null);
                    if (n.order_id) nav(`${base}/${base.endsWith('estafeta') ? 'tarefa' : 'encomendas'}/${n.order_id}`);
                    else void q.reload(true);
                  }}
                >
                  <div className="row-between">
                    <strong>{n.title}</strong>
                    <small>{dateTime(n.created_at)}</small>
                  </div>
                  <p>{n.body}</p>
                </Card>
              ))}
            </div>
          )
        }
      </Loaded>
    </Page>
  );
}

// ------------------------------------------------------------------ Perfil e definições
export function Profile({ base }: { base: string }) {
  const s = useSession();
  const nav = useNavigate();
  const me = s.me!;
  const [f, setF] = useState({ name: me.name, email: me.email ?? '', theme: me.theme, promos: !!me.notify_prefs?.promos });
  const save = useAction();
  const [saved, setSaved] = useState(false);
  const [pw, setPw] = useState({ current: '', next: '' });
  const pwA = useAction();
  const [pwOk, setPwOk] = useState(false);
  const [del, setDel] = useState(false);
  const [delPw, setDelPw] = useState('');
  const addresses = useLoad(() => (s.app === 'cliente' ? s.api.get<any[]>('/addresses') : Promise.resolve([])), []);
  const [addr, setAddr] = useState<{ label: string } | null>(null);

  return (
    <Page title="Perfil e definições">
      {(s.app === 'cliente' || me.roles.includes('courier')) && (
        <ActionRow to={base + '/carteira'} icon="wallet" title="Minha carteira" sub="Saldo, depósitos e levantamentos" />
      )}
      <div className="stack">
        <ProfilePhoto />
        <Card className="stack">
          <h3>Dados pessoais</h3>
          <Field label="Nome">
            <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="Telemóvel" hint="Para mudar o número, contacte o apoio.">
            <input value={me.phone} disabled />
          </Field>
          <Field label="Email">
            <input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          </Field>
          <Field label="Tema">
            <select value={f.theme === 'dark' ? 'dark' : 'light'} onChange={(e) => setF({ ...f, theme: e.target.value as typeof f.theme })}>
              <option value="light">Claro</option>
              <option value="dark">Escuro</option>
            </select>
          </Field>
          <label className="check">
            <input type="checkbox" checked={f.promos} onChange={(e) => setF({ ...f, promos: e.target.checked })} /> Receber novidades e promoções
          </label>
          <small>Avisos sobre as suas encomendas são sempre enviados.</small>
          <ErrorBox error={save.error} />
          {saved && <Notice tone="ok">Alterações guardadas.</Notice>}
          <Button
            busy={save.busy}
            onClick={async () => {
              const ok = await save.run(() => s.api.patch('/profile', { name: f.name, email: f.email, theme: f.theme, notify_prefs: { promos: f.promos } }));
              if (ok) {
                setSaved(true);
                await s.refresh();
              }
            }}
          >
            Guardar
          </Button>
        </Card>

        {s.app === 'cliente' && (
          <Card className="stack">
            <h3>Moradas guardadas</h3>
            <Loaded q={addresses}>
              {(list) =>
                list.length === 0 ? (
                  <p className="small">Ainda não guardou moradas. Guarde a morada de uma encomenda já feita.</p>
                ) : (
                  <ul className="list">
                    {list.map((x) => (
                      <li key={x.id} className="row-between">
                        <span>
                          <strong>{x.label}</strong> <small>{x.description}</small>
                        </span>
                        <Button kind="ghost" onClick={async () => (await s.api.del(`/addresses/${x.id}`)) && addresses.reload()}>
                          Apagar
                        </Button>
                      </li>
                    ))}
                  </ul>
                )
              }
            </Loaded>
            <SaveRecentAddress onSaved={() => addresses.reload()} addr={addr} setAddr={setAddr} />
          </Card>
        )}

        <Card className="stack">
          <h3>Segurança</h3>
          <Field label="Palavra-passe actual">
            <input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          </Field>
          <Field label="Nova palavra-passe" hint="8 ou mais caracteres, com letras e números">
            <input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          </Field>
          <ErrorBox error={pwA.error} />
          {pwOk && <Notice tone="ok">Palavra-passe alterada. As outras sessões foram terminadas.</Notice>}
          <Button kind="secondary" busy={pwA.busy} disabled={!pw.current || !pw.next} onClick={async () => setPwOk(!!(await pwA.run(() => s.api.post('/profile/password', pw))))}>
            Alterar palavra-passe
          </Button>
          <Button kind="ghost" onClick={async () => { await s.signOut(true); nav(`${base}/entrar`); }}>
            Terminar sessão em todos os dispositivos
          </Button>
        </Card>

        <Card className="stack">
          <h3>Ajuda e informação</h3>
          <Link to={`${base}/apoio`}>Apoio ao cliente</Link>
          {base === '/cliente' && <Link to="/cliente/ocorrencias">As minhas ocorrências</Link>}
          <Link to="/termos">Termos de utilização</Link>
          <Link to="/privacidade">Política de privacidade</Link>
          <small>LevaGo versão 2.0.0</small>
        </Card>

        <Button kind="secondary" onClick={async () => { await s.signOut(); nav(base); }}>
          Sair
        </Button>
        <Button kind="ghost" onClick={() => setDel(true)}>
          Eliminar conta
        </Button>
        {del && (
          <Confirm
            title="Eliminar conta?"
            text="O pedido fica registado e os dados são apagados segundo os prazos legais de retenção. Encomendas em curso têm de terminar antes."
            danger
            confirmLabel="Eliminar conta"
            onClose={() => setDel(false)}
            onConfirm={async () => {
              await s.api.post('/account/delete', { password: delPw });
              await s.signOut();
              nav(base);
              return true;
            }}
          >
            <Field label="Confirme com a palavra-passe">
              <input type="password" value={delPw} onChange={(e) => setDelPw(e.target.value)} />
            </Field>
          </Confirm>
        )}
      </div>
    </Page>
  );
}

/** Guarda como morada o destino ou a recolha de uma encomenda recente. */
function SaveRecentAddress({ onSaved, addr, setAddr }: { onSaved: () => void; addr: { label: string } | null; setAddr: (a: { label: string } | null) => void }) {
  const { api } = useSession();
  const recent = useLoad(() => api.get('/orders?filter=todas&page=1'), []);
  const [pick, setPick] = useState('');
  const a = useAction();
  const places: { key: string; text: string; lat: number; lon: number }[] = [];
  for (const o of recent.data?.items ?? []) {
    // A lista de moradas guardadas só aceita pontos medidos. Os bairros ficam no histórico.
    for (const p of [o.pickup, o.dropoff]) {
      if (p?.text && Number.isFinite(p.lat) && Number.isFinite(p.lon) && !places.some(x => x.text === p.text))
        places.push({ key: `${o.id}-${places.length}`, ...p });
    }
  }
  if (!places.length) return null;
  if (!addr) return <Button kind="ghost" onClick={() => setAddr({ label: '' })}>Guardar uma morada recente</Button>;
  const chosen = places.find((p) => p.key === pick);
  return (
    <div className="stack">
      <Field label="Morada">
        <select value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">Escolha…</option>
          {places.map((p) => (
            <option key={p.key} value={p.key}>
              {p.text.slice(0, 80)}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Nome (ex.: Casa, Trabalho)">
        <input value={addr.label} onChange={(e) => setAddr({ label: e.target.value })} maxLength={40} />
      </Field>
      <ErrorBox error={a.error} />
      <Button
        busy={a.busy}
        disabled={!chosen || !addr.label}
        onClick={async () => {
          const ok = await a.run(() => api.post('/addresses', { label: addr.label, description: chosen!.text, lat: chosen!.lat, lon: chosen!.lon }));
          if (ok) {
            setAddr(null);
            onSaved();
          }
        }}
      >
        Guardar morada
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------ Apoio
export function Support({ base }: { base: string }) {
  const { api } = useSession();
  const [search] = useSearchParams();
  const [open, setOpen] = useState<string | null>(null);
  const [f, setF] = useState({ subject: '', message: '' });
  const list = useLoad(() => api.get<any[]>('/support'), []);
  const a = useAction();
  const orderId = search.get('encomenda');
  return (
    <Page title="Apoio" back={base}>
      <div className="stack">
        <Card className="stack">
          <h3>Novo pedido de ajuda</h3>
          {orderId && <Notice>Sobre a encomenda seleccionada.</Notice>}
          <Field label="Assunto">
            <input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} maxLength={120} />
          </Field>
          <Field label="Mensagem">
            <textarea rows={4} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} />
          </Field>
          <ErrorBox error={a.error} />
          <Button
            busy={a.busy}
            disabled={f.subject.length < 3 || f.message.length < 3}
            onClick={async () => {
              const r = await a.run(() => api.post<{ id: string }>('/support', { ...f, order_id: orderId ?? undefined }));
              if (r) {
                setF({ subject: '', message: '' });
                setOpen(r.id);
                void list.reload();
              }
            }}
          >
            Enviar
          </Button>
        </Card>
        <Loaded q={list}>
          {(items) =>
            items.length === 0 ? null : (
              <div className="stack">
                <h3>Os meus pedidos</h3>
                {items.map((t) => (
                  <Card key={t.id} onClick={() => setOpen(open === t.id ? null : t.id)}>
                    <div className="row-between">
                      <strong>{t.subject}</strong>
                      <span className="badge badge-info">{t.status.replace('_', ' ')}</span>
                    </div>
                    <small>{dateTime(t.updated_at)}</small>
                    {open === t.id && <Ticket id={t.id} />}
                  </Card>
                ))}
              </div>
            )
          }
        </Loaded>
      </div>
    </Page>
  );
}

function Ticket({ id }: { id: string }) {
  const { api } = useSession();
  const q = useLoad(() => api.get(`/support/${id}`), [id]);
  const [body, setBody] = useState('');
  const a = useAction();
  return (
    <div className="stack" onClick={(e) => e.stopPropagation()}>
      <Loaded q={q}>
        {(t) => (
          <>
            <div className="chat">
              {t.messages.map((m: any) => (
                <div key={m.id} className={m.mine ? 'msg mine' : 'msg'}>
                  <p>{m.body}</p>
                  <small>{dateTime(m.created_at)}</small>
                </div>
              ))}
            </div>
            {t.status !== 'fechado' && (
              <>
                <textarea rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Escreva uma resposta" />
                <ErrorBox error={a.error} />
                <Button busy={a.busy} disabled={!body.trim()} onClick={async () => (await a.run(() => api.post(`/support/${id}/messages`, { body }))) && (setBody(''), q.reload())}>
                  Responder
                </Button>
              </>
            )}
          </>
        )}
      </Loaded>
    </div>
  );
}
