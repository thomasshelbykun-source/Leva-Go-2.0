import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { CourierWallets, TripList } from './CourierWallets';
import { useSession } from './session';
import { newIdempotencyKey } from './api';
import { Badge, Button, Card, ErrorBox, Field, Loaded, Notice, Page, useAction, useLoad } from './ui';
import { Icon } from './brand';
import { mt, dateTime } from './format';
import './wallet.css';

const types = {
  deposit: 'Depósito',
  withdrawal: 'Levantamento',
  earnings: 'Ganhos transferidos',
  payment: 'Pagamento',
  order: 'Entrega',
  subscription: 'Pacote',
  refund: 'Reembolso',
};
const states = { review: 'Em análise', pending: 'Pendente', succeeded: 'Confirmado', failed: 'Falhado' };
const areas = { cliente: 'Cliente', estafeta: 'Estafeta', admin: 'LevaGo', api: 'PaySuite' };
const channels = { mpesa: 'M-Pesa', emola: 'e-Mola', mkesh: 'mKesh' };
const resources = { payments: 'Pagamentos', payouts: 'Levantamentos', refunds: 'Reembolsos' };
type Resource = keyof typeof resources;
type Movement = {
  id: string;
  reference: string;
  scope: keyof typeof areas;
  kind: keyof typeof types;
  status: keyof typeof states;
  amount_cents: number;
  created_at: string | null;
  provider_id: string | null;
  checkout_url: string | null;
  failure_reason: string | null;
  method: keyof typeof channels | null;
};
type Review = Movement & { holder: string; phone: string; method: keyof typeof channels };
type WalletData = {
  mode?: 'live' | 'sandbox';
  ready: boolean;
  enabled: boolean;
  version?: number;
  earnings: number;
  trip_total?: number;
  link_type?: string;
  queue: Review[];
  entries: Movement[];
  more: boolean;
  history: { resource: Resource; completed_at: string | null; failed_at: string | null; next_page: number }[];
  summary: {
    available: number;
    fee_bps?: number;
    gross_sales?: number;
    processing_fees?: number;
    admin_deposits?: number;
    admin_withdrawals?: number;
    admin_refunds?: number;
    courier_earnings?: number;
    trip_earnings?: number;
    min_fee_bps?: number | null;
    max_fee_bps?: number | null;
    received: number;
    sent: number;
    pending_in: number;
    pending_out: number;
    failed_in: number;
    failed_out: number;
  };
};
type Action = 'enable' | 'disable' | 'deposit' | 'withdrawal' | 'earnings' | 'approve' | 'decline';
type Form = { action: Action; request?: Review; idem: string; version?: number };
type Sync = { resource: Resource; ok: boolean; more: boolean };

export default function Wallet() {
  const { me, app, base } = useSession();
  const [params] = useSearchParams();
  if (app === 'admin' && !me?.roles.includes('super_admin')) return <Navigate to={base} replace />;
  if (app === 'estafeta' && !me?.roles.includes('courier')) return <Navigate to={base + '/candidatura'} replace />;
  if (app === 'admin' && params.get('vista') === 'estafetas') return <CourierWallets />;
  return <WalletPage />;
}

