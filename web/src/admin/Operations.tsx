import { AlertSettings } from '../shared/OrderAlerts';
import { CourierUpload } from '../shared/CourierUpload';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CATEGORIES, DOCS, dateTime, lbl, km, mt, PAY_METHOD, SERVICE, STATUS_LABEL, todayMaputo } from '../shared/format';
import { Icon } from '../shared/brand';
import { MapView } from '../shared/map';
import { useSession } from '../shared/session';
import { Badge, Button, Card, Confirm, ErrorBox, Field, KV, Loaded, Notice, Page, StatusBadge, Tabs, Timeline, useLoad } from '../shared/ui';
import { CourierDocuments, type CourierDocument } from './CourierDocuments';
import { Bars, download, Stat, Table } from './common';

// ------------------------------------------------------------------ 02 Painel
type DispatchOrder = { id: string; code: string; status: string; pickup: string; dropoff: string };
type Dispatch = {
  totals: { waiting: number; active: number; delivered: number; applications: number; incidents: number };
  items: DispatchOrder[];
  alerts: { level: string; link: string; text: string }[];
};

export function Dashboard() {
  const { api } = useSession();
  const queue = useLoad(() => api.get<Dispatch>('/admin/dispatch'), [], 30_000);
  const [selected, setSelected] = useState<DispatchOrder | null>(null);
  const [history, setHistory] = useState(true);
  return <Page title="Operação de hoje" wide className="dispatch-page">
    <AlertSettings />
    <Loaded q={queue}>{({ totals, items, alerts }) => <>
      <div className="dispatch-stats">
        <Stat label="Por atribuir" value={totals.waiting} />
        <Stat label="Em curso" value={totals.active} />
        <Stat label="Entregues hoje" value={totals.delivered} />
      </div>
      <Card className="dispatch-board">
        <div className="row-between"><h2>Atribuição de entregas</h2><Link to="/admin/encomendas">Ver encomendas <Icon name="chevronRight" size={15} /></Link></div>
        <Table head={['Encomenda', 'Percurso', 'Estado', 'Acção']} empty="Sem entregas por atribuir ou em curso."
          rows={items.map(order => [
            <Link to={`/admin/encomendas/${order.id}`}>{order.code}</Link>,
            <span>{order.pickup || '—'} → {order.dropoff || '—'}</span>, <StatusBadge status={order.status} label={order.status === 'PENDENTE_ATRIBUICAO' ? 'Por atribuir' : undefined} />,
            order.status === 'PENDENTE_ATRIBUICAO'
              ? <Button onClick={() => setSelected(order)}>Atribuir</Button>
              : <Link to={`/admin/encomendas/${order.id}`}>Ver</Link>,
          ])} />
      </Card>
      <section className="admin-review-links"><h2>A rever</h2>
        <Link to="/admin/estafetas"><Icon name="userPlus" /><span>Candidaturas pendentes</span><strong>{totals.applications}</strong><Icon name="chevronRight" size={16} /></Link>
        <Link to="/admin/seguranca"><Icon name="shield" /><span>Ocorrências por resolver</span><strong>{totals.incidents}</strong><Icon name="chevronRight" size={16} /></Link>
      </section>
      {alerts.map(alert => <Notice key={alert.link} tone={alert.level === 'critical' ? 'bad' : 'warn'}><Link to={alert.link}>{alert.text}</Link></Notice>)}
    </>}</Loaded>
    <details className="admin-history" open={history} onToggle={event => setHistory(event.currentTarget.open)}>
      <summary>Indicadores por período</summary>{history && <PeriodSummary />}
    </details>
    {selected && <AssignOrder key={selected.id} order={selected} onClose={() => setSelected(null)} onAssigned={() => queue.reload(true)} />}
  </Page>;
}

type EligibleCourier = { user_id: string; name: string; capacity_kg: number; online: boolean };

