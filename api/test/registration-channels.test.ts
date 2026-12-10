import { Hono } from 'hono';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, type Env, type Vars } from '../src/lib/core.js';
import { Db } from '../src/lib/db.js';
import auth from '../src/routes/auth.js';

const app = new Hono<{ Bindings: Env; Variables: Vars }>();
app.route('/auth', auth);
app.onError((error, c) => error instanceof ApiError
  ? c.json({ error: error.code }, error.status as 400)
  : c.json({ error: 'unexpected' }, 500));

afterEach(() => vi.unstubAllGlobals());

it.each(['nenhum', 'sms', 'email'] as const)('registo em produção com canal %s', async channel => {
  const db = new Db(null);
  const query = vi.spyOn(db, 'query').mockResolvedValue({ rows: [], rowCount: 1 });
  const send = vi.fn().mockResolvedValue(new Response('{}'));
  vi.stubGlobal('fetch', send);
  const env: Env = { DB: db, ENVIRONMENT: 'production', CORS_ORIGINS: '',
    ...(channel === 'email' && { RESEND_API_KEY: 'teste' }),
    ...(channel === 'sms' && { SMS_PROVIDER_KEY: 'teste', SMS_PROVIDER_URL: 'https://sms.example.test' }),
  };
  const response = await app.request('/auth/register/start', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Teste Local', phone: '840000001', email: 'local@example.test',
      password: 'exemplo123', consent_terms: true, consent_privacy: true, legal_version: '2026-12-07', app: 'cliente' }),
  }, env);
  const result = await response.json();
  if (channel === 'nenhum') {
    expect(response.status).toBe(503);
    expect(query).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    return;
  }
  expect(response.status).toBe(200);
  expect(result).toMatchObject({channel, verification_id: expect.any(String)});
  expect(result).not.toHaveProperty('dev_code');
  expect(send).toHaveBeenCalledTimes(1);
  const verification = query.mock.calls.find(([sql]) => sql.includes('INSERT INTO phone_verifications'));
  expect(JSON.parse(String(verification?.[1].at(-1))).email).toBe(channel === 'email' ? 'local@example.test' : null);
});
