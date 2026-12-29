import { paySuiteConfig, paysuiteReady } from '../lib/paysuite-config.js';
import { refreshPaySuite } from './payments.js';
import { createCheckout } from '../lib/paysuite.js';
import type { Db, Stmt } from '../lib/db.js';
import { Hono } from 'hono';
import { bairroRoute, manualInstructions, manualMethods, paymentSettings, reversePlace, roadRoute, searchPlaces, startCharge } from '../lib/adapters.js';
import { checkPhotoKeys, custodySettings, customerCustody, evidenceStmts, INCIDENT_CATEGORIES, INCIDENT_STATUS_LABELS, incidentStmt, newPickupCode, riskStmt } from '../lib/custody.js';
import {
  addMinutes, all, ApiError, bad, conflict, files, readUpload, getSetting, need, normalizePhone, notFound, nowIso, one, parseJson, run, uuid, v,
  type Env, type Vars,
} from '../lib/core.js';
import { hashPassword, orderCode, randomDigits, sha256, verifyPassword } from '../lib/crypto.js';
import {
  bairroCentre, checkRoadDistance, checkWeight, coverageFor, customerCanCancel, fitsBusinessHours, priceFor, slotsForDay, STATUS_LABELS,
  type OrderStatus, type PriceBreakdown,
} from '../lib/domain.js';
import { guardedBatch, publishedRates, loadHours, loadZones, notifyStmt, rateLimit, requireRole, transition, type OrderRow } from '../lib/services.js';

const r = new Hono<{ Bindings: Env; Variables: Vars }>();

// ------------------------------------------------------------------ Moradas e pesquisa
r.get('/places', async (c) => {
  requireRole(c, 'customer');
  const q = (c.req.query('q') ?? '').trim();
  if (q.length < 3) return c.json([]);
  return c.json(await searchPlaces(c.env, q));
});

