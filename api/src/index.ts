import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { all, ApiError, getSetting, nowIso, one, parseJson, run, type Env, type Vars } from './lib/core.js';
import { getDb, isNeonUrl, openDb, openHttpDb } from './lib/db.js';
import { fitsBusinessHours, type OrderStatus } from './lib/domain.js';
import { envFlags, publishedRates, loadHours, loadSession, notifyStmt, transition, type OrderRow } from './lib/services.js';
import alerts from './routes/alerts.js';
import { deliverAlerts } from './lib/order-alerts.js';
import wallet from './routes/wallet.js';
import { refreshWallet } from './lib/wallet.js';
import admin from './routes/admin.js';
import security from './routes/security.js';
import auth from './routes/auth.js';
import courier from './routes/courier.js';
import customer from './routes/customer.js';
import payments, { refreshPendingPaySuite } from './routes/payments.js';
import { paysuiteReady } from './lib/paysuite-config.js';
import { manualMethods, PAY_DEFAULTS } from './lib/adapters.js';

const app = new Hono<{ Bindings: Env; Variables: Vars }>();

type Vars0 = Record<string, string | undefined>;

/** Verdadeiro quando a API corre num Cloudflare Worker. */
const onWorkers = () => typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';

/**
 * Configuração. Na Cloudflare vem das variáveis e segredos do Worker (`bindings`) e cada pedido
 * abre a sua própria ligação à base de dados. No servidor local vem de process.env (ficheiro .env.local).
 */
export function loadEnv(bindings?: Vars0): Env {
  const e: Vars0 = bindings ?? process.env;
  return {
    // Na Cloudflare com Neon: consultas por HTTP (sem abrir ligação a cada pedido).
    DB: bindings ? (isNeonUrl(e.DATABASE_URL) ? openHttpDb(e.DATABASE_URL!) : openDb(e.DATABASE_URL, 3)) : getDb(),
    // Na Cloudflare, sem a variável ENVIRONMENT, conta como produção. Assim um site carregado à mão
    // (sem as variáveis do wrangler.toml) nunca liga o pagamento de teste nem mostra códigos de verificação.
    ENVIRONMENT: e.ENVIRONMENT ?? (bindings ? 'production' : 'staging'),
    CORS_ORIGINS: e.CORS_ORIGINS ?? (bindings ? 'https://levago.pages.dev' : 'http://localhost:5173'),
    CRON_SECRET: e.CRON_SECRET,
    FCM_SERVICE_ACCOUNT: e.FCM_SERVICE_ACCOUNT,
    // Serviços públicos de teste; troque por servidores próprios em produção.
    ROUTING_OSRM_URL: e.ROUTING_OSRM_URL ?? 'https://router.project-osrm.org',
    GEOCODER_URL: e.GEOCODER_URL ?? 'https://nominatim.openstreetmap.org',
    PAYSUITE_DB_PASSWORD: e.DATABASE_URL ? decodeURIComponent(new URL(e.DATABASE_URL).password) : undefined,
    PAYSUITE_VAULT_KEY: e.PAYSUITE_VAULT_KEY,
    PAYSUITE_API_TOKEN: e.PAYSUITE_API_TOKEN,
    PAYSUITE_WEBHOOK_SECRET: e.PAYSUITE_WEBHOOK_SECRET,
    PAYMENTS_WEBHOOK_SECRET: e.PAYMENTS_WEBHOOK_SECRET,
    SMS_PROVIDER_URL: e.SMS_PROVIDER_URL,
    SMS_PROVIDER_KEY: e.SMS_PROVIDER_KEY,
    RESEND_API_KEY: e.RESEND_API_KEY,
    EMAIL_FROM: e.EMAIL_FROM,
  };
}

let lastHousekeeping = 0;
let lastAlerts = 0;

// Iniciar logo depois de um pedido, pagamento ou mudança de disponibilidade.
// Leituras ocasionais retomam envios temporariamente falhados e encomendas agendadas.
function afterRequest(env: Env, method: string, path: string) {
  const change = method !== 'GET' && /\/(orders|payments|online|availability|alerts\/register)(\/|$)/.test(path);
  if (!change && Date.now() - lastAlerts < 30_000) return Promise.resolve();
  lastAlerts = Date.now();
  return deliverAlerts(env).catch(() => console.warn('Avisos de encomendas pendentes.'));
}

