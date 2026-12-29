import { Hono } from 'hono';
import {
  all,
  bad,
  conflict,
  forbidden,
  need,
  normalizePhone,
  notFound,
  one,
  uuid,
  v,
  type AuthUser,
  type Ctx,
  type Env,
  type Vars,
} from '../lib/core.js';
import { verifyPassword } from '../lib/crypto.js';
import { actorRole, auditStmt, notifyStmt, rateLimit, requireRole } from '../lib/services.js';
import { paySuiteConfig } from '../lib/paysuite-config.js';
import { checkOperation, dispatch, resources, syncStatement, walletSource, type Operation } from '../lib/wallet.js';
import { reconcileCheckout } from './payments.js';

const r = new Hono<{ Bindings: Env; Variables: Vars }>();
function owner(c: Ctx) {
  const u = requireRole(c, 'customer', 'courier', 'super_admin');
  if (u.app === 'admin' && !u.roles.includes('super_admin')) throw forbidden();
  if (u.app === 'estafeta' && !u.roles.includes('courier')) throw forbidden('Conclua primeiro a candidatura de estafeta.');
  if (u.app === 'cliente' && !u.roles.includes('customer')) throw forbidden();
  return u;
}
function principal(c: Ctx) {
  const u = owner(c);
  if (u.app !== 'admin') throw forbidden();
  return u;
}
const actor = (u: AuthUser) => ({ id: u.id, role: actorRole(u) });
const byId = (env: Env, id: string) => one<Operation>(env.DB, 'SELECT * FROM wallet_operations WHERE id=?', id);
const result = (row: Operation) => ({
  id: row.id,
  reference: row.reference,
  status: row.status,
  checkout_url: row.checkout_url,
  failure_reason: row.failure_reason,
});
async function authenticate(c: Ctx, u: AuthUser, password: unknown) {
  await rateLimit(c.env.DB, 'wallet-pass:' + u.id, 8, 10);
  const record = await one<{ password_hash: string }>(
    c.env.DB,
    `SELECT password_hash FROM users WHERE id=? AND status='active'
    AND (locked_until IS NULL OR locked_until<now_iso())`,
    u.id
  );
  if (
    typeof password !== 'string' ||
    !password ||
    password.length > 128 ||
    !record ||
    !(await verifyPassword(password, record.password_hash))
  )
    throw forbidden('Confirme a palavra-passe da sua conta LevaGo.');
}

async function canMove(env: Env, cfg: Awaited<ReturnType<typeof paySuiteConfig>>) {
  return (
    cfg.ready &&
    !!(await one(
      env.DB,
      'SELECT 1 FROM wallet_access WHERE version=? AND source=? AND enabled',
      cfg.row.version,
      await walletSource(cfg.token)
    ))
  );
}
async function requireEnabled(env: Env) {
  const cfg = await paySuiteConfig(env);
  if (!(await canMove(env, cfg))) throw conflict('desligado', 'Os movimentos da carteira estão desactivados.');
  return cfg;
}

const totals = `COALESCE(SUM(amount_cents) FILTER (WHERE status='succeeded' AND incoming),0) AS received,
  COALESCE(SUM(amount_cents) FILTER (WHERE status='succeeded' AND NOT incoming),0) AS sent,
  COALESCE(SUM(amount_cents) FILTER (WHERE status='pending' AND incoming),0) AS pending_in,
  COALESCE(SUM(amount_cents) FILTER (WHERE status IN ('pending','review') AND NOT incoming),0) AS pending_out,
  COALESCE(SUM(amount_cents) FILTER (WHERE status='failed' AND incoming),0) AS failed_in,
  COALESCE(SUM(amount_cents) FILTER (WHERE status='failed' AND NOT incoming),0) AS failed_out`;

