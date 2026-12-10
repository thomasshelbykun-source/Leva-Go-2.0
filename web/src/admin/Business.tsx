import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { dateTime, km, lbl, PAY_METHOD, mt, SERVICE, todayMaputo, WEEKDAYS } from '../shared/format';
import { MapView } from '../shared/map';
import { useSession } from '../shared/session';
import { Badge, Button, Card, Confirm, ErrorBox, Field, KV, Loaded, Notice, Page, Tabs, useAction, useLoad } from '../shared/ui';
import { download, Stat, Table } from './common';
import { DateRange } from './Operations';

const toCents = (s: string) => Math.round(Number(String(s).replace(',', '.')) * 100);
const fromCents = (n: number) => String((n ?? 0) / 100);

// ------------------------------------------------------------------ 06 Subscrições
export function Subscriptions() {
  const { api, me } = useSession();
  const q = useLoad(() => api.get('/admin/plans'), []);
  const [tab, setTab] = useState<'planos' | 'subscricoes' | 'faturas'>('planos');
  const empty = { id: '', status: 'draft', updated_at: '', name: '', description: '', price: '', period_days: '30', deliveries_included: '10', max_weight_kg: '15', service_types: ['normal'] as string[] };
  const [form, setForm] = useState<typeof empty | null>(null);
  const save = useAction();
  const [dlg, setDlg] = useState<{ title: string; path: string; body: Record<string, unknown>; danger?: boolean } | null>(null);
  return (
    <Page title="Subscrições" wide actions={<div className="row-end wrap"><Link to="/admin/definicoes?seccao=planos">Suplemento e plano recomendado</Link><Button onClick={() => setForm(empty)}>Novo plano</Button></div>}>
      <Tabs value={tab} onChange={setTab} options={[['planos', 'Planos'], ['subscricoes', 'Subscrições'], ['faturas', 'Faturas']]} />
      {form && (
        <Card className="stack">
          <h3>{form.id ? 'Editar plano' : 'Novo plano (rascunho)'}</h3>
          {form.status === 'published' && <Notice>Ao guardar, as novas subscrições passam a usar estas condições.</Notice>}
          <div className="grid-3">
            <Field label="Nome"><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Preço (MT)"><input inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></Field>
            <Field label="Período (dias)"><input inputMode="numeric" value={form.period_days} onChange={(e) => setForm({ ...form, period_days: e.target.value })} /></Field>
            <Field label="Entregas incluídas"><input inputMode="numeric" value={form.deliveries_included} onChange={(e) => setForm({ ...form, deliveries_included: e.target.value })} /></Field>
            <Field label="Peso máximo (kg)"><input inputMode="decimal" value={form.max_weight_kg} onChange={(e) => setForm({ ...form, max_weight_kg: e.target.value })} /></Field>
            <Field label="Modalidades">
              <div className="chips">
                {['normal', 'expressa'].map((s) => (
                  <label key={s} className="check">
                    <input type="checkbox" checked={form.service_types.includes(s)} onChange={(e) => setForm({ ...form, service_types: e.target.checked ? [...form.service_types, s] : form.service_types.filter((x) => x !== s) })} /> {SERVICE[s]}
                  </label>
                ))}
              </div>
            </Field>
          </div>
          <Field label="Descrição"><textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          <ErrorBox error={save.error} />
          <div className="row-end">
            <Button kind="ghost" onClick={() => setForm(null)}>Cancelar</Button>
            <Button
              busy={save.busy}
              onClick={async () => {
                const body = { expected_updated_at: form.updated_at, name: form.name, description: form.description, price_cents: toCents(form.price), period_days: Number(form.period_days), deliveries_included: Number(form.deliveries_included), max_weight_kg: Number(form.max_weight_kg.replace(',', '.')), service_types: form.service_types };
                if (await save.run(() => (form.id ? api.put(`/admin/plans/${form.id}`, body) : api.post('/admin/plans', body)))) {
                  setForm(null);
                  q.reload();
                }
              }}
            >
              {form.id ? 'Guardar alterações' : 'Guardar rascunho'}
            </Button>
          </div>
        </Card>
      )}
      <Loaded q={q}>
        {(d) => (
          <>
            {tab === 'planos' && (
              <Table
                head={['Plano', 'Preço', 'Entregas', 'Período', 'Peso', 'Modalidades', 'Estado', 'Activos', '']}
                rows={d.plans.map((p: any) => [
                  p.name, mt(p.price_cents), p.deliveries_included, `${p.period_days} d`, `${p.max_weight_kg} kg`, p.service_types.map((s: string) => SERVICE[s]).join(', '),
                  <Badge tone={p.status === 'published' ? 'ok' : p.status === 'draft' ? 'warn' : 'muted'}>{lbl(p.status)}</Badge>, p.active_subscribers,
                  <span className="row-end">
                    {(p.status === 'draft' || me?.roles.includes('super_admin')) && <button className="link" onClick={() => setForm({ id: p.id, status: p.status, updated_at: p.updated_at, name: p.name, description: p.description ?? '', price: fromCents(p.price_cents), period_days: String(p.period_days), deliveries_included: String(p.deliveries_included), max_weight_kg: String(p.max_weight_kg), service_types: p.service_types })}>Editar</button>}
                    {p.status !== 'published' && <button className="link" onClick={() => setDlg({ title: `Publicar ${p.name}`, path: `/admin/plans/${p.id}/status`, body: { status: 'published' } })}>Publicar</button>}
                    {p.status === 'published' && <button className="link danger" onClick={() => setDlg({ title: `Arquivar ${p.name}`, path: `/admin/plans/${p.id}/status`, body: { status: 'archived' }, danger: true })}>Arquivar</button>}
                  </span>,
                ])}
              />
            )}
            {tab === 'subscricoes' && (
              <Table
                head={['Cliente', 'Plano', 'Estado', 'Uso', 'Fim do período', 'Renova', '']}
                rows={d.subscriptions.map((s: any) => [
                  s.customer, s.plan, lbl(s.status), s.deliveries_total != null ? `${s.deliveries_used}/${s.deliveries_total}` : '—', dateTime(s.current_period_end), 'Manual',
                  s.status === 'active' ? (
                    <span className="row-end">
                      <button className="link danger" onClick={() => setDlg({ title: 'Cancelar já', path: `/admin/subscriptions/${s.id}/cancel`, body: { immediate: true }, danger: true })}>Cancelar já</button>
                    </span>
                  ) : '',
                ])}
              />
            )}
            {tab === 'faturas' && <Table head={['Número', 'Cliente', 'Valor', 'Estado', 'Data']} rows={d.invoices.map((i: any) => [i.number ?? i.id.slice(0, 8), i.customer, mt(i.amount_cents), lbl(i.status), dateTime(i.created_at)])} />}
          </>
        )}
      </Loaded>
      {dlg && (
        <Confirm title={dlg.title} reasonLabel="Motivo (fica na auditoria)" danger={dlg.danger} onClose={() => setDlg(null)} onConfirm={async (reason) => { await api.post(dlg.path, { ...dlg.body, reason }); await q.reload(); return true; }} />
      )}
    </Page>
  );
}

