import { all, ApiError, conflict, nowIso, one, run, type Env } from './core.js';
import { sha256 } from './crypto.js';
import { paySuiteConfig, PAYSUITE_WEBHOOK } from './paysuite-config.js';
import { paySuiteRequest } from './paysuite.js';
import { auditStmt, notifyStmt } from './services.js';

export type Operation = {
  id: string;
  reference: string;
  owner_id: string;
  scope: 'admin' | 'estafeta' | 'cliente';
  kind: 'deposit' | 'withdrawal' | 'earnings';
  status: 'review' | 'pending' | 'succeeded' | 'failed';
  provider_id: string | null;
  checkout_url: string | null;
  paysuite_version: number;
  amount_cents: number;
  method: string | null;
  phone: string | null;
  holder: string | null;
  lookup_page: number;
  failure_reason: string | null;
};

export const resources = ['payments', 'payouts', 'refunds'] as const;
type Resource = (typeof resources)[number];
type RecordPS = {
  id: string;
  amount: string | number;
  reference: string;
  status: string;
  currency?: string;
  method?: string;
  beneficiary?: { phone?: string; holder?: string };
  checkout_url?: string;
  payment_id?: string;
  created_at?: string;
};
const unavailable = () =>
  new ApiError(
    503,
    'consulta_pendente',
    'Não foi possível confirmar o movimento na PaySuite. Consulte novamente sem repetir a operação.'
  );
const mismatch = () =>
  conflict('movimento_divergente', 'Os dados da PaySuite não coincidem. O movimento continua por confirmar.');
const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(v);
const cents = (amount: unknown) => {
  if ((typeof amount !== 'string' && typeof amount !== 'number') || !/^\d+(\.\d{1,2})?$/.test(String(amount)))
    throw mismatch();
  const value = Math.round(Number(amount) * 100);
  if (!Number.isSafeInteger(value) || value <= 0) throw mismatch();
  return value;
};
function statusOf(raw: string) {
  if (raw === 'completed') return 'succeeded';
  if (['failed', 'cancelled', 'expired', 'rejected', 'reversed'].includes(raw)) return 'failed';
  return 'pending';
}
function checkout(url?: string) {
  if (typeof url !== 'string' || !URL.canParse(url)) return null;
  const u = new URL(url);
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && /(^|\.)paysuite\.tech$/.test(u.hostname)
    ? u.href
    : null;
}
function validate(op: Operation, data: RecordPS, id?: string) {
  if (
    !data ||
    !validId(data.id) ||
    (id && data.id !== id) ||
    (op.provider_id && op.provider_id !== data.id) ||
    data.reference !== op.reference ||
    cents(data.amount) !== op.amount_cents ||
    (data.currency !== undefined && data.currency !== 'MZN')
  )
    throw mismatch();
}

export const walletSource = (token: string) => sha256('LevaGo/PaySuite/statement/v1/' + token);

async function list(env: Env, token: string, resource: Resource, page: number) {
  const res = await paySuiteRequest(env, token, '?page=' + page + '&limit=100', undefined, resource);
  const payload = res.ok
    ? ((await res.json().catch(() => null)) as {
        status?: string;
        data?: RecordPS[];
        meta?: { current_page?: number; last_page?: number };
      } | null)
    : null;
  const last = payload?.meta?.last_page;
  if (
    !payload ||
    payload.status !== 'success' ||
    !Array.isArray(payload.data) ||
    (last !== undefined && (!Number.isSafeInteger(last) || last < 0)) ||
    (payload.meta?.current_page !== undefined && payload.meta.current_page !== page)
  )
    throw unavailable();
  return { records: payload.data, more: last === undefined ? payload.data.length >= 100 : page < last };
}

