import { ApiError, bad, conflict, one, run, type Env } from './core.js';

import { paySuiteConfig, PAYSUITE_WEBHOOK } from './paysuite-config.js';

const api = 'https://paysuite.tech/api/v1/payments';
const site = 'https://levago.pages.dev';

export function paymentReference(id: string) {
  return 'LG' + id.replaceAll('-', '');
}

async function request(token: string, path: string, body?: Record<string, string>) {
  if (!token) throw new ApiError(503, 'paysuite_indisponivel', 'A PaySuite ainda não está disponível.');
  return fetch(api + path, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    ...(body ? {body:JSON.stringify(body)} : {}),
  }).catch(() => {
    throw new ApiError(503, 'paysuite_ligacao', 'Aguarda a confirmação da PaySuite. Consulta o estado do pagamento antes de repetir.');
  });
}

interface Checkout {
  id: string; amount_cents: number; order_id: string | null; subscription_id: string | null;
}

export async function createCheckout(env: Env, intent: Checkout, token: string) {
  const back = intent.order_id ? '/cliente/pagar/'+intent.order_id : '/cliente/pagar-plano/'+intent.subscription_id;
  const res = await request(token, '', {
    amount:(intent.amount_cents / 100).toFixed(2), reference:paymentReference(intent.id),
    description:intent.order_id ? 'Entrega LevaGo' : 'Pacote LevaGo',
    webhook_url:PAYSUITE_WEBHOOK, return_url:site+back,
  });
  if (!res.ok) {
    if (res.status === 422 || res.status === 401 || res.status === 403) {
      await run(env.DB, "UPDATE payment_intents SET status='failed', failure_reason='Checkout recusado pela PaySuite' WHERE id=? AND status='pending'", intent.id);
    }
    throw new ApiError(502, 'paysuite_checkout', 'A PaySuite não confirmou a abertura do pagamento. Consulta o estado antes de voltar a pagar.');
  }
  const {data} = await res.json() as {data?: {id:string; checkout_url:string}};
  const link = data?.checkout_url ? new URL(data.checkout_url) : null;
  if (!data?.id || !link || link.protocol !== 'https:') throw new ApiError(502,'checkout_invalido','A PaySuite devolveu uma resposta incompleta.');
  await run(env.DB, 'UPDATE payment_intents SET provider_ref=?, checkout_url=? WHERE id=? AND (provider_ref IS NULL OR provider_ref=?)', data.id, link.href, intent.id, data.id);
  return link.href;
}

export async function verifiedEvent(env: Env, providerId: string, reference: string, allowPending = false) {
  if (!/^LG[a-f0-9]{32}$/.test(reference)) throw bad('referencia', 'Referência inválida.');
  const intent = await one<{id:string; amount_cents:number; provider_ref:string|null; paysuite_version:number|null}>(env.DB,
    "SELECT id,amount_cents,provider_ref,paysuite_version FROM payment_intents WHERE provider='paysuite' AND replace(id,'-','')=?", reference.slice(2));
  if (!intent || (intent.provider_ref && intent.provider_ref !== providerId)) throw conflict('referencia','Pagamento desconhecido.');
  const original = await paySuiteConfig(env, intent.paysuite_version ?? 1);
  const path = '/' + encodeURIComponent(providerId);
  let res = original.token ? await request(original.token, path) : null;
  if (!res || [401, 403, 404].includes(res.status)) {
    const current = await paySuiteConfig(env);
    if (current.token && current.token !== original.token) res = await request(current.token, path);
  }
  if (!res?.ok) throw new ApiError(503,'paysuite_consulta','Confirmação da PaySuite em curso.');
  const {data} = await res.json() as {data?:{id:string; reference:string; amount:number|string; currency?:string; status:string}};
  if (!data || data.id !== providerId || data.reference !== reference || (data.currency && data.currency !== 'MZN') ||
      !/^\d+(\.\d{1,2})?$/.test(String(data.amount)) || Math.round(Number(data.amount)*100) !== intent.amount_cents) {
    throw conflict('pagamento_divergente','A confirmação não corresponde ao pagamento.');
  }
  const status = data.status === 'completed' ? 'succeeded' : ['failed','cancelled','expired'].includes(data.status) ? 'failed' : null;
  if (!status && allowPending) return null;
  if (!status) throw new ApiError(503,'pagamento_pendente','O pagamento ainda aguarda confirmação.');
  const bound = await run(env.DB, "UPDATE payment_intents SET provider_ref=? WHERE id=? AND (provider_ref IS NULL OR provider_ref=?)", providerId,intent.id,providerId);
  if (!bound.meta.changes) throw conflict('referencia','Referência já associada.');
  return {event_id:`paysuite-${providerId}-${status}`, intent_id:intent.id, amount_cents:intent.amount_cents, status} as const;
}