// ------------------------------------------------------------------ 07 Pagamentos
export function Payments() {
  const { me, api } = useSession();
  const [status, setStatus] = useState('');
  const q = useLoad(() => api.get(`/admin/payments${status ? `?status=${status}` : ''}`), [status]);
  const [dlg, setDlg] = useState<{ title: string; path: string; body: Record<string, unknown>; amount?: boolean; reference?: boolean; danger?: boolean; text?: string } | null>(null);
  const [reference, setReference] = useState('');
  const [amount, setAmount] = useState('');
  const isSuper = me?.roles.includes('super_admin');
  return (
    <Page title="Pagamentos" wide actions={<div className="row-end wrap">
      <Link className="link" to="/admin/paysuite">Configurar PaySuite</Link>
      <Link className="link" to="/admin/comissao">Comissão da LevaGo</Link>
      <Link className="link" to="/admin/subscricoes">Editar pacotes</Link>
    </div>}>
      <Notice>M-Pesa e e-Mola são pagamentos manuais. Confirme só depois de ver o valor e o código no extracto da conta LevaGo. Um print ou SMS enviado pelo cliente não confirma o pagamento.</Notice>
      <Loaded q={q}>
        {(d) => (
          <div className="stack">
            <div className="stats">
              <Stat label="Confirmado" value={mt(d.totals?.succeeded)} tone="ok" />
              <Stat label="Pendente" value={mt(d.totals?.pending)} tone="warn" />
              <Stat label="Reembolsado" value={mt(d.totals?.refunded)} />
            </div>
            {d.intents.some((p: any) => p.status === 'pending' && p.manual_txn_ref) && (
              <Card>
                <h3>Pagamentos manuais por confirmar</h3>
                <p className="small">{isSuper ? 'Procure o código no extracto. Confirme só se o valor entrou na conta.' : 'Só o super-admin confirma pagamentos manuais.'}</p>
                <Table
                  head={['Cliente', 'Encomenda', 'Método', 'Valor', 'Código da transacção', 'Número', 'Enviado', '']}
                  rows={d.intents
                    .filter((p: any) => p.status === 'pending' && p.manual_txn_ref)
                    .map((p: any) => [
                      p.customer, p.order_code ?? 'Subscrição', PAY_METHOD[p.provider] ?? p.provider, <strong key="v">{mt(p.amount_cents)}</strong>, <code key="c">{p.manual_txn_ref}</code>, p.msisdn ?? '—', dateTime(p.manual_submitted_at),
                      isSuper ? (
                        <span className="row-end">
                          <button className="link" onClick={() => setDlg({ title: `Confirmar ${mt(p.amount_cents)} (${p.manual_txn_ref})`, text: 'Confirme só se viu este código e este valor no extracto.', path: `/admin/payments/${p.id}/manual-review`, body: { decision: 'confirmar' } })}>Confirmar</button>
                          <button className="link danger" onClick={() => setDlg({ title: 'Rejeitar pagamento', path: `/admin/payments/${p.id}/manual-review`, body: { decision: 'rejeitar' }, danger: true })}>Rejeitar</button>
                        </span>
                      ) : '',
                    ])}
                />
              </Card>
            )}
            <Card>
              <h3>Reembolsos</h3>
              <p className="small">Dupla validação: quem pede o reembolso não o pode aprovar.</p>
              <Table
                head={['Valor', 'Motivo', 'Pedido por', 'Aprovado por', 'Estado', 'Data', '']}
                rows={d.refunds.map((r: any) => [
                  mt(r.amount_cents), r.reason, r.requested_by_name, r.approved_by_name ?? '—', lbl(r.status), dateTime(r.created_at),
                  r.status === 'requested' && r.requested_by !== me?.id ? (
                    <span className="row-end">
                      <button className="link" onClick={() => setDlg({ title: 'Aprovar reembolso', path: `/admin/refunds/${r.id}/decide`, body: { decision: 'approved' } })}>Aprovar</button>
                      <button className="link danger" onClick={() => setDlg({ title: 'Rejeitar reembolso', path: `/admin/refunds/${r.id}/decide`, body: { decision: 'rejected' }, danger: true })}>Rejeitar</button>
                    </span>
                  ) : r.status === 'approved' ? <button className="link" onClick={() => { setReference(''); setDlg({title:'Registar devolução efectuada', path:`/admin/refunds/${r.id}/settle`, body:{}, reference:true}); }}>Registar transferência</button>
                    : r.status === 'requested' ? <small>Aguarda outro admin</small> : r.transfer_reference ?? '',
                ])}
              />
            </Card>
            <div className="filters">
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">Todos</option>
                <option value="pending">Pendentes</option>
                <option value="succeeded">Confirmados</option>
                <option value="failed">Falhados</option>
                <option value="refunded">Reembolsados</option>
              </select>
            </div>
            <Table
              head={['Cliente', 'Encomenda', 'Método', 'Estado', 'Valor', 'Referência', 'Data', '']}
              rows={d.intents.map((p: any) => [
                p.customer, p.order_code ?? (p.subscription_id ? 'Subscrição' : '—'), PAY_METHOD[p.provider] ?? p.provider, lbl(p.status), mt(p.amount_cents),
                p.manual_txn_ref ? `${p.manual_txn_ref}${p.reviewed_by_name ? ` · revisto por ${p.reviewed_by_name}` : ''}` : p.provider_ref ?? '—', dateTime(p.created_at),
                p.status === 'succeeded' ? <button className="link" onClick={() => { setAmount(String(p.amount_cents / 100)); setDlg({ title: 'Pedir reembolso', path: `/admin/payments/${p.id}/refunds`, body: {}, amount: true }); }}>Reembolsar</button> : p.failure_reason ?? '',
              ])}
            />
          </div>
        )}
      </Loaded>
      {dlg && (
        <Confirm
          title={dlg.title}
          text={dlg.text}
          reasonLabel="Motivo (fica na auditoria)"
          danger={dlg.danger}
          onClose={() => setDlg(null)}
          onConfirm={async (reason) => {
            await api.post(dlg.path, { ...dlg.body, reason, ...(dlg.reference ? {reference:reference.trim()} : {}), ...(dlg.amount ? { amount_cents: toCents(amount) } : {}) });
            await q.reload();
            return true;
          }}
        >
          {dlg.reference && <Field label="Referência da devolução no extracto"><input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>}
          {dlg.amount && <Field label="Valor (MT)"><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>}
        </Confirm>
      )}
    </Page>
  );
}