// A conta principal consulta as parcelas de trabalho. Os depósitos pessoais são privados.
r.get('/couriers', async (c) => {
  principal(c);
  const rows = await all(c.env.DB, `SELECT p.user_id, u.name, p.link_type,
    count(l.id) FILTER (WHERE l.kind='entrega') AS deliveries,
    coalesce(sum(l.amount_cents) FILTER (WHERE l.kind='entrega'),0) AS trips,
    coalesce(sum(l.amount_cents) FILTER (WHERE l.kind<>'entrega'),0) AS adjustments,
    coalesce(sum(l.amount_cents) FILTER (WHERE l.payout_id IS NULL AND l.wallet_id IS NULL),0) AS pending,
    coalesce(sum(l.amount_cents) FILTER (WHERE l.wallet_id IS NOT NULL),0) AS credited,
    coalesce(sum(l.amount_cents) FILTER (WHERE l.payout_id IS NOT NULL),0) AS settled
    FROM courier_profiles p JOIN users u ON u.id=p.user_id LEFT JOIN earnings_ledger l ON l.courier_id=p.user_id
    WHERE p.status<>'pending' OR l.id IS NOT NULL
    GROUP BY p.user_id,u.name,p.link_type ORDER BY u.name,p.user_id`);
  return c.json(rows);
});

r.get('/trips', async (c) => {
  const u = owner(c);
  const requested = c.req.query('courier_id');
  if (u.app !== 'admin' && (u.app !== 'estafeta' || requested !== undefined)) throw forbidden();
  const id = u.app === 'admin' ? requested : u.id;
  const page = Number(c.req.query('page') ?? 1);
  if (!id || !Number.isSafeInteger(page) || page < 1 || page > 100000) throw bad('filtro','Escolha o estafeta e a página.');
  const entries = await all(c.env.DB, `SELECT l.id, o.code, l.created_at, l.amount_cents, o.courier_link_type,
      CASE WHEN l.payout_id IS NOT NULL THEN 'settled' WHEN l.wallet_id IS NOT NULL THEN 'credited' ELSE 'pending' END AS state
    FROM earnings_ledger l JOIN orders o ON o.id=l.order_id
    WHERE l.courier_id=? AND l.kind='entrega' ORDER BY l.created_at DESC,l.id LIMIT 11 OFFSET ?`, id, (page-1)*10);
  return c.json({entries:entries.slice(0,10),more:entries.length>10});
});

