import { Hono } from 'hono';
import { all, ApiError, bad, need, one, run, v, type Env, type Vars } from '../lib/core.js';
import { sha256 } from '../lib/crypto.js';
import { orderAlert, pushEndpoint, vapid, type AlertRow } from '../lib/order-alerts.js';
import { requireRole } from '../lib/services.js';

const r = new Hono<{Bindings: Env; Variables: Vars}>();
const roles = ['customer','courier','admin','super_admin'] as const;
const tokenPattern = /^[a-zA-Z0-9:_-]{20,2048}$/;
const keyPattern = /^[a-f0-9-]{36}$/;

async function current(env: Env, sid: string) {
  const rows = await all<AlertRow>(env.DB,`SELECT event_id,app,kind,order_id,code FROM session_order_alerts
    WHERE session_id=? ORDER BY created_at DESC,event_id LIMIT 100`, sid);
  return rows.map(orderAlert);
}

r.get('/', async c => c.json(await current(c.env,requireRole(c,...roles).sessionId)));
r.get('/web-key', async c => {
  requireRole(c,...roles);
  return c.json({ publicKey: (await vapid(c.env)).public_key });
});

r.post('/register', async c => {
  const u = requireRole(c,...roles);
  const b = need<{ transport: 'web'|'android'; key: string; address: string; auth?: string; p256dh?: string }>(
    await c.req.json(), { transport: v.oneOf('android','web'), key:v.str(36,36), address:v.str(0,2048), auth:v.optStr(50), p256dh:v.optStr(100) });
  if (!keyPattern.test(b.key)) throw bad('chave','Chave de avisos inválida.');
  const web = b.transport==='web';
  if (web ? !pushEndpoint(b.address) || !/^[\w-]{22}$/.test(b.auth ?? '') || !/^B[\w-]{86}$/.test(b.p256dh ?? '')
    : b.address && !tokenPattern.test(b.address)) throw bad('destino','Destino de avisos inválido.');
  const db = c.env.DB;
  const id = await sha256(b.key);
  // Só a sessão actual fica ligada a este destino e painel, mesmo depois de trocar de conta.
  await db.batch([
    db.prepare(`DELETE FROM alert_devices WHERE app=? AND transport=? AND
      (((id=? OR (address=? AND address<>'')) AND session_id<>?) OR (session_id=? AND id<>?))`)
      .bind(u.app,b.transport,id,b.address,u.sessionId,u.sessionId,id),
    db.prepare(`INSERT INTO alert_devices(id,session_id,app,transport,address,credentials) VALUES (?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET address=excluded.address,credentials=excluded.credentials
      WHERE alert_devices.session_id=excluded.session_id AND alert_devices.transport=excluded.transport`)
      .bind(id,u.sessionId,u.app,b.transport,b.address,web ? JSON.stringify({ auth:b.auth,p256dh:b.p256dh }) : null),
  ]);
  return c.json({ ok:true, instant:web || Boolean(c.env.FCM_SERVICE_ACCOUNT && b.address) });
});

// O recibo cifrado permite consultar apenas este aviso. Se a sessão tiver terminado
// ou outro estafeta já tiver aceite, o navegador não mostra a oferta antiga.
r.post('/display', async c => {
  const { receipt } = need<{receipt:string}>(await c.req.json(),{receipt:v.str(36,36)});
  const row = await one<AlertRow>(c.env.DB,`SELECT a.event_id,a.app,a.kind,a.order_id,a.code
    FROM alert_deliveries x JOIN alert_devices d ON d.id=x.device_id
    JOIN session_order_alerts a ON a.session_id=d.session_id AND a.event_id=x.event_id
    WHERE x.receipt=? AND d.transport='web'`,receipt);
  return row ? c.json(orderAlert(row)) : c.body(null,204);
});

r.post('/disable', async c => {
  const u = requireRole(c,...roles);
  await run(c.env.DB,'DELETE FROM alert_devices WHERE session_id=?',u.sessionId);
  return c.json({ok:true});
});

// Esta chave não dá acesso a nenhum outro recurso da API, incluindo a caixa de notificações.
r.on(['GET','POST'],'/device',async c => {
  const key = c.req.header('X-Alert-Key') ?? '';
  const invalid = new ApiError(401,'aviso_invalido','Avisos desactivados.');
  if (!keyPattern.test(key)) throw invalid;
  const id = await sha256(key);
  const session = await one<{session_id:string; address:string}>(c.env.DB,`SELECT d.session_id,d.address FROM alert_devices d
    JOIN sessions s ON s.id=d.session_id JOIN users u ON u.id=s.user_id WHERE d.id=? AND d.transport='android'
    AND s.revoked_at IS NULL AND s.expires_at>now_iso() AND u.status='active'`,id);
  if (!session) throw invalid;
  const token = c.req.header('X-Alert-Token');
  if (c.req.method==='POST' && token && tokenPattern.test(token) && token!==session.address) {
    await run(c.env.DB,'UPDATE alert_devices SET address=? WHERE id=?',token,id);
  }
  return c.json(await current(c.env,session.session_id));
});

export default r;