// ------------------------------------------------------------------ 08 Tarifas
type Rule = { service_type: 'normal' | 'expressa'; base: string; per_km: string; per_kg: string; min: string };
const toRules = (r: Rule[]) => r.map((x) => ({ service_type: x.service_type, base_cents: toCents(x.base), per_km_cents: toCents(x.per_km), per_kg_cents: toCents(x.per_kg), min_total_cents: toCents(x.min) }));

export function Pricing() {
  const { api } = useSession();
  const q = useLoad(() => api.get<any[]>('/admin/pricing'), []);
  const [rules, setRules] = useState<Rule[]>([
    { service_type: 'normal', base: '', per_km: '', per_kg: '', min: '' },
    { service_type: 'expressa', base: '', per_km: '', per_kg: '', min: '' },
  ]);
  const [source, setSource] = useState<{ id: string; version: number; status: string } | null>(null);
  const [note, setNote] = useState('');
  const [sim, setSim] = useState({ distance_km: '5', weight_kg: '2' });
  const [simOut, setSimOut] = useState<any[] | null>(null);
  const a = useAction();
  const [publish, setPublish] = useState<any | null>(null);
  const [approved, setApproved] = useState(false);
  const set = (i: number, k: keyof Rule, v: string) => setRules(rules.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <Page title="Tarifas" wide actions={<div className="row-end wrap">
      <Link className="link" to="/admin/paysuite">Configurar PaySuite</Link>
      <Link className="link" to="/admin/comissao">Comissão da LevaGo</Link>
    </div>}>
      <Notice tone="warn">Os valores da tabela de preços ainda dependem de aprovação da direcção. Publique só valores aprovados.</Notice>
      <Card className="stack">
        <h3 id="editar-tarifa">{source ? (source.status === 'draft' ? `Editar rascunho v${source.version}` : `Nova versão a partir de v${source.version}`) : 'Nova versão (rascunho)'}</h3>
        <Table
          head={['Modalidade', 'Base (MT)', 'Por km (MT)', 'Por kg extra (MT)', 'Mínimo (MT)']}
          rows={rules.map((r, i) => [
            SERVICE[r.service_type],
            ...(['base', 'per_km', 'per_kg', 'min'] as const).map((k) => <input key={k} inputMode="decimal" aria-label={k} value={r[k]} onChange={(e) => set(i, k, e.target.value)} />),
          ])}
        />
        <small>Fórmula: base + por km × distância por estrada + por kg × (kg arredondados − 1), nunca abaixo do mínimo.</small>
        <div className="row-end wrap">
          <Field label="Simular distância (km)"><input inputMode="decimal" value={sim.distance_km} onChange={(e) => setSim({ ...sim, distance_km: e.target.value })} /></Field>
          <Field label="Peso (kg)"><input inputMode="decimal" value={sim.weight_kg} onChange={(e) => setSim({ ...sim, weight_kg: e.target.value })} /></Field>
          <Button kind="secondary" busy={a.busy} onClick={async () => setSimOut((await a.run(() => api.post<any[]>('/admin/pricing/simulate', { rules: toRules(rules), distance_km: Number(sim.distance_km.replace(',', '.')), weight_kg: Number(sim.weight_kg.replace(',', '.')) }))) ?? null)}>Simular</Button>
        </div>
        {simOut && <Table head={['Modalidade', 'Base', 'Distância', 'Peso', 'Ajuste', 'Total']} rows={simOut.map((s) => [SERVICE[s.service_type], mt(s.base_cents), mt(s.distance_cents), mt(s.weight_cents), mt(s.minimum_adjust_cents), <strong>{mt(s.total_cents)}</strong>])} />}
        <Field label="Nota da versão (ex.: aprovada em reunião de 20/10)"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorBox error={a.error} />
        <Button busy={a.busy} disabled={note.length < 3} onClick={async () => {
          const body = { note, rules: toRules(rules) };
          const result = await a.run(() => source?.status === 'draft' ? api.put(`/admin/pricing/${source.id}`, body) : api.post('/admin/pricing', body));
          if (result) {
            setSource(null);
            setNote('');
            await q.reload();
          }
        }}>Guardar rascunho</Button>
      </Card>
      <Loaded q={q}>
        {(versions) => (
          <Table
            head={['Versão', 'Estado', 'Nota', 'Normal', 'Expressa', 'Publicada', '']}
            rows={versions.map((v) => {
              const r = (t: string) => v.rules.find((x: any) => x.service_type === t);
              const fmt = (x: any) => (x ? `${mt(x.base_cents)} + ${mt(x.per_km_cents)}/km + ${mt(x.per_kg_cents)}/kg extra (mín. ${mt(x.min_total_cents)})` : '—');
              return [
                `v${v.version}`, <Badge tone={v.status === 'published' ? 'ok' : v.status === 'draft' ? 'warn' : 'muted'}>{lbl(v.status)}</Badge>, v.note, fmt(r('normal')), fmt(r('expressa')),
                v.published_at ? `${dateTime(v.published_at)} · ${v.published_by_name ?? ''}` : '—',
                <span className="row-end">
                  <button className="link" onClick={() => {
                    setSource(v);
                    setNote(v.note ?? '');
                    setSimOut(null);
                    setRules(v.rules.map((x: any) => ({ service_type: x.service_type, base: fromCents(x.base_cents), per_km: fromCents(x.per_km_cents), per_kg: fromCents(x.per_kg_cents), min: fromCents(x.min_total_cents) })));
                    document.getElementById('editar-tarifa')?.scrollIntoView({ block: 'center' });
                  }}>Editar tarifas</button>
                  {v.status === 'draft' && <button className="link" onClick={() => { setApproved(false); setPublish(v); }}>Publicar</button>}
                </span>,
              ];
            })}
          />
        )}
      </Loaded>
      {publish && (
        <Confirm
          title={`Publicar v${publish.version}?`}
          text="A versão publicada passa a valer para novas cotações. Encomendas já feitas mantêm o preço original."
          reasonLabel="Motivo (fica na auditoria)"
          onClose={() => setPublish(null)}
          onConfirm={async (reason) => {
            await api.post(`/admin/pricing/${publish.id}/publish`, { approved_confirmation: approved, reason });
            await q.reload();
            return true;
          }}
        >
          <label className="check"><input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} /> Confirmo que estes valores foram aprovados pela direcção.</label>
        </Confirm>
      )}
    </Page>
  );
}

