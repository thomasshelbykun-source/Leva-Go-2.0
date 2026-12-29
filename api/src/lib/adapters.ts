// Adaptadores de integrações externas. Cada um pode ser trocado sem mexer nas regras de negócio.
import { ApiError, one, parseJson, type Env } from './core.js';

// ------------------------------------------------------------------ Rotas por estrada
export interface RouteResult {
  distance_m: number;
  duration_s: number;
  provider: string;
  geometry?: [number, number][]; // [lat, lon] para desenhar no mapa
}

/**
 * Distância por estrada entre dois pontos. Se o provedor falhar, devolve erro explícito.
 * NUNCA estimar por linha recta como distância contratual (especificação, secção 9).
 */
export async function roadRoute(env: Env, from: { lat: number; lon: number }, to: { lat: number; lon: number }): Promise<RouteResult> {
  if (env.ENVIRONMENT === 'test') return testRoute(from, to);
  const base = env.ROUTING_OSRM_URL;
  if (!base) throw new ApiError(503, 'rotas_indisponiveis', 'O serviço de rotas não está configurado.');
  const url = `${base.replace(/\/$/, '')}/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=simplified&geometries=geojson`;
  let res: Response;
  try {
    res = await fetch(url, { headers: { 'User-Agent': 'LevaGo/2.0 (levago.co.mz)' }, signal: AbortSignal.timeout(8000) });
  } catch {
    throw new ApiError(503, 'rotas_indisponiveis', 'Não foi possível calcular a rota agora. Tente de novo dentro de momentos.');
  }
  if (!res.ok) throw new ApiError(503, 'rotas_indisponiveis', 'O serviço de rotas respondeu com erro. Tente de novo.');
  const data = (await res.json().catch(() => null)) as { code: string; routes?: { distance: number; duration: number; geometry?: { coordinates: [number, number][] } }[] } | null;
  if (!data) throw new ApiError(503, 'rotas_indisponiveis', 'Resposta inválida do serviço de rotas.');
  const r = data.routes?.[0];
  if (data.code !== 'Ok' || !r) throw new ApiError(422, 'rota_inexistente', 'Não existe percurso por estrada entre estes locais.');
  if (!Number.isFinite(r.distance) || !Number.isFinite(r.duration) || r.duration < 0 || r.distance < 0)
    throw new ApiError(503, 'rotas_indisponiveis', 'Resposta inválida do serviço de rotas.');
  return {
    distance_m: Math.round(r.distance),
    duration_s: Math.round(r.duration),
    provider: 'osrm',
    geometry: Array.isArray(r.geometry?.coordinates) && r.geometry.coordinates.every(p => Array.isArray(p) && p.length >= 2)
      ? r.geometry.coordinates.map(([lon, lat]) => [lat, lon]) : undefined,
  };
}

// Apenas para dois bairros activos já validados pelo servidor. Moradas livres exigem uma rota.
export async function bairroRoute(env: Env, from: { lat: number; lon: number }, to: { lat: number; lon: number }): Promise<RouteResult | null> {
  try {
    return await roadRoute(env, from, to);
  } catch (e) {
    if (e instanceof ApiError && ['rotas_indisponiveis', 'rota_inexistente'].includes(e.code)) return null;
    throw e;
  }
}