function AssignOrder({ order, onClose, onAssigned }: { order: { id: string; code: string }; onClose: () => void; onAssigned: () => Promise<unknown> }) {
  const { api } = useSession();
  const eligible = useLoad(() => api.get<EligibleCourier[]>(`/admin/orders/${order.id}/eligible-couriers`), [order.id]);
  const [courier, setCourier] = useState('');
  return <Confirm title={`Atribuir encomenda ${order.code}`} confirmLabel={eligible.data?.length ? 'Confirmar atribuição' : null}
    disabled={!courier} onClose={onClose} onConfirm={async () => {
      await api.post(`/admin/orders/${order.id}/assign`, { courier_id: courier });
      await onAssigned();
      return true;
    }}>
    <Loaded q={eligible}>{list => list.length ?
      <Field label="Estafeta elegível"><select value={courier} onChange={e => setCourier(e.target.value)}>
        <option value="">Escolha um estafeta</option>
        {list.map((c, index) => <option key={index} value={c.user_id}>{c.name} · {c.capacity_kg} kg · {c.online ? 'online' : 'offline'}</option>)}
      </select></Field> : <p>Nenhum estafeta elegível para esta entrega.</p>}</Loaded>
  </Confirm>;
}

function PeriodSummary() {
  const { api } = useSession();
  const [from, setFrom] = useState(todayMaputo(-6));
  const [to, setTo] = useState(todayMaputo());
  const q = useLoad(() => api.get(`/admin/dashboard?from=${from}&to=${to}`), [from, to], 60_000);
  return (
    <div className="stack period-summary">
      <DateRange from={from} to={to} setFrom={setFrom} setTo={setTo} />
      <Loaded q={q}>
        {(d) => (
          <div className="stack">
            <div className="stats">
              <Stat label="Pedidos" value={d.orders?.total ?? 0} />
              <Stat label="Entregues" value={d.orders?.delivered ?? 0} tone="ok" />
              <Stat label="Cancelados" value={d.orders?.cancelled ?? 0} />
              <Stat label="Receita confirmada" value={mt(d.revenue?.paid)} tone="ok" />
              <Stat label="Reembolsado" value={mt(d.revenue?.refunded)} />
              <Stat label="Estafetas activos" value={d.couriers?.active ?? 0} />
              <Stat label="Online agora" value={d.couriers?.online ?? 0} tone="ok" />
              <Stat label="Candidaturas pendentes" value={d.couriers?.pending ?? 0} tone={d.couriers?.pending ? 'warn' : undefined} />
            </div>
            <Card>
              <h3>Pedidos por dia</h3>
              {d.series.length ? <Bars data={d.series} label="day" value="orders" /> : <p className="muted">Sem pedidos no período.</p>}
            </Card>
            <Card>
              <h3>Por estado</h3>
              <div className="chips">
                {d.by_status.map((s: any) => (
                  <Link key={s.status} className="chip" to={`/admin/encomendas?status=${s.status}`}>
                    {STATUS_LABEL[s.status] ?? s.status}: {s.n}
                  </Link>
                ))}
              </div>
            </Card>
          </div>
        )}
      </Loaded>
    </div>
  );
}

export function DateRange({ from, to, setFrom, setTo }: { from: string; to: string; setFrom: (s: string) => void; setTo: (s: string) => void }) {
  return (
    <div className="row-end">
      <input type="date" aria-label="De" value={from} onChange={(e) => setFrom(e.target.value)} />
      <input type="date" aria-label="Até" value={to} onChange={(e) => setTo(e.target.value)} />
    </div>
  );
}

// ------------------------------------------------------------------ 03 Clientes
export function Customers() {
  const { api } = useSession();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const list = useLoad(() => api.get<any[]>(`/admin/customers?q=${encodeURIComponent(q)}${status ? `&status=${status}` : ''}`), [q, status]);
  return (
    <Page title="Clientes" wide>
      <div className="filters">
        <input placeholder="Nome ou telemóvel" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Todos</option>
          <option value="active">Activos</option>
          <option value="suspended">Suspensos</option>
        </select>
      </div>
      <Loaded q={list}>
        {(rows) => (
          <Table
            head={['Nome', 'Telemóvel', 'Estado', 'Encomendas', 'Registo', '']}
            rows={rows.map((c) => [c.name, c.phone, <Badge tone={c.status === 'active' ? 'ok' : 'bad'}>{c.status === 'active' ? 'Activo' : c.status === 'suspended' ? 'Suspenso' : c.status}</Badge>, c.orders, dateTime(c.created_at), <button className="link" onClick={() => nav(`/admin/clientes/${c.id}`)}>Abrir</button>])}
          />
        )}
      </Loaded>
    </Page>
  );
}