r.get('/places/reverse', async (c) => {
  requireRole(c, 'customer');
  const lat = Number(c.req.query('lat'));
  const lon = Number(c.req.query('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw bad('coordenadas', 'Coordenadas inválidas.');
  const zones = await loadZones(c.env.DB);
  return c.json({ label: await reversePlace(c.env, lat, lon), coverage: coverageFor(lat, lon, zones) });
});

/** Bairros activos: o cliente escreve o nome do bairro de recolha e de entrega. */
r.get('/bairros', async (c) => {
  requireRole(c, 'customer');
  return c.json(await all(c.env.DB, 'SELECT id, name, city FROM bairros WHERE active = 1 ORDER BY lower(name)'));
});

// Só os nomes públicos dos bairros entram nesta cache. Uma pesquisa com uma morada pessoal nunca é guardada.
const neighbourhoods = new Map<string, { until: number; places: Awaited<ReturnType<typeof searchPlaces>> }>();
r.get('/bairros/:id/locais', async (c) => {
  const u = requireRole(c, 'customer');
  const term = (c.req.query('q') ?? '').trim();
  if (term && (term.length < 3 || term.length > 120)) throw bad('pesquisa', 'Indique entre 3 e 120 caracteres.');
  const bairro = await one<{ name: string; city: string }>(c.env.DB, 'SELECT name, city FROM bairros WHERE id = ? AND active = 1', c.req.param('id'));
  if (!bairro) throw bad('bairro', 'Este bairro já não está disponível. Escolha outro.');
  const query = `${term || bairro.name}, ${bairro.city}`;
  const cached = term ? undefined : neighbourhoods.get(query);
  let places;
  if (cached && cached.until > Date.now()) places = cached.places;
  else {
    await rateLimit(c.env.DB, 'bairro:pesquisa:' + u.id, 40, 1);
    places = await searchPlaces(c.env, query);
    if (!term) {
      if (neighbourhoods.size >= 256) neighbourhoods.delete(neighbourhoods.keys().next().value!);
      neighbourhoods.set(query, { until: Date.now() + 3600000, places });
    }
  }
  const zones = await loadZones(c.env.DB);
  const options = places.filter(p => coverageFor(p.lat, p.lon, zones).ok);
  return c.json({ options, centre: term ? null : bairroCentre(options, bairro.name, bairro.city) });
});

r.get('/addresses', async (c) => {
  const u = requireRole(c, 'customer');
  return c.json(await all(c.env.DB, 'SELECT * FROM customer_addresses WHERE user_id = ? ORDER BY created_at DESC', u.id));
});

r.post('/addresses', async (c) => {
  const u = requireRole(c, 'customer');
  const b = need<{ label: string; description: string; lat: number; lon: number }>(await c.req.json(), {
    label: v.str(1, 40), description: v.str(3, 300), lat: v.lat(), lon: v.lon(),
  });
  const id = uuid();
  await run(c.env.DB, 'INSERT INTO customer_addresses (id, user_id, label, description, lat, lon) VALUES (?,?,?,?,?,?)', id, u.id, b.label, b.description, b.lat, b.lon);
  return c.json({ id, ...b }, 201);
});

r.delete('/addresses/:id', async (c) => {
  const u = requireRole(c, 'customer');
  await run(c.env.DB, 'DELETE FROM customer_addresses WHERE id = ? AND user_id = ?', c.req.param('id'), u.id);
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ Hub do cliente
r.get('/home', async (c) => {
  const u = requireRole(c, 'customer');
  const db = c.env.DB;
  const [active, unread, sub, credits, cfg] = await Promise.all([
    one(db, "SELECT id, code, status, created_at FROM orders WHERE customer_id = ? AND status NOT IN ('ENTREGUE','CANCELADO','DEVOLVIDO') ORDER BY created_at DESC LIMIT 1", u.id),
    one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', u.id),
    activeSubscription(db, u.id),
    one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM express_credits WHERE customer_id = ? AND status = 'available'", u.id),
    getSetting(db, 'plans', { recommended_plan_id: 'plano-plus' }),
  ]);
  // Cliente novo ou sem saldo: a página inicial mostra os planos publicados (editados pelo Admin).
  const needsPlan = !sub || sub.remaining <= 0;
  const plans = needsPlan
    ? (await all(c.env.DB, "SELECT id, name, description, price_cents, period_days, deliveries_included, max_weight_kg, service_types FROM subscription_plans WHERE status = 'published' ORDER BY price_cents"))
        .map((p) => ({ ...p, service_types: parseJson(p.service_types, []) }))
    : [];
  return c.json({
    name: u.name, active_order: active, unread_notifications: unread?.n ?? 0, subscription: sub,
    needs_plan: needsPlan, plans, express_credits: credits?.n ?? 0,
    express_supplement_cents: 0, recommended_plan_id: cfg.recommended_plan_id ?? 'plano-plus',
  });
});

// ------------------------------------------------------------------ Agendamento
r.get('/slots', async (c) => {
  requireRole(c, 'customer');
  const date = c.req.query('date') ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw bad('data', 'Data inválida.');
  const cfg = await getSetting(c.env.DB, 'scheduling', { slot_minutes: 60, capacity_per_slot: 5, max_days_ahead: 7, min_lead_minutes: 60 });
  const today = new Date();
  const maxDate = new Date(today.getTime() + cfg.max_days_ahead * 86_400_000).toISOString().slice(0, 10);
  if (date > maxDate) return c.json({ slots: [], reason: `Só é possível agendar até ${cfg.max_days_ahead} dias à frente.` });
  const slots = slotsForDay(date, await loadHours(c.env.DB), cfg.slot_minutes, today, cfg.min_lead_minutes);
  const taken = await all<{ scheduled_at: string; n: number }>(
    c.env.DB,
    "SELECT scheduled_at, COUNT(*) AS n FROM orders WHERE scheduled_at BETWEEN ? AND ? AND status NOT IN ('CANCELADO') GROUP BY scheduled_at",
    slots[0]?.start ?? '',
    slots.at(-1)?.start ?? '',
  );
  const used = new Map(taken.map((t) => [t.scheduled_at, t.n]));
  return c.json({ slots: slots.map((s) => ({ ...s, available: (used.get(s.start) ?? 0) < cfg.capacity_per_slot })) });
});

// ------------------------------------------------------------------ Cotação
type QuotePlace = { lat: number | null; lon: number | null; text: string };
const hasCoords = (p: QuotePlace): p is QuotePlace & { lat: number; lon: number } => p.lat != null && p.lon != null;

r.post('/quotes', async (c) => {
  const u = requireRole(c, 'customer');
  const body = (await c.req.json()) as Record<string, unknown>;
  // Dentro do mesmo bairro, usar apenas o centro para ambos daria uma viagem de zero metros.
  const originId = (body?.pickup as { bairro_id?: unknown } | undefined)?.bairro_id;
  const sameBairro = typeof originId === 'string' && originId === (body?.dropoff as { bairro_id?: unknown } | undefined)?.bairro_id;
  const viaBairro: Partial<Record<'pickup' | 'dropoff', string>> = {};
  for (const k of ['pickup', 'dropoff'] as const) {
    const p = body?.[k] as { bairro_id?: unknown; reference?: unknown; point?: { lat?: unknown; lon?: unknown; text?: unknown } } | undefined;
    if (p && typeof p === 'object' && 'bairro_id' in p) {
      const label = k === 'pickup' ? 'recolha' : 'entrega';
      if (typeof p.bairro_id !== 'string') throw bad('bairro', `Escolha o bairro de ${label}.`);
      if (p.reference !== undefined && p.reference !== null && (typeof p.reference !== 'string' || p.reference.length > 200))
        throw bad('referencia', 'A referência tem no máximo 200 caracteres.');
      const bairro = await one<{ name: string; lat: number | null; lon: number | null }>(c.env.DB, 'SELECT name, lat, lon FROM bairros WHERE id = ? AND active = 1', p.bairro_id);
      if (!bairro) throw bad('bairro', `O bairro de ${label} não está na nossa área de serviço.`);
      const ref = typeof p.reference === 'string' ? p.reference.trim() : '';
      // A lista de bairros activos basta. Pontos de clientes antigos continuam sujeitos à cobertura.
      if (p.point == null || (bairro.lat != null && bairro.lon != null && !sameBairro)) {
        body[k] = { lat: bairro.lat, lon: bairro.lon, text: ref ? `${bairro.name}: ${ref}` : `Bairro ${bairro.name}` };
        viaBairro[k] = p.bairro_id;
      } else {
        const location = p.point;
        if (!location || v.num(-27, -10)(location.lat) || v.num(30, 41)(location.lon)) {
          throw bad('morada_necessaria', `Indique a morada de ${label} no bairro ${bairro.name}.`);
        }
        const address = typeof location.text === 'string' ? location.text.trim().slice(0, 200) : '';
        const parts = [bairro.name, address, ref].filter(Boolean);
        body[k] = { lat: location.lat, lon: location.lon, text: [...new Set(parts)].join(', ') };
      }
    }
  }
  const b = need<{
    pickup: QuotePlace;
    dropoff: QuotePlace;
    weight_kg: number;
    service_type: 'normal' | 'expressa';
    scheduled_at?: string | null;
  }>(body, {
    pickup: viaBairro.pickup ? v.any() : point,
    dropoff: viaBairro.dropoff ? v.any() : point,
    weight_kg: (x) => (typeof x === 'number' ? checkWeight(x) : 'Indique o peso.'),
    service_type: v.oneOf('normal', 'expressa'),
    scheduled_at: (x) => (x === undefined || x === null || (typeof x === 'string' && !Number.isNaN(Date.parse(x))) ? null : 'Data inválida.'),
  });
  await rateLimit(c.env.DB, `quote:${u.id}`, 30, 10);
  const limits = await getSetting(c.env.DB, 'limits', { max_weight_kg: 15, max_road_distance_m: 25000, quote_ttl_minutes: 10 });
  const types = await getSetting<Record<string, { enabled: boolean }>>(c.env.DB, 'service_types', {});
  if (types[b.service_type] && !types[b.service_type]!.enabled) throw bad('modalidade_indisponivel', 'Esta modalidade não está disponível agora.');

  const wErr = checkWeight(b.weight_kg, limits.max_weight_kg);
  if (wErr) throw bad('peso', wErr);

  const byName = !!viaBairro.pickup && !!viaBairro.dropoff;
  if (!byName) {
    const zones = await loadZones(c.env.DB);
    for (const [label, p, k] of [['recolha', b.pickup, 'pickup'], ['destino', b.dropoff, 'dropoff']] as const) {
      if (viaBairro[k]) continue;
      if (!hasCoords(p)) throw bad('bairro', `Escolha o bairro de ${label}.`);
      const cov = coverageFor(p.lat, p.lon, zones);
      if (!cov.ok) throw bad('fora_cobertura', `Local de ${label}: ${cov.reason}`);
    }
  }

  // Centros distintos já registados podem informar a tarifa, mas o cliente nunca precisa de um mapa.
  let measured: Awaited<ReturnType<typeof roadRoute>> | null = null;
  if (hasCoords(b.pickup) && hasCoords(b.dropoff) &&
      (b.pickup.lat !== b.dropoff.lat || b.pickup.lon !== b.dropoff.lon)) {
    measured = await (byName ? bairroRoute : roadRoute)(c.env, b.pickup, b.dropoff);
  }
  if (measured?.distance_m === 0) measured = null;
  if (!measured && !byName) throw bad('locais_iguais', 'Indique locais diferentes ou seleccione os dois bairros.');
  if (measured) {
    const dErr = checkRoadDistance(measured.distance_m, limits.max_road_distance_m);
    if (dErr) throw bad('distancia', dErr);
  }
  const route = measured ?? { provider: 'bairros', distance_m: null, duration_s: null, geometry: null };

  // Horário: agora (ou na hora agendada) mais a duração estimada tem de caber no turno.
  const start = b.scheduled_at ? new Date(b.scheduled_at) : new Date();
  if (b.scheduled_at && start.getTime() < Date.now()) throw bad('data_passada', 'Não é possível agendar no passado.');
  const hoursCheck = fitsBusinessHours(start, Math.ceil((route.duration_s ?? 0) / 60) + 20, await loadHours(c.env.DB));

  const [pv, sub] = await Promise.all([publishedRates(c.env), activeSubscription(c.env.DB, u.id)]);
  const covered = coversTrip(sub, b.service_type, b.weight_kg);
  const rule = pv.rules.find(r => r.service_type === b.service_type);
  if (!covered && !rule) {
    throw new ApiError(503, 'sem_tarifa', 'Ainda não há tarifa publicada para esta viagem fora do pacote.');
  }
  // Um pacote pago continua a funcionar mesmo antes da publicação do tarifário avulso.
  const breakdown: PriceBreakdown = rule ? priceFor(rule, route.distance_m ?? 0, b.weight_kg) : {
    base_cents: 0, distance_cents: 0, weight_cents: 0, minimum_adjust_cents: 0,
    subscription_discount_cents: 0, total_cents: 0,
  };
  if (covered) {
    breakdown.subscription_discount_cents = breakdown.total_cents;
    breakdown.plan_unit = true;
    breakdown.entitlement_id = sub.entitlement_id;
    breakdown.total_cents = 0;
  }

  const id = uuid();
  const expires = addMinutes(new Date(), limits.quote_ttl_minutes).toISOString();
  await run(
    c.env.DB,
    `INSERT INTO quotes (id, customer_id, pickup_lat, pickup_lon, pickup_text, dropoff_lat, dropoff_lon, dropoff_text, weight_kg, service_type,
       road_distance_m, estimated_duration_s, route_provider, route_geometry, pricing_version_id, breakdown, total_cents, scheduled_at, expires_at,
       pickup_bairro_id, dropoff_bairro_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, u.id, measured ? b.pickup.lat : null, measured ? b.pickup.lon : null, b.pickup.text,
    measured ? b.dropoff.lat : null, measured ? b.dropoff.lon : null, b.dropoff.text, b.weight_kg, b.service_type,
    route.distance_m, route.duration_s, route.provider, route.geometry ? JSON.stringify(route.geometry) : null, pv.id, JSON.stringify(breakdown),
    breakdown.total_cents, b.scheduled_at ?? null, expires, viaBairro.pickup ?? null, viaBairro.dropoff ?? null,
  );
  return c.json({
    quote_id: id,
    pickup_text: b.pickup.text,
    dropoff_text: b.dropoff.text,
    road_distance_m: route.distance_m,
    estimated_duration_s: route.duration_s,
    route_geometry: route.geometry ?? null,
    breakdown,
    total_cents: breakdown.total_cents,
    total_mt: breakdown.total_cents / 100,
    currency: 'MZN',
    pricing_version: pv.version,
    covered_by_subscription: covered,
    plan_remaining: sub?.remaining ?? 0,
    plan_name: sub?.plan_name ?? null,
    plan_total: sub?.total ?? 0,
    express_credit_used: false,
    service_available_now: hoursCheck.ok,
    hours_message: hoursCheck.ok ? null : hoursCheck.reason,
    expires_at: expires,
  });
});

const point = (x: unknown) => {
  const p = x as { lat?: unknown; lon?: unknown; text?: unknown };
  if (!p || typeof p !== 'object') return 'Escolha o local.';
  if (typeof p.lat !== 'number' || typeof p.lon !== 'number') return 'Pesquise a morada ou seleccione um local guardado.';
  if (typeof p.text !== 'string' || p.text.trim().length < 3) return 'Descreva o local (rua, referência).';
  return null;
};

// ------------------------------------------------------------------ Encomendas
r.post('/orders', async (c) => {
  const u = requireRole(c, 'customer');
  const idem = c.req.header('Idempotency-Key');
  if (!idem || idem.length < 8 || idem.length > 80) throw bad('idempotencia', 'Falta o cabeçalho Idempotency-Key.');
  const b = need<{
    quote_id: string; recipient_name: string; recipient_phone: string; pickup_contact?: string; category: string; description: string; notes?: string;
    payment_method: 'paysuite' | 'mpesa' | 'emola' | 'na_entrega' | 'sandbox' | 'subscricao';
    order_kind?: 'envio' | 'recolha';
    pickup_details?: { establishment_type: string; establishment_name: string; order_ref?: string; paid_confirmed: boolean };
    quantity?: number; declared_value_mt?: number | null; fragile?: boolean; declaration_accepted: boolean;
  }>(await c.req.json(), {
    quantity: (x) => (x === undefined || (Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 50) ? null : 'Quantidade entre 1 e 50.'),
    declared_value_mt: (x) => (x === undefined || x === null || (typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 10_000_000) ? null : 'Valor declarado inválido.'),
    fragile: v.optBool(),
    declaration_accepted: (x) => (x === true ? null : 'Confirme a declaração do remetente (conteúdo verdadeiro, permitido e bem embalado).'),
    quote_id: v.str(10, 64),
    recipient_name: v.str(2, 80),
    recipient_phone: v.phone(),
    pickup_contact: v.optStr(40),
    category: v.oneOf('documentos', 'roupa', 'comida', 'electronicos', 'medicamentos', 'compras', 'outro'),
    description: v.str(3, 300),
    notes: v.optStr(500),
    payment_method: v.oneOf('paysuite', 'mpesa', 'emola', 'na_entrega', 'sandbox', 'subscricao'),
    order_kind: (x) => (x === undefined || x === 'envio' || x === 'recolha' ? null : 'Tipo de pedido inválido.'),
    pickup_details: (x) => {
      if (x === undefined || x === null) return null;
      const d = x as Record<string, unknown>;
      if (!['restaurante', 'farmacia', 'loja', 'outro'].includes(String(d.establishment_type))) return 'Escolha o tipo de estabelecimento.';
      if (typeof d.establishment_name !== 'string' || d.establishment_name.trim().length < 2 || d.establishment_name.length > 80) return 'Indique o nome do estabelecimento.';
      if (d.order_ref !== undefined && (typeof d.order_ref !== 'string' || d.order_ref.length > 40)) return 'Número do pedido inválido.';
      if (d.paid_confirmed !== true) return 'Confirme que o artigo já está pago ou reservado.';
      return null;
    },
  });
  const kind = b.order_kind ?? 'envio';
  if (kind === 'recolha' && !b.pickup_details) throw bad('recolha', 'Indique os dados do estabelecimento.');

  // Repetição do mesmo pedido devolve o pedido já criado (sem duplicar cobrança).
  const again = await one<{ id: string }>(c.env.DB, 'SELECT id FROM orders WHERE customer_id = ? AND idempotency_key = ?', u.id, idem);
  if (again) return c.json(await orderDetail(c.env.DB, again.id, u.id), 200);

  const q = await one<Record<string, unknown> & { id: string; total_cents: number; expires_at: string; used_at: string | null; breakdown: string; scheduled_at: string | null; weight_kg: number; service_type: string; road_distance_m: number | null;
    estimated_duration_s: number | null; route_provider: string; pickup_bairro_id: string | null; dropoff_bairro_id: string | null }>(
    c.env.DB, 'SELECT * FROM quotes WHERE id = ? AND customer_id = ?', b.quote_id, u.id,
  );
  if (!q) throw notFound('Cotação não encontrada.');
  if (q.used_at) throw conflict('cotacao_usada', 'Esta cotação já foi usada. Peça uma nova.');
  if (q.expires_at < nowIso()) throw bad('cotacao_expirada', 'A cotação expirou. Volte a pedir o preço.');

  // Revalidações no servidor (nunca confiar nos valores do cliente).
  const limits = await getSetting(c.env.DB, 'limits', { max_weight_kg: 15, max_road_distance_m: 25000, quote_ttl_minutes: 10 });
  if (q.pickup_bairro_id && q.dropoff_bairro_id) {
    const active = await one<{ n: number }>(c.env.DB, 'SELECT count(*)::int AS n FROM bairros WHERE active = 1 AND id IN (?, ?)', q.pickup_bairro_id, q.dropoff_bairro_id);
    if (active?.n !== (q.pickup_bairro_id === q.dropoff_bairro_id ? 1 : 2)) throw bad('bairro', 'A lista de bairros mudou. Volte a escolher os locais.');
  }
  const byName = q.route_provider === 'bairros' && q.road_distance_m == null && q.pickup_bairro_id && q.dropoff_bairro_id;
  const dErr = (byName ? null : checkRoadDistance(q.road_distance_m ?? 0, limits.max_road_distance_m)) ?? checkWeight(q.weight_kg, limits.max_weight_kg);
  if (dErr) throw bad('limites', dErr);
  const start = q.scheduled_at ? new Date(q.scheduled_at) : new Date();
  const hours = fitsBusinessHours(start, Math.ceil((q.estimated_duration_s ?? 0) / 60) + 20, await loadHours(c.env.DB));
  if (!hours.ok) throw bad('fora_horario', `${hours.reason} Pode agendar a entrega para outro horário.`);
  if (q.scheduled_at) {
    const cfg = await getSetting(c.env.DB, 'scheduling', { slot_minutes: 60, capacity_per_slot: 5, max_days_ahead: 7, min_lead_minutes: 60 });
    const n = await one<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM orders WHERE scheduled_at = ? AND status <> 'CANCELADO'", q.scheduled_at);
    if ((n?.n ?? 0) >= cfg.capacity_per_slot) throw conflict('janela_cheia', 'Esta janela horária já está cheia. Escolha outra.');
  }

  const [pay, sub] = await Promise.all([
    paymentSettings(c.env), activeSubscription(c.env.DB, u.id),
  ]);
  let status: OrderStatus;
  let paymentStatus: string;
  const extra: Stmt[] = [];
  const orderId = uuid();

  const qb = parseJson<PriceBreakdown>(q.breakdown, {} as PriceBreakdown);
  const covered = coversTrip(sub, q.service_type, q.weight_kg);
  const changed = () => conflict('saldo_alterado', 'O saldo do pacote mudou. Revê o resumo antes de confirmar.');
  // Não converter uma viagem incluída em cobrança nem cobrar uma cotação anterior à activação.
  if (covered !== !!qb.plan_unit || (covered && (q.total_cents !== 0 || qb.entitlement_id !== sub.entitlement_id))) {
    throw changed();
  }
  if (covered) {
    extra.push(
      c.env.DB.prepare('UPDATE subscription_entitlements SET deliveries_used = deliveries_used + 1 WHERE id = ? AND deliveries_used < deliveries_total').bind(sub.entitlement_id),
      c.env.DB.prepare('INSERT INTO entitlement_usages (order_id, entitlement_id) VALUES (?,?)').bind(orderId, sub.entitlement_id),
    );
  }

  if (q.total_cents === 0) {
    if (!qb.plan_unit) throw bad('sem_beneficio', 'Peça nova cotação.');
    status = 'PENDENTE_ATRIBUICAO';
    paymentStatus = 'not_required';
  } else if (b.payment_method === 'na_entrega') {
    if (!pay.pay_on_delivery_enabled || q.total_cents > pay.pay_on_delivery_max_cents) {
      throw bad('na_entrega_indisponivel', 'O pagamento na entrega não está disponível para este pedido.');
    }
    status = 'PENDENTE_ATRIBUICAO';
    paymentStatus = 'collect_on_delivery';
  } else {
    const enabled = { ...manualMethods(pay), paysuite: await paysuiteReady(c.env), sandbox: pay.sandbox_enabled, subscricao: false } as Record<string, boolean>;
    if (!enabled[b.payment_method]) throw bad('metodo_indisponivel', 'Este método de pagamento ainda não está disponível.');
    status = 'AGUARDA_PAGAMENTO';
    paymentStatus = 'pending';
  }

  const custody = await custodySettings(c.env.DB);
  const declaredCents = b.declared_value_mt === undefined || b.declared_value_mt === null ? null : Math.round(b.declared_value_mt * 100);
  if (declaredCents !== null && custody.max_declared_value_cents && declaredCents > custody.max_declared_value_cents)
    throw bad('valor_declarado', `O valor declarado máximo é ${Math.round(custody.max_declared_value_cents / 100)} MT.`);
  const deliveryCode = randomDigits(4);
  // Código de recolha: o remetente dá-o ao estafeta para confirmar a passagem da encomenda. Só o hash fica guardado.
  const pickupCode = custody.pickup_code_required ? newPickupCode() : null;
  const code = orderCode();
  // Bloquear o saldo durante a criação e o débito. Ao aguardar outra confirmação,
  // o Postgres volta a testar a disponibilidade da última viagem sob o bloqueio.
  const balanceGuard = covered ? `AND EXISTS (
    SELECT 1 FROM subscription_entitlements e JOIN subscriptions s ON s.id=e.subscription_id
     WHERE e.id=? AND s.customer_id=? AND s.status='active' AND s.current_period_end>now_iso()
       AND s.current_period_start=e.period_start AND e.deliveries_used<e.deliveries_total
     FOR UPDATE OF s, e)` : '';
  const insert = c.env.DB.prepare(
    `INSERT INTO orders (id, code, customer_id, quote_id, idempotency_key, pickup_snapshot, dropoff_snapshot, recipient_name, recipient_phone,
       category, description, notes, weight_kg, service_type, road_distance_m, price_cents, pricing_snapshot, payment_method, payment_status, status,
       scheduled_at, delivery_code_hash, order_kind, pickup_details, express_supplement_cents, used_express_credit_id,
       quantity, declared_value_cents, fragile, declaration_accepted_at, declaration_version, pickup_code_hash)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (
       SELECT 1 FROM quotes WHERE id=? AND used_at IS NULL AND expires_at>now_iso() FOR UPDATE)
       ${balanceGuard} ON CONFLICT DO NOTHING`,
  ).bind(
    orderId, code, u.id, q.id, idem,
    JSON.stringify({ text: q.pickup_text, bairro_id: q.pickup_bairro_id, lat: q.pickup_lat, lon: q.pickup_lon, contact: b.pickup_contact ?? null }),
    JSON.stringify({ text: q.dropoff_text, bairro_id: q.dropoff_bairro_id, lat: q.dropoff_lat, lon: q.dropoff_lon }),
    b.recipient_name, normalizePhone(b.recipient_phone), b.category, b.description, b.notes ?? null, q.weight_kg, q.service_type,
    q.road_distance_m, q.total_cents, q.breakdown, q.total_cents === 0 ? 'subscricao' : b.payment_method,
    paymentStatus, status, q.scheduled_at, await sha256(`${orderId}:${deliveryCode}`),
    kind, b.pickup_details ? JSON.stringify(b.pickup_details) : null, 0, null,
    b.quantity ?? 1, declaredCents, !!b.fragile, nowIso(), custody.declaration_version, pickupCode ? await sha256(`${orderId}:recolha:${pickupCode}`) : null,
    q.id, ...(covered ? [sub.entitlement_id, u.id] : []),
  );
  const ok = await guardedBatch(c.env.DB, insert, [
    c.env.DB.prepare('UPDATE quotes SET used_at = ? WHERE id = ?').bind(nowIso(), q.id),
    c.env.DB.prepare("INSERT INTO order_events (id, order_id, from_status, to_status, actor_id, actor_role, note) VALUES (?,?,NULL,?,?, 'customer', 'Pedido criado')").bind(uuid(), orderId, status, u.id),
    ...extra,
    notifyStmt(c.env.DB, u.id, `order:${orderId}:created`, 'encomenda', `${code}: pedido criado`, `Código de entrega: ${deliveryCode}. Partilhe-o só com quem recebe; o estafeta pede-o no momento da entrega.${pickupCode ? ` Código de recolha: ${pickupCode}. Dê-o ao estafeta quando ele levar a encomenda.` : ''}`, orderId),
  ]);
  if (!ok) {
    const replay = await one<{ id: string }>(c.env.DB, 'SELECT id FROM orders WHERE customer_id=? AND idempotency_key=?', u.id, idem);
    if (replay) return c.json(await orderDetail(c.env.DB, replay.id, u.id), 200);
    if (covered) throw changed();
    throw conflict('cotacao_usada', 'Esta cotação já foi usada ou expirou. Peça uma nova.');
  }
  // O código de entrega é mostrado uma vez ao cliente e fica guardado só como hash.
  return c.json({ ...(await orderDetail(c.env.DB, orderId, u.id)), delivery_code: deliveryCode, pickup_code: pickupCode }, 201);
});

r.get('/orders', async (c) => {
  const u = requireRole(c, 'customer');
  const filter = c.req.query('filter') ?? 'todas';
  const page = Math.max(1, Number(c.req.query('page') ?? 1));
  const where: Record<string, string> = {
    todas: '',
    em_curso: "AND status NOT IN ('ENTREGUE','CANCELADO','DEVOLVIDO')",
    concluidas: "AND status IN ('ENTREGUE','DEVOLVIDO')",
    canceladas: "AND status = 'CANCELADO'",
    recolhas: "AND order_kind = 'recolha'",
    envios: "AND order_kind = 'envio'",
  };
  const rows = await all(
    c.env.DB,
    `SELECT id, code, status, price_cents, payment_method, service_type, created_at, scheduled_at, dropoff_snapshot, pickup_snapshot, order_kind
       FROM orders WHERE customer_id = ? ${where[filter] ?? ''} ORDER BY created_at DESC LIMIT 20 OFFSET ?`,
    u.id,
    (page - 1) * 20,
  );
  return c.json({ page, items: rows.map((o) => ({ ...o, status_label: STATUS_LABELS[o.status as OrderStatus], pickup: parseJson(o.pickup_snapshot, {}), dropoff: parseJson(o.dropoff_snapshot, {}) })) });
});

r.get('/orders/:id', async (c) => {
  const u = requireRole(c, 'customer');
  return c.json(await orderDetail(c.env.DB, c.req.param('id'), u.id));
});

r.post('/orders/:id/cancel', async (c) => {
  const u = requireRole(c, 'customer');
  const b = need<{ reason: string }>(await c.req.json(), { reason: v.str(3, 300) });
  const o = await one<OrderRow>(c.env.DB, 'SELECT * FROM orders WHERE id = ? AND customer_id = ?', c.req.param('id'), u.id);
  if (!o) throw notFound();
  if (!customerCanCancel(o.status)) throw conflict('cancelamento_indisponivel', 'O pedido já não pode ser cancelado pela app. Fale com o apoio.');
  const extra: Stmt[] = [];
  // Benefício da subscrição volta a estar disponível.
  extra.push(
    c.env.DB.prepare('UPDATE subscription_entitlements SET deliveries_used = deliveries_used - 1 WHERE id = (SELECT entitlement_id FROM entitlement_usages WHERE order_id = ?) AND deliveries_used > 0').bind(o.id),
    c.env.DB.prepare('DELETE FROM entitlement_usages WHERE order_id = ?').bind(o.id),
  );
  const ox = o as OrderRow & { used_express_credit_id?: string | null; express_supplement_cents?: number };
  // Expressa paga com crédito: o crédito volta a ficar disponível.
  if (ox.used_express_credit_id) {
    extra.push(c.env.DB.prepare("UPDATE express_credits SET status = 'available', used_order_id = NULL, updated_at = ? WHERE id = ? AND used_order_id = ?").bind(nowIso(), ox.used_express_credit_id, o.id));
  }
  if (o.payment_status === 'succeeded' && (ox.express_supplement_cents ?? 0) > 0) {
    // Suplemento Expressa pago: não há devolução em dinheiro, o cliente recebe 1 crédito expresso (sem duplicados).
    extra.push(c.env.DB.prepare('INSERT INTO express_credits (id, customer_id, origin_order_id) VALUES (?,?,?) ON CONFLICT (origin_order_id) DO NOTHING').bind(uuid(), u.id, o.id));
  } else if (o.payment_status === 'succeeded') {
    // Pagamento confirmado gera pedido de reembolso para o Admin aprovar (política pendente 14.2).
    extra.push(c.env.DB.prepare(
      "INSERT INTO refunds (id, intent_id, amount_cents, reason, requested_by) SELECT ?, id, amount_cents - refund_reserved_cents, ?, ? FROM payment_intents WHERE order_id = ? AND status = 'succeeded' AND amount_cents > refund_reserved_cents LIMIT 1",
    ).bind(uuid(), `Cancelamento pelo cliente: ${b.reason}`, u.id, o.id));
  }
  // LevaGo Safe: vários cancelamentos depois de um estafeta aceitar geram um sinal para revisão (não bloqueia).
  if (['ATRIBUIDO', 'ACEITE'].includes(o.status)) {
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const prev = await one<{ n: number }>(
      c.env.DB,
      "SELECT COUNT(*)::int AS n FROM order_events e JOIN orders x ON x.id = e.order_id WHERE x.customer_id = ? AND e.to_status = 'CANCELADO' AND e.from_status IN ('ATRIBUIDO','ACEITE') AND e.created_at > ?",
      u.id, since,
    );
    if ((prev?.n ?? 0) + 1 >= 3)
      extra.push(riskStmt(c.env.DB, { rule: 'CANCELAMENTO_POS_ATRIBUICAO', severity: 'baixa', subjectType: 'customer', subjectId: u.id, orderId: o.id, evidence: { cancelamentos_30_dias: (prev?.n ?? 0) + 1 }, dedupe: `cancel:${u.id}:${since.slice(0, 7)}` }));
  }
  const ok = await transition(c.env.DB, o, 'CANCELADO', { id: u.id, role: 'customer' }, { note: b.reason, set: { cancel_reason: b.reason }, extra });
  if (!ok) throw conflict('estado_mudou', 'O pedido mudou entretanto. Actualize a página.');
  return c.json(await orderDetail(c.env.DB, o.id, u.id));
});

// ------------------------------------------------------------------ Reclamações (Fase E) e provas do cliente
const CUSTOMER_INCIDENTS = ['aberto_violado', 'danificado', 'conteudo_divergente', 'nao_recebido', 'atraso', 'outro'] as const;
const customerPrefix = (id: string) => `customers/${id}/evidence/`;

/** Anexo privado de uma ocorrência do cliente. */
r.post('/evidence/upload', async (c) => {
  const u = requireRole(c, 'customer');
  await rateLimit(c.env.DB, `evidence:${u.id}`, 30, 60);
  const file = await readUpload(await c.req.formData(), true);
  const key = `${customerPrefix(u.id)}${uuid()}`;
  await files(c.env).put(key, file.data, file.type);
  return c.json({ photo_key: key }, 201);
});

/** Reportar problema. Repetir o mesmo pedido (mesma Idempotency-Key) devolve a mesma reclamação. */
r.post('/orders/:id/incidents', async (c) => {
  const u = requireRole(c, 'customer');
  const idem = c.req.header('Idempotency-Key');
  if (!idem || idem.length < 8 || idem.length > 80) throw bad('idempotencia', 'Falta o cabeçalho Idempotency-Key.');
  const b = need<{ category: (typeof CUSTOMER_INCIDENTS)[number]; description: string; photo_keys?: string[] }>(await c.req.json(), {
    category: v.oneOf(...CUSTOMER_INCIDENTS),
    description: v.str(5, 1000),
    photo_keys: (x) => (x === undefined || (Array.isArray(x) && x.every((k) => typeof k === 'string')) ? null : 'Fotos inválidas.'),
  });
  const o = await one<OrderRow>(c.env.DB, 'SELECT * FROM orders WHERE id = ? AND customer_id = ?', c.req.param('id'), u.id);
  if (!o) throw notFound();
  const again = await one<{ id: string; protocol: string; status: string }>(c.env.DB, 'SELECT id, protocol, status FROM incidents WHERE reporter_id = ? AND request_key = ?', u.id, idem);
  if (again) return c.json(again, 200);
  if (['AGUARDA_PAGAMENTO', 'CANCELADO'].includes(o.status)) throw bad('sem_ocorrencia', 'Este pedido não tem entrega em curso nem concluída.');
  await rateLimit(c.env.DB, `incident:${u.id}`, 10, 60);
  const keys = await checkPhotoKeys(c.env.DB, b.photo_keys, customerPrefix(u.id), 0, 'incident');
  const id = uuid();
  const priority = ['nao_recebido', 'aberto_violado'].includes(b.category) ? 'alta' : 'normal';
  await c.env.DB.batch([
    incidentStmt(c.env.DB, id, { orderId: o.id, reporterId: u.id, role: 'customer', category: b.category, description: b.description.trim(), priority, requestKey: idem }),
    ...evidenceStmts(c.env.DB, keys, { orderId: o.id, stage: 'incident', uploadedBy: u.id, incidentId: id }),
  ]);
  const inc = await one<{ id: string; protocol: string; status: string }>(c.env.DB, 'SELECT id, protocol, status FROM incidents WHERE id = ?', id);
  await c.env.DB.batch([notifyStmt(c.env.DB, u.id, `incident:${id}:created`, 'ocorrencia', `Reclamação ${inc!.protocol}`, 'Recebemos a sua reclamação. A equipa LevaGo vai analisar e responder aqui.', o.id)]);
  return c.json(inc, 201);
});

r.get('/incidents', async (c) => {
  const u = requireRole(c, 'customer');
  const rows = await all<Record<string, string>>(
    c.env.DB,
    `SELECT i.id, i.protocol, i.category, i.status, i.created_at, i.updated_at, o.code AS order_code, o.id AS order_id
       FROM incidents i JOIN orders o ON o.id = i.order_id WHERE i.reporter_id = ? ORDER BY i.created_at DESC LIMIT 100`,
    u.id,
  );
  return c.json(rows.map((x) => ({ ...x, category_label: INCIDENT_CATEGORIES[x.category] ?? x.category, status_label: INCIDENT_STATUS_LABELS[x.status] })));
});

r.get('/incidents/:id', async (c) => {
  const u = requireRole(c, 'customer');
  const i = await one<Record<string, string>>(
    c.env.DB,
    `SELECT i.id, i.protocol, i.category, i.description, i.status, i.resolution, i.created_at, i.closed_at, o.code AS order_code, o.id AS order_id
       FROM incidents i JOIN orders o ON o.id = i.order_id WHERE i.id = ? AND i.reporter_id = ?`,
    c.req.param('id'), u.id,
  );
  if (!i) throw notFound();
  const notes = await all(c.env.DB, "SELECT kind, body, author_role, created_at FROM incident_notes WHERE incident_id = ? AND internal = FALSE ORDER BY created_at", i.id);
  const photos = await all(c.env.DB, 'SELECT id, created_at FROM evidence_files WHERE incident_id = ? AND uploaded_by = ? ORDER BY created_at', i.id, u.id);
  return c.json({ ...i, category_label: INCIDENT_CATEGORIES[i.category] ?? i.category, status_label: INCIDENT_STATUS_LABELS[i.status], notes, photos });
});

/** O cliente responde (esclarecimento ou novas fotos). As provas antigas ficam como estavam. */
r.post('/incidents/:id/reply', async (c) => {
  const u = requireRole(c, 'customer');
  const b = need<{ body: string; photo_keys?: string[] }>(await c.req.json(), {
    body: v.str(2, 1000),
    photo_keys: (x) => (x === undefined || (Array.isArray(x) && x.every((k) => typeof k === 'string')) ? null : 'Fotos inválidas.'),
  });
  const i = await one<{ id: string; order_id: string; status: string }>(c.env.DB, 'SELECT id, order_id, status FROM incidents WHERE id = ? AND reporter_id = ?', c.req.param('id'), u.id);
  if (!i) throw notFound();
  if (i.status === 'resolvida') throw conflict('ocorrencia_fechada', 'Esta reclamação já foi resolvida. Abra uma nova se precisar.');
  await rateLimit(c.env.DB, `incident-reply:${u.id}`, 20, 60);
  const keys = await checkPhotoKeys(c.env.DB, b.photo_keys, customerPrefix(u.id), 0, 'incident');
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO incident_notes (id, incident_id, author_id, author_role, kind, body) VALUES (?,?,?, 'customer', 'mensagem', ?)").bind(uuid(), i.id, u.id, b.body.trim()),
    ...evidenceStmts(c.env.DB, keys, { orderId: i.order_id, stage: 'incident', uploadedBy: u.id, incidentId: i.id }),
    c.env.DB.prepare("UPDATE incidents SET status = CASE WHEN status = 'aguarda_provas' THEN 'em_analise' ELSE status END, updated_at = ? WHERE id = ?").bind(nowIso(), i.id),
  ]);
  return c.json({ ok: true }, 201);
});

r.post('/orders/:id/rating', async (c) => {
  const u = requireRole(c, 'customer');
  const b = need<{ stars: number; comment?: string }>(await c.req.json(), { stars: v.int(1, 5), comment: v.optStr(500) });
  const o = await one<OrderRow>(c.env.DB, "SELECT * FROM orders WHERE id = ? AND customer_id = ? AND status = 'ENTREGUE'", c.req.param('id'), u.id);
  if (!o) throw bad('avaliacao', 'Só pode avaliar encomendas entregues.');
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO ratings (order_id, courier_id, stars, comment) VALUES (?,?,?,?) ON CONFLICT DO NOTHING').bind(o.id, o.assigned_courier_id, b.stars, b.comment ?? null),
    c.env.DB.prepare(
      `UPDATE courier_profiles SET rating_count = (SELECT COUNT(*) FROM ratings WHERE courier_id = ?), rating_avg = (SELECT AVG(stars) FROM ratings WHERE courier_id = ?) WHERE user_id = ?`,
    ).bind(o.assigned_courier_id, o.assigned_courier_id, o.assigned_courier_id),
  ]);
  return c.json({ ok: true });
});

/** Comprovativo simples (texto) para guardar ou partilhar. */
r.get('/orders/:id/receipt', async (c) => {
  const u = requireRole(c, 'customer');
  const o = await orderDetail(c.env.DB, c.req.param('id'), u.id);
  return c.json({
    company: 'LevaGo',
    code: o.code,
    created_at: o.created_at,
    status: o.status_label,
    service_type: o.service_type,
    road_distance_km: o.road_distance_m == null ? null : Number(o.road_distance_m) / 1000,
    weight_kg: o.weight_kg,
    price_mt: Number(o.price_cents) / 100,
    payment_method: o.payment_method,
    payment_status: o.payment_status,
    pickup: o.pickup.text,
    dropoff: o.dropoff.text,
  });
});

async function orderDetail(db: Db, id: string, customerId: string): Promise<Record<string, any>> {
  const o = await one<Record<string, any> & { status: OrderStatus; assigned_courier_id: string | null; quote_id: string }>(
    db,
    `SELECT id, code, status, customer_id, quote_id, pickup_snapshot, dropoff_snapshot, recipient_name, recipient_phone, category, description, notes,
            weight_kg, service_type, road_distance_m, price_cents, pricing_snapshot, payment_method, payment_status, scheduled_at, assigned_courier_id,
            cancel_reason, created_at, updated_at, order_kind, pickup_details, express_supplement_cents, used_express_credit_id,
            quantity, declared_value_cents, fragile, declaration_accepted_at, (pickup_code_hash IS NOT NULL) AS has_pickup_code, (seal_code IS NOT NULL) AS seal_registered
       FROM orders WHERE id = ? AND customer_id = ?`,
    id,
    customerId,
  );
  if (!o) throw notFound('Encomenda não encontrada.');
  const events = await all(db, 'SELECT to_status, note, created_at FROM order_events WHERE order_id = ? ORDER BY created_at', id);
  const quote = await one<{ route_geometry: string | null; estimated_duration_s: number }>(db, 'SELECT route_geometry, estimated_duration_s FROM quotes WHERE id = ?', o.quote_id);
  let courier = null;
  let location = null;
  // Identificação mínima do estafeta e posição só enquanto a entrega está activa.
  if (o.assigned_courier_id && ['ATRIBUIDO', 'ACEITE', 'RECOLHIDO', 'EM_TRANSPORTE'].includes(o.status)) {
    courier = await one(
      db,
      `SELECT u.name, v.kind AS vehicle, p.rating_avg FROM users u JOIN courier_profiles p ON p.user_id = u.id
         LEFT JOIN vehicles v ON v.courier_id = u.id AND v.status = 'approved' WHERE u.id = ? LIMIT 1`,
      o.assigned_courier_id,
    );
    if (courier) (courier as Record<string, unknown>).name = String((courier as { name: string }).name).split(' ')[0];
    if (['ACEITE', 'RECOLHIDO', 'EM_TRANSPORTE'].includes(o.status)) {
      location = await one(db, 'SELECT lat, lon, updated_at FROM location_updates WHERE courier_id = ? AND order_id = ?', o.assigned_courier_id, id);
    }
  }
  const payment = await one(db, 'SELECT id, provider, status, amount_cents, failure_reason FROM payment_intents WHERE order_id = ? ORDER BY created_at DESC LIMIT 1', id);
  const rating = await one(db, 'SELECT stars, comment FROM ratings WHERE order_id = ?', id);
  return {
    ...o,
    status_label: STATUS_LABELS[o.status],
    pickup: parseJson<{ text: string; lat: number; lon: number }>(o.pickup_snapshot, null as never),
    dropoff: parseJson<{ text: string; lat: number; lon: number }>(o.dropoff_snapshot, null as never),
    pricing: parseJson(o.pricing_snapshot, {}),
    pickup_details: parseJson(o.pickup_details, null),
    route_geometry: parseJson(quote?.route_geometry, null),
    estimated_duration_s: quote?.estimated_duration_s ?? null,
    can_cancel: customerCanCancel(o.status),
    custody: await customerCustody(db, id),
    incidents: (
      await all<Record<string, unknown>>(db, 'SELECT id, protocol, category, status, created_at, (reporter_id = ?) AS mine FROM incidents WHERE order_id = ? AND (reporter_id = ? OR reporter_role <> \'customer\') ORDER BY created_at', customerId, id, customerId)
    ).map((x) => ({ ...x, category_label: INCIDENT_CATEGORIES[String(x.category)] ?? x.category, status_label: INCIDENT_STATUS_LABELS[String(x.status)] ?? x.status })),
    events,
    courier,
    courier_location: location,
    payment,
    rating,
    pickup_snapshot: undefined,
    dropoff_snapshot: undefined,
    pricing_snapshot: undefined,
    assigned_courier_id: undefined,
  };
}

// ------------------------------------------------------------------ Pagamentos (cliente)
r.post('/payments/intents', async (c) => {
  const u = requireRole(c, 'customer');
  const b = need<{ order_id?: string; subscription_id?: string; provider: 'paysuite' | 'mpesa' | 'emola' | 'sandbox'; msisdn: string }>(await c.req.json(), {
    order_id: v.optStr(64), subscription_id: v.optStr(64), provider: v.oneOf('paysuite', 'mpesa', 'emola', 'sandbox'), msisdn: v.phone(),
  });
  const idem = c.req.header('Idempotency-Key');
  if (!idem) throw bad('idempotencia', 'Falta o cabeçalho Idempotency-Key.');
  const existing = await one(c.env.DB, 'SELECT * FROM payment_intents WHERE idempotency_key = ? AND customer_id = ?', idem, u.id);
  if (existing) return c.json(existing);

  if (!!b.order_id === !!b.subscription_id) throw bad('pagamento', 'Escolhe uma encomenda ou uma subscrição.');
  let amount = 0;
  let reference = '';
  const pay = await paymentSettings(c.env);
  if (b.provider === 'sandbox' && !pay.sandbox_enabled) throw bad('metodo_indisponivel', 'O Sandbox está desligado.');
  if (b.provider !== 'paysuite' && b.provider !== 'sandbox' && !manualMethods(pay)[b.provider]) throw bad('metodo_indisponivel', 'Este método de pagamento não está disponível.');
  if (b.order_id) {
    const o = await one<OrderRow>(c.env.DB, "SELECT * FROM orders WHERE id = ? AND customer_id = ?", b.order_id, u.id);
    if (!o) throw notFound();
    if (o.status !== 'AGUARDA_PAGAMENTO' || o.price_cents <= 0 || o.payment_method === 'subscricao') throw conflict('pagamento_desnecessario', 'Este pedido já não aguarda pagamento.');
    if ((o.payment_method === 'sandbox') !== (b.provider === 'sandbox'))
      throw conflict('ambiente_pagamento', 'Não é possível misturar uma simulação com um pagamento real.');
    // Evita dupla cobrança: só uma tentativa pendente ou paga por pedido.
    const open = await one(c.env.DB, "SELECT id FROM payment_intents WHERE order_id = ? AND status IN ('pending','succeeded')", o.id);
    if (open) throw conflict('pagamento_em_curso', 'Já existe um pagamento em curso para este pedido. Aguarde a confirmação.');
    amount = o.price_cents;
    reference = o.code;
  } else if (b.subscription_id) {
    const s = await one<{ id: string; status: string; plan_snapshot: string }>(c.env.DB, 'SELECT * FROM subscriptions WHERE id = ? AND customer_id = ?', b.subscription_id, u.id);
    if (!s || s.status !== 'pending_payment') throw conflict('pagamento_desnecessario', 'Esta subscrição não aguarda pagamento.');
    const open = await one(c.env.DB, "SELECT id FROM payment_intents WHERE subscription_id = ? AND status IN ('pending','succeeded')", s.id);
    if (open) throw conflict('pagamento_em_curso', 'Já existe um pagamento em curso para esta subscrição.');
    amount = parseJson<{ price_cents: number }>(s.plan_snapshot, { price_cents: 0 }).price_cents;
  } else throw bad('pagamento', 'Indique o pedido ou a subscrição.');

  const id = uuid();
  const msisdn = normalizePhone(b.msisdn)!;
  if (b.provider === 'paysuite') {
    const gateway = await paySuiteConfig(c.env);
    if (!gateway.ready) throw bad('metodo_indisponivel', 'A PaySuite está desligada.');
    const inserted = await run(c.env.DB,
      "INSERT INTO payment_intents (id,customer_id,order_id,subscription_id,provider,amount_cents,msisdn,idempotency_key,paysuite_version) VALUES (?,?,?,?,'paysuite',?,?,?,?) ON CONFLICT DO NOTHING",
      id,u.id,b.order_id ?? null,b.subscription_id ?? null,amount,msisdn,idem,gateway.row.version);
    if (!inserted.meta.changes) throw conflict('pagamento_em_curso','Retoma o pagamento já iniciado.');
    const checkout_url = await createCheckout(c.env,{id,amount_cents:amount,order_id:b.order_id ?? null,subscription_id:b.subscription_id ?? null}, gateway.token);
    return c.json({id,provider:b.provider,status:'pending',amount_cents:amount,checkout_url},checkout_url ? 201 : 202);
  }
  const charge = await startCharge(c.env, b.provider, { id, amount_cents: amount, msisdn });
  if (!reference) reference = charge.provider_ref;
  await run(
    c.env.DB,
    'INSERT INTO payment_intents (id, customer_id, order_id, subscription_id, provider, amount_cents, msisdn, provider_ref, idempotency_key) VALUES (?,?,?,?,?,?,?,?,?)',
    id, u.id, b.order_id ?? null, b.subscription_id ?? null, b.provider, amount, msisdn, charge.provider_ref, idem,
  );
  const created = await one(c.env.DB, 'SELECT id, provider, status, amount_cents, provider_ref, created_at FROM payment_intents WHERE id = ?', id);
  return c.json({ ...created, manual: b.provider === 'sandbox' ? null : manualInstructions(pay, b.provider, amount, reference) }, 201);
});

r.get('/payments/intents/:id', async (c) => {
  const u = requireRole(c, 'customer');
  const readIntent = () => one<{ id: string; provider: 'paysuite' | 'mpesa' | 'emola' | 'sandbox'; status: string; amount_cents: number; provider_ref: string; updated_at: string; order_code: string | null }>(
    c.env.DB,
    `SELECT p.id, p.provider, p.status, p.amount_cents, p.failure_reason, p.order_id, p.subscription_id, p.provider_ref, p.checkout_url, p.manual_txn_ref, p.manual_submitted_at, p.created_at, p.updated_at, o.code AS order_code
       FROM payment_intents p LEFT JOIN orders o ON o.id = p.order_id WHERE p.id = ? AND p.customer_id = ?`,
    c.req.param('id'), u.id,
  );
  let pi = await readIntent();
  if (!pi) throw notFound();
  if (pi.provider === 'paysuite' && pi.status === 'pending') {
    const cutoff = new Date(Date.now() - 30_000).toISOString();
    if (pi.updated_at <= cutoff) {
      await refreshPaySuite(c.env, pi, cutoff);
      pi = await readIntent() ?? pi;
    }
  }
  const pay = await paymentSettings(c.env);
  return c.json({ ...pi, manual: pi.provider === 'sandbox' || pi.provider === 'paysuite' ? null : manualInstructions(pay, pi.provider, pi.amount_cents, pi.order_code ?? pi.provider_ref) });
});

/**
 * Pagamento manual: o cliente indica o código da transacção que recebeu por SMS do M-Pesa ou e-Mola.
 * Isto NÃO confirma o pagamento. Só um super-administrador confirma, depois de ver o valor no extracto.
 */
r.post('/payments/intents/:id/manual-reference', async (c) => {
  const u = requireRole(c, 'customer');
  const b = need<{ txn_ref: string }>(await c.req.json(), {
    txn_ref: (x) => (typeof x === 'string' && /^[A-Za-z0-9.]{6,24}$/.test(x.trim()) ? null : 'Escreva o código da transacção que recebeu por SMS (letras e números).'),
  });
  await rateLimit(c.env.DB, `manual-ref:${u.id}`, 10, 60);
  const pi = await one<{ id: string; provider: string; status: string; manual_txn_ref: string | null }>(
    c.env.DB, 'SELECT id, provider, status, manual_txn_ref FROM payment_intents WHERE id = ? AND customer_id = ?', c.req.param('id'), u.id,
  );
  if (!pi) throw notFound();
  if (!['mpesa','emola'].includes(pi.provider)) throw bad('metodo', 'Este pagamento não é manual.');
  if (pi.status !== 'pending') throw conflict('pagamento_fechado', 'Este pagamento já foi analisado.');
  const ref = b.txn_ref.trim().toUpperCase();
  const used = await one(c.env.DB, 'SELECT 1 FROM payment_intents WHERE provider = ? AND upper(manual_txn_ref) = ? AND id <> ?', pi.provider, ref, pi.id);
  if (used) {
    await c.env.DB.batch([riskStmt(c.env.DB, { rule: 'CODIGO_PAGAMENTO_REPETIDO', severity: 'alta', subjectType: 'customer', subjectId: u.id, evidence: { intent: pi.id }, dedupe: `txn:${pi.provider}:${ref}:${pi.id}` })]);
    throw conflict('codigo_usado', 'Este código de transacção já foi usado noutro pagamento.');
  }
  await run(c.env.DB, "UPDATE payment_intents SET manual_txn_ref = ?, manual_submitted_at = ?, updated_at = ? WHERE id = ? AND status = 'pending'", ref, nowIso(), nowIso(), pi.id);
  return c.json({ ok: true, status: 'pending', manual_txn_ref: ref });
});

// ------------------------------------------------------------------ Subscrições
type ActivePlan = NonNullable<Awaited<ReturnType<typeof activeSubscription>>>;
function coversTrip(sub: ActivePlan | null, service: string, weight: number): sub is ActivePlan {
  return !!sub && sub.remaining > 0 && sub.service_types.includes(service) && weight <= sub.max_weight_kg;
}

async function activeSubscription(db: Db, customerId: string) {
  const s = await one<{ id: string; plan_snapshot: string; current_period_end: string; auto_renew: number; entitlement_id: string; total: number; used: number }>(
    db,
    `SELECT s.id, s.plan_snapshot, s.current_period_end, s.auto_renew, e.id AS entitlement_id, e.deliveries_total AS total, e.deliveries_used AS used
       FROM subscriptions s JOIN subscription_entitlements e ON e.subscription_id = s.id AND e.period_start = s.current_period_start
      WHERE s.customer_id = ? AND s.status = 'active' AND s.current_period_start <= now_iso() AND s.current_period_end > now_iso()
      ORDER BY (e.deliveries_used < e.deliveries_total) DESC, s.current_period_end LIMIT 1`,
    customerId,
  );
  if (!s) return null;
  const plan = parseJson<{ name: string; service_types: string[]; max_weight_kg: number }>(s.plan_snapshot, { name: '', service_types: [], max_weight_kg: 15 });
  return {
    id: s.id, plan_name: plan.name, service_types: plan.service_types, max_weight_kg: plan.max_weight_kg,
    period_end: s.current_period_end, auto_renew: !!s.auto_renew, entitlement_id: s.entitlement_id,
    used: s.used, total: s.total, remaining: s.total - s.used,
  };
}

r.get('/plans', async (c) => {
  const u = requireRole(c, 'customer');
  const [plans, subs, active, cfg] = await Promise.all([
    all(c.env.DB, "SELECT id, name, description, price_cents, period_days, deliveries_included, max_weight_kg, service_types FROM subscription_plans WHERE status = 'published' ORDER BY price_cents"),
    all(c.env.DB, 'SELECT id, plan_id, status, plan_snapshot, current_period_end, auto_renew, created_at FROM subscriptions WHERE customer_id = ? ORDER BY created_at DESC LIMIT 10', u.id),
    activeSubscription(c.env.DB, u.id),
    getSetting(c.env.DB, 'plans', { recommended_plan_id: 'plano-plus' }),
  ]);
  return c.json({
    plans: plans.map((p) => ({ ...p, service_types: parseJson(p.service_types, []) })),
    active,
    express_supplement_cents: 0, recommended_plan_id: cfg.recommended_plan_id,
    history: subs.map((s) => ({ ...s, plan_snapshot: parseJson(s.plan_snapshot, {}) })),
  });
});

r.post('/subscriptions', async (c) => {
  const u = requireRole(c, 'customer');
  const b = need<{ plan_id: string }>(await c.req.json(), { plan_id: v.str(10, 64) });
  const plan = await one<Record<string, unknown>>(c.env.DB, "SELECT * FROM subscription_plans WHERE id = ? AND status = 'published'", b.plan_id);
  if (!plan) throw notFound('Plano não disponível.');
  const current = await activeSubscription(c.env.DB, u.id);
  if (current && current.remaining > 0) throw conflict('ja_subscrito', `Ainda tens ${current.remaining} encomendas no plano ${current.plan_name}.`);
  const pay = await paymentSettings(c.env);
  const manual = manualMethods(pay);
  if (!(await paysuiteReady(c.env)) && !manual.mpesa && !manual.emola && !pay.sandbox_enabled) {
    throw conflict('metodo_indisponivel', 'O pagamento de pacotes está temporariamente indisponível.');
  }
  const id = uuid();
  const snapshot = {
    name: plan.name, price_cents: plan.price_cents, period_days: plan.period_days, deliveries_included: plan.deliveries_included,
    max_weight_kg: plan.max_weight_kg, service_types: parseJson(plan.service_types, ['normal']),
  };
  // Serializa as escolhas do mesmo cliente, incluindo pedidos repetidos por uma ligação lenta.
  await c.env.DB.batch([
    c.env.DB.prepare('SELECT id FROM users WHERE id=? FOR UPDATE').bind(u.id),
    c.env.DB.prepare(`UPDATE subscriptions s SET status='cancelled', cancelled_at=? WHERE customer_id=?
      AND status='pending_payment' AND (plan_id<>?
        OR plan_snapshot::jsonb->>'price_cents' IS DISTINCT FROM ?
        OR plan_snapshot::jsonb->>'deliveries_included' IS DISTINCT FROM ?)`)
      .bind(nowIso(), u.id, b.plan_id, String(plan.price_cents), String(plan.deliveries_included)),
    c.env.DB.prepare(`INSERT INTO subscriptions (id,customer_id,plan_id,plan_snapshot)
      SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM subscriptions WHERE customer_id=? AND status='pending_payment')
        AND NOT EXISTS (SELECT 1 FROM subscriptions s JOIN subscription_entitlements e
          ON e.subscription_id=s.id AND e.period_start=s.current_period_start
          WHERE s.customer_id=? AND s.status='active' AND s.current_period_end>? AND e.deliveries_used<e.deliveries_total)`)
      .bind(id, u.id, b.plan_id, JSON.stringify(snapshot), u.id, u.id, nowIso()),
  ]);
  const pending = await one<{id: string; plan_snapshot: string; payment_id: string | null; checkout_url: string | null}>(c.env.DB,
    `SELECT s.id, s.plan_snapshot, p.id AS payment_id, p.checkout_url
     FROM subscriptions s LEFT JOIN payment_intents p ON p.subscription_id=s.id AND p.status='pending'
     WHERE s.customer_id=? AND s.plan_id=? AND s.status='pending_payment'
     ORDER BY s.created_at DESC, p.created_at DESC LIMIT 1`, u.id, b.plan_id);
  if (!pending) throw conflict('plano_alterado', 'O teu plano mudou. Actualiza a página para consultar a subscrição.');
  return c.json({ id: pending.id, status: 'pending_payment', amount_cents: parseJson(pending.plan_snapshot, snapshot).price_cents,
    payment_id: pending.payment_id, checkout_url: pending.checkout_url }, pending.id === id ? 201 : 200);
});

/** Subscrição do próprio cliente (usada na página de pagamento do plano). */
r.get('/subscriptions/:id', async (c) => {
  const u = requireRole(c, 'customer');
  const s = await one<{ id: string; status: string; plan_snapshot: string; created_at: string }>(
    c.env.DB, 'SELECT id, status, plan_snapshot, created_at FROM subscriptions WHERE id = ? AND customer_id = ?', c.req.param('id'), u.id,
  );
  if (!s) throw notFound('Subscrição não encontrada.');
  const plan = parseJson<{ name: string; price_cents: number; deliveries_included: number; period_days: number }>(s.plan_snapshot, { name: '', price_cents: 0, deliveries_included: 0, period_days: 30 });
  const payment = await one(c.env.DB, 'SELECT id, provider, status, amount_cents FROM payment_intents WHERE subscription_id = ? ORDER BY created_at DESC LIMIT 1', s.id);
  return c.json({ id: s.id, status: s.status, payment, plan_name: plan.name, price_cents: plan.price_cents, deliveries_included: plan.deliveries_included, period_days: plan.period_days, created_at: s.created_at });
});

r.post('/subscriptions/:id/cancel', async (c) => {
  const u = requireRole(c, 'customer');
  // Cancelar desliga a renovação; os benefícios do período pago continuam até ao fim.
  const res = await run(c.env.DB, "UPDATE subscriptions SET auto_renew = 0, cancelled_at = ? WHERE id = ? AND customer_id = ? AND status = 'active'", nowIso(), c.req.param('id'), u.id);
  if (!res.meta.changes) throw notFound('Subscrição activa não encontrada.');
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ Notificações
r.get('/notifications', async (c) => {
  const u = requireRole(c, 'customer', 'courier');
  return c.json(await all(c.env.DB, 'SELECT id, category, title, body, order_id, read_at, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100', u.id));
});

r.post('/notifications/read', async (c) => {
  const u = requireRole(c, 'customer', 'courier');
  const b = (await c.req.json().catch(() => ({}))) as { ids?: string[] };
  if (Array.isArray(b.ids) && b.ids.length) {
    const ids = b.ids.slice(0, 100);
    await run(c.env.DB, `UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND id IN (${ids.map(() => '?').join(',')})`, nowIso(), u.id, ...ids);
  } else {
    await run(c.env.DB, 'UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', nowIso(), u.id);
  }
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ Perfil e definições (cliente e estafeta)
// A chave é sempre a do utilizador autenticado e nunca é partilhada com candidaturas ou provas.
r.post('/profile/photo', async c => {
  const u = requireRole(c, 'customer', 'courier');
  await rateLimit(c.env.DB, `profile_photo:${u.id}`, 30, 60);
  const { type, data } = await readUpload(await c.req.formData());
  const version = nowIso();
  await run(c.env.DB, `INSERT INTO file_blobs (key, content_type, size_bytes, data, created_at) VALUES (?,?,?,?,?)
    ON CONFLICT (key) DO UPDATE SET content_type=excluded.content_type, size_bytes=excluded.size_bytes,
      data=excluded.data, created_at=excluded.created_at`, `profiles/${u.id}`, type, data.byteLength, Buffer.from(data), version);
  return c.json({ photo_version: version });
});

r.get('/profile/photo', async c => {
  const u = requireRole(c, 'customer', 'courier');
  const file = await files(c.env).get(`profiles/${u.id}`);
  if (!file) throw notFound('Sem fotografia de perfil.');
  return new Response(file.body, { headers: { 'content-type': file.contentType, 'cache-control': 'private, no-store' } });
});

r.delete('/profile/photo', async c => {
  const u = requireRole(c, 'customer', 'courier');
  await run(c.env.DB, 'DELETE FROM file_blobs WHERE key=?', `profiles/${u.id}`);
  return c.json({ ok: true });
});

r.patch('/profile', async (c) => {
  const u = requireRole(c, 'customer', 'courier');
  const b = (await c.req.json()) as Record<string, unknown>;
  const fields: Record<string, unknown> = {};
  if (b.name !== undefined) { if (v.str(2, 80)(b.name)) throw bad('nome', 'Nome inválido.'); fields.name = String(b.name).trim(); }
  if (b.email !== undefined) {
    const email = String(b.email ?? '').trim().toLowerCase();
    if (email && (email.length > 120 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) throw bad('email', 'Email inválido.');
    // O email também serve para entrar, por isso não pode ficar igual ao de outra conta.
    if (email && (await one(c.env.DB, 'SELECT 1 FROM users WHERE lower(email) = ? AND id <> ?', email, u.id))) throw conflict('email_em_uso', 'Este email já está noutra conta.');
    fields.email = email || null;
  }
  if (b.locale !== undefined) { if (!['pt-MZ', 'en'].includes(String(b.locale))) throw bad('idioma', 'Idioma inválido.'); fields.locale = b.locale; }
  if (b.theme !== undefined) { if (!['system', 'light', 'dark'].includes(String(b.theme))) throw bad('tema', 'Tema inválido.'); fields.theme = b.theme; }
  if (b.notify_prefs !== undefined) fields.notify_prefs = JSON.stringify({ orders: true, promos: !!(b.notify_prefs as { promos?: boolean })?.promos });
  if (!Object.keys(fields).length) return c.json({ ok: true });
  fields.updated_at = nowIso();
  await run(c.env.DB, `UPDATE users SET ${Object.keys(fields).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(fields), u.id);
  return c.json({ ok: true });
});

r.post('/profile/password', async (c) => {
  const u = requireRole(c, 'customer', 'courier');
  const b = need<{ current: string; next: string }>(await c.req.json(), { current: v.str(1, 128), next: (x) => (await_pw(x)) });
  const row = await one<{ password_hash: string }>(c.env.DB, 'SELECT password_hash FROM users WHERE id = ?', u.id);
  if (!row || !(await verifyPassword(b.current, row.password_hash))) throw bad('senha', 'A palavra-passe actual está errada.');
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(await hashPassword(b.next), nowIso(), u.id),
    c.env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id <> ? AND revoked_at IS NULL').bind(nowIso(), u.id, u.sessionId),
  ]);
  return c.json({ ok: true });
});
const await_pw = (x: unknown) => (typeof x === 'string' && x.length >= 8 && /[A-Za-z]/.test(x) && /\d/.test(x) ? null : 'Use 8 ou mais caracteres, com letras e números.');

// A confirmação também identifica a conta apresentada no ecrã. Um separador
// antigo ou uma troca de sessão não pode apagar outra conta com a mesma senha.
r.post('/account/delete', async (c) => {
  const u = requireRole(c, 'customer', 'courier');
  const b = need<{ password: string; confirm_user_id: string }>(await c.req.json(), {
    password: v.str(1, 128),
    confirm_user_id: id => id === u.id ? null : 'Volte a abrir o perfil e confirme a conta a eliminar.',
  });
  const db = c.env.DB;
  await rateLimit(db, 'delete:' + u.id, 5, 15);
  const row = await one<{ password_hash: string }>(db, 'SELECT password_hash FROM users WHERE id = ?', u.id);
  if (!row || !(await verifyPassword(b.password, row.password_hash))) throw bad('senha', 'Palavra-passe incorrecta.');
  const receipt = uuid();
  const result = await one<{ status: string }>(db, 'SELECT erase_own_account(?,?,?,?) AS status',
    u.id, u.sessionId, row.password_hash, receipt);
  switch (result?.status) {
    case 'done': return c.json({ ok: true, receipt, message: 'Conta eliminada. Todas as sessões foram terminadas.' });
    case 'sessao_invalida': throw new ApiError(401, 'sessao_invalida', 'Inicie sessão novamente.');
    case 'administrador': throw new ApiError(403, 'administrador', 'Contacte a equipa para transferir as funções de administração antes de eliminar a conta.');
    case 'carteira_activa': throw conflict(result.status, 'Regularize o saldo, os ganhos e os movimentos pendentes da carteira antes de eliminar a conta.');
    case 'pedido_activo': throw conflict(result.status, 'Termine ou cancele as encomendas em curso antes de eliminar a conta.');
    case 'pagamento_pendente': throw conflict(result.status, 'Tem um pagamento ou reembolso em curso. Contacte o apoio para o regularizar.');
    case 'credito_activo': throw conflict(result.status, 'Ainda tem viagens ou créditos disponíveis. Contacte o apoio para os regularizar sem perder o saldo.');
    default: throw new Error('Resultado de eliminação desconhecido');
  }
});

// ------------------------------------------------------------------ Apoio (cliente e estafeta)
r.get('/support', async (c) => {
  const u = requireRole(c, 'customer', 'courier');
  return c.json(await all(c.env.DB, 'SELECT id, subject, status, priority, order_id, created_at, updated_at FROM support_tickets WHERE opened_by = ? ORDER BY updated_at DESC', u.id));
});

r.post('/support', async (c) => {
  const u = requireRole(c, 'customer', 'courier');
  const b = need<{ subject: string; message: string; order_id?: string }>(await c.req.json(), { subject: v.str(3, 120), message: v.str(3, 2000), order_id: v.optStr(64) });
  await rateLimit(c.env.DB, `ticket:${u.id}`, 10, 60);
  if (b.order_id) {
    const own = await one(c.env.DB, 'SELECT 1 FROM orders WHERE id = ? AND (customer_id = ? OR assigned_courier_id = ?)', b.order_id, u.id, u.id);
    if (!own) throw notFound('Encomenda não encontrada.');
  }
  const id = uuid();
  const role = u.app === 'estafeta' ? 'courier' : 'customer';
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO support_tickets (id, opened_by, opener_role, order_id, subject, sla_due_at) VALUES (?,?,?,?,?,?)').bind(id, u.id, role, b.order_id ?? null, b.subject, addMinutes(new Date(), 24 * 60).toISOString()),
    c.env.DB.prepare('INSERT INTO ticket_messages (id, ticket_id, author_id, body) VALUES (?,?,?,?)').bind(uuid(), id, u.id, b.message),
  ]);
  return c.json({ id }, 201);
});