r.get('/', async (c) => {
  const u = owner(c);
  const db = c.env.DB;
  const admin = u.app === 'admin';
  const remote = admin && c.req.query('view') === 'paysuite';
  const page = Number(c.req.query('page') ?? 1);
  const status = c.req.query('status') ?? 'all';
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 100000 ||
    !['all', 'pending', 'succeeded', 'failed', 'review'].includes(status)
  )
    throw bad('filtro', 'Filtro inválido.');
  const cfg = await paySuiteConfig(c.env);
  const source = admin && cfg.token ? await walletSource(cfg.token) : '';
  const feed = remote
    ? `SELECT provider_id AS id,reference,'api' AS scope,
      CASE resource WHEN 'payments' THEN 'payment' WHEN 'payouts' THEN 'withdrawal' ELSE 'refund' END AS kind,
      amount_cents,status,created_at,provider_id,NULL::text AS method,NULL::text AS failure_reason,NULL::text AS checkout_url
      FROM wallet_remote WHERE source=?`
    : `SELECT id,reference,scope,kind,amount_cents,status,created_at,provider_id,method,failure_reason,
      CASE WHEN owner_id=? AND scope=? THEN checkout_url END AS checkout_url
      FROM wallet_feed WHERE ${admin ? "scope='admin'" : 'owner_id=? AND scope=?'}`;
  const args = remote ? [source] : admin ? [u.id, u.app] : [u.id, u.app, u.id, u.app];
  // O extracto seleccionado pode incluir outras carteiras ou aplicações. O limite
  // e a decomposição do saldo LevaGo são sempre locais, na mesma leitura SQL.
  const balance = admin
    ? 'wallet_admin_summary'
    : '(SELECT wallet_available(?,?) AS available)';
  const [summary, entries, history, queue, earnings, enabled] = await Promise.all([
    one(
      db,
      `SELECT b.*, statement_totals.* FROM ${balance} b CROSS JOIN (
        SELECT ${totals} FROM
          (SELECT *,kind NOT IN ('withdrawal','refund') AS incoming FROM (${feed}) f) s
      ) statement_totals`,
      ...(admin ? [] : [u.app, u.id]),
      ...args
    ),
    all(
      db,
      `SELECT * FROM (${feed}) f WHERE ${status === 'all' ? 'TRUE' : status === 'pending' ? "status IN ('pending','review')" : 'status=?'}
        ORDER BY created_at DESC NULLS LAST,kind,id LIMIT 21 OFFSET ?`,
      ...args,
      ...(['all', 'pending'].includes(status) ? [] : [status]),
      (page - 1) * 20
    ),
    admin ? all(db, 'SELECT resource,next_page,completed_at,failed_at FROM wallet_sync WHERE source=?', source) : [],
    admin
      ? all(
          db,
          `SELECT id,scope,reference,amount_cents,holder,phone,method,created_at FROM wallet_operations
      WHERE status='review' ORDER BY created_at LIMIT 25`
        )
      : [],
    u.app === 'estafeta'
      ? one<{ amount: number; trips: number; link_type: string }>(
          db,
          `SELECT p.link_type, coalesce(sum(l.amount_cents) FILTER (WHERE l.kind='entrega'),0) AS trips,
             coalesce(sum(l.amount_cents) FILTER (WHERE l.payout_id IS NULL AND l.wallet_id IS NULL),0) AS amount
           FROM courier_profiles p LEFT JOIN earnings_ledger l ON l.courier_id=p.user_id WHERE p.user_id=? GROUP BY p.user_id`,
          u.id
        )
      : null,
    canMove(c.env, cfg),
  ]);
  return c.json({
    mode: cfg.row.sandbox_db ? 'sandbox' : 'live',
    ready: cfg.ready,
    enabled,
    version: admin ? cfg.row.version : undefined,
    summary,
    entries: entries.slice(0, 20),
    more: entries.length > 20,
    history,
    queue,
    earnings: earnings?.amount ?? 0,
    trip_total: earnings?.trips,
    link_type: earnings?.link_type,
  });
});

r.post('/access', async (c) => {
  const u = principal(c);
  const body = await c.req.json();
  const { enabled, version } = need<{ enabled: boolean; version: number }>(body, {
    enabled: v.bool(),
    version: v.int(1, 2147483647),
  });
  await authenticate(c, u, body.password);
  const cfg = await paySuiteConfig(c.env);
  if (cfg.row.version !== version || !cfg.ready) throw conflict('conta', 'Confirme a configuração actual da PaySuite.');
  const source = await walletSource(cfg.token);
  const changed = await c.env.DB.guarded(
    c.env.DB.prepare(
      `INSERT INTO wallet_access(version,source,enabled,updated_by)
    VALUES(?,?,?::boolean,?) ON CONFLICT(version) DO UPDATE SET enabled=excluded.enabled,source=excluded.source,
    updated_by=excluded.updated_by,updated_at=now_iso()
    WHERE wallet_access.enabled<>excluded.enabled OR wallet_access.source<>excluded.source`
    ).bind(version, source, String(enabled), u.id),
    [auditStmt(c.env.DB, actor(u), enabled ? 'wallet.enable' : 'wallet.disable', 'wallet', String(version))]
  );
  if (!changed) throw conflict('decidido', 'A definição já foi alterada. Actualize a carteira.');
  return c.json({ enabled });
});

