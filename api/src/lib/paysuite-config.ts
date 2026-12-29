import { ApiError, one, type Env } from './core.js';
import { fromB64, toB64 } from './crypto.js';

export const PAYSUITE_WEBHOOK = 'https://levago.pages.dev/v1/payments/webhook/paysuite';

type SecretName = 'api_token' | 'webhook_secret';
type Stored = { sandbox_db: boolean; version: number; enabled: boolean | null; api_token: string | null; webhook_secret: string | null };
const utf8 = new TextEncoder();

function material(env: Env, source: string) {
  return source === 'key' ? env.PAYSUITE_VAULT_KEY : source === 'db' ? env.PAYSUITE_DB_PASSWORD : undefined;
}

async function cipherKey(env: Env, source: string) {
  const secret = material(env, source);
  if (!secret) throw new ApiError(503, 'cofre_indisponivel', 'A chave do cofre da LevaGo está indisponível.');
  const input = await crypto.subtle.importKey('raw', utf8.encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: utf8.encode('LevaGo/PaySuite/cofre/v1'), info: utf8.encode(env.ENVIRONMENT),
  }, input, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function sealPaySuite(env: Env, name: SecretName, value: string) {
  const source = env.PAYSUITE_VAULT_KEY ? 'key' : 'db';
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await cipherKey(env, source);
  const encrypted = await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: utf8.encode(name)}, key, utf8.encode(value));
  return ['v1', source, toB64(iv), toB64(encrypted)].join('.');
}

async function openSecret(env: Env, row: Stored, name: SecretName) {
  const stored = row[name];
  if (stored === null) return (name === 'api_token' ? env.PAYSUITE_API_TOKEN : env.PAYSUITE_WEBHOOK_SECRET) || '';
  try {
    const [format, source, iv, encrypted] = stored.split('.');
    if (format !== 'v1') return '';
    const key = await cipherKey(env, source);
    const plain = await crypto.subtle.decrypt({name: 'AES-GCM', iv: fromB64(iv), additionalData: utf8.encode(name)}, key, fromB64(encrypted));
    return new TextDecoder().decode(plain);
  } catch {
    // Uma chave de servidor substituída desactiva o checkout até à reposição no painel.
    return '';
  }
}

export async function paySuiteConfig(env: Env, version?: number) {
  const row = version === undefined
    ? await one<Stored>(env.DB, 'SELECT *, sandbox_database() AS sandbox_db FROM paysuite_config ORDER BY version DESC LIMIT 1')
    : await one<Stored>(env.DB, 'SELECT *, sandbox_database() AS sandbox_db FROM paysuite_config WHERE version = ?', version);
  if (!row) throw new ApiError(503, 'config_paysuite', 'A configuração da PaySuite está indisponível.');
  if (row.sandbox_db !== (env.ENVIRONMENT !== 'production')) {
    throw new ApiError(503, 'ambiente_pagamento', 'O ambiente da aplicação não corresponde à base de pagamentos.');
  }
  // Em dev/staging nem abrir as credenciais. O teste automático usa um servidor fictício.
  if (row.sandbox_db && env.ENVIRONMENT !== 'test')
    return { row, token: '', webhook: '', enabled: false, ready: false };
  const [token, storedWebhook] = await Promise.all([openSecret(env, row, 'api_token'), openSecret(env, row, 'webhook_secret')]);
  // Instalações anteriores podiam guardar o URL público no campo do segredo.
  const webhook = /^https?:\/\//i.test(storedWebhook) ? '' : storedWebhook;
  const enabled = row.enabled ?? Boolean(token && webhook);
  return { row, token, webhook, enabled, ready: Boolean(enabled && token) };
}

export async function paysuiteReady(env: Env) {
  return (await paySuiteConfig(env)).ready;
}

export function paySuiteAdminStatus(cfg: Awaited<ReturnType<typeof paySuiteConfig>>) {
  return {
    version: cfg.row.version, enabled: cfg.enabled, ready: cfg.ready,
    token_set: Boolean(cfg.token), webhook_set: Boolean(cfg.webhook), webhook_url: PAYSUITE_WEBHOOK,
  };
}