// ------------------------------------------------------------------ 09 Zonas
export function Zones() {
  const { api } = useSession();
  const q = useLoad(() => api.get<any[]>('/admin/zones'), []);
  const [edit, setEdit] = useState<{ id?: string; name: string; kind: 'coverage' | 'restricted'; active: boolean; polygon: [number, number][] } | null>(null);
  const [test, setTest] = useState<{ from?: { lat: number; lon: number }; to?: { lat: number; lon: number }; out?: any }>({});
  const [mode, setMode] = useState<'ver' | 'desenhar' | 'testar'>('ver');
  const [reason, setReason] = useState('');
  const a = useAction();
  const click = async (lat: number, lon: number) => {
    if (mode === 'desenhar' && edit) setEdit({ ...edit, polygon: [...edit.polygon, [lon, lat]] });
    if (mode === 'testar') {
      if (!test.from || test.to) setTest({ from: { lat, lon } });
      else {
        const to = { lat, lon };
        const out = await a.run(() => api.post('/admin/zones/test-route', { from: test.from, to }));
        setTest({ ...test, to, out });
      }
    }
  };
  return (
    <Page title="Zonas e cobertura" wide>
      <Loaded q={q}>
        {(zones) => (
          <div className="grid-main">
            <div className="stack">
              <Tabs value={mode} onChange={(m) => { setMode(m); if (m === 'testar') setTest({}); }} options={[['ver', 'Ver'], ['desenhar', 'Desenhar zona'], ['testar', 'Testar rota']]} />
              {mode === 'desenhar' && !edit && <Notice>Escolha uma zona para editar ou crie uma nova.</Notice>}
              {mode === 'desenhar' && edit && <Notice>Toque no mapa para juntar pontos ao polígono ({edit.polygon.length} pontos).</Notice>}
              {mode === 'testar' && <Notice>Toque no ponto de partida e depois no destino.</Notice>}
              <MapView
                height={460}
                polygons={[...zones.filter((z) => z.id !== edit?.id), ...(edit && edit.polygon.length > 2 ? [{ polygon: edit.polygon, kind: edit.kind, name: edit.name }] : [])]}
                markers={[
                  ...(mode === 'desenhar' && edit ? edit.polygon.map(([lon, lat]) => ({ lat, lon, kind: 'area' as const })) : []),
                  ...(test.from ? [{ ...test.from, kind: 'pickup' as const }] : []),
                  ...(test.to ? [{ ...test.to, kind: 'dropoff' as const }] : []),
                ]}
                route={test.out?.route?.geometry}
                onClick={(lat, lon) => void click(lat, lon)}
              />
              {test.out && (
                <Card>
                  <KV items={[['Distância por estrada', km(test.out.route.distance_m)], ['Fonte', test.out.route.provider], [`Dentro do limite de ${km(test.out.max_road_distance_m)}`, test.out.within_limit ? 'Sim' : `Não: ${test.out.message}`], ['Partida', test.out.from_zones.join(', ') || 'Fora de zonas'], ['Destino', test.out.to_zones.join(', ') || 'Fora de zonas']]} />
                </Card>
              )}
              <ErrorBox error={a.error} />
            </div>
            <div className="stack">
              <Button onClick={() => { setMode('desenhar'); setEdit({ name: '', kind: 'coverage', active: true, polygon: [] }); }}>Nova zona</Button>
              {edit && (
                <Card className="stack">
                  <Field label="Nome"><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
                  <Field label="Tipo">
                    <select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as 'coverage' })}>
                      <option value="coverage">Cobertura</option>
                      <option value="restricted">Restrita (sem serviço)</option>
                    </select>
                  </Field>
                  {edit.id && <label className="check"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Activa</label>}
                  <Field label="Motivo da alteração"><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
                  <div className="row-end">
                    <Button kind="ghost" onClick={() => setEdit({ ...edit, polygon: [] })}>Limpar pontos</Button>
                    <Button kind="ghost" onClick={() => setEdit(null)}>Cancelar</Button>
                    <Button
                      busy={a.busy}
                      disabled={edit.polygon.length < 3 || reason.length < 3 || edit.name.length < 2}
                      onClick={async () => {
                        const poly = [...edit.polygon];
                        if (JSON.stringify(poly[0]) !== JSON.stringify(poly.at(-1))) poly.push(poly[0]!);
                        const body = { name: edit.name, kind: edit.kind, polygon: poly, reason, active: edit.active, city: 'Quelimane' };
                        if (await a.run(() => (edit.id ? api.put(`/admin/zones/${edit.id}`, body) : api.post('/admin/zones', body)))) {
                          setEdit(null);
                          setReason('');
                          setMode('ver');
                          q.reload();
                        }
                      }}
                    >
                      Guardar
                    </Button>
                  </div>
                </Card>
              )}
              {zones.map((z) => (
                <Card key={z.id}>
                  <div className="row-between">
                    <strong>{z.name}</strong>
                    <Badge tone={!z.active ? 'muted' : z.kind === 'coverage' ? 'ok' : 'bad'}>{!z.active ? 'Inactiva' : z.kind === 'coverage' ? 'Cobertura' : 'Restrita'}</Badge>
                  </div>
                  <small>Versão {z.version} · {dateTime(z.updated_at)}</small>
                  <button className="link" onClick={() => { setMode('desenhar'); setEdit({ id: z.id, name: z.name, kind: z.kind, active: !!z.active, polygon: z.polygon.slice(0, -1) }); }}>Editar</button>
                </Card>
              ))}
            </div>
          </div>
        )}
      </Loaded>
      <Notice>Os bairros que o cliente pode escolher estão em <Link to="/admin/bairros">Bairros</Link>.</Notice>
    </Page>
  );
}