export function CustomerDetail() {
  const { id } = useParams();
  const { api } = useSession();
  const q = useLoad(() => api.get(`/admin/customers/${id}`), [id]);
  const [dlg, setDlg] = useState(false);
  return (
    <Page title="Cliente" back="/admin/clientes" wide>
      <Loaded q={q}>
        {(c) => (
          <div className="stack">
            <Notice>O acesso a estes dados fica registado na auditoria.</Notice>
            <Card>
              <KV items={[['Nome', c.name], ['Telemóvel', c.phone], ['Email', c.email ?? '—'], ['Estado', c.status], ['Papéis', c.roles.join(', ')], ['Registo', dateTime(c.created_at)]]} />
              <Button kind={c.status === 'active' ? 'danger' : 'primary'} onClick={() => setDlg(true)}>
                {c.status === 'active' ? 'Suspender conta' : 'Reactivar conta'}
              </Button>
            </Card>
            <Card>
              <h3>Encomendas</h3>
              <Table head={['Código', 'Estado', 'Valor', 'Data']} rows={c.orders.map((o: any) => [<Link to={`/admin/encomendas/${o.id}`}>{o.code}</Link>, <StatusBadge status={o.status} />, mt(o.price_cents), dateTime(o.created_at)])} />
            </Card>
            <Card>
              <h3>Apoio</h3>
              <Table head={['Assunto', 'Estado', 'Data']} rows={c.tickets.map((t: any) => [<Link to={`/admin/suporte/${t.id}`}>{t.subject}</Link>, lbl(t.status), dateTime(t.created_at)])} />
            </Card>
            <Card>
              <h3>Acções administrativas</h3>
              <Table head={['Acção', 'Motivo', 'Data']} rows={c.actions.map((a: any) => [a.action, a.reason, dateTime(a.created_at)])} />
            </Card>
            {dlg && (
              <Confirm
                title={c.status === 'active' ? 'Suspender conta?' : 'Reactivar conta?'}
                text={c.status === 'active' ? 'A pessoa deixa de conseguir entrar e as sessões abertas terminam.' : undefined}
                danger={c.status === 'active'}
                onClose={() => setDlg(false)}
                onConfirm={async () => {
                  await api.post(`/admin/customers/${id}/status`, { status: c.status === 'active' ? 'suspended' : 'active' });
                  await q.reload();
                  return true;
                }}
              />
            )}
          </div>
        )}
      </Loaded>
    </Page>
  );
}

// ------------------------------------------------------------------ 04 Estafetas
export function Couriers() {
  const { api, me } = useSession();
  const [group, setGroup] = useState<'all' | 'interno'>('all');
  const q = useLoad(() => api.get('/admin/couriers'), []);
  return (
    <Page title="Estafetas" wide actions={<Link className="btn btn-primary" to="/admin/estafetas/novo">Registar estafeta</Link>}>
      <Loaded q={q}>
        {(d) => (
          <div className="stack">
            <div className="row-between wrap">
              <Tabs value={group} onChange={setGroup} options={[[ 'all', 'Todos' ], ['interno', 'Internos']]} />
              {me?.roles.includes('super_admin') && <Link className="btn btn-secondary" to="/admin/estafetas/novo?vinculo=interno">Registar interno</Link>}
            </div>
            {group === 'interno' && <Notice>Os internos podem aceitar e concluir viagens sem comissão. Para mudar um estafeta existente, abre a ficha em Todos.</Notice>}
            <Card>
              <h3>Candidaturas</h3>
              <Table
                head={['Nome', 'Telemóvel', 'Vínculo', 'Estado', 'Data', '']}
                rows={d.applications.filter((a: any) => group === 'all' || (a.link_type === group && a.status === 'pending')).map((a: any) => [a.name, a.phone, lbl(a.link_type), <Badge tone={a.status === 'pending' ? 'warn' : a.status === 'approved' ? 'ok' : 'bad'}>{lbl(a.status)}</Badge>, dateTime(a.created_at), <Link to={`/admin/estafetas/${a.user_id}`}>Rever</Link>])}
              />
            </Card>
            <Card>
              <h3>Frota</h3>
              <Table
                head={['Nome', 'Vínculo', 'Estado', 'Online', 'Veículo', 'Entregas', 'Avaliação', '']}
                rows={d.couriers.filter((c: any) => group === 'all' || c.link_type === group).map((c: any) => [
                  c.name, lbl(c.link_type), lbl(c.status), c.is_online ? <Badge tone="ok">Online</Badge> : '—',
                  <>{c.vehicle ?? (c.vehicle_pending ? null : 'Sem veículo aprovado')} {c.vehicle_pending && <Badge tone="warn">Veículo em revisão</Badge>}</>,
                  c.delivered,
                  c.rating_avg ? `${Number(c.rating_avg).toFixed(1)} (${c.rating_count})` : '—', <Link to={`/admin/estafetas/${c.user_id}`}>Abrir</Link>,
                ])}
              />
            </Card>
          </div>
        )}
      </Loaded>
    </Page>
  );
}

