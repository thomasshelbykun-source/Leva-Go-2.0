import { paymentSettings } from '../lib/adapters.js';
import { checkRefund, checkOperation, type Operation } from '../lib/wallet.js';
import { paySuiteConfig } from '../lib/paysuite-config.js';
import { createCheckout, locateCheckout, paymentReference, verifiedEvent, type Checkout } from '../lib/paysuite.js';
import type { Db, Stmt } from '../lib/db.js';
import { Hono } from 'hono';
import { all, ApiError, bad, conflict, forbidden, need, notFound, nowIso, one, parseJson, run, uuid, v, type Env, type Vars } from '../lib/core.js';
import { hmacSha256, timingSafeEqual } from '../lib/crypto.js';
import { notifyStmt, rateLimit, requireRole } from '../lib/services.js';

const r = new Hono<{ Bindings: Env; Variables: Vars }>();

export interface ProviderEvent {
  event_id: string;
  intent_id: string;
  status: 'succeeded' | 'failed';
  amount_cents: number;
  reason?: string;
}

/**
 * Aplica um evento do provedor. Idempotente: o mesmo event_id só tem efeito uma vez,
 * e eventos fora de ordem (falha depois de sucesso) não desfazem um pagamento confirmado.
 */
export async function applyPaymentEvent(db: Db, source: 'sandbox' | 'paysuite' | 'mpesa' | 'emola', ev: ProviderEvent, raw: string) {
  const pi = await one<{ id: string; provider: string; status: string; amount_cents: number; order_id: string | null; subscription_id: string | null; customer_id: string }>(
    db, 'SELECT * FROM payment_intents WHERE id = ?', ev.intent_id,
  );
  if (!pi) throw notFound('Tentativa de pagamento desconhecida.');
  if (pi.provider !== source) throw bad('provedor_divergente', 'A confirmação pertence a outro meio de pagamento.');
  if (ev.amount_cents !== pi.amount_cents) throw bad('valor_divergente', 'O valor do evento não coincide com a cobrança.');

  if (pi.status !== 'pending') {
    const seen = await one(db, 'SELECT id FROM payment_transactions WHERE intent_id=? AND provider_event_id=?', pi.id,ev.event_id);
    return {duplicate:Boolean(seen), ignored:!seen, status:pi.status};
  }
  const now = nowIso();
  const effects: Stmt[] = [
    db.prepare("INSERT INTO payment_transactions (id,intent_id,provider_event_id,kind,status,amount_cents,raw) VALUES (?,?,?,'charge',?,?,?)")
      .bind(uuid(),pi.id,ev.event_id,ev.status,ev.amount_cents,raw.slice(0,4000)),
  ];
  if (ev.status === 'failed') {
    if (pi.order_id) effects.push(db.prepare("UPDATE orders SET payment_status='failed', updated_at=? WHERE id=? AND status='AGUARDA_PAGAMENTO'").bind(now,pi.order_id));
    effects.push(notifyStmt(db,pi.customer_id,`payment:${pi.id}:failed`,'pagamento','Pagamento não concluído','Pode tentar de novo na app.',pi.order_id));
  } else if (pi.order_id) {
    const eventId = uuid();
    effects.push(
      db.prepare(`WITH moved AS (
        UPDATE orders SET status='PENDENTE_ATRIBUICAO', payment_status='succeeded', updated_at=?
        WHERE id=? AND status='AGUARDA_PAGAMENTO' RETURNING id)
        INSERT INTO order_events (id,order_id,from_status,to_status,actor_role,note)
        SELECT ?, id,'AGUARDA_PAGAMENTO','PENDENTE_ATRIBUICAO','system','Pagamento confirmado' FROM moved`).bind(now,pi.order_id,eventId),
      db.prepare(`INSERT INTO notifications (id,user_id,event_id,category,title,body,order_id)
        SELECT ?,?,?, 'encomenda','Pagamento confirmado','A procurar um estafeta.',order_id FROM order_events WHERE id=?`)
        .bind(uuid(),pi.customer_id,`payment:${pi.id}:paid`,eventId),
      db.prepare(`INSERT INTO refunds (id,intent_id,amount_cents,reason,requested_by)
        SELECT ?,?,?,'Pagamento recebido após encerramento do pedido',? WHERE NOT EXISTS(SELECT 1 FROM order_events WHERE id=?)`)
        .bind(uuid(),pi.id,pi.amount_cents,pi.customer_id,eventId));
  } else if (pi.subscription_id) {
    const sub = await one<{plan_snapshot:string}>(db,'SELECT plan_snapshot FROM subscriptions WHERE id=?',pi.subscription_id);
    const plan = parseJson<{period_days:number; deliveries_included:number; name:string}>(sub?.plan_snapshot,{period_days:30,deliveries_included:0,name:''});
    const end = new Date(Date.now()+plan.period_days*86_400_000).toISOString();
    const entitlement = uuid();
    effects.push(
      db.prepare('SELECT id FROM subscriptions WHERE id=? FOR UPDATE').bind(pi.subscription_id),
      db.prepare(`UPDATE subscriptions SET status='expired' WHERE customer_id=? AND status='active' AND id<>?
        AND EXISTS(SELECT 1 FROM subscriptions WHERE id=? AND status='pending_payment')`).bind(pi.customer_id,pi.subscription_id,pi.subscription_id),
      db.prepare(`WITH activated AS (UPDATE subscriptions SET status='active',current_period_start=?,current_period_end=?
        WHERE id=? AND status='pending_payment' RETURNING id)
        INSERT INTO subscription_entitlements (id,subscription_id,period_start,period_end,deliveries_total)
        SELECT ?,id,?,?,? FROM activated`).bind(now,end,pi.subscription_id,entitlement,now,end,plan.deliveries_included),
      db.prepare(`INSERT INTO invoices (id,customer_id,subscription_id,amount_cents,status)
        SELECT ?,?,subscription_id,?,'paid' FROM subscription_entitlements WHERE id=?`).bind(uuid(),pi.customer_id,pi.amount_cents,entitlement),
      db.prepare(`INSERT INTO notifications (id,user_id,event_id,category,title,body)
        SELECT ?,?,?,'subscricao','Subscrição activa',? FROM subscription_entitlements WHERE id=?`)
        .bind(uuid(),pi.customer_id,`sub:${pi.subscription_id}:active`,`O plano ${plan.name} está activo.`,entitlement),
      db.prepare(`INSERT INTO refunds (id,intent_id,amount_cents,reason,requested_by)
        SELECT ?,?,?,'Pagamento recebido após encerramento da subscrição',? WHERE NOT EXISTS(SELECT 1 FROM subscription_entitlements WHERE id=?)`)
        .bind(uuid(),pi.id,pi.amount_cents,pi.customer_id,entitlement));
  }
  const changed = await db.guarded(
    db.prepare("UPDATE payment_intents SET status=?, failure_reason=?, updated_at=? WHERE id=? AND status='pending'")
      .bind(ev.status,ev.status === 'failed' ? ev.reason ?? 'Pagamento recusado' : null,now,pi.id), effects);
  if (!changed) {
    const current = await one<{status:string}>(db,'SELECT status FROM payment_intents WHERE id=?',pi.id);
    return {duplicate:true,status:current?.status};
  }
  return {status:ev.status};
}

