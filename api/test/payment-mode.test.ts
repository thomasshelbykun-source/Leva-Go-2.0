import { describe, expect, it } from 'vitest';
import { paymentSettings } from '../src/lib/adapters.js';
import type { Env } from '../src/lib/core.js';
import { paySuiteConfig } from '../src/lib/paysuite-config.js';

function config(ENVIRONMENT: string, sandbox_db: boolean, flag: unknown = true) {
  const data = { sandbox_db, value: JSON.stringify({ sandbox_enabled: flag }),
    version: 1, enabled: true, api_token: null, webhook_secret: null };
  return { ENVIRONMENT, PAYSUITE_API_TOKEN: 'fixture',
    DB: { prepare: () => ({ bind: () => ({ first: async () => data }) }) } } as unknown as Env;
}

describe('Separação de pagamentos', () => {
  it('mantém a PaySuite disponível em Live e ignora um interruptor Sandbox antigo', async () => {
    const env = config('production', false);
    expect((await paymentSettings(env)).sandbox_enabled).toBe(false);
    expect((await paySuiteConfig(env)).ready).toBe(true);
  });
  it('exige uma base e um servidor de testes e uma opção booleana explícita', async () => {
    expect((await paymentSettings(config('staging', true))).sandbox_enabled).toBe(true);
    expect((await paymentSettings(config('staging', true, 'true'))).sandbox_enabled).toBe(false);
    expect((await paymentSettings(config('staging', true, false))).sandbox_enabled).toBe(false);
    expect((await paymentSettings(config('unknown', true))).sandbox_enabled).toBe(false);
    expect(await paySuiteConfig(config('staging', true))).toMatchObject({ ready: false, token: '', webhook: '' });
  });
  it.each([config('production', true), config('staging', false)])('bloqueia ambientes trocados', async env => {
    expect((await paymentSettings(env)).sandbox_enabled).toBe(false);
    await expect(paySuiteConfig(env)).rejects.toMatchObject({ code: 'ambiente_pagamento' });
  });
});