app.use('*', async (c, next) => {
  if (onWorkers()) {
    // Na Cloudflare a limpeza periódica corre pelo agendador do Worker (ver src/worker.ts).
    c.env = loadEnv(c.env as unknown as Vars0);
    try {
      await next();
    } finally {
      c.executionCtx.waitUntil(afterRequest(c.env, c.req.method, c.req.path).finally(() => c.env.DB.close()));
    }
    return;
  }
  c.env = loadEnv();
  await next();
  void afterRequest(c.env, c.req.method, c.req.path);
  // Servidor local: limpeza no máximo uma vez a cada 15 minutos, depois da resposta.
  if (Date.now() - lastHousekeeping > 15 * 60_000) {
    lastHousekeeping = Date.now();
    void housekeeping(c.env).catch((err) => console.error('housekeeping', err));
  }
});

app.use('*', async (c, next) => {
  const origins = c.env.CORS_ORIGINS.split(',').map((s) => s.trim());
  return cors({
    origin: (o) => (origins.includes(o) || /^https:\/\/([a-z0-9-]+\.)?levago(-[a-z0-9-]+)?\.pages\.dev$/.test(o) || o === 'capacitor://localhost' || o === 'https://localhost' ? o : origins[0]!),
    allowHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    maxAge: 600,
  })(c, next);
});

// Cabeçalhos de segurança e sessão.
app.use('*', async (c, next) => {
  const h = c.req.header('Authorization');
  if (c.req.path !== '/v1/config' && h?.startsWith('Bearer ')) {
    const u = await loadSession(c.env.DB, h.slice(7));
    if (u) c.set('user', u);
  }
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  if (!c.res.headers.get('cache-control')) c.header('Cache-Control', 'no-store');
});

app.onError((err, c) => {
  if (err instanceof ApiError) return c.json({ error: err.code, message: err.message, details: err.details ?? null }, err.status as 400);
  const pgError = err as { code?: string; constraint?: string };
  if (pgError.code === 'P0001') {
    const reviewErrors: Record<string, string> = {
      wallet_insufficient: 'Saldo disponível insuficiente para este levantamento.',
      wallet_no_earnings: 'O saldo de ganhos mudou. Actualize a carteira.',
      courier_documents_pending: 'Aprove primeiro os documentos obrigatórios deste estafeta e veículo.',
      courier_vehicle_pending: 'Aprove primeiro o veículo indicado na candidatura.',
      courier_application_reviewed: 'Esta candidatura já foi revista.',
    };
    if (reviewErrors[err.message]) return c.json({ error: err.message, message: reviewErrors[err.message] }, 409);
  }
  if (pgError.code === 'P0001' && err.message.includes('refund_exceeds_paid_amount')) {
    return c.json({error: 'valor', message: 'O valor disponível para reembolso mudou. Actualiza o pagamento.'}, 409);
  }
  if (pgError.code === '23505' && pgError.constraint === 'users_email_login') {
    return c.json({ error: 'email_em_uso', message: 'Este email já está noutra conta.' }, 409);
  }
  if (pgError.code === '23505' && pgError.constraint === 'ux_bairros_nome') {
    return c.json({ error: 'bairro_existe', message: 'Já existe um bairro com este nome.' }, 409);
  }
  if (pgError.code === '23505' && pgError.constraint === 'refunds_transfer_reference') {
    return c.json({error: 'referencia_em_uso', message: 'A referência desta transferência já foi registada.'}, 409);
  }
  if (err instanceof SyntaxError) return c.json({ error: 'json_invalido', message: 'Pedido mal formado.' }, 400);
  console.error(err);
  // ref: só o tipo do erro (sem dados), para o ecrã mostrar de onde vem a falha.
  return c.json({ error: 'erro_interno', message: 'Ocorreu um erro. Tente de novo.', ref: err instanceof Error ? err.name : 'erro' }, 500);
});

app.get('/', (c) => c.json({ service: 'levago-api', version: '2.0.0' }));

/** Configuração pública: versão mínima, horários, cobertura e modalidades (sem dados privados). */
app.get('/v1/config', async (c) => {
  const db = c.env.DB;
  const [hours, zones, rows, pay, pricing, paysuite] = await Promise.all([
    loadHours(db),
    all<{ id: string; name: string; kind: string; polygon: string; city: string }>(db,
      'SELECT id, name, kind, polygon, city FROM service_zones WHERE active = 1'),
    all<{ key: string; value: string }>(db,
      "SELECT key, value FROM system_settings WHERE key IN ('company','limits','service_types','app','scheduling')"),
    getSetting(db, 'payments', PAY_DEFAULTS),
    publishedRates(c.env),
    paysuiteReady(c.env),
  ]);
  const settings = Object.fromEntries(rows.map(s => [s.key, parseJson(s.value, {})]));
  const now = fitsBusinessHours(new Date(), 0, hours);
  return c.json({
    ...envFlags(c.env),
    ...settings,
    api_revision: 23,
    hours,
    open_now: now.ok,
    zones: zones.map((z) => ({ ...z, polygon: parseJson(z.polygon, []) })),
    registration_sms_available: c.env.ENVIRONMENT !== 'production' || Boolean(c.env.SMS_PROVIDER_URL && c.env.SMS_PROVIDER_KEY),
    payment_methods: {
      // M-Pesa e e-Mola manuais: só aparecem quando o Admin os liga e indica o número que recebe.
      ...manualMethods(pay),
      paysuite,
      sandbox: pay.sandbox_enabled && c.env.ENVIRONMENT !== 'production',
      na_entrega: pay.pay_on_delivery_enabled,
    },
    pricing_published: pricing.rules.length > 0,
    trip_rates: pricing.rules,
  });
});