type PendingCheckout = { id: string; provider_ref: string | null };

export async function reconcileCheckout(env: Env, intent: PendingCheckout) {
  if (!intent.provider_ref) {
    const located = await locateCheckout(env, intent.id);
    if (!located.found || !located.event) return {status:'pending'};
    return applyPaymentEvent(env.DB, 'paysuite', located.event, JSON.stringify(located.event));
  }
  const event = await verifiedEvent(env, intent.provider_ref, paymentReference(intent.id), true);
  return event ? applyPaymentEvent(env.DB, 'paysuite', event, JSON.stringify(event)) : {status: 'pending'};
}

// updated_at marca a última consulta enquanto a tentativa está pendente. A reserva
// na base evita repetir consultas em vários telemóveis e instâncias do Pages.
export async function refreshPaySuite(env: Env, intent: PendingCheckout, cutoff: string) {
  const claimed = await run(env.DB, `UPDATE payment_intents SET updated_at=?
    WHERE id=? AND provider='paysuite' AND status='pending' AND provider_ref IS NOT DISTINCT FROM ? AND updated_at<=?`,
    nowIso(), intent.id, intent.provider_ref, cutoff);
  if (!claimed.meta.changes) return;
  try {
    return await reconcileCheckout(env, intent);
  } catch (err) {
    console.warn('Consulta de pagamento PaySuite adiada', err instanceof ApiError ? err.code : 'erro_interno');
  }
}

export async function refreshPendingPaySuite(env: Env) {
  const cutoff = new Date(Date.now() - 60_000).toISOString();
  const pending = await all<PendingCheckout>(env.DB, `SELECT id, provider_ref FROM payment_intents
    WHERE provider='paysuite' AND status='pending' AND updated_at<=?
    ORDER BY updated_at, id LIMIT 3`, cutoff);
  await Promise.all(pending.map(intent => refreshPaySuite(env, intent, cutoff)));
}

