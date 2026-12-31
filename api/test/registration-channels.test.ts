import { Hono } from 'hono';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, type Env, type Vars } from '../src/lib/core.js';
import { Db } from '../src/lib/db.js';
import { legalVersion } from '../src/lib/accounts.js';
import auth from '../src/routes/auth.js';

const app = new Hono<{ Bindings: Env; Variables: Vars }>();
app.route('/auth', auth);
app.onError((error, c) => error instanceof ApiError
  ? c.json({ error: error.code }, error.status as 400)
  : c.json({ error: 'unexpected' }, 500));

afterEach(() => vi.unstubAllGlobals());

it.each(['nenhum', 'sms', 'email'] as const)('registo em produção com canal %s', async channel => {
  const db = new Db(null);
  vi.spyOn(db, 'query').mockResolvedValue({ rows: [], rowCount: 1 });
  const write = vi.spyOn(db, 'batch').mockResolvedValue(undefined);
  const send = vi.fn().mockResolvedValue(new Response('{}'));
  vi.stubGlobal('fetch', send);
  const env: Env = { DB: db, ENVIRONMENT: 'production', CORS_ORIGINS: '',
    ...(channel === 'email' && { RESEND_API_KEY: 'teste' }),
    ...(channel === 'sms' && { SMS_PROVIDER_KEY: 'teste', SMS_PROVIDER_URL: 'https://sms.example.test' }),
  };
  const response = await app.request('/auth/register/start', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Teste Local', phone: '840000001', email: 'local@example.test',
      password: 'exemplo123', consent_terms: true, consent_privacy: true, legal_version: legalVersion, app: 'cliente' }),
  }, env);
  const result = await response.json();
  expect(response.status).toBe(201);
  expect(result).toMatchObject({ token: expect.any(String), user: { phone: '+258840000001' } });
  expect(result).not.toHaveProperty('verification_id');
  expect(result).not.toHaveProperty('dev_code');
  expect(send).not.toHaveBeenCalled();
  expect(write).toHaveBeenCalledTimes(1);
  const statements = write.mock.calls[0]![0];
  expect(statements.some(stmt => stmt.sql.includes('phone_verifications'))).toBe(false);
  expect(statements.find(stmt => stmt.sql.includes('INSERT INTO users'))?.params).toContain('local@example.test');
});