/** Limpeza manual. Exige o CRON_SECRET no cabeçalho. Na Cloudflare corre sozinha a cada 15 minutos. */
app.get('/v1/internal/housekeeping', async (c) => {
  if (!c.env.CRON_SECRET || c.req.header('Authorization') !== `Bearer ${c.env.CRON_SECRET}`) throw new ApiError(401, 'sem_permissao', 'Sem permissão.');
  await housekeeping(c.env);
  return c.json({ ok: true });
});

app.route('/v1/auth', auth);
app.route('/v1/alerts', alerts);
app.route('/v1/wallet', wallet);
app.route('/v1', customer);
app.route('/v1/courier', courier);
app.route('/v1/payments', payments);
app.route('/v1/admin/security', security);
app.route('/v1/admin', admin);

app.notFound((c) => c.json({ error: 'nao_encontrado', message: 'Endereço inexistente.' }, 404));

/** Tarefas periódicas (cada 15 min): expira pedidos por pagar, cotações e subscrições. */
export async function housekeeping(env: Env) {
  const db = env.DB;
  const cutoff = new Date(Date.now() - 30 * 60_000).toISOString();
  await Promise.all([refreshPendingPaySuite(env), refreshWallet(env)]);
  const unpaid = await all<OrderRow>(db, "SELECT * FROM orders WHERE status = 'AGUARDA_PAGAMENTO' AND created_at < ?", cutoff);
  for (const o of unpaid) {
    // Pagamento manual com código de transacção indicado: espera pela confirmação do Admin.
    const pending = await one(db, "SELECT 1 FROM payment_intents WHERE order_id = ? AND status = 'pending' AND (created_at > ? OR manual_txn_ref IS NOT NULL OR provider='paysuite')", o.id, cutoff);
    if (pending) continue;
    await transition(db, o, 'CANCELADO' as OrderStatus, { id: null, role: 'system' }, { note: 'Pagamento não concluído em 30 minutos', set: { cancel_reason: 'Pagamento não concluído' } });
  }
  await run(db, "UPDATE payment_intents SET status = 'failed', failure_reason = 'Sem confirmação do provedor', updated_at = ? WHERE status = 'pending' AND provider <> 'paysuite' AND manual_txn_ref IS NULL AND created_at < ?", nowIso(), new Date(Date.now() - 60 * 60_000).toISOString());
  const expiring = await all<{id: string; customer_id: string}>(db,
    "SELECT id, customer_id FROM subscriptions WHERE status='active' AND current_period_end > ? AND current_period_end <= ?",
    nowIso(), new Date(Date.now() + 3 * 86_400_000).toISOString());
  for (const plan of expiring) {
    await notifyStmt(db, plan.customer_id, `sub:${plan.id}:ending`, 'subscricao', 'O teu pacote termina em breve',
      'Consulta a data em Planos. Quando o período terminar, podes contratar um novo pacote.').run();
  }
  const ended = await all<{ id: string; customer_id: string }>(db, "SELECT id, customer_id FROM subscriptions WHERE status = 'active' AND current_period_end < ?", nowIso());
  for (const s of ended) {
    await db.batch([
      db.prepare("UPDATE subscriptions SET status = 'expired' WHERE id = ?").bind(s.id),
      notifyStmt(db, s.customer_id, `sub:${s.id}:expired`, 'subscricao', 'Subscrição terminou', 'O período terminou. Pode renovar em Planos.'),
    ]);
  }
  await run(db, 'DELETE FROM quotes WHERE used_at IS NULL AND expires_at < ?', new Date(Date.now() - 86_400_000).toISOString());
  await run(db, 'DELETE FROM rate_limits WHERE bucket < ?', new Date(Date.now() - 48 * 3_600_000).toISOString());
  await run(db, 'DELETE FROM alert_devices WHERE session_id IN (SELECT id FROM sessions WHERE revoked_at IS NOT NULL OR expires_at<=now_iso())');
  await deliverAlerts(env);
  await run(db, 'DELETE FROM sessions WHERE expires_at < ?', new Date(Date.now() - 7 * 86_400_000).toISOString());
}

export default app;

export { app };