async function validPaySuiteSignature(env: Env, raw: string, signature: string) {
  if (!/^[a-f0-9]{64}$/.test(signature)) return false;
  const matches = async (key: string) => Boolean(key) && timingSafeEqual(signature, await hmacSha256(key, raw));
  const current = await paySuiteConfig(env);
  if (await matches(current.webhook)) return true;
  // Uma notificação já emitida pode conservar a assinatura anterior. Só se tenta
  // a versão que abriu esta tentativa; o conteúdo só é processado depois da verificação.
  let ref: unknown;
  try { ref = JSON.parse(raw)?.data?.reference; } catch { return false; }
  if (typeof ref === 'string' && /^LG[DW][a-f0-9]{27}$/.test(ref)) {
    const row = await one<{version:number}>(env.DB,'SELECT paysuite_version AS version FROM wallet_operations WHERE reference=?',ref);
    return !!row && row.version!==current.row.version && matches((await paySuiteConfig(env,row.version)).webhook);
  }
  if (typeof ref !== 'string' || !/^LG[a-f0-9]{32}$/.test(ref)) return false;
  const id = ref.slice(2).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  const intent = await one<{version: number}>(env.DB,
    "SELECT COALESCE(paysuite_version, 1) AS version FROM payment_intents WHERE provider='paysuite' AND id=?", id);
  if (!intent || intent.version === current.row.version) return false;
  return matches((await paySuiteConfig(env, intent.version)).webhook);
}

/** Webhook do provedor. Exige assinatura HMAC no cabeçalho X-LevaGo-Signature. */
r.post('/webhook/:provider', async (c) => {
  const provider = c.req.param('provider');
  if (provider === 'paysuite') {
    const raw = await c.req.text();
    const signature = (c.req.header('X-Signature') ?? '').toLowerCase().replace(/^sha256=/,'');
    if (!(await validPaySuiteSignature(c.env, raw, signature))) throw forbidden('Assinatura inválida.');
    const message = JSON.parse(raw);
    if (['refund.success','refund.failed'].includes(message?.event)) {
      await checkRefund(c.env,message.data?.id,message.data?.payment_id);
      return c.json({ok:true});
    }
    const ref = message?.data?.reference;
    if (typeof ref==='string' && /^LG[DW][a-f0-9]{27}$/.test(ref)) {
      const op=await one<Operation>(c.env.DB,'SELECT * FROM wallet_operations WHERE reference=?',ref);
      const prefix=op?.kind==='deposit'?'payment':'payout';
      if (!op || ![prefix+'.success',prefix+'.failed'].includes(message.event)) return c.json({ignored:true});
      const {id}=need<{id:string}>(message.data,{id:v.str(1,100)});
      return c.json(await checkOperation(c.env,op,id));
    }
    if (!['payment.success','payment.failed'].includes(message?.event)) return c.json({ignored:true});
    if (typeof message.data?.reference === 'string' && message.data.reference && !message.data.reference.startsWith('LG')) return c.json({ignored:true});
    const data = need<{id:string; reference:string}>(message.data ?? {}, {id:v.str(1,100),reference:v.str(1,50)});
    const verified = await verifiedEvent(c.env,data.id,data.reference);
    if (!verified) throw new ApiError(503, 'pagamento_pendente', 'Aguarda a confirmação.');
    return c.json(await applyPaymentEvent(c.env.DB,'paysuite',verified,JSON.stringify(verified)));
  }
  if (!['sandbox', 'mpesa', 'emola'].includes(provider)) throw notFound();
  if (provider === 'sandbox' && !(await paymentSettings(c.env)).sandbox_enabled) throw notFound();
  const raw = await c.req.text();
  const secret = c.env.PAYMENTS_WEBHOOK_SECRET;
  if (!secret) throw new ApiError(503, 'webhook_desligado', 'Webhook sem segredo configurado.');
  const sig = c.req.header('X-LevaGo-Signature') ?? '';
  if (!timingSafeEqual(sig, await hmacSha256(secret, raw))) throw forbidden('Assinatura inválida.');
  // M-Pesa e e-Mola: o formato oficial será mapeado aqui quando houver acesso às APIs (pendência 14.3).
  if (provider !== 'sandbox') throw new ApiError(501, 'nao_implementado', 'Provedor ainda não integrado.');
  const ev = need<ProviderEvent>(JSON.parse(raw), {
    event_id: v.str(4, 100), intent_id: v.str(10, 64), status: v.oneOf('succeeded', 'failed'), amount_cents: v.int(1, 1e9), reason: v.optStr(300),
  });
  return c.json(await applyPaymentEvent(c.env.DB, 'sandbox', ev, raw));
});

