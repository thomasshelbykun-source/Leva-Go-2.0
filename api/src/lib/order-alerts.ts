import { buildPushPayload, type PushSubscription } from '@block65/webcrypto-web-push';
import { base64url, importPKCS8, SignJWT } from 'jose';
import { all, one, run, type AppName, type Env } from './core.js';

export type AlertRow = { app: AppName; event_id: string; kind: string; order_id: string; code: string };

// Não copiar a caixa de notificações. Esta também contém códigos de entrega e de recolha.
export function orderAlert(row: AlertRow) {
  const id = row.event_id;
  const title = 'LevaGo · ' + row.code;
  const order = encodeURIComponent(row.order_id);
  if (row.app === 'cliente') return { id, title, body: 'A sua encomenda foi aceite.', path: '/cliente/encomendas/' + order };
  if (row.app === 'admin') return { id, title, body: 'Nova encomenda por atribuir a um estafeta.', path: '/admin/encomendas/' + order };
  return { id, title, body: row.kind === 'ATRIBUIDO' ? 'Tem uma entrega atribuída. Aceite ou recuse o pedido.'
    : 'Há uma entrega disponível. Aceite ou recuse o pedido.', path: '/estafeta/tarefa/' + order };
}

export function pushEndpoint(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash &&
      ((url.hostname === 'fcm.googleapis.com' && url.pathname.startsWith('/fcm/send/')) ||
       url.hostname === 'updates.push.services.mozilla.com' || url.hostname === 'web.push.apple.com' ||
       url.hostname.endsWith('.notify.windows.com'));
  } catch { return false; }
}

type Keys = { public_key: string; private_key: string };
export async function vapid(env: Env) {
  const sql = 'SELECT public_key, private_key FROM alert_vapid WHERE singleton';
  const stored = await one<Keys>(env.DB, sql);
  if (stored) return stored;
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign','verify']);
  const publicKey = base64url.encode(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
  const privateKey = await crypto.subtle.exportKey('jwk', pair.privateKey);
  await run(env.DB, 'INSERT INTO alert_vapid(public_key,private_key) VALUES (?,?) ON CONFLICT DO NOTHING', publicKey, privateKey.d);
  return (await one<Keys>(env.DB, sql))!;
}

type Device = AlertRow & { receipt: string; device_id: string; transport: 'android' | 'web'; address: string; credentials: string };
const timeout = () => AbortSignal.timeout(7000);

async function firebase(config: string) {
  const account = JSON.parse(config);
  const url = 'https://oauth2.googleapis.com/token';
  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/firebase.messaging' })
    .setProtectedHeader({ alg: 'RS256' }).setIssuer(account.client_email).setAudience(url)
    .setIssuedAt().setExpirationTime('55m').sign(await importPKCS8(account.private_key, 'RS256'));
  const res = await fetch(url, { method: 'POST', redirect: 'manual', signal: timeout(),
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
  if (!res.ok) throw new Error('FCM auth');
  const { access_token } = await res.json() as {access_token: string};
  return { project: encodeURIComponent(account.project_id), token: access_token };
}

// Reservar atomicamente um lote. Um processo interrompido liberta o lote ao fim de um minuto.
export async function deliverAlerts(env: Env) {
  const rows = await all<Device>(env.DB, `
    WITH pending AS (
      SELECT d.id AS device_id, d.transport, d.address, d.credentials, a.*
      FROM alert_devices d JOIN session_order_alerts a ON a.session_id=d.session_id AND a.app=d.app
      LEFT JOIN alert_deliveries x ON x.device_id=d.id AND x.event_id=a.event_id
      WHERE (d.transport='web' OR (?=1 AND d.address<>''))
        AND (x.event_id IS NULL OR (x.next_attempt<=now() AND x.attempts<6))
      ORDER BY a.created_at, d.id LIMIT 20
    ), claimed AS (
      INSERT INTO alert_deliveries(device_id,event_id,next_attempt)
      SELECT device_id,event_id,now()+interval '1 minute' FROM pending
      ON CONFLICT(device_id,event_id) DO UPDATE SET next_attempt=excluded.next_attempt, attempts=alert_deliveries.attempts+1
      WHERE alert_deliveries.next_attempt<=now() AND alert_deliveries.attempts<6
      RETURNING device_id,event_id,receipt
    )
    SELECT p.*,claimed.receipt FROM pending p JOIN claimed USING(device_id,event_id)`, env.FCM_SERVICE_ACCOUNT ? 1 : 0);
  let web: Promise<Keys> | undefined;
  let fcm: ReturnType<typeof firebase> | undefined;
  await Promise.all(rows.map(async row => {
    try {
      let res: Response;
      let expired = false;
      if (row.transport === 'web') {
        if (!pushEndpoint(row.address)) return;
        const keys = await (web ??= vapid(env));
        const sub: PushSubscription = { endpoint: row.address, expirationTime: null, keys: JSON.parse(row.credentials) };
        const payload = await buildPushPayload({ data: {receipt:row.receipt}, options: { ttl: 180, urgency: 'high' } }, sub,
          { subject: 'https://levago.pages.dev', publicKey: keys.public_key, privateKey: keys.private_key });
        res = await fetch(row.address, { ...payload, redirect: 'manual', signal: timeout() });
        expired = res.status === 404 || res.status === 410;
      } else {
        // O sinal FCM apenas acorda o telefone. A lista é validada no momento da recepção.
        const auth = await (fcm ??= firebase(env.FCM_SERVICE_ACCOUNT!));
        res = await fetch('https://fcm.googleapis.com/v1/projects/' + auth.project + '/messages:send', {
          method: 'POST', redirect: 'manual', signal: timeout(),
          headers: { Authorization: 'Bearer ' + auth.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: { token: row.address, data: { event: 'orders' },
            android: { restricted_package_name: 'mz.levago.levago.nova',
              priority: 'high', ttl: '300s', collapse_key: 'orders' } } }),
        });
        if (res.status === 404) expired = (await res.text()).includes('UNREGISTERED');
      }
      if (expired && row.transport === 'web') await run(env.DB,'DELETE FROM alert_devices WHERE id=? AND address=?',row.device_id,row.address);
      else if (expired) await run(env.DB,"UPDATE alert_devices SET address='' WHERE id=? AND address=?",row.device_id,row.address);
      else if (res.ok) await run(env.DB,'UPDATE alert_deliveries SET next_attempt=NULL WHERE device_id=? AND event_id=?',row.device_id,row.event_id);
      else console.warn('push',row.transport,res.status);
    } catch {
      // Nunca registar chaves, endereços de push ou conteúdo dos pedidos.
      console.warn('push temporariamente indisponível',row.transport);
    }
  }));
}
