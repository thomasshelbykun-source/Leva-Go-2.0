import { ApiError, bad, conflict, one, run, type Env } from './core.js';

import { paySuiteConfig, PAYSUITE_WEBHOOK } from './paysuite-config.js';

const site = 'https://levago.pages.dev';

export function paymentReference(id: string) {
  return 'LG' + id.replaceAll('-', '');
}

export async function paySuiteRequest(env: Env, token: string, path: string, body?: Record<string, unknown>, resource: 'payments' | 'payouts' | 'refunds' = 'payments') {
  // O domínio reservado .invalid é interceptado apenas pelos testes locais.
  const api = env.ENVIRONMENT === 'production' ? 'https://paysuite.tech/api/v1/' : 'https://paysuite.invalid/api/v1/';
  if (!token) throw new ApiError(503, 'paysuite_indisponivel', 'A PaySuite ainda não está disponível.');
  // Workers aceita «manual» e «follow». Um 3xx fica no servidor, sem reenviar o token.
  return fetch(api + resource + path, {
    method: body ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(12000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    ...(body ? {body:JSON.stringify(body)} : {}),
  }).catch(() => {
    throw new ApiError(503, 'paysuite_ligacao', 'Aguarda a confirmação da PaySuite. Consulta o estado do pagamento antes de repetir.');
  });
}

export interface Checkout {
  id: string; amount_cents: number; order_id: string | null; subscription_id: string | null;
}

function checkoutLink(value: unknown) {
  if (typeof value !== 'string' || !URL.canParse(value)) return null;
  const link = new URL(value);
  return link.protocol === 'https:' && !link.username && !link.password ? link.href : null;
}

export async function createCheckout(env: Env, intent: Checkout, token: string, reopening = false) {
  const back = intent.order_id ? '/cliente/pagar/'+intent.order_id : '/cliente/pagar-plano/'+intent.subscription_id;
  const res = await paySuiteRequest(env, token, '', {
    amount:(intent.amount_cents / 100).toFixed(2), reference:paymentReference(intent.id),
    description:intent.order_id ? 'Entrega LevaGo' : 'Pacote LevaGo',
    webhook_url:PAYSUITE_WEBHOOK, return_url:site+back,
  }).catch(err => {
    if (err instanceof ApiError && err.code === 'paysuite_ligacao') return null;
    throw err;
  });
  if (!res?.ok) {
    if (!reopening && res && [401, 403, 422].includes(res.status)) {
      await run(env.DB, "UPDATE payment_intents SET status='failed', failure_reason='Checkout recusado pela PaySuite' WHERE id=? AND status='pending'", intent.id);
      throw new ApiError(502, 'paysuite_checkout', 'A PaySuite recusou a abertura deste pagamento.');
    }
    return null;
  }
  const payload = await res.json().catch(() => null) as {data?: {id?: string; reference?: string; checkout_url?: string}} | null;
  const data = payload?.data;
  if (!data || typeof data.id !== 'string' || !data.id || data.id.length > 100 ||
      (data.reference !== undefined && data.reference !== paymentReference(intent.id))) return null;
  const link = checkoutLink(data.checkout_url);
  const saved = await run(env.DB, 'UPDATE payment_intents SET provider_ref=?, checkout_url=COALESCE(?, checkout_url) WHERE id=? AND (provider_ref IS NULL OR provider_ref=?)', data.id, link, intent.id, data.id);
  return saved.meta.changes ? link : null;
}

// A API documenta a listagem por página. Cada consulta só devolve ao cliente
// o resultado da sua própria referência, sem expor outros pagamentos da conta.
export async function locateCheckout(env: Env, id: string) {
  const row = await one<{paysuite_version: number | null; paysuite_lookup_page: number}>(env.DB,
    "SELECT paysuite_version, paysuite_lookup_page FROM payment_intents WHERE id=? AND provider='paysuite'", id);
  if (!row) throw conflict('referencia','Pagamento desconhecido.');
  const {token} = await paySuiteConfig(env, row.paysuite_version ?? 1);
  const page = row.paysuite_lookup_page;
  const response = await paySuiteRequest(env, token, `?page=${page}&limit=100`);
  const payload = response.ok ? await response.json().catch(() => null) as {
    status?: string; data?: {id?: string; reference?: string; checkout_url?: string}[];
    meta?: {current_page?: number; last_page?: number};
  } | null : null;
  if (payload?.status !== 'success' || !Array.isArray(payload.data) ||
      !payload.data.every(item => item && typeof item.id === 'string' && typeof item.reference === 'string') ||
      (payload.meta?.last_page !== undefined && (!Number.isSafeInteger(payload.meta.last_page) || payload.meta.last_page < 0)) ||
      (payload.meta?.current_page !== undefined && payload.meta.current_page !== page)) {
    throw new ApiError(503, 'paysuite_consulta', 'A PaySuite ainda não respondeu à consulta. A tua referência continua guardada.');
  }
  const found = payload.data.find(item => item?.reference === paymentReference(id));
  if (found) {
    if (typeof found.id !== 'string' || !found.id || found.id.length > 100) throw conflict('pagamento_divergente','A PaySuite devolveu um identificador inválido.');
    return {found:true, event:await verifiedEvent(env, found.id, paymentReference(id), true, found.checkout_url)} as const;
  }
  const more = Number.isInteger(payload.meta?.last_page) ? page < payload.meta!.last_page! : payload.data.length >= 100;
  const moved = await run(env.DB, `UPDATE payment_intents SET paysuite_lookup_page=? WHERE id=? AND provider_ref IS NULL
    AND status='pending' AND paysuite_lookup_page=?`, more ? page + 1 : 1, id, page);
  return {found:false, more:more || !moved.meta.changes} as const;
}

export async function verifiedEvent(env: Env, providerId: string, reference: string, allowPending = false, listedLink?: string) {
  if (!/^LG[a-f0-9]{32}$/.test(reference)) throw bad('referencia', 'Referência inválida.');
  const intent = await one<{id:string; amount_cents:number; provider_ref:string|null; paysuite_version:number|null}>(env.DB,
    "SELECT id,amount_cents,provider_ref,paysuite_version FROM payment_intents WHERE provider='paysuite' AND replace(id,'-','')=?", reference.slice(2));
  if (!intent || (intent.provider_ref && intent.provider_ref !== providerId)) throw conflict('referencia','Pagamento desconhecido.');
  const original = await paySuiteConfig(env, intent.paysuite_version ?? 1);
  const path = '/' + encodeURIComponent(providerId);
  let res = original.token ? await paySuiteRequest(env, original.token, path) : null;
  if (!res || [401, 403, 404].includes(res.status)) {
    const current = await paySuiteConfig(env);
    if (current.token && current.token !== original.token) res = await paySuiteRequest(env, current.token, path);
  }
  if (!res?.ok) throw new ApiError(503,'paysuite_consulta','Confirmação da PaySuite em curso.');
  const {data} = await res.json() as {data?:{id:string; reference:string; amount:number|string; currency?:string; checkout_url?:string; status:string}};
  if (!data || data.id !== providerId || data.reference !== reference || (data.currency && data.currency !== 'MZN') ||
      !/^\d+(\.\d{1,2})?$/.test(String(data.amount)) || Math.round(Number(data.amount)*100) !== intent.amount_cents) {
    throw conflict('pagamento_divergente','A confirmação não corresponde ao pagamento.');
  }
  const status = data.status === 'completed' ? 'succeeded' : ['failed','cancelled','expired'].includes(data.status) ? 'failed' : null;
  const link = checkoutLink(data.checkout_url) ?? checkoutLink(listedLink);
  const bound = await run(env.DB, "UPDATE payment_intents SET provider_ref=?, checkout_url=COALESCE(checkout_url, ?) WHERE id=? AND (provider_ref IS NULL OR provider_ref=?)", providerId,link,intent.id,providerId);
  if (!bound.meta.changes) throw conflict('referencia','Referência já associada.');
  if (!status && allowPending) return null;
  if (!status) throw new ApiError(503,'pagamento_pendente','O pagamento ainda aguarda confirmação.');
  return {event_id:`paysuite-${providerId}-${status}`, intent_id:intent.id, amount_cents:intent.amount_cents, status} as const;
}