type Dlg = { title: string; text?: string; path: string; body: Record<string, unknown>; danger?: boolean; extra?: 'capacity' | 'adjust' } | null;

export function CourierDetail() {
  const { id } = useParams();
  const { api, me } = useSession();
  const own = me?.id === id;
  const superAdmin = me?.roles.includes('super_admin');
  const [params, setParams] = useSearchParams();
  const [message, setMessage] = useState(params.has('registado') ? 'Candidatura registada. Falta anexar e rever os documentos.' : '');
  const [uploading, setUploading] = useState(false);
  const q = useLoad(() => api.get(`/admin/couriers/${id}`), [id]);
  const zones = useLoad(() => api.get<any[]>('/admin/zones'), []);
  const [dlg, setDlg] = useState<Dlg>(null);
  const [num, setNum] = useState('');
  const [zone, setZone] = useState('');
  const [newLink, setNewLink] = useState('');
  return (
    <Page title={q.data?.applications.some((app: any) => app.status === 'pending') ? 'Rever candidatura' : 'Estafeta'} back="/admin/estafetas" wide>
      <Loaded q={q}>
        {(d) => {
          const pendingApp = d.applications.find((a: any) => a.status === 'pending');
          const appVehicle = d.vehicles.find((v: any) => v.id === pendingApp?.vehicle_id);
          const missing = (appVehicle?.missing_docs ?? []).map((k: string) => DOCS[k]).join(', ');
          const checked = !!appVehicle && !missing;
          const canApprove = checked && appVehicle.status === 'approved';
          const together = superAdmin && checked && !canApprove;
          const rejectedVehicle = appVehicle?.status === 'rejected';
          const confirmActivation = (lastDoc?: CourierDocument) => {
            const includeVehicle = appVehicle.status !== 'approved';
            const confirm = [
              lastDoc && `Validar o documento «${DOCS[lastDoc.kind]}».`,
              includeVehicle && `Aprovar o veículo ${[lbl(appVehicle.kind), appVehicle.plate].filter(Boolean).join(' ')} (${appVehicle.capacity_kg} kg).`,
              rejectedVehicle && 'Esta decisão substitui a rejeição anterior do veículo.',
              `Activar a conta de estafeta de ${d.user.name}.`,
            ];
            setDlg({
              title: includeVehicle || lastDoc ? 'Aprovar e activar estafeta' : 'Aprovar candidatura',
              text: confirm.filter(Boolean).join(' '),
              path: `/admin/applications/${pendingApp.id}/review`,
              body: { decision: 'approved', zone_id: zone || undefined, vehicle_updated_at: appVehicle.updated_at,
                ...(includeVehicle && {approve_vehicle_id: appVehicle.id, vehicle_status: appVehicle.status}),
                ...(lastDoc && {approve_document_id: lastDoc.id}) },
            });
          };
          return (
            <div className="stack">
              <Card className="candidate-intro"><h2>{d.user.name}</h2>
                <span>{[pendingApp && lbl(pendingApp.link_type), appVehicle && lbl(appVehicle.kind), appVehicle?.plate].filter(Boolean).join(' · ') || lbl(d.profile?.status)}</span>
              </Card>
              {message && <div role="status"><Notice tone="ok">{message}</Notice></div>}
              {q.error && <ErrorBox error={q.error} retry={() => q.reload()} />}
              <CourierDocuments documents={d.documents} vehicles={d.vehicles} vehicle={appVehicle} own={own}
                onActivate={superAdmin && !own && pendingApp && appVehicle ? confirmActivation : undefined}
                onReview={async (doc, status) => {
                  const saved = await api.post(`/admin/documents/${doc.id}/review`, { status });
                  if (!saved.ok || saved.status !== status) throw new Error('A decisão não foi confirmada. Actualize a ficha.');
                  await q.reload();
                  setMessage(`${DOCS[doc.kind]} · ${lbl(status)}. A decisão ficou registada.`);
                }} />
              {!own && d.profile && <Card className="stack">
                <Button kind="secondary" onClick={() => setUploading(!uploading)}>{uploading ? 'Fechar envio' : 'Anexar documento'}</Button>
                {uploading && <CourierUpload path={`/admin/couriers/${id}/documents`} vehicles={d.vehicles} vehicle={appVehicle} documents={d.documents}
                  onSent={async kind => {
                    await q.reload();
                    setUploading(false);
                    if (params.has('registado')) setParams({}, { replace: true });
                    setMessage(`Recebemos o ficheiro de ${DOCS[kind]}. Escolha «Rever» para conferir o documento.`);
                  }} />}
              </Card>}
              <Card>
                <div className="row-between"><h2>{d.vehicles.length === 1 ? 'Veículo' : 'Veículos'}</h2>
                  {appVehicle && <Badge tone={canApprove ? 'ok' : 'muted'}>{appVehicle.missing_docs.length ? 'Aguarda os documentos' : lbl(appVehicle.status)}</Badge>}</div>
                <Table
                  head={['Tipo', 'Matrícula', 'Capacidade', 'Propriedade', 'Estado', 'Documentos por aprovar', '']}
                  rows={d.vehicles.map((v: any) => [
                    lbl(v.kind), v.plate ?? '—', `${v.capacity_kg} kg`, lbl(v.ownership), lbl(v.status), v.missing_docs.map((k: string) => DOCS[k]).join(', ') || 'Todos aprovados',
                    <span className="row-end">
                      <button className="link" disabled={own || v.missing_docs.length > 0 || v.status === 'approved'} onClick={() => { setNum(String(v.capacity_kg)); setDlg({ title: 'Aprovar veículo', path: `/admin/vehicles/${v.id}/review`, body: { status: 'approved', updated_at: v.updated_at }, extra: 'capacity' }); }}>Aprovar</button>
                      <button className="link danger" disabled={own || v.status === 'rejected'} onClick={() => setDlg({ title: 'Rejeitar veículo', path: `/admin/vehicles/${v.id}/review`, body: { status: 'rejected', updated_at: v.updated_at }, danger: true })}>Rejeitar</button>
                    </span>,
                  ])}
                />
              </Card>
              {pendingApp && (
                <Card className="stack">
                  <div className="row-between"><h2>Aprovar candidatura</h2><Badge tone={canApprove || together ? 'ok' : 'muted'}>
                    {canApprove ? 'Pronta para decisão' : !checked ? 'Por validar' : together ? 'Confirmar veículo' : 'Aguarda o veículo'}
                  </Badge></div>
                  {missing && <p>Falta aprovar: <strong>{missing}</strong>. Anexe o que falta ou escolha «Rever» nos documentos enviados.</p>}
                  {rejectedVehicle && <Notice tone="warn">Este veículo foi rejeitado. Confirme que já reúne as condições para circular antes de o aprovar.</Notice>}
                  {!appVehicle && <Notice tone="warn">A candidatura está sem veículo associado.</Notice>}
                  {checked && <p>{canApprove ? 'Documentos e veículo aprovados.' : together ? 'A confirmação aprova também o veículo desta candidatura.' : 'Aprove primeiro o veículo desta candidatura.'} A aprovação final activa o estafeta.</p>}
                  <Field label="Zona de trabalho (opcional)">
                    <select value={zone} onChange={(e) => setZone(e.target.value)}>
                      <option value="">—</option>
                      {(zones.data ?? []).filter((z) => z.kind === 'coverage' && z.active).map((z) => (
                        <option key={z.id} value={z.id}>
                          {z.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <div className="row-end wrap">
                    <Button kind="danger" disabled={own} onClick={() => setDlg({ title: 'Rejeitar candidatura', path: `/admin/applications/${pendingApp.id}/review`, body: { decision: 'rejected' }, danger: true })}>Rejeitar</Button>
                    <Button disabled={own || (!canApprove && !together)} onClick={() => confirmActivation()}>
                      {together ? 'Aprovar e activar estafeta' : 'Aprovar'}
                    </Button>
                  </div>
                </Card>
              )}
              <Notice>O acesso a estes dados e aos documentos fica registado na auditoria.</Notice>
              <Card>
                <KV
                  items={[
                    ['Nome', d.user.name], ['Telemóvel', d.user.phone], ['Email', d.user.email ?? '—'],
                    ['Vínculo', lbl(d.profile?.link_type)], ['Estado', lbl(d.profile?.status)], ['Online', d.profile?.is_online ? 'Sim' : 'Não'],
                    ['Avaliação', d.profile?.rating_avg ? Number(d.profile.rating_avg).toFixed(2) : '—'],
                  ]}
                />
                <div className="row-end wrap">
                  {superAdmin && !own && d.profile && d.user.status !== 'deleted' && (
                    <div className="stack" style={{width:'100%'}}>
                      <Field label="Alterar vínculo">
                        <select value={newLink || d.profile.link_type} onChange={e => setNewLink(e.target.value)}>
                          <option value="independente">Independente · por comissão</option>
                          <option value="proprio">Próprio · por contrato</option>
                          <option value="interno">Interno · sem comissão</option>
                        </select>
                      </Field>
                      <Button kind="secondary" disabled={!newLink || newLink === d.profile.link_type}
                        onClick={() => setDlg({title: 'Confirmar alteração de vínculo',
                          text: d.user.name + ' passa a ' + lbl(newLink) + '. Os ganhos anteriores ficam intactos. Termine as tarefas em curso antes de alterar.',
                          path: '/admin/couriers/' + id + '/link', body: {previous:d.profile.link_type, link_type:newLink}})}>
                        Guardar vínculo
                      </Button>
                    </div>
                  )}
                  {d.profile?.status === 'active' && <Button kind="danger" onClick={() => setDlg({ title: 'Suspender estafeta', path: `/admin/couriers/${id}/status`, body: { status: 'suspended' }, danger: true })}>Suspender</Button>}
                  {d.profile?.status === 'suspended' && <Button onClick={() => setDlg({ title: 'Reactivar estafeta', path: `/admin/couriers/${id}/status`, body: { status: 'active' } })}>Reactivar</Button>}
                  <Button kind="secondary" onClick={() => setDlg({ title: 'Registar liquidação do saldo pendente', path: '/admin/payouts', body: { courier_id: id } })}>Registar liquidação</Button>
                </div>
              </Card>
              <Card>
                <h3>Contestações de ganhos</h3>
                <Table
                  head={['Mensagem', 'Valor', 'Estado', 'Data', '']}
                  rows={d.disputes.map((x: any) => [x.message, mt(x.amount_cents), lbl(x.status), dateTime(x.created_at),
                    x.status === 'open' ? <button className="link" onClick={() => { setNum('0'); setDlg({ title: 'Resolver contestação', path: `/admin/disputes/${x.id}/resolve`, body: {}, extra: 'adjust' }); }}>Resolver</button> : ''])}
                />
              </Card>
              <Card>
                <h3>Últimas tarefas</h3>
                <Table head={['Código', 'Estado', 'Actualizado']} rows={d.orders.map((o: any) => [<Link to={`/admin/encomendas/${o.id}`}>{o.code}</Link>, <StatusBadge status={o.status} />, dateTime(o.updated_at)])} />
              </Card>
              {dlg && (
                <Confirm
                  title={dlg.title}
                  text={dlg.text}
                  reasonLabel={dlg.path === '/admin/payouts' ? 'Referência do pagamento (M-Pesa, banco…)' : undefined}
                  danger={dlg.danger}
                  onClose={() => setDlg(null)}
                  onConfirm={async (reference) => {
                    const body: Record<string, unknown> = { ...dlg.body };
                    if (dlg.path === '/admin/payouts') body.reference = reference;
                    if (dlg.extra === 'capacity') body.capacity_kg = Number(num.replace(',', '.'));
                    if (dlg.extra === 'adjust') body.adjustment_cents = Math.round(Number(num.replace(',', '.')) * 100);
                    const saved = await api.post(dlg.path, body);
                    await q.reload();
                    if (params.has('registado')) setParams({}, { replace: true });
                    if (saved.link_type) setNewLink('');
                    setMessage(saved.link_type ? 'Vínculo actualizado. Os ganhos anteriores foram preservados.' : saved.active ? 'Estafeta aprovado e registado. A conta está activa e já pode ficar online.' : 'Decisão registada.');
                    return true;
                  }}
                >
                  {dlg.extra === 'capacity' && (
                    <Field label="Capacidade confirmada (kg, até 15)">
                      <input inputMode="decimal" value={num} onChange={(e) => setNum(e.target.value)} />
                    </Field>
                  )}
                  {dlg.extra === 'adjust' && (
                    <Field label="Ajuste em MT (0 se não houver; negativo para descontar)">
                      <input inputMode="decimal" value={num} onChange={(e) => setNum(e.target.value)} />
                    </Field>
                  )}
                </Confirm>
              )}
            </div>
          );
        }}
      </Loaded>
    </Page>
  );
}

// ------------------------------------------------------------------ 05 Encomendas
export function AdminOrders() {
  const { api } = useSession();
  const [sp, setSp] = useSearchParams();
  const status = sp.get('status') ?? '';
  const [text, setText] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const qs = `status=${status}&q=${encodeURIComponent(text)}&from=${from}&to=${to}`;
  const q = useLoad(() => api.get(`/admin/orders?${qs}&page=${page}`), [qs, page], 30_000);
  return (
    <Page title="Encomendas" wide actions={<Button kind="secondary" onClick={() => download(api, `/admin/orders/export.csv?${qs}`, 'encomendas.csv')}>Exportar CSV</Button>}>
      <div className="filters">
        <input placeholder="Código ou cliente" value={text} onChange={(e) => setText(e.target.value)} />
        <select value={status} onChange={(e) => setSp(e.target.value ? { status: e.target.value } : {})}>
          <option value="">Todos os estados</option>
          {Object.entries(STATUS_LABEL).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <input type="date" aria-label="De" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input type="date" aria-label="Até" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <Loaded q={q}>
        {(d) => (
          <>
            <Table
              head={['Código', 'Estado', 'Cliente', 'Estafeta', 'Modalidade', 'Distância', 'Valor', 'Pagamento', 'Criado']}
              rows={d.items.map((o: any) => [
                <Link to={`/admin/encomendas/${o.id}`}>{o.code}</Link>, <StatusBadge status={o.status} />, o.customer, o.courier ?? '—', SERVICE[o.service_type],
                km(o.road_distance_m), mt(o.price_cents), `${PAY_METHOD[o.payment_method] ?? o.payment_method} · ${lbl(o.payment_status)}`, dateTime(o.created_at),
              ])}
            />
            <div className="row-between">
              <Button kind="ghost" disabled={page === 1} onClick={() => setPage(page - 1)}>Anteriores</Button>
              <Button kind="ghost" disabled={d.items.length < 50} onClick={() => setPage(page + 1)}>Seguintes</Button>
            </div>
          </>
        )}
      </Loaded>
    </Page>
  );
}

const OVERRIDES: [string, string][] = [
  ['ACEITE', 'Retomar recolha'], ['CANCELADO', 'Cancelar'], ['PENDENTE_ATRIBUICAO', 'Voltar a pendente'], ['FALHA_ENTREGA', 'Marcar falha'], ['DEVOLUCAO_PENDENTE', 'Devolução pendente'], ['DEVOLVIDO', 'Marcar devolvido'], ['EM_TRANSPORTE', 'Retomar transporte'],
];

export function AdminOrderDetail() {
  const { id } = useParams();
  const { api } = useSession();
  const q = useLoad(() => api.get(`/admin/orders/${id}`), [id], 20_000);
  const [assign, setAssign] = useState(false);
  const [dlg, setDlg] = useState<{ title: string; path: string; body: Record<string, unknown>; danger?: boolean } | null>(null);
  return (
    <Page title="Encomenda" back="/admin/encomendas" wide>
      <Loaded q={q}>
        {(o) => (
          <div className="grid-main">
            <div className="stack">
              <Card>
                <div className="row-between">
                  <h2>{o.code}</h2>
                  <StatusBadge status={o.status} label={o.status_label} />
                </div>
                <KV
                  items={[
                    ['Cliente', <Link to={`/admin/clientes/${o.customer_id}`}>{o.customer}</Link>],
                    ['Estafeta', o.courier ? <Link to={`/admin/estafetas/${o.assigned_courier_id}`}>{o.courier}</Link> : '—'],
                    ['Recolha', o.pickup.text], ['Entrega', o.dropoff.text], ['Destinatário', `${o.recipient_name} · ${o.recipient_phone}`],
                    ['Conteúdo', `${CATEGORIES[o.category] ?? o.category}: ${o.description}`], ['Observações', o.notes ?? '—'],
                    ['Peso', `${o.weight_kg} kg`], ['Distância por estrada', km(o.road_distance_m)], ['Modalidade', SERVICE[o.service_type]],
                    ['Valor', mt(o.price_cents)], ['Pagamento', `${PAY_METHOD[o.payment_method] ?? o.payment_method} · ${lbl(o.payment_status)}`],
                    ['Agendado', o.scheduled_at ? dateTime(o.scheduled_at) : '—'], ['Tentativas de código', o.delivery_code_attempts],
                    ...(o.cancel_reason ? ([['Motivo cancelamento', o.cancel_reason]] as [string, string][]) : []),
                  ]}
                />
              </Card>
              <MapView
                markers={[
                  { lat: o.pickup.lat, lon: o.pickup.lon, kind: 'pickup' },
                  { lat: o.dropoff.lat, lon: o.dropoff.lon, kind: 'dropoff' },
                  ...(o.location ? [{ lat: o.location.lat, lon: o.location.lon, kind: 'courier' as const }] : []),
                ]}
              />
              <Card>
                <h3>Preço calculado</h3>
                <KV items={[['Base', mt(o.pricing?.base_cents)], ['Distância', mt(o.pricing?.distance_cents)], ['Peso', mt(o.pricing?.weight_cents)], ['Ajuste mínimo', mt(o.pricing?.minimum_adjust_cents)], ['Total', mt(o.pricing?.total_cents)]]} />
              </Card>
              <Card>
                <h3>Pagamentos</h3>
                <Table head={['Método', 'Estado', 'Valor', 'Referência', 'Data']} rows={o.payments.map((p: any) => [PAY_METHOD[p.provider] ?? p.provider, lbl(p.status), mt(p.amount_cents), p.manual_txn_ref ?? p.provider_ref ?? '—', dateTime(p.created_at)])} />
              </Card>
              <Card>
                <h3>Provas</h3>
                <Table head={['Momento', 'Método', 'Lista', 'Foto', 'Data']} rows={o.proofs.map((p: any) => [p.kind === 'pickup' ? 'Recolha' : 'Entrega', lbl(p.method), JSON.parse(p.checklist ?? '[]').join('; '), p.has_photo ? 'Sim' : 'Não', dateTime(p.created_at)])} />
              </Card>
              <Card>
                <h3>Ocorrências</h3>
                <Table
                  head={['Protocolo', 'Tipo', 'Origem', 'Estado', 'Data']}
                  rows={o.incidents.map((i: any) => [<Link key="p" to={`/admin/seguranca/${i.id}`}>{i.protocol}</Link>, lbl(i.kind), lbl(i.reporter_role), lbl(i.status), dateTime(i.created_at)])}
                />
              </Card>
            </div>
            <div className="stack">
              {['PENDENTE_ATRIBUICAO', 'ATRIBUIDO', 'ACEITE'].includes(o.status) && (
                <Card className="stack">
                  <h3>{o.courier ? 'Reatribuir' : 'Atribuir'} estafeta</h3>
                  <Button onClick={() => setAssign(true)}>{o.courier ? 'Reatribuir' : 'Atribuir'}</Button>
                  {assign && <AssignOrder order={o} onClose={() => setAssign(false)} onAssigned={() => q.reload(true)} />}
                </Card>
              )}
              {!['ENTREGUE', 'CANCELADO', 'DEVOLVIDO'].includes(o.status) && (
                <Card className="stack">
                  <h3>Alterar estado</h3>
                  <p className="small">Use só em excepções. A alteração fica registada na auditoria.</p>
                  <div className="chips">
                    {OVERRIDES.filter(([to]) => to !== 'ACEITE' || o.status === 'RECOLHA_BLOQUEADA').map(([to, label]) => (
                      <button key={to} className="chip" onClick={() => setDlg({ title: label, path: `/admin/orders/${id}/status`, body: { to }, danger: to === 'CANCELADO' })}>
                        {label}
                      </button>
                    ))}
                  </div>
                </Card>
              )}
              <Card>
                <h3>Linha temporal</h3>
                <Timeline events={o.events} />
              </Card>
              {o.custody?.length > 0 && (
                <Card>
                  <h3>Cadeia de custódia</h3>
                  <Table head={['Evento', 'De', 'Para', 'Método', 'Data']} rows={o.custody.map((c: any) => [lbl(c.event_type), c.from_party, c.to_party, c.method ?? '—', dateTime(c.occurred_at)])} />
                </Card>
              )}
              <Card>
                <h3>Atribuições</h3>
                <Table head={['Estafeta', 'Estado', 'Motivo']} rows={o.assignments.map((a: any) => [a.courier, lbl(a.status), a.reason ?? ''])} />
              </Card>
            </div>
            {dlg && (
              <Confirm
                title={dlg.title}
                danger={dlg.danger}
                onClose={() => setDlg(null)}
                onConfirm={async () => {
                  await api.post(dlg.path, dlg.body);
                  await q.reload();
                  return true;
                }}
              />
            )}
          </div>
        )}
      </Loaded>
      <ErrorBox error={null} />
    </Page>
  );
}