/** Só no ambiente de testes automáticos: 1,3 × a distância directa, para resultados previsíveis. */
function testRoute(from: { lat: number; lon: number }, to: { lat: number; lon: number }): RouteResult {
  const R = 6371000;
  const dLat = ((to.lat - from.lat) * Math.PI) / 180;
  const dLon = ((to.lon - from.lon) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((from.lat * Math.PI) / 180) * Math.cos((to.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  const d = 2 * R * Math.asin(Math.sqrt(a)) * 1.3;
  return { distance_m: Math.round(d), duration_s: Math.round(d / 6), provider: 'test' };
}

// ------------------------------------------------------------------ Pesquisa de moradas
export interface Place {
  label: string;
  addressType?: string;
  lat: number;
  lon: number;
}

export async function searchPlaces(env: Env, q: string): Promise<Place[]> {
  if (env.ENVIRONMENT === 'test') return [{ label: `${q}, Quelimane`, lat: -17.8786, lon: 36.8883 }];
  const base = env.GEOCODER_URL;
  if (!base) throw new ApiError(503, 'pesquisa_indisponivel', 'A pesquisa de moradas não está configurada.');
  const url = `${base.replace(/\/$/, '')}/search?format=jsonv2&limit=6&countrycodes=mz&viewbox=36.80,-17.80,37.00,-17.95&bounded=0&q=${encodeURIComponent(q)}`;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'LevaGo/2.0 (levago.co.mz)', 'Accept-Language': 'pt' }, signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error();
    const rows = (await res.json()) as { display_name: string; lat: string; lon: string; addresstype?: string }[];
    return rows.map((r) => ({ label: r.display_name, lat: Number(r.lat), lon: Number(r.lon), addressType: r.addresstype }));
  } catch {
    throw new ApiError(503, 'pesquisa_indisponivel', 'A pesquisa de moradas falhou. Escolha o local no mapa.');
  }
}

export async function reversePlace(env: Env, lat: number, lon: number): Promise<string> {
  if (env.ENVIRONMENT === 'test' || !env.GEOCODER_URL) return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  try {
    const res = await fetch(`${env.GEOCODER_URL}/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18`, {
      headers: { 'User-Agent': 'LevaGo/2.0 (levago.co.mz)', 'Accept-Language': 'pt' },
      signal: AbortSignal.timeout(5000),
    });
    const r = (await res.json()) as { display_name?: string };
    return r.display_name ?? `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  } catch {
    return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  }
}

// ------------------------------------------------------------------ SMS / OTP
/** Envia o código. Sem provedor configurado (pendência), o código só é devolvido fora de produção. */
export async function sendOtp(env: Env, phone: string, code: string): Promise<{ delivered: boolean; devCode?: string }> {
  if (env.SMS_PROVIDER_URL && env.SMS_PROVIDER_KEY) {
    const res = await fetch(env.SMS_PROVIDER_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.SMS_PROVIDER_KEY}` },
      body: JSON.stringify({ to: phone, text: `LevaGo: o seu código é ${code}. Não o partilhe.` }),
    });
    if (!res.ok) throw new ApiError(503, 'sms_indisponivel', 'O envio de SMS falhou. Tenta novamente dentro de minutos.');
    return { delivered: true };
  }
  if (env.ENVIRONMENT === 'production') throw new ApiError(503, 'sms_indisponivel', 'O envio de SMS ainda não está configurado.');
  return { delivered: false, devCode: code };
}

// ------------------------------------------------------------------ Email
/** Envia o código por email (Resend). Sem chave configurada, o código só é devolvido fora de produção. */
export async function sendEmailCode(env: Env, email: string, code: string, purpose: 'register' | 'reset'): Promise<{ delivered: boolean; devCode?: string }> {
  if (env.RESEND_API_KEY) {
    const what = purpose === 'register' ? 'confirmar a sua conta LevaGo' : 'mudar a palavra-passe da sua conta LevaGo';
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.RESEND_API_KEY}` },
      body: JSON.stringify({
        from: env.EMAIL_FROM || 'LevaGo <levago@uquiorrapay.com>',
        to: [email],
        subject: `LevaGo: o seu código é ${code}`,
        text: `Olá,\n\nO seu código para ${what} é: ${code}\n\nO código vale 10 minutos. Não o partilhe com ninguém.\nSe não pediu este código, ignore este email.\n\nLevaGo, Quelimane`,
        html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;color:#0d2a4f"><h2 style="margin:0 0 12px">LevaGo</h2><p>O seu código para ${what} é:</p><p style="font-size:32px;font-weight:700;letter-spacing:6px;color:#f26a12;margin:16px 0">${code}</p><p>O código vale 10 minutos. Não o partilhe com ninguém.</p><p style="color:#667">Se não pediu este código, ignore este email.</p></div>`,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      console.error('resend', res.status, await res.text().catch(() => ''));
      throw new ApiError(503, 'email_indisponivel', 'Não foi possível enviar o email. Tente de novo dentro de minutos.');
    }
    return { delivered: true };
  }
  if (env.ENVIRONMENT === 'production') throw new ApiError(503, 'email_indisponivel', 'O envio de email ainda não está configurado.');
  return { delivered: false, devCode: code };
}