r.post('/sync', async (c) => {
  const u = principal(c);
  await rateLimit(c.env.DB, 'wallet-sync:' + u.id, 30, 1);
  const cfg = await paySuiteConfig(c.env);
  if (!cfg.token) throw conflict('desligado', 'Configure o token da PaySuite.');
  const request = await c.req.json().catch(() => ({}));
  const items = request?.resources;
  if (items !== undefined && (!Array.isArray(items) || !items.length || items.some((item) => !resources.includes(item))))
    throw bad('recursos', 'Escolha os movimentos a sincronizar.');
  return c.json(
    await syncStatement(
      c.env,
      cfg.token,
      resources.filter((r) => !items || items.includes(r))
    )
  );
});

// Transferência interna, sem criar dinheiro. Uma linha do livro só pode ser liquidada uma vez.
r.post('/earnings', async (c) => {
  const u = owner(c);
  if (u.app !== 'estafeta') throw forbidden();
  const db = c.env.DB;
  await requireEnabled(c.env);
  const id = uuid();
  const { amount_cents } = need<{ amount_cents: number }>(await c.req.json(), {
    amount_cents: v.int(1, Number.MAX_SAFE_INTEGER),
  });
  await db.batch([
    db
      .prepare(`SELECT wallet_claim_earnings(?,?,?,?)`)
      .bind(u.id, id, 'LGE' + id.replaceAll('-', '').slice(0, 26), amount_cents),
    auditStmt(db, actor(u), 'wallet.earnings', 'wallet', id),
  ]);
  return c.json({ id }, 201);
});

r.post('/operations', async (c) => {
  const u = owner(c);
  const db = c.env.DB;
  const body = await c.req.json();
  const b = need<{ kind: 'deposit' | 'withdrawal'; amount_cents: number }>(body, {
    kind: v.oneOf('deposit', 'withdrawal'),
    amount_cents: v.int(100, 100000000),
  });
  const idem = c.req.header('Idempotency-Key');
  if (!idem || !/^[a-z0-9-]{12,80}$/i.test(idem)) throw bad('idempotencia', 'Falta a referência da operação.');
  const withdraw = b.kind === 'withdrawal';
  const admin = u.app === 'admin';
  if (withdraw) await authenticate(c, u, body.password);
  if (
    withdraw &&
    admin &&
    (typeof body.phone !== 'string' || !/^8[2-7]\d{7}$/.test(body.phone) || typeof body.holder !== 'string')
  )
    throw bad('destino', 'Indique o titular e os nove dígitos do número de destino.');
  const phone = withdraw ? normalizePhone(admin ? body.phone : u.phone)?.slice(4) : null;
  const holder = withdraw ? (admin ? body.holder.trim() : u.name) : null;
  if (withdraw && (!phone || !holder || holder.length > 100))
    throw bad('destino', 'Confirme o titular e o número de Moçambique.');
  const method = phone ? (/^8[45]/.test(phone) ? 'mpesa' : /^8[67]/.test(phone) ? 'emola' : 'mkesh') : null;
  const previous = async () => {
    const row = await one<Operation>(
      db,
      'SELECT * FROM wallet_operations WHERE scope=? AND owner_id=? AND idem=?',
      u.app,
      u.id,
      idem
    );
    if (!row || row.amount_cents !== b.amount_cents || row.kind !== b.kind || row.phone !== phone || row.holder !== holder)
      throw conflict('referencia', 'A referência não corresponde aos dados desta operação.');
    return c.json(result(row));
  };
  if (await one(db, 'SELECT 1 FROM wallet_operations WHERE scope=? AND owner_id=? AND idem=?', u.app, u.id, idem))
    return previous();
  await rateLimit(db, 'wallet-new:' + u.id, 12, 5);
  const cfg = await requireEnabled(c.env);
  const id = uuid();
  const ref = (withdraw ? 'LGW' : 'LGD') + id.replaceAll('-', '').slice(0, 27);
  const review = withdraw && !admin;
  const added = await db.guarded(
    db
      .prepare(
        `INSERT INTO wallet_operations
    (id,reference,scope,owner_id,kind,amount_cents,idem,paysuite_version,phone,holder,method,status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`
      )
      .bind(
        id,
        ref,
        u.app,
        u.id,
        b.kind,
        b.amount_cents,
        idem,
        cfg.row.version,
        phone,
        holder,
        method,
        review ? 'review' : 'pending'
      ),
    [auditStmt(db, actor(u), 'wallet.' + b.kind, 'wallet', id, null, null, { amount_cents: b.amount_cents, reference: ref })]
  );
  if (!added) return previous();
  if (!review) await dispatch(c.env, (await byId(c.env, id))!, cfg.token);
  return c.json(result((await byId(c.env, id))!), 201);
});