function statementRows(env: Env, source: string, resource: Resource, records: RecordPS[]) {
  const rows = records.map((item) => {
    if (
      !validId(item.id) ||
      typeof item.reference !== 'string' ||
      !item.reference ||
      typeof item.status !== 'string' ||
      (item.currency !== undefined && item.currency !== 'MZN') ||
      (resource === 'refunds' && !validId(item.payment_id))
    )
      throw mismatch();
    return {
      provider_id: item.id,
      reference: item.reference.slice(0, 100),
      amount_cents: cents(item.amount),
      status: statusOf(item.status),
      payment_id: item.payment_id ?? null,
      created_at:
        item.created_at && Number.isFinite(Date.parse(item.created_at)) ? new Date(item.created_at).toISOString() : null,
    };
  });
  return env.DB.prepare(
    `INSERT INTO wallet_remote(source,resource,provider_id,reference,amount_cents,status,payment_id,created_at)
          SELECT ?,?,provider_id,reference,amount_cents,status,payment_id,created_at FROM jsonb_to_recordset(?::jsonb)
            AS t(provider_id text,reference text,amount_cents bigint,status text,payment_id text,created_at text)
          ON CONFLICT(source,resource,provider_id) DO UPDATE SET status=excluded.status,seen_at=now_iso()
          WHERE wallet_remote.reference=excluded.reference AND wallet_remote.amount_cents=excluded.amount_cents
            AND wallet_remote.payment_id IS NOT DISTINCT FROM excluded.payment_id
            AND (wallet_remote.status<>'succeeded' OR excluded.status<>'pending')`
  ).bind(source, resource, JSON.stringify(rows));
}

// Um webhook é apenas um aviso. Só a consulta autenticada altera o extracto.
export async function checkRefund(env: Env, id: unknown, payment: unknown) {
  if (!validId(id) || !validId(payment)) throw mismatch();
  const { token } = await paySuiteConfig(env);
  if (!token) throw unavailable();
  const response = await paySuiteRequest(env, token, '/' + id, undefined, 'refunds');
  const payload = response.ok
    ? ((await response.json().catch(() => null)) as { status: string; data: RecordPS } | null)
    : null;
  if (payload?.status !== 'success') throw unavailable();
  if (payload.data?.id !== id || payload.data.payment_id !== payment) throw mismatch();
  await statementRows(env, await walletSource(token), 'refunds', [payload.data]).run();
}

// Uma página de cada recurso por ciclo. Mantém a última leitura quando uma permissão falta.
export async function syncStatement(env: Env, token: string, requested: readonly Resource[] = resources) {
  const source = await walletSource(token);
  return Promise.all(
    requested.map(async (resource) => {
      try {
        const cursor = await one<{ next_page: number }>(
          env.DB,
          'SELECT next_page FROM wallet_sync WHERE source=? AND resource=?',
          source,
          resource
        );
        const page = cursor?.next_page ?? 1;
        const { records, more } = await list(env, token, resource, page);
        await env.DB.batch([
          statementRows(env, source, resource, records),
          env.DB.prepare(
            `INSERT INTO wallet_sync(source,resource,next_page,completed_at) VALUES(?,?,?,?)
          ON CONFLICT(source,resource) DO UPDATE SET next_page=excluded.next_page,failed_at=NULL,
            completed_at=coalesce(excluded.completed_at,wallet_sync.completed_at)`
          ).bind(source, resource, more ? page + 1 : 1, more ? null : nowIso()),
        ]);
        return { resource, more, ok: true };
      } catch {
        await run(
          env.DB,
          `INSERT INTO wallet_sync(source,resource,next_page,failed_at) VALUES (?,?,1,now_iso())
        ON CONFLICT(source,resource) DO UPDATE SET failed_at=excluded.failed_at`,
          source,
          resource
        );
        return { resource, ok: false, more: false };
      }
    })
  );
}

async function settle(env: Env, op: Operation, status: 'succeeded' | 'failed', id: string | null, reason: string | null) {
  const label = op.kind === 'deposit' ? 'Depósito' : 'Levantamento';
  const changed = await env.DB.guarded(
    env.DB.prepare(
      `UPDATE wallet_operations SET status=?,failure_reason=?,provider_id=?,checkout_url=NULL,updated_at=now_iso()
      WHERE id=? AND status='pending' AND (provider_id IS NULL OR provider_id=?)`
    ).bind(status, reason, id, op.id, id),
    [
      auditStmt(env.DB, { id: null, role: 'system' }, 'wallet.' + status, 'wallet', op.id, reason, null, {
        provider_id: id,
        amount_cents: op.amount_cents,
      }),
      notifyStmt(
        env.DB,
        op.owner_id,
        'wallet:' + op.id + ':' + status,
        'pagamento',
        label + (status === 'succeeded' ? ' confirmado' : ' sem sucesso'),
        (op.amount_cents / 100).toFixed(2) + ' MT · ' + op.reference
      ),
    ]
  );
  return { status, changed };
}