/** Bairros que o cliente pode escrever. O ponto central entra no cálculo da distância e do preço. */
export function Bairros() {
  const { api } = useSession();
  const q = useLoad(() => api.get<any[]>('/admin/bairros'), []);
  const empty = { id: '', name: '', lat: '', lon: '', active: true };
  const [edit, setEdit] = useState<typeof empty | null>(null);
  const [reason, setReason] = useState('');
  const [find, setFind] = useState('');
  const [saved, setSaved] = useState('');
  const a = useAction();
  const lat = Number(String(edit?.lat ?? '').replace(',', '.'));
  const lon = Number(String(edit?.lon ?? '').replace(',', '.'));
  const pointOk = !!edit && edit.lat !== '' && edit.lon !== '' && lat >= -27 && lat <= -10 && lon >= 30 && lon <= 41;
  const valid = !!edit && edit.name.trim().length >= 2 && pointOk && reason.trim().length >= 3;
  const startNew = () => {
    setEdit(empty);
    setReason('Novo bairro');
    setSaved('');
  };
  const save = async (another: boolean) => {
    if (!edit) return;
    const body = { name: edit.name.trim(), lat, lon, active: edit.active, reason };
    if (await a.run(() => (edit.id ? api.put(`/admin/bairros/${edit.id}`, body) : api.post('/admin/bairros', body)))) {
      setSaved(`«${body.name}» guardado.`);
      if (another) setEdit(empty);
      else setEdit(null);
      if (!another) setReason('');
      q.reload();
    }
  };
  const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return (
    <Page title="Bairros" wide actions={<Button onClick={startNew}>+ Adicionar bairro</Button>}>
      <Notice>O cliente escolhe a recolha e a entrega pelo nome do bairro. A distância e o preço são calculados entre os pontos centrais dos bairros.</Notice>
      {saved && !edit && <Notice tone="ok">{saved}</Notice>}
      <Loaded q={q}>
        {(list) => (
          <div className="grid-main">
            <div className="stack">
              {edit ? (
                <Card className="stack">
                  <h3>{edit.id ? 'Editar bairro' : 'Novo bairro'}</h3>
                  {saved && <Notice tone="ok">{saved} Pode adicionar o próximo.</Notice>}
                  <Field label="Nome do bairro">
                    <input value={edit.name} maxLength={60} autoFocus placeholder="Ex.: Sagrada Família" onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
                  </Field>
                  <div className="grid-2">
                    <Field label="Latitude"><input inputMode="decimal" value={edit.lat} placeholder="-17.8790" onChange={(e) => setEdit({ ...edit, lat: e.target.value })} /></Field>
                    <Field label="Longitude"><input inputMode="decimal" value={edit.lon} placeholder="36.8880" onChange={(e) => setEdit({ ...edit, lon: e.target.value })} /></Field>
                  </div>
                  {!pointOk && <small className="muted">Toque no mapa ou escreva a latitude e a longitude.</small>}
                  {edit.id && <label className="check"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Activo (aparece ao cliente)</label>}
                  <Field label="Motivo da alteração"><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
                  <ErrorBox error={a.error} />
                  <div className="row-end wrap">
                    <Button kind="ghost" onClick={() => { setEdit(null); setSaved(''); }}>Cancelar</Button>
                    {!edit.id && <Button kind="secondary" busy={a.busy} disabled={!valid} onClick={() => void save(true)}>Guardar e adicionar outro</Button>}
                    <Button busy={a.busy} disabled={!valid} onClick={() => void save(false)}>Guardar</Button>
                  </div>
                </Card>
              ) : null}
              {edit && <Notice>Toque no mapa, no centro do bairro. O ponto fica marcado a laranja e a latitude e a longitude ficam preenchidas.</Notice>}
              <MapView
                height={420}
                markers={[
                  ...list.filter((b) => b.active && b.id !== edit?.id).map((b) => ({ lat: Number(b.lat), lon: Number(b.lon), kind: 'area' as const, title: b.name })),
                  ...(pointOk ? [{ lat, lon, kind: 'dropoff' as const, title: edit?.name || 'Novo bairro' }] : []),
                ]}
                onClick={edit ? (la, lo) => setEdit({ ...edit, lat: la.toFixed(5), lon: lo.toFixed(5) }) : undefined}
              />
            </div>
            <div className="stack">
              <Card className="stack">
                <div className="row-between">
                  <h3>{list.filter((b) => b.active).length} bairros activos</h3>
                </div>
                <input type="search" placeholder="Procurar bairro" aria-label="Procurar bairro" value={find} onChange={(e) => setFind(e.target.value)} />
                <Table
                  head={['Bairro', 'Ponto central', 'Estado', '']}
                  rows={list
                    .filter((b) => !find.trim() || norm(b.name).includes(norm(find.trim())))
                    .map((b) => [
                      b.name,
                      `${Number(b.lat).toFixed(4)}, ${Number(b.lon).toFixed(4)}`,
                      <Badge key="s" tone={b.active ? 'ok' : 'muted'}>{b.active ? 'Activo' : 'Inactivo'}</Badge>,
                      <button key="e" className="link" onClick={() => { setEdit({ id: b.id, name: b.name, lat: String(b.lat), lon: String(b.lon), active: !!b.active }); setReason(''); setSaved(''); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Editar</button>,
                    ])}
                />
              </Card>
            </div>
          </div>
        )}
      </Loaded>
    </Page>
  );
}

// ------------------------------------------------------------------ 10 Suporte
export function Tickets() {
  const { api } = useSession();
  const [status, setStatus] = useState('');
  const q = useLoad(() => api.get<any[]>(`/admin/tickets${status ? `?status=${status}` : ''}`), [status], 60_000);
  return (
    <Page title="Apoio e reclamações" wide>
      <div className="filters">
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Todos</option>
          <option value="aberto">Abertos</option>
          <option value="em_curso">Em curso</option>
          <option value="resolvido">Resolvidos</option>
          <option value="fechado">Fechados</option>
        </select>
      </div>
      <Loaded q={q}>
        {(rows) => (
          <Table
            head={['Assunto', 'Aberto por', 'Perfil', 'Prioridade', 'Estado', 'Responsável', 'Prazo', '']}
            rows={rows.map((t) => [
              t.subject, t.opener, t.opener_role === 'courier' ? 'Estafeta' : 'Cliente', lbl(t.priority), lbl(t.status), t.assignee ?? '—',
              <span className={t.sla_due_at < new Date().toISOString() && ['aberto', 'em_curso'].includes(t.status) ? 'danger' : ''}>{dateTime(t.sla_due_at)}</span>,
              <Link to={`/admin/suporte/${t.id}`}>Abrir</Link>,
            ])}
          />
        )}
      </Loaded>
    </Page>
  );
}

export function TicketDetail() {
  const { id } = useParams();
  const { api, me } = useSession();
  const q = useLoad(() => api.get(`/admin/tickets/${id}`), [id]);
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const a = useAction();
  const patch = (b: Record<string, unknown>) => a.run(() => api.patch(`/admin/tickets/${id}`, b)).then(() => q.reload());
  return (
    <Page title="Caso de apoio" back="/admin/suporte" wide>
      <Loaded q={q}>
        {(t) => (
          <div className="grid-main">
            <Card className="stack">
              <h2>{t.subject}</h2>
              <div className="chat">
                {t.messages.map((m: any) => (
                  <div key={m.id} className={`msg ${m.author_id === t.opened_by ? '' : 'mine'} ${m.internal ? 'internal' : ''}`}>
                    <small>{m.author}{m.internal ? ' · nota interna' : ''}</small>
                    <p>{m.body}</p>
                    <small>{dateTime(m.created_at)}</small>
                  </div>
                ))}
              </div>
              <textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Resposta" />
              <label className="check"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Nota interna (o cliente não vê)</label>
              <ErrorBox error={a.error} />
              <Button busy={a.busy} disabled={!body.trim()} onClick={async () => (await a.run(() => api.post(`/admin/tickets/${id}/messages`, { body, internal }))) && (setBody(''), q.reload())}>Enviar</Button>
            </Card>
            <Card className="stack">
              <KV items={[['Aberto por', t.opener], ['Perfil', t.opener_role], ['Encomenda', t.order_id ? <Link to={`/admin/encomendas/${t.order_id}`}>Ver</Link> : '—'], ['Prazo', dateTime(t.sla_due_at)], ['Criado', dateTime(t.created_at)]]} />
              <Field label="Estado">
                <select value={t.status} onChange={(e) => patch({ status: e.target.value })}>
                  <option value="aberto">Aberto</option>
                  <option value="em_curso">Em curso</option>
                  <option value="resolvido">Resolvido</option>
                  <option value="fechado">Fechado</option>
                </select>
              </Field>
              <Field label="Prioridade">
                <select value={t.priority} onChange={(e) => patch({ priority: e.target.value })}>
                  <option value="baixa">Baixa (72 h)</option>
                  <option value="normal">Normal (24 h)</option>
                  <option value="alta">Alta (8 h)</option>
                  <option value="urgente">Urgente (2 h)</option>
                </select>
              </Field>
              {t.assignee_id !== me?.id && <Button kind="secondary" onClick={() => patch({ assignee_id: me?.id })}>Ficar responsável</Button>}
            </Card>
          </div>
        )}
      </Loaded>
    </Page>
  );
}

// ------------------------------------------------------------------ 11 Relatórios
const REPORTS: [string, string][] = [['operacional', 'Operacional'], ['financeiro', 'Financeiro'], ['subscricoes', 'Subscrições'], ['desempenho', 'Desempenho dos estafetas']];
export function Reports() {
  const { api } = useSession();
  const [kind, setKind] = useState('operacional');
  const [from, setFrom] = useState(todayMaputo(-29));
  const [to, setTo] = useState(todayMaputo());
  const q = useLoad(() => api.get(`/admin/reports/${kind}?from=${from}&to=${to}`), [kind, from, to]);
  return (
    <Page title="Relatórios" wide actions={<Button kind="secondary" onClick={() => download(api, `/admin/reports/${kind}?from=${from}&to=${to}&format=csv`, `relatorio-${kind}.csv`)}>Exportar CSV</Button>}>
      <div className="filters">
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          {REPORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <DateRange from={from} to={to} setFrom={setFrom} setTo={setTo} />
      </div>
      <Loaded q={q}>
        {(d) => <Table head={d.rows[0] ? Object.keys(d.rows[0]).map((k) => k.replace(/_/g, ' ')) : ['Resultado']} rows={d.rows.map((r: any) => Object.values(r).map((v) => String(v ?? '')))} empty="Sem dados no período." />}
      </Loaded>
    </Page>
  );
}

// ------------------------------------------------------------------ 12 Definições
const SETTING_LABELS: Record<string, string> = { plans: 'Pacotes e suplemento de entrega expressa', custody: 'Protecção das encomendas', company: 'Empresa', limits: 'Limites (só super-admin)', payments: 'Pagamentos (só super-admin)', courier_pay: 'Remuneração dos estafetas', scheduling: 'Agendamento', service_types: 'Modalidades', app: 'Aplicação' };

function PlanSettings({ value, onChange }: { value: Record<string, any>; onChange: (value: Record<string, any>) => void }) {
  const { api } = useSession();
  const plans = useLoad(() => api.get('/admin/plans'), []);
  const [price, setPrice] = useState(fromCents(value.express_supplement_cents ?? 15000));
  return <>
    <Field label="Suplemento de entrega expressa (MT)">
      <input inputMode="decimal" value={price} onChange={e => {
        setPrice(e.target.value);
        const valid = /^\d+(?:[.,]\d{1,2})?$/.test(e.target.value);
        onChange({ ...value, express_supplement_cents: valid ? toCents(e.target.value) : null });
      }} />
    </Field>
    <Loaded q={plans}>{d => <Field label="Pacote recomendado"><select value={value.recommended_plan_id ?? 'plano-plus'}
      onChange={e => onChange({ ...value, recommended_plan_id: e.target.value })}>
      <option value="">Sem recomendação</option>
      {d.plans.filter((p: any) => p.status === 'published').map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select></Field>}</Loaded>

  </>;
}

export function Settings() {
  const { api, me } = useSession();
  const q = useLoad(() => api.get('/admin/settings'), []);
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const section = params.get('seccao') ?? '';
  const tab = ['pagamento-automatico', 'horario', 'admins', 'auditoria'].includes(section) ? section : 'geral';
  const [edit, setEdit] = useState<{ key: string; text: string } | null>(null);
  const [hours, setHours] = useState<{ weekday: number; opens_at: string; closes_at: string }[] | null>(null);
  const [admin, setAdmin] = useState({ phone: '', role: 'admin', grant: true });
  const [dlg, setDlg] = useState<'setting' | 'hours' | 'admin' | null>(null);
  const audit = useLoad(() => (tab === 'auditoria' ? api.get<any[]>('/admin/audit') : Promise.resolve([])), [tab]);
  const isSuper = me?.roles.includes('super_admin');
  return (
    tab === 'pagamento-automatico' ? <Navigate to="/admin/paysuite" replace /> : <Page title="Configurações do sistema" wide>
      <Tabs value={tab} onChange={value => value === 'pagamento-automatico' ? nav('/admin/paysuite') : setParams({ seccao: value })} options={[['geral', 'Geral'], ['pagamento-automatico', 'Pagamento automático'], ['horario', 'Horário'], ['admins', 'Administradores'], ['auditoria', 'Auditoria']]} />
      <Loaded q={q}>
        {(d) => (
          <div className="stack">
            {tab === 'geral' &&
              d.settings.filter((s: any) => section !== 'planos' || s.key === 'plans').map((s: any) => (
                <Card key={s.key} className="stack">
                  <div className="row-between">
                    <h3>{SETTING_LABELS[s.key] ?? s.key}</h3>
                    <small>v{s.version} · {dateTime(s.updated_at)} {s.updated_by ? `· ${s.updated_by}` : ''}</small>
                  </div>
                  {edit?.key === s.key ? (
                    <>
                      {s.key === 'plans' && section === 'planos' ? <PlanSettings value={JSON.parse(edit!.text)} onChange={value => setEdit({ key: s.key, text: JSON.stringify(value) })} /> :
                      <textarea className="mono" rows={8} value={edit!.text} onChange={(e) => setEdit({ ...edit!, text: e.target.value })} />}
                      <div className="row-end">
                        <Button kind="ghost" onClick={() => setEdit(null)}>Cancelar</Button>
                        <Button onClick={() => setDlg('setting')}>Guardar</Button>
                      </div>
                    </>
                  ) : (
                    <>
                      {s.key === 'courier_pay' && <Link className="link" to="/admin/comissao">Gerir a comissão da LevaGo</Link>}
                      <KV items={Object.entries(s.value).map(([k, v]) => [k.replace(/_/g, ' '), typeof v === 'object' ? JSON.stringify(v) : String(v)])} />
                      {(isSuper || !['limits', 'payments', 'custody'].includes(s.key)) && <Button kind="secondary" onClick={() => setEdit({ key: s.key, text: JSON.stringify(s.value, null, 2) })}>Editar</Button>}
                    </>
                  )}
                </Card>
              ))}
            {tab === 'horario' && (
              <Card className="stack">
                <p className="small">Horário aprovado: domingo a quinta 07:00–22:00, sexta 07:00–16:00, sábado 17:00–22:00 (hora de Maputo).</p>
                {(hours ?? d.hours).map((h: any, i: number) => (
                  <div key={i} className="row-between">
                    <select value={h.weekday} onChange={(e) => setHours((hours ?? d.hours).map((x: any, j: number) => (j === i ? { ...x, weekday: Number(e.target.value) } : x)))}>
                      {WEEKDAYS.map((w, k) => <option key={k} value={k}>{w}</option>)}
                    </select>
                    <input type="time" value={h.opens_at} onChange={(e) => setHours((hours ?? d.hours).map((x: any, j: number) => (j === i ? { ...x, opens_at: e.target.value } : x)))} />
                    <input type="time" value={h.closes_at} onChange={(e) => setHours((hours ?? d.hours).map((x: any, j: number) => (j === i ? { ...x, closes_at: e.target.value } : x)))} />
                    <button className="link danger" onClick={() => setHours((hours ?? d.hours).filter((_: any, j: number) => j !== i))}>Remover</button>
                  </div>
                ))}
                <div className="row-end">
                  <Button kind="ghost" onClick={() => setHours([...(hours ?? d.hours), { weekday: 0, opens_at: '07:00', closes_at: '22:00' }])}>Juntar período</Button>
                  <Button disabled={!hours} onClick={() => setDlg('hours')}>Guardar horário</Button>
                </div>
              </Card>
            )}
            {tab === 'admins' && (
              <>
                <Table head={['Nome', 'Telemóvel', 'Papel', 'Desde']} rows={d.admins.map((x: any) => [x.name, x.phone, x.role === 'super_admin' ? 'Super-admin' : 'Admin', dateTime(x.created_at)])} />
                {isSuper ? (
                  <Card className="stack">
                    <h3>Dar ou retirar acesso</h3>
                    <p className="small">A pessoa precisa de ter conta (registo na app Cliente). Não pode alterar o seu próprio acesso.</p>
                    <div className="grid-3">
                      <Field label="Telemóvel"><input inputMode="tel" value={admin.phone} onChange={(e) => setAdmin({ ...admin, phone: e.target.value })} /></Field>
                      <Field label="Papel">
                        <select value={admin.role} onChange={(e) => setAdmin({ ...admin, role: e.target.value })}>
                          <option value="admin">Admin</option>
                          <option value="super_admin">Super-admin</option>
                        </select>
                      </Field>
                      <Field label="Acção">
                        <select value={admin.grant ? 'g' : 'r'} onChange={(e) => setAdmin({ ...admin, grant: e.target.value === 'g' })}>
                          <option value="g">Dar acesso</option>
                          <option value="r">Retirar acesso</option>
                        </select>
                      </Field>
                    </div>
                    <Button disabled={admin.phone.length < 9} onClick={() => setDlg('admin')}>Aplicar</Button>
                  </Card>
                ) : (
                  <Notice>Só o super-administrador gere administradores.</Notice>
                )}
              </>
            )}
            {tab === 'auditoria' && (
              <Loaded q={audit}>
                {(rows) => <Table head={['Data', 'Quem', 'Papel', 'Acção', 'Entidade', 'Motivo']} rows={rows.map((r) => [dateTime(r.created_at), r.actor ?? 'Sistema', r.actor_role, r.action, `${r.entity}${r.entity_id ? ` ${String(r.entity_id).slice(0, 8)}` : ''}`, r.reason ?? ''])} />}
              </Loaded>
            )}
          </div>
        )}
      </Loaded>
      {dlg && (
        <Confirm
          title={dlg === 'setting' ? 'Guardar definição' : dlg === 'hours' ? 'Guardar horário' : 'Alterar acesso de administrador'}
          reasonLabel="Motivo (fica na auditoria)"
          onClose={() => setDlg(null)}
          onConfirm={async (reason) => {
            if (dlg === 'setting' && edit) {
              let value: unknown;
              try {
                value = JSON.parse(edit.text);
              } catch {
                throw new Error('O texto não é JSON válido.');
              }
              await api.put(`/admin/settings/${edit.key}`, { value, reason });
              setEdit(null);
            }
            if (dlg === 'hours') {
              await api.put('/admin/hours', { hours, reason });
              setHours(null);
            }
            if (dlg === 'admin') await api.post('/admin/admins', { ...admin, reason });
            await q.reload();
            return true;
          }}
        />
      )}
    </Page>
  );
}