r.post('/:id/review', async (c) => {
  const u = principal(c);
  const db = c.env.DB;
  const body = await c.req.json();
  const { decision } = need<{ decision: 'approve' | 'decline' }>(body, { decision: v.oneOf('approve', 'decline') });
  await authenticate(c, u, body.password);
  const op = await byId(c.env, c.req.param('id'));
  if (!op || op.status !== 'review' || op.kind !== 'withdrawal' || op.scope === 'admin')
    throw conflict('decidido', 'Pedido já tratado ou inexistente.');
  const approve = decision === 'approve';
  const cfg = approve ? await requireEnabled(c.env) : await paySuiteConfig(c.env);
  if (approve && (!cfg.ready || cfg.token !== (await paySuiteConfig(c.env, op.paysuite_version)).token))
    throw conflict('conta', 'A conta PaySuite do pedido mudou ou está desligada. Confira antes de prosseguir.');
  const changed = await db.guarded(
    db
      .prepare(
        `UPDATE wallet_operations SET status=?,reviewed_by=?,updated_at=now_iso(),failure_reason=?
    WHERE id=? AND status='review' AND (?=0 OR (wallet_available(scope,owner_id)>=0
      AND EXISTS (SELECT 1 FROM users u WHERE u.id=wallet_operations.owner_id AND u.status='active' AND right(u.phone,9)=wallet_operations.phone)))`
      )
      .bind(
        approve ? 'pending' : 'failed',
        u.id,
        approve ? null : 'Pedido recusado pela administração.',
        op.id,
        approve ? 1 : 0
      ),
    [
      auditStmt(db, actor(u), 'wallet.' + decision, 'wallet', op.id),
      notifyStmt(
        db,
        op.owner_id,
        'wallet:' + op.id + ':review',
        'pagamento',
        approve ? 'Levantamento autorizado' : 'Levantamento recusado',
        op.reference
      ),
    ]
  );
  if (!changed) throw conflict('decidido', 'Confira o saldo e o estado do pedido.');
  if (approve) await dispatch(c.env, { ...op, status: 'pending' }, cfg.token);
  return c.json(result((await byId(c.env, op.id))!));
});

r.post('/:id/check', async (c) => {
  const u = owner(c);
  const id = c.req.param('id');
  const op = await byId(c.env, id);
  if (op && (u.app === 'admin' || (op.owner_id === u.id && op.scope === u.app))) {
    await rateLimit(c.env.DB, 'wallet-check:' + id, 6, 1);
    await checkOperation(c.env, op);
    const updated = (await byId(c.env, id))!;
    return c.json({ status: updated.status });
  }
  if (!op && u.app === 'admin') {
    const pi = await one<{ id: string; provider_ref: string | null }>(
      c.env.DB,
      "SELECT id,provider_ref FROM payment_intents WHERE provider='paysuite' AND id=? AND status='pending'",
      id
    );
    if (pi) {
      await rateLimit(c.env.DB, 'paysuite-check:' + id, 4, 1);
      return c.json(await reconcileCheckout(c.env, pi));
    }
  }
  throw notFound();
});
export default r;