export async function checkOperation(env: Env, op: Operation, hint?: string) {
  if (op.status !== 'pending') return { status: op.status };
  const { token } = await paySuiteConfig(env, op.paysuite_version);
  const resource = op.kind === 'deposit' ? 'payments' : 'payouts';
  let id = op.provider_id || hint;
  if (!id) {
    const { records, more } = await list(env, token, resource, op.lookup_page);
    const found = records.find((item) => item?.reference === op.reference);
    if (!found) {
      await run(
        env.DB,
        `UPDATE wallet_operations SET lookup_page=?,updated_at=now_iso()
        WHERE id=? AND status='pending' AND provider_id IS NULL AND lookup_page=?`,
        more ? op.lookup_page + 1 : 1,
        op.id,
        op.lookup_page
      );
      return { status: 'pending' };
    }
    id = found.id;
  }
  if (!validId(id) || (hint && hint !== id)) throw mismatch();
  const res = await paySuiteRequest(env, token, '/' + id, undefined, resource);
  const payload = res.ok ? ((await res.json().catch(() => null)) as { status: string; data: RecordPS } | null) : null;
  if (payload?.status !== 'success') throw unavailable();
  const item = payload.data;
  validate(op, item, id);
  if (
    op.kind === 'withdrawal' &&
    (item.method !== op.method || item.beneficiary?.phone !== op.phone || item.beneficiary?.holder !== op.holder)
  )
    throw mismatch();
  // Actualiza também o extracto do super admin, sem esperar pelo próximo ciclo de leitura.
  await statementRows(env, await walletSource(token), resource, [item]).run();
  const status = statusOf(item.status);
  if (status !== 'pending')
    return settle(env, op, status, id, status === 'failed' ? 'Operação recusada ou expirada na PaySuite.' : null);
  await run(
    env.DB,
    `UPDATE wallet_operations SET provider_id=?,checkout_url=coalesce(?,checkout_url),updated_at=now_iso()
    WHERE id=? AND status='pending' AND (provider_id IS NULL OR provider_id=?)`,
    id,
    op.kind === 'deposit' ? checkout(item.checkout_url) : null,
    op.id,
    id
  );
  return { status };
}

// Só a criação local ou a aprovação pode chamar POST. Uma resposta perdida nunca autoriza outro envio.
export async function dispatch(env: Env, op: Operation, token: string) {
  const deposit = op.kind === 'deposit';
  try {
    const response = await paySuiteRequest(
      env,
      token,
      '',
      {
        reference: op.reference,
        webhook_url: PAYSUITE_WEBHOOK,
        ...(deposit
          ? {
              amount: (op.amount_cents / 100).toFixed(2),
              description: 'Depósito LevaGo',
              return_url: 'https://levago.pages.dev/' + op.scope + '/carteira',
            }
          : {
              amount: op.amount_cents / 100,
              currency: 'MZN',
              description: 'Levantamento LevaGo',
              method: op.method,
              beneficiary: { phone: op.phone, holder: op.holder },
            }),
      },
      deposit ? 'payments' : 'payouts'
    );
    if ([401, 403, 422].includes(response.status)) {
      const reason =
        response.status === 422
          ? 'A PaySuite recusou a operação. Verifique os dados e o saldo com taxas.'
          : 'A chave da PaySuite não permite esta operação.';
      await settle(env, op, 'failed', null, reason);
      return;
    }
    if (!response.ok) return;
    const payload = (await response.json()) as { status: string; data: RecordPS };
    if (payload.status !== 'success') return;
    validate(op, payload.data);
    await run(
      env.DB,
      `UPDATE wallet_operations SET provider_id=?,checkout_url=?,updated_at=now_iso()
      WHERE id=? AND status='pending' AND (provider_id IS NULL OR provider_id=?)`,
      payload.data.id,
      deposit ? checkout(payload.data.checkout_url) : null,
      op.id,
      payload.data.id
    );
  } catch {
    // A referência mantém-se reservada até uma consulta independente confirmar o resultado.
    console.warn('Movimento PaySuite por verificar', op.id);
  }
}

export async function refreshWallet(env: Env) {
  const pending = await all<Operation>(
    env.DB,
    `UPDATE wallet_operations SET updated_at=now_iso() WHERE id IN (
    SELECT id FROM wallet_operations WHERE status='pending' AND updated_at<? ORDER BY updated_at LIMIT 4
      FOR UPDATE SKIP LOCKED) RETURNING *`,
    new Date(Date.now() - 60000).toISOString()
  );
  await Promise.allSettled(pending.map((op) => checkOperation(env, op)));
  const cfg = await paySuiteConfig(env);
  if (cfg.ready && env.ENVIRONMENT === 'production') await syncStatement(env, cfg.token);
}