/** Permite confirmar um checkout conhecido quando a notificação do prestador se atrasa. */
r.post('/intents/:id/check', async (c) => {
  const u = requireRole(c, 'customer');
  const intent = await one<{ id: string; status: string; provider_ref: string | null }>(
    c.env.DB, "SELECT id,status,provider_ref FROM payment_intents WHERE id=? AND customer_id=? AND provider='paysuite'",
    c.req.param('id'), u.id);
  if (!intent) throw notFound();
  if (intent.status !== 'pending') return c.json({status: intent.status});
  await rateLimit(c.env.DB, `paysuite-check:${intent.id}`, 4, 1);
  return c.json(await reconcileCheckout(c.env, {id: intent.id, provider_ref: intent.provider_ref}));
});

// Só uma acção expressa do cliente pode voltar a pedir a abertura de um checkout.
r.post('/intents/:id/resume', async (c) => {
  const u = requireRole(c, 'customer');
  const db = c.env.DB;
  const intent = await one<Checkout & PendingCheckout & {status:string; checkout_url:string | null; paysuite_version:number | null}>(db,
    "SELECT * FROM payment_intents WHERE id=? AND customer_id=? AND provider='paysuite'", c.req.param('id'), u.id);
  if (!intent) throw notFound();
  if (intent.status !== 'pending' || intent.checkout_url) return c.json({status:intent.status});
  await rateLimit(db, `paysuite-resume:${intent.id}`, 4, 1);
  if (intent.provider_ref) {
    await reconcileCheckout(c.env, intent);
    return c.json({message:'Consulta concluída. Se o link continuar indisponível, contacta o apoio com a tua referência.'});
  }
  const located = await locateCheckout(c.env, intent.id);
  if (located.found) {
    if (located.event) await applyPaymentEvent(db, 'paysuite', located.event, JSON.stringify(located.event));
    return c.json({message:'Pagamento localizado na PaySuite.'});
  }
  if (located.more) return c.json({message:'A procura continua. Podes voltar a consultar esta referência.'});
  const [original, current] = await Promise.all([paySuiteConfig(c.env, intent.paysuite_version ?? 1), paySuiteConfig(c.env)]);
  if (!current.ready || !original.token || original.token !== current.token) {
    throw conflict('paysuite_conta', 'O apoio precisa de conferir esta referência com a conta que abriu o pagamento.');
  }
  const payable = await one(db, `SELECT id FROM payment_intents p WHERE id=? AND status='pending' AND provider_ref IS NULL
    AND created_at<=? AND (EXISTS (SELECT 1 FROM orders WHERE id=p.order_id AND status='AGUARDA_PAGAMENTO')
      OR EXISTS (SELECT 1 FROM subscriptions WHERE id=p.subscription_id AND status='pending_payment'))`,
    intent.id, new Date(Date.now() - 15_000).toISOString());
  if (!payable) return c.json({message:'Actualiza o estado do pedido dentro de instantes.'});
  await rateLimit(db, `paysuite-reopen:${intent.id}`, 1, 1);
  // A PaySuite exige uma referência única por conta. Conservamos a chave e a
  // referência originais mesmo quando a resposta HTTP da criação se perdeu.
  const link = await createCheckout(c.env, intent, original.token, true);
  return c.json({message:link ? 'O link de pagamento está disponível.' : 'A PaySuite ainda não devolveu o link. A referência foi conservada.'});
});

/**
 * Só fora de produção: o cliente simula a confirmação no telemóvel (como se aprovasse no M-Pesa).
 * Passa pelo mesmo código do webhook, para testar o fluxo completo em staging.
 */
r.post('/intents/:id/simulate', async (c) => {
  if (!(await paymentSettings(c.env)).sandbox_enabled) throw notFound();
  const u = requireRole(c, 'customer');
  const b = need<{ outcome: 'succeeded' | 'failed' }>(await c.req.json(), { outcome: v.oneOf('succeeded', 'failed') });
  const pi = await one<{ id: string; amount_cents: number; provider: string }>(c.env.DB, 'SELECT * FROM payment_intents WHERE id = ? AND customer_id = ?', c.req.param('id'), u.id);
  if (!pi) throw notFound();
  if (pi.provider !== 'sandbox') throw bad('simulacao', 'Só pagamentos de teste podem ser simulados.');
  const ev: ProviderEvent = { event_id: `sim-${pi.id}`, intent_id: pi.id, status: b.outcome, amount_cents: pi.amount_cents, reason: b.outcome === 'failed' ? 'Recusado na simulação' : undefined };
  return c.json(await applyPaymentEvent(c.env.DB, 'sandbox', ev, JSON.stringify(ev)));
});

export default r;