function WalletPage() {
  const { app, api, base } = useSession();
  const admin = app === 'admin';
  const [remote, setRemote] = useState(admin);
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [form, setForm] = useState<Form | null>(null);
  const [message, setMessage] = useState('');
  const syncStarted = useRef(false);
  const change = useAction();
  const query = `/wallet?view=${remote ? 'paysuite' : 'local'}&page=${page}&status=${filter}`;
  const q = useLoad(async () => ({ ...(await api.get<WalletData>(query)), query }), [query]);
  // Não misturar montantes nem referências de dois extractos durante a carga.
  const current = q.data?.query === query ? q.data : null;
  const sync = async () => {
    if (change.busy) return;
    await change.run(async () => {
      let todo = Object.keys(resources) as Resource[];
      for (let page = 0; page < 10 && todo.length; page++) {
        const res = await api.post<Sync[]>('/wallet/sync', { resources: todo });
        todo = res.filter((i) => i.ok && i.more).map((i) => i.resource);
      }
    });
    await q.reload(true);
  };
  useEffect(() => {
    if (remote && current?.ready && !syncStarted.current) {
      syncStarted.current = true;
      void sync();
    }
  }, [remote, current?.ready]);
  const pending = current?.entries.find((m) => m.status === 'pending' && m.kind !== 'refund')?.id;
  // Verifica o regresso do checkout e a aba visível. Nunca inicia uma cobrança por temporizador.
  useEffect(() => {
    if (form) return;
    let busy = false;
    async function refresh() {
      if (document.hidden || busy) return;
      busy = true;
      try {
        if (!remote && pending) await api.post('/wallet/' + pending + '/check').catch(() => undefined);
        await q.reload(true);
      } finally {
        busy = false;
      }
    }
    document.addEventListener('visibilitychange', refresh);
    const timer = setInterval(refresh, !remote && pending ? 15000 : 60000);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      clearInterval(timer);
    };
  }, [pending, api, remote, form, q.reload]);
  const open = (action: Action, request?: Review) => {
    setMessage('');
    change.setError(null);
    setForm({ action, request, version: current?.version, idem: newIdempotencyKey() });
  };
  const finish = (note: string) => {
    setMessage(note);
    setForm(null);
    setPage(1);
    setFilter('all');
    setRemote(false);
    void q.reload(true);
  };
  const switchView = (value: boolean) => {
    setRemote(value);
    setFilter('all');
    setPage(1);
    setMessage('');
    change.setError(null);
    if (value && current?.ready && syncStarted.current) void sync();
  };
  return (
    <Page
      className="wallet"
      wide={admin}
      title={admin ? 'Carteira principal' : 'Minha carteira'}
      back={admin ? undefined : base + '/perfil'}
    >
      <Loaded q={{ ...q, data: current, loading: q.loading || (!current && !q.error) }}>
        {(d) => {
          const s = d.summary;
          const fee = s.min_fee_bps ?? s.fee_bps;
          const earnings = s.trip_earnings ?? s.courier_earnings ?? 0;
          const adjustments = (s.courier_earnings ?? 0) - earnings;
          const partial = d.history.length < 3 || d.history.some((h) => !h.completed_at || h.failed_at || h.next_page > 1);
          const noRead = remote && !d.history.some((h) => h.completed_at || h.next_page > 1);
          return (
            <>
              {admin && (
                <div className="wallet-switch">
                  <button type="button" aria-pressed={!remote} onClick={() => switchView(false)}>
                    LevaGo
                  </button>
                  <button type="button" aria-pressed={remote} onClick={() => switchView(true)}>
                    Extracto PaySuite
                  </button>
                </div>
              )}
              {d.mode === 'sandbox' && <Notice>Sandbox · Simulação sem dinheiro real</Notice>}
              {admin && d.mode === 'live' && <div><Badge tone="ok">LevaGo · Modo Live</Badge></div>}
              <section className="wallet-head">
                <div>
                  <span>
                    <Icon name="wallet" size={20} /> {admin ? 'Limite de levantamento da LevaGo' : 'Saldo disponível'}
                  </span>
                  {admin && s.fee_bps != null && (
                    <>
                      <dl className="wallet-breakdown">
                        <div>
                          <dt>Entradas brutas</dt>
                          <dd>{mt(s.gross_sales)}</dd>
                        </div>
                        <div>
                          <dt>Taxas PaySuite {s.min_fee_bps !== s.max_fee_bps ? '(várias taxas)' : '(' + ((fee ?? 0) / 100).toLocaleString('pt-PT') + '%)'}</dt>
                          <dd>{s.processing_fees ? '−' : ''}{mt(s.processing_fees)}</dd>
                        </div>
                        {!!s.admin_deposits && (
                          <div>
                            <dt>Depósitos da LevaGo</dt>
                            <dd>+{mt(s.admin_deposits)}</dd>
                          </div>
                        )}
                        {!!s.admin_withdrawals && (
                          <div>
                            <dt>Levantamentos e reservas</dt>
                            <dd>−{mt(s.admin_withdrawals)}</dd>
                          </div>
                        )}
                        {!!s.admin_refunds && (
                          <div>
                            <dt>Reembolsos, incluindo pendentes</dt>
                            <dd>−{mt(s.admin_refunds)}</dd>
                          </div>
                        )}
                        <div>
                          <dt>Taxa dos estafetas</dt>
                          <dd>{earnings ? '−' : ''}{mt(earnings)}</dd>
                        </div>
                        {!!adjustments && (
                          <div>
                            <dt>Ajustes dos estafetas</dt>
                            <dd>{mt(-adjustments)}</dd>
                          </div>
                        )}
                      </dl>
                      <small>Disponível para levantamento</small>
                    </>
                  )}
                  <strong>{mt(Math.max(0, s.available))}</strong>
                  <small>
                    {admin
                      ? 'Taxa estimada sobre pagamentos confirmados de encomendas e pacotes. Uma eventual taxa de levantamento pode reduzir o valor a receber.'
                      : 'Os levantamentos pendentes já estão reservados.'}
                  </small>
                </div>
                <div className="wallet-actions">
                  <Button disabled={!d.enabled} onClick={() => open('deposit')}>
                    Depositar
                  </Button>
                  <Button kind="secondary" disabled={!d.enabled || s.available < 100} onClick={() => open('withdrawal')}>
                    Levantar
                  </Button>
                </div>
              </section>
              {admin && (
                <div className="row-between wrap">
                  <Link className="btn btn-secondary" to="?vista=estafetas">Carteiras dos estafetas</Link>
                  <Link className="link" to="/admin/comissao">Ajustar taxas</Link>
                </div>
              )}
              {!d.ready && (
                <Notice tone="warn">A PaySuite está desligada. Os movimentos anteriores continuam disponíveis.</Notice>
              )}
              {d.ready && admin && (
                <div className="row-between wrap">
                  <small>{d.enabled ? 'Depósitos e levantamentos activos' : 'A carteira está em modo de consulta.'}</small>
                  <button type="button" className="link" onClick={() => open(d.enabled ? 'disable' : 'enable')}>
                    {d.enabled ? 'Pausar movimentos' : 'Activar depósitos e levantamentos'}
                  </button>
                </div>
              )}
              {d.ready && !admin && !d.enabled && <Notice>Os depósitos e levantamentos ainda não estão disponíveis.</Notice>}
              {s.available < 0 && (
                <Notice tone="warn">Há {mt(-s.available)} por regularizar antes de voltar a levantar.</Notice>
              )}
              {message && (
                <div role="status">
                  <Notice>{message}</Notice>
                </div>
              )}
              {q.error && <ErrorBox error={q.error} retry={q.reload} />}
              {d.earnings > 0 && (
                <Card className="stack">
                  <h3>Ganhos por liquidar</h3>
                  <strong>{mt(d.earnings)}</strong>
                  <Button kind="secondary" disabled={!d.enabled} onClick={() => open('earnings')}>
                    Transferir para a carteira
                  </Button>
                </Card>
              )}
              {app === 'estafeta' && (
                <>
                  {d.link_type === 'interno' && <Notice>Estafeta interno · as novas viagens não geram comissão.</Notice>}
                  <TripList key={d.earnings} total={d.trip_total ?? 0} />
                </>
              )}
              {admin && d.queue.length > 0 && (
                <Card className="stack">
                  <h3>Levantamentos a autorizar</h3>
                  {d.queue.map((m) => (
                    <div className="wallet-review" key={m.id}>
                      <div>
                        <strong>
                          {m.holder} · {mt(m.amount_cents)}
                        </strong>
                        <small>
                          {areas[m.scope]} · {channels[m.method]} · {m.phone}
                        </small>
                        <small>
                          {dateTime(m.created_at)} · {m.reference}
                        </small>
                      </div>
                      <div className="row-between">
                        <Button kind="secondary" onClick={() => open('decline', m)}>
                          Recusar
                        </Button>
                        <Button disabled={!d.enabled} onClick={() => open('approve', m)}>
                          Autorizar
                        </Button>
                      </div>
                    </div>
                  ))}
                </Card>
              )}
              {remote && (
                <Card className="stack">
                  <div className="row-between wrap">
                    <h3>Movimentos da chave actual</h3>
                    <Button kind="secondary" busy={change.busy} onClick={sync}>
                      Sincronizar
                    </Button>
                  </div>
                  <div className="row-between wrap">
                    <span>Entradas menos saídas confirmadas</span>
                    <strong>{noRead ? 'Sem leitura' : mt(s.received - s.sent)}</strong>
                  </div>
                  <p>
                    {partial ? 'Leitura parcial da PaySuite. ' : ''}Este extracto mostra valores antes das taxas e pode
                    incluir outras aplicações da conta. Consulte o saldo oficial na PaySuite.
                  </p>
                  <div className="wallet-timestamps">
                    {(Object.keys(resources) as Resource[]).map((k) => {
                      const record = d.history.find((h) => h.resource === k);
                      return (
                        <small key={k}>
                          {resources[k]} · {record?.completed_at ? dateTime(record.completed_at) : 'Sem leitura completa'}
                          {record?.failed_at
                            ? ' · Consulta indisponível. Confira as permissões da chave.'
                            : record && record.next_page > 1
                              ? ' · Leitura parcial. Sincronize para continuar.'
                              : ''}
                        </small>
                      );
                    })}
                  </div>
                </Card>
              )}
              {admin && !remote && (
                <small>
                  O extracto mostra as entradas e saídas da plataforma. As carteiras individuais são apresentadas à parte.
                </small>
              )}
              <ErrorBox error={change.error} />
              {!noRead && (
                <div className="wallet-stats">
                  <Metric title="Confirmados" tone="ok" incoming={s.received} outgoing={s.sent} />
                  <Metric title="Pendentes" tone="warn" incoming={s.pending_in} outgoing={s.pending_out} />
                  <Metric title="Falhados" tone="bad" incoming={s.failed_in} outgoing={s.failed_out} />
                </div>
              )}
              <Card className="wallet-log">
                <div className="row-between wrap">
                  <h3>Movimentos</h3>
                  <select
                    value={filter}
                    aria-label="Filtrar movimentos"
                    onChange={(e) => {
                      setFilter(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="all">Todos</option>
                    <option value="succeeded">Confirmados</option>
                    <option value="pending">Pendentes</option>
                    <option value="failed">Falhados</option>
                  </select>
                </div>
                {!d.entries.length && (
                  <p className="muted">
                    {remote && d.history.length < 3 ? 'À espera da leitura da PaySuite.' : 'Sem movimentos neste filtro.'}
                  </p>
                )}
                {d.entries.map((m) => {
                  const out = m.kind === 'withdrawal' || m.kind === 'refund';
                  const tone = m.status === 'succeeded' ? 'ok' : m.status === 'failed' ? 'bad' : 'warn';
                  return (
                    <article key={m.kind + m.id} className="wallet-entry">
                      <span className={'wallet-direction ' + (out ? 'out' : 'in')} aria-label={out ? 'Saída' : 'Entrada'}>
                        <Icon name="arrowRight" size={19} />
                      </span>
                      <div>
                        <strong>{types[m.kind]}</strong>
                        <small>
                          {[admin && areas[m.scope], m.method && channels[m.method], dateTime(m.created_at)]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </div>
                      <div className="wallet-value">
                        <strong>
                          {out ? '−' : '+'}
                          {mt(m.amount_cents)}
                        </strong>
                        <Badge tone={tone}>{states[m.status]}</Badge>
                      </div>
                      <div className="wallet-detail">
                        <small>Ref. {m.reference}</small>
                        {m.failure_reason && <small>{m.failure_reason}</small>}
                        {!remote && m.status === 'pending' && m.kind !== 'refund' && (
                          <div className="row-between wrap">
                            {m.checkout_url && (
                              <a className="link" href={m.checkout_url}>
                                Abrir checkout
                              </a>
                            )}
                            <button
                              type="button"
                              className="link"
                              disabled={change.busy}
                              onClick={async () => {
                                const result = await change.run(() => api.post('/wallet/' + m.id + '/check'));
                                if (result) await q.reload(true);
                              }}
                            >
                              Verificar estado
                            </button>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
                {(page > 1 || d.more) && (
                  <div className="row-between">
                    <Button kind="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>
                      Anterior
                    </Button>
                    <span>{page}</span>
                    <Button kind="secondary" disabled={!d.more} onClick={() => setPage(page + 1)}>
                      Seguinte
                    </Button>
                  </div>
                )}
              </Card>
              {form && (
                <OperationDialog
                  form={form}
                  available={s.available}
                  earnings={d.earnings}
                  close={() => setForm(null)}
                  finish={finish}
                />
              )}
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}

function Metric({ title, tone, incoming, outgoing }: { title: string; tone: string; incoming: number; outgoing: number }) {
  return (
    <Card className={'wallet-stat ' + tone}>
      <h3>{title}</h3>
      <div>
        <small>Entradas</small>
        <strong>{mt(incoming)}</strong>
      </div>
      <div>
        <small>Saídas</small>
        <strong>{mt(outgoing)}</strong>
      </div>
    </Card>
  );
}

function OperationDialog({
  form,
  available,
  earnings,
  close,
  finish,
}: {
  form: Form;
  available: number;
  earnings: number;
  close: () => void;
  finish: (message: string) => void;
}) {
  const { api, me, app } = useSession();
  const { action, request, idem } = form;
  const withdrawal = action === 'withdrawal';
  const setting = action === 'enable' || action === 'disable';
  const own = app !== 'admin';
  const [value, setValue] = useState('');
  const [phone, setPhone] = useState(own ? me!.phone.slice(-9) : '');
  const [holder, setHolder] = useState(own ? me!.name : '');
  const [password, setPassword] = useState('');
  const save = useAction();
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const amount = /^\d{1,7}([.,]\d{1,2})?$/.test(value.trim()) ? Math.round(Number(value.replace(',', '.')) * 100) : 0;
  const valid =
    amount >= 100 &&
    amount <= 100000000 &&
    (!withdrawal || (amount <= available && /^8[2-7]\d{7}$/.test(phone) && !!holder.trim()));
  const title = {
    enable: 'Activar depósitos e levantamentos',
    disable: 'Pausar movimentos',
    deposit: 'Depositar',
    withdrawal: 'Levantar',
    earnings: 'Transferir ganhos',
    approve: 'Autorizar levantamento',
    decline: 'Recusar levantamento',
  }[action];
  async function confirm() {
    if (submitting.current || (!setting && !request && action !== 'earnings' && !valid)) return;
    submitting.current = true;
    const res = await save.run(async () => {
      if (setting) return api.post('/wallet/access', { enabled: action === 'enable', version: form.version, password });
      if (request) return api.post('/wallet/' + request.id + '/review', { decision: action, password });
      if (action === 'earnings') return api.post('/wallet/earnings', { amount_cents: earnings });
      return api.post(
        '/wallet/operations',
        { kind: action, amount_cents: amount, ...(withdrawal ? { phone, holder, password } : {}) },
        idem
      );
    });
    setPassword('');
    submitting.current = false;
    if (!res) return;
    if (setting) return finish(action === 'enable' ? 'Depósitos e levantamentos activados.' : 'Novos movimentos suspensos.');
    if (action === 'earnings') return finish('Ganhos transferidos para a carteira.');
    if (action === 'decline') return finish('Pedido recusado. A reserva foi libertada.');
    if (res.status === 'failed') return finish(res.failure_reason || 'A operação falhou.');
    if (res.status === 'review') return finish('Valor reservado. O levantamento aguarda autorização da administração.');
    finish(
      res.status === 'succeeded'
        ? 'Movimento confirmado.'
        : 'Operação registada. Verifique o estado nos movimentos antes de repetir.'
    );
    if (res.checkout_url) window.location.assign(res.checkout_url);
  }
  return (
    <dialog
      className="wallet-dialog"
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!save.busy) close();
      }}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void confirm();
        }}
      >
        <h2>{title}</h2>
        {setting ? (
          <Notice>
            {action === 'enable'
              ? 'Esta acção permite movimentos reais nas carteiras da LevaGo. Confirme na PaySuite que a chave pertence à conta certa, permite pagamentos e levantamentos e que verificou as taxas. Os pedidos individuais exigem a sua autorização.'
              : 'Bloqueia novos depósitos, transferências de ganhos e levantamentos. Os pedidos já enviados à PaySuite continuam a ser verificados.'}
          </Notice>
        ) : request ? (
          <>
            <strong>
              {mt(request.amount_cents)} · {channels[request.method]}
            </strong>
            <p>
              {request.holder} · {request.phone}
            </p>
            <small>Ref. {request.reference}</small>
            <Notice>
              {action === 'approve'
                ? 'Ao autorizar, a LevaGo envia o pedido à PaySuite.'
                : 'Ao recusar, o dinheiro volta a ficar disponível na carteira pessoal.'}
            </Notice>
          </>
        ) : action === 'earnings' ? (
          <p>
            Transferir os {mt(earnings)} por liquidar para a sua carteira? Estes ganhos deixam de estar disponíveis para
            liquidação manual.
          </p>
        ) : (
          <>
            <Field label="Valor em MT" hint={withdrawal ? 'Disponível · ' + mt(available) : 'De 1 a 1 000 000 MT'}>
              <input
                required
                inputMode="decimal"
                placeholder="0,00"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </Field>
            {withdrawal ? (
              <>
                <Field label="Titular">
                  <input
                    required
                    maxLength={100}
                    readOnly={own}
                    value={holder}
                    onChange={(e) => setHolder(e.target.value)}
                  />
                </Field>
                <Field label="Número da carteira móvel" hint="M-Pesa (84/85), e-Mola (86/87) ou mKesh (82/83)">
                  <input
                    inputMode="tel"
                    required
                    readOnly={own}
                    maxLength={9}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                  />
                </Field>
                <Notice>
                  {own
                    ? 'O valor fica reservado até à decisão do super admin e à resposta da PaySuite.'
                    : 'Ao confirmar, o pedido é enviado à PaySuite. Confira o titular, o número e as taxas na conta comercial.'}
                </Notice>
              </>
            ) : (
              <Notice>O checkout abre na PaySuite. O valor entra na carteira após confirmação.</Notice>
            )}
            {value && !valid && <small role="alert">Verifique o valor, o saldo e os dados indicados.</small>}
          </>
        )}
        {(setting || withdrawal || request) && (
          <Field label="Palavra-passe da LevaGo" hint="Nunca introduza o PIN da carteira móvel.">
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              required
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        )}
        <ErrorBox error={save.error} />
        {save.error && [0, 500, 502, 503, 504].includes(save.error.status) && (
          <Notice tone="warn">Confira os movimentos antes de iniciar outro pedido.</Notice>
        )}
        <Button busy={save.busy} type="submit" disabled={!setting && !request && action !== 'earnings' && !valid}>
          {action === 'deposit'
            ? 'Abrir checkout'
            : withdrawal && valid
              ? (own ? 'Pedir levantamento de ' : 'Enviar ') + mt(amount)
              : title}
        </Button>
        <Button type="button" kind="secondary" disabled={save.busy} onClick={close}>
          Cancelar
        </Button>
      </form>
    </dialog>
  );
}