r.get('/support/:id', async (c) => {
  const u = requireRole(c, 'customer', 'courier');
  const t = await one(c.env.DB, 'SELECT * FROM support_tickets WHERE id = ? AND opened_by = ?', c.req.param('id'), u.id);
  if (!t) throw notFound();
  const msgs = await all(c.env.DB, 'SELECT m.id, m.body, m.created_at, m.author_id = ? AS mine FROM ticket_messages m WHERE ticket_id = ? AND internal = 0 ORDER BY created_at', u.id, c.req.param('id'));
  return c.json({ ...t, messages: msgs });
});

r.post('/support/:id/messages', async (c) => {
  const u = requireRole(c, 'customer', 'courier');
  const b = need<{ body: string }>(await c.req.json(), { body: v.str(1, 2000) });
  const t = await one<{ status: string }>(c.env.DB, 'SELECT status FROM support_tickets WHERE id = ? AND opened_by = ?', c.req.param('id'), u.id);
  if (!t) throw notFound();
  if (t.status === 'fechado') throw conflict('fechado', 'Este caso está fechado. Abra um novo.');
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO ticket_messages (id, ticket_id, author_id, body) VALUES (?,?,?,?)').bind(uuid(), c.req.param('id'), u.id, b.body),
    c.env.DB.prepare("UPDATE support_tickets SET updated_at = ?, status = CASE WHEN status = 'resolvido' THEN 'aberto' ELSE status END WHERE id = ?").bind(nowIso(), c.req.param('id')),
  ]);
  return c.json({ ok: true }, 201);
});

export default r;