// ------------------------------------------------------------------ Pagamentos
export type PaymentProvider = 'mpesa' | 'emola' | 'sandbox';

/**
 * Inicia a cobrança. M-Pesa e e-Mola são manuais (decisão do proprietário, 02/11/2026): o cliente transfere
 * e um super-administrador confirma. Em staging existe também o provedor "sandbox", confirmado por webhook simulado.
 */
export async function startCharge(env: Env, provider: PaymentProvider, intent: { id: string; amount_cents: number; msisdn: string }) {
  if (provider === 'sandbox') {
    if (!isSandboxRuntime(env)) throw new ApiError(400, 'metodo_indisponivel', 'Pagamento de teste não disponível em produção.');
    return { provider_ref: `SBX-${intent.id.slice(0, 8)}` };
  }
  // M-Pesa e e-Mola são manuais: não há cobrança automática. A referência identifica a transferência.
  return { provider_ref: `MAN-${intent.id.slice(0, 8).toUpperCase()}` };
}

// ------------------------------------------------------------------ Pagamentos manuais (M-Pesa e e-Mola)
export interface PaySettings {
  mpesa_enabled: boolean;
  emola_enabled: boolean;
  sandbox_enabled: boolean;
  pay_on_delivery_enabled: boolean;
  pay_on_delivery_max_cents: number;
  mpesa_number: string;
  emola_number: string;
  account_name: string;
}

const PAY_DEFAULTS: PaySettings = {
  mpesa_enabled: false,
  emola_enabled: false,
  sandbox_enabled: false,
  pay_on_delivery_enabled: false,
  pay_on_delivery_max_cents: 0,
  mpesa_number: '',
  emola_number: '',
  account_name: '',
};

export function isSandboxRuntime(env: Env) {
  return ['dev','test','staging'].includes(env.ENVIRONMENT);
}

// O servidor e a base têm de concordar. Um interruptor no painel nunca basta.
export async function paymentSettings(env: Env): Promise<PaySettings> {
  const row = await one<{ value: string; sandbox_db: boolean }>(env.DB,
    "SELECT value, sandbox_database() AS sandbox_db FROM system_settings WHERE key='payments'");
  const pay = { ...PAY_DEFAULTS, ...parseJson<Partial<PaySettings>>(row?.value, {}) };
  pay.sandbox_enabled = isSandboxRuntime(env) && row?.sandbox_db === true && pay.sandbox_enabled === true;
  return pay;
}

/** Um método manual só fica disponível quando o Admin o liga e indica o número que recebe o dinheiro. */
export function manualMethods(pay: PaySettings) {
  return {
    mpesa: pay.mpesa_enabled && (pay.mpesa_number ?? '').replace(/\D/g, '').length >= 9,
    emola: pay.emola_enabled && (pay.emola_number ?? '').replace(/\D/g, '').length >= 9,
  };
}

/** Instruções que o cliente vê: para onde transferir, quanto e que referência escrever. */
export function manualInstructions(pay: PaySettings, provider: 'mpesa' | 'emola', amountCents: number, reference: string) {
  return {
    provider,
    provider_label: provider === 'mpesa' ? 'M-Pesa' : 'e-Mola',
    number: provider === 'mpesa' ? pay.mpesa_number : pay.emola_number,
    account_name: pay.account_name,
    amount_cents: amountCents,
    reference,
  };
}
