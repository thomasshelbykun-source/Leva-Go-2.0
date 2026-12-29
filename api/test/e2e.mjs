import { testCourierRegistration } from './courier-registration.mjs';
// Teste ponta a ponta (especificação, secção 12): registo Cliente → cotação → pagamento sandbox →
// aprovação de estafeta pelo Admin → aceite atómico → recolha → entrega com código → recibo e histórico.
// Corre a API real com uma base Postgres nova e temporária.
// Uso: TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres npm run test:e2e
import { spawn, execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import pg from 'pg';
import { unlinkSync, writeFileSync } from 'node:fs';
import { testLiveIsolation } from './live-wallet.mjs';
import { testarWallet } from './wallet-flow.mjs';
import { testarPaySuite, testarConfigPaySuite } from './paysuite-flow.mjs';
import { testarFuncoes } from './funcoes.mjs';
import { SCREEN_ORIGIN, testarEcras } from './ecras.mjs';
import { startNeonShim } from './neon-http-shim.mjs';

const PORT = Number(process.env.E2E_PORT ?? 8799);
const BASE = `http://127.0.0.1:${PORT}/v1`;
const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5432/postgres';
const DB_NAME = `levago_e2e_${randomBytes(4).toString('hex')}`;
const dbUrl = (() => { const u = new URL(ADMIN_URL); u.pathname = `/${DB_NAME}`; return u.toString(); })();
const adminSql = async (url, sql, params) => { const c = new pg.Client({ connectionString: url }); c.on('error', () => {}); await c.connect(); try { return await c.query(sql, params); } finally { await c.end(); } };

let failures = 0;
const ok = (cond, msg) => {
  if (cond) console.log(`  ✓ ${msg}`);
  else { failures++; console.log(`  ✗ ${msg}`); }
};

async function api(method, path, { token, body, idem, form } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (idem) headers['idempotency-key'] = idem;
  if (body) headers['content-type'] = 'application/json';
  const res = await fetch(BASE + path, { method, headers, body: form ?? (body ? JSON.stringify(body) : undefined) });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

async function register(name, phone, app = 'cliente') {
  const s = await api('POST', '/auth/register/start', { body: { name, phone, email: `u${phone}@teste.levago.mz`, password: 'segredo123', legal_version: '2026-12-07', consent_terms: true, consent_privacy: true, app } });
  if (s.status !== 201 || !s.data.token || s.data.verification_id) throw new Error(`register/start falhou: ${s.status}`);
  return s.data;
}
const login = async (phone, app) => (await api('POST', '/auth/login', { body: { phone, password: 'segredo123', app } })).data.token;


// Foto mínima (PNG 1x1) para provas de recolha e entrega.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
async function photo(token, path = '/courier/proofs/upload') {
  const f = new FormData();
  f.append('file', new Blob([PNG], { type: 'image/png' }), 'foto.png');
  const r = await api('POST', path, { token, form: f });
  if (r.status !== 201) throw new Error(`upload ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.photo_key;
}

async function main() {
  console.log('Preparar base de dados local…');
  await adminSql(ADMIN_URL, `CREATE DATABASE ${DB_NAME}`);
  execFileSync('npx', ['tsx', 'scripts/migrate.ts', '--seed'], { stdio: 'pipe', env: { ...process.env, ENVIRONMENT: 'test', DATABASE_URL: dbUrl } });

  // E2E_DB_DRIVER=http: a API fala com a base de dados por HTTP, como na Cloudflare com o Neon
  // (aqui através de uma imitação local do endpoint /sql do Neon).
  const httpDriver = process.env.E2E_DB_DRIVER === 'http';
  const shim = httpDriver ? await startNeonShim(dbUrl) : null;
  if (httpDriver) process.on('exit', () => shim?.close());
  const httpVars = httpDriver ? { DB_DRIVER: 'http', NEON_FETCH_ENDPOINT: 'http://127.0.0.1:8797/sql' } : {};
  const vaultVars = new URL(dbUrl).password ? {} : { PAYSUITE_VAULT_KEY: 'cofre-local-exclusivo-dos-testes' };
  const vars = { ...httpVars, ...vaultVars, DATABASE_URL: dbUrl, ENVIRONMENT: 'test', PAYMENTS_WEBHOOK_SECRET: 'segredo-teste', CORS_ORIGINS: `http://localhost:5173,${SCREEN_ORIGIN}` };
  // E2E_RUNTIME=workers corre a API no runtime da Cloudflare (wrangler dev), como em produção.
  const workers = process.env.E2E_RUNTIME === 'workers';
  const envFile = `.e2e-${DB_NAME}.env`;
  if (workers) writeFileSync(envFile, Object.entries(vars).map(([k, v]) => `${k}=${v}`).join('\n'));
  const dev = workers
    ? spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--env-file', envFile], { stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    : spawn('npx', ['tsx', 'scripts/dev.ts'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
        env: { ...process.env, ...vars, PORT: String(PORT), PAYSUITE_API_TOKEN: 'token-de-teste',
          CRON_SECRET: 'agenda-apenas-do-teste', PAYSUITE_WEBHOOK_SECRET: 'assinatura-de-teste', NODE_OPTIONS: '--import=./test/paysuite-provider.mjs' },
      });
  process.on('exit', () => { if (workers) try { unlinkSync(envFile); } catch {} });
  let log = '';
  dev.stdout.on('data', (d) => (log += d));
  dev.stderr.on('data', (d) => (log += d));
  try {
    for (let i = 0; i < 120; i++) {
      try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }

    console.log('Contas e papéis');
    const adm = await register('Ana Admin', '841000001');
    await adminSql(dbUrl, `INSERT INTO user_roles (user_id, role) VALUES ('${adm.user.id}','super_admin'),('${adm.user.id}','admin')`);
    const adminToken = await login('841000001', 'admin');
    ok((await api('POST','/account/delete',{token:adm.token,body:{password:'segredo123',confirm_user_id:adm.user.id}})).status===403,
       'uma sessão de cliente não permite eliminar uma conta administrativa');
    ok(!!adminToken, 'super-admin entra no painel');
    const adm2 = await register('Bruno Admin', '841000002');
    ok((await api('POST', '/admin/admins', { token: adminToken, body: { phone: '841000002', role: 'admin', grant: true, reason: 'Segundo administrador' } })).status === 200, 'super-admin cria segundo admin');
    const admin2Token = await login('841000002', 'admin');
    ok((await api('POST', '/admin/admins', { token: admin2Token, body: { phone: '841000002', role: 'super_admin', grant: true, reason: 'auto' } })).status === 403, 'admin não se atribui privilégios');

    const cli = await register('Carla Cliente', '842000001');
    ok(!!await login('u842000001@teste.levago.mz', 'cliente'), 'O e-mail registado permite entrar com a palavra-passe');
    ok((await api('POST', '/auth/login', { body: { phone: '842000001', password: 'segredo123', app: 'admin' } })).status === 403, 'cliente não entra no painel admin');
    ok((await api('GET', '/admin/orders', { token: cli.token })).status === 403, 'cliente não acede a rotas admin');
    const dup = await api('POST', '/auth/register/start', { body: { name: 'Xavier', phone: '842000001', email: 'xavier@teste.levago.mz', password: 'segredo123', legal_version: '2026-12-07', consent_terms: true, consent_privacy: true, app: 'cliente' } });
    ok(dup.status === 409 && !dup.data.token, 'registo duplicado não cria uma segunda conta ou sessão');

    // Horário 24h para o teste não depender da hora a que corre.
    const allDay = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ weekday: d, opens_at: '00:00', closes_at: '23:59' }));
    ok((await api('PUT', '/admin/hours', { token: adminToken, body: { hours: allDay, reason: 'Teste automático' } })).status === 200, 'admin altera horário (auditado)');

    console.log('Cotação (BR-01, BR-02, BR-04)');
    const A = { lat: -17.8786, lon: 36.8883, text: 'Mercado Central, Quelimane' };
    const B = { lat: -17.8600, lon: 36.9000, text: 'Bairro Coalane, Quelimane' };
    const far = { lat: -17.98, lon: 36.95, text: 'Fora da cidade' };
    ok((await api('POST', '/quotes', { token: cli.token, body: { pickup: A, dropoff: B, weight_kg: 16, service_type: 'normal' } })).status === 400, '16 kg rejeitado');
    ok((await api('POST', '/quotes', { token: cli.token, body: { pickup: A, dropoff: far, weight_kg: 2, service_type: 'normal' } })).data.error === 'fora_cobertura', 'destino fora da cobertura rejeitado');
    const qn = await api('POST', '/quotes', { token: cli.token, body: { pickup: A, dropoff: B, weight_kg: 2, service_type: 'normal' } });
    const qe = await api('POST', '/quotes', { token: cli.token, body: { pickup: A, dropoff: B, weight_kg: 2, service_type: 'expressa' } });
    ok(qn.status === 200 && qn.data.currency === 'MZN' && qn.data.quote_id && qn.data.expires_at, 'cotação devolve quote_id, MZN e validade');
    ok(qe.data.total_cents > qn.data.total_cents, 'expressa custa mais que normal');

    const currentCommission = (await api('GET', '/admin/commission', { token: adminToken })).data;
    ok(currentCommission.platform_bps === 3000, 'a comissão recupera a repartição já existente');
    const rate = { platform_bps: 1234, version: currentCommission.version, reason: 'Aprovação em teste' };
    ok((await api('PUT', '/admin/commission', { token: cli.token, body: rate })).status === 403, 'cliente não altera a comissão');
    for (const invalid of [-1, 10001, 10.5, '12.34']) {
      ok((await api('PUT', '/admin/commission', { token: adminToken, body: { ...rate, platform_bps: invalid } })).status === 400, 'percentagem inválida rejeitada');
    }
    const changed = await api('PUT', '/admin/commission', { token: adminToken, body: rate });
    ok(changed.status === 200 && changed.data.platform_bps === 1234, 'admin guarda 12,34% de comissão');
    ok((await api('PUT', '/admin/commission', { token: adminToken, body: rate })).status === 409, 'edição desactualizada não substitui a comissão');
    console.log('Pedido e pagamento (BR-06)');
    const orderBody = { quote_id: qn.data.quote_id, recipient_name: 'Dino Destinatário', recipient_phone: '843000001', category: 'documentos', description: 'Envelope A4', payment_method: 'sandbox', declaration_accepted: true, quantity: 1, declared_value_mt: 500, fragile: false };
    ok((await api('POST', '/orders', { token: cli.token, body: orderBody })).status === 400, 'sem Idempotency-Key é rejeitado');
    ok((await api('POST', '/orders', { token: cli.token, body: { ...orderBody, declaration_accepted: false }, idem: 'pedido-semdecl' })).status === 400, 'sem declaração do remetente não submete');
    const o1 = await api('POST', '/orders', { token: cli.token, body: orderBody, idem: 'pedido-0001' });
    const o1b = await api('POST', '/orders', { token: cli.token, body: orderBody, idem: 'pedido-0001' });
    ok(o1.status === 201 && o1.data.status === 'AGUARDA_PAGAMENTO' && /^\d{4}$/.test(o1.data.delivery_code), 'pedido criado, aguarda pagamento, código de entrega gerado');
    ok(o1b.status === 200 && o1b.data.id === o1.data.id, 'repetição com a mesma chave devolve o mesmo pedido');
    ok((await api('POST', '/orders', { token: cli.token, body: orderBody, idem: 'pedido-0002' })).status === 409, 'cotação já usada não cria segundo pedido');
    const orderId = o1.data.id;
    const alerts = async token => (await api('GET','/alerts',{token})).data;
    ok((await api('GET','/alerts')).status === 401, 'avisos exigem uma sessão');
    ok((await alerts(adminToken)).length===0, 'não há oferta enquanto o pagamento estiver pendente');
    const restore = await api('PUT', '/admin/commission', { token: adminToken, body: {
      platform_bps: currentCommission.platform_bps, version: changed.data.version, reason: 'Repor a comissão para os pedidos seguintes',
    } });
    ok(restore.status === 200 && o1.data.price_cents === qn.data.total_cents, 'a divisão do valor não aumenta o pagamento do cliente');
    const deliveryCode = o1.data.delivery_code;
    const pickupCode = o1.data.pickup_code;
    ok(/^\d{4}$/.test(pickupCode) && o1.data.has_pickup_code, 'código de recolha gerado e guardado só como hash');

    const pi = await api('POST', '/payments/intents', { token: cli.token, body: { order_id: orderId, provider: 'sandbox', msisdn: '842000001' }, idem: 'pag-0001' });
    ok(pi.status === 201 && pi.data.status === 'pending', 'tentativa de pagamento criada no servidor');
    ok((await api('POST', '/payments/intents', { token: cli.token, body: { order_id: orderId, provider: 'sandbox', msisdn: '842000001' }, idem: 'pag-0002' })).status === 409, 'segunda cobrança em paralelo bloqueada');
    const ev = JSON.stringify({ event_id: 'evt-1', intent_id: pi.data.id, status: 'succeeded', amount_cents: pi.data.amount_cents });
    const sig = createHmac('sha256', 'segredo-teste').update(ev).digest('hex');
    const hook = (s) => fetch(`${BASE}/payments/webhook/sandbox`, { method: 'POST', headers: { 'x-levago-signature': s, 'content-type': 'application/json' }, body: ev });
    ok((await hook('assinatura-falsa')).status === 403, 'webhook com assinatura errada rejeitado');
    const h1 = await (await hook(sig)).json();
    const h2 = await (await hook(sig)).json();
    ok(h1.status === 'succeeded' && h2.duplicate === true, 'webhook duplicado é idempotente');
    const late = JSON.stringify({ event_id: 'evt-2', intent_id: pi.data.id, status: 'failed', amount_cents: pi.data.amount_cents });
    await fetch(`${BASE}/payments/webhook/sandbox`, { method: 'POST', headers: { 'x-levago-signature': createHmac('sha256', 'segredo-teste').update(late).digest('hex') }, body: late });
    const afterPay = await api('GET', `/orders/${orderId}`, { token: cli.token });
    ok(afterPay.data.status === 'PENDENTE_ATRIBUICAO' && afterPay.data.payment_status === 'succeeded', 'pagamento confirmado; falha fora de ordem não desfaz');

    console.log('Estafetas (BR-05, BR-08)');
    const adminAlerts = await alerts(adminToken);
    ok(adminAlerts.length===1 && adminAlerts[0].path==='/admin/encomendas/'+orderId &&
      (await alerts(adm.token)).length===0, 'um aviso ao ADM após confirmação, isolado da sessão de cliente');
    const deviceKey = crypto.randomUUID();
    const registerDevice = (token, key) => api('POST','/alerts/register',{token,body:{key,transport:'android',address:''}});
    const deviceAlerts = () => fetch(BASE+'/alerts/device',{headers:{'X-Alert-Key':deviceKey}});
    const extraAdmin = await login('841000001','admin');
    ok((await registerDevice(extraAdmin,deviceKey)).status===200 && (await (await deviceAlerts()).json())[0]?.id===adminAlerts[0].id,
       'Android recupera o mesmo aviso sem expor os dados da sessão');
    ok((await api('GET','/auth/me',{token:deviceKey})).status===401,'chave de avisos não dá acesso à conta');
    await api('POST','/auth/logout',{token:extraAdmin});
    ok((await deviceAlerts()).status===401, 'terminar sessão desactiva as notificações no dispositivo');
    ok((await api('POST','/alerts/register',{token:adminToken,body:{key:crypto.randomUUID(),transport:'web',
      address:'https://example.org',auth:'A'.repeat(22),p256dh:'B'.repeat(87)}})).status===400, 'recusa destinos que não são de Web Push');
    let receipt;
    if (!workers) {
      const keyPair = await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
      const webDevice = {key:crypto.randomUUID(),transport:'web',address:'https://fcm.googleapis.com/fcm/send/levago-mock',
        auth:randomBytes(16).toString('base64url'),p256dh:Buffer.from(await crypto.subtle.exportKey('raw',keyPair.publicKey)).toString('base64url')};
      const reg = await api('POST','/alerts/register',{token:adminToken,body:webDevice});
      ok(reg.status===200, 'autorizar o navegador para avisos');
      for(let tries=0;tries<50 && !receipt;tries++) {
        const rows = (await adminSql(dbUrl, 'SELECT receipt FROM alert_deliveries WHERE event_id=$1 AND next_attempt IS NULL',[adminAlerts[0].id])).rows;
        receipt = rows[0]?.receipt;
        if (!receipt) await new Promise(resolve=>setTimeout(resolve,100));
      }
      ok(receipt && (await api('POST','/alerts/display',{body:{receipt}})).data.id===adminAlerts[0].id,
        'o envio Web Push simulado entrega um recibo válido apenas para a oferta actual');
    }
    const webKeys = (await api('GET','/alerts/web-key',{token:adminToken})).data;
    ok(webKeys.publicKey?.length===87 && Object.keys(webKeys).length===1,'a chave privada de Web Push não sai da API');
    const c1 = await register('Elias Estafeta', '845000001', 'estafeta');
    const c2 = await register('Fátima Estafeta', '845000002', 'estafeta');
    for (const c of [c1, c2]) {
      const ap = await api('POST', '/courier/apply', { token: c.token, body: { link_type: 'independente', vehicle_kind: 'motorizada', plate: 'ABC-123-MP', ownership: 'particular', capacity_kg: 15, consent: true } });
      c.app = ap.data;
    }
    ok((await api('POST', '/courier/availability', { token: c1.token, body: { online: true } })).status === 403, 'candidato pendente não fica online');
    for (const c of [c1, c2]) {
      const reviewApp = () => api('POST', `/admin/applications/${c.app.application_id}/review`, { token: adminToken, body: { decision: 'approved', reason: 'Documentos verificados' } });
      const reviewVehicle = () => api('POST', `/admin/vehicles/${c.app.vehicle_id}/review`, { token: adminToken, body: { status: 'approved' } });
      const required = ['bi', 'foto', 'carta_conducao', 'livrete'];
      ok((await reviewVehicle()).status === 409, 'veículo sem documentos aprovados fica pendente');
      for (const kind of required) {
        const form = new FormData();
        form.set('kind', kind);
        form.set('file', new Blob([PNG], { type: 'image/png' }), 'teste.png');
        if (kind === 'livrete') form.set('vehicle_id', c.app.vehicle_id);
        const doc = await api('POST', '/courier/documents', { token: c.token, form });
        ok(doc.status === 201, `candidato envia ${kind}`);
        if (kind === 'livrete') ok((await reviewVehicle()).status === 409, 'livrete por conferir bloqueia a motorizada');
        ok((await api('POST', `/admin/documents/${doc.data.id}/review`, { token: adminToken, body: { status: 'approved', reason: 'Conferido no teste' } })).status === 200, `admin aprova ${kind}`);
      }
      ok((await reviewApp()).status === 409, 'candidatura aguarda vistoria do seu veículo');
      ok((await reviewVehicle()).status === 200, 'veículo aprovado após os documentos');
      ok((await reviewApp()).status === 200, 'candidatura aprovada após vistoria');
      c.token = await login(c === c1 ? '845000001' : '845000002', 'estafeta');
      ok((await api('POST', '/courier/availability', { token: c.token, body: { online: true } })).status === 200, `${c.user.name} aprovado e online`);
    }
    const bike = await register('Candidata Bicicleta', '845000003', 'estafeta');
    const applyBike = await api('POST', '/courier/apply', { token: bike.token, body: { link_type: 'independente', vehicle_kind: 'bicicleta', ownership: 'particular', capacity_kg: 5, consent: true } });
    const bikeView = () => api('GET', `/admin/couriers/${bike.user.id}`, { token: adminToken });
    ok((await bikeView()).data.vehicles[0].missing_docs.join(',') === 'bi,foto', 'bicicleta só exige BI e fotografia');
    for (const kind of ['bi', 'foto']) {
      const form = new FormData();
      form.set('kind', kind);
      form.set('file', new Blob([PNG], { type: 'image/png' }), 'teste.png');
      const doc = await api('POST', '/courier/documents', { token: bike.token, form });
      await api('POST', `/admin/documents/${doc.data.id}/review`, { token: adminToken, body: { status: 'approved', reason: 'Conferido no teste' } });
    }
    ok((await api('POST', `/admin/vehicles/${applyBike.data.vehicle_id}/review`, { token: adminToken, body: { status: 'approved' } })).status === 200, 'bicicleta aprovada com BI e fotografia');
    ok((await api('POST', `/admin/applications/${applyBike.data.application_id}/review`, { token: adminToken, body: { decision: 'rejected' } })).status === 200, 'candidatura recusada sem motivo');
    const rejection = (await adminSql(dbUrl, 'SELECT body FROM notifications WHERE event_id = $1', [`courier_app:${applyBike.data.application_id}:rejected`])).rows[0];
    ok(rejection?.body && !/undefined|null|motivo/i.test(rejection.body), 'notificação de recusa sem justificação');
    const retry = await api('POST', '/courier/apply', { token: bike.token, body: { link_type: 'independente', vehicle_kind: 'motorizada', plate: 'TESTE-2', ownership: 'particular', capacity_kg: 10, consent: true } });
    ok((await api('GET', '/courier/me', { token: bike.token })).data.application.vehicle_id === retry.data.vehicle_id, 'nova candidatura indica o seu próprio veículo');
    const updateBike = (id, plate) => api('PATCH', '/courier/vehicles/' + id, {token:bike.token,body:{capacity_kg:9,plate}});
    ok((await updateBike(applyBike.data.vehicle_id)).status===409,'candidato não altera o veículo de uma candidatura já encerrada');
    ok((await updateBike(retry.data.vehicle_id,'   ')).status===400,'não se pode apagar a matrícula da motorizada');
    ok((await updateBike(retry.data.vehicle_id,'TESTE-3')).status===200 &&
      (await bikeView()).data.vehicles.find(v=>v.id===retry.data.vehicle_id)?.plate==='TESTE-3', 'candidato corrige a matrícula da motorizada em análise');
    ok((await api('POST', `/admin/applications/${retry.data.application_id}/review`, { token: adminToken, body: { decision: 'approved', reason: 'Tentar usar a bicicleta anterior' } })).status === 409, 'a bicicleta aprovada anteriormente não libera a candidatura da motorizada');

    ok((await alerts(c1.token))[0]?.path==='/estafeta/tarefa/'+orderId && (await alerts(c2.token)).length===1 &&
      (await alerts(cli.token)).length===0,'oferta aos dois estafetas elegíveis, sem aviso prematuro ao cliente');
    await api('POST','/courier/availability',{token:c1.token,body:{online:false}});
    ok((await alerts(c1.token)).length===0,'não envia ofertas ao estafeta offline');
    await api('POST','/courier/availability',{token:c1.token,body:{online:true}});
    const avail = await api('GET', '/courier/orders/available', { token: c1.token });
    const offer = avail.data.items.find((x) => x.id === orderId);
    ok(!!offer && offer.dropoff_area && !offer.recipient, 'pedido disponível mostra só zona aproximada do destino');
    ok(offer.earning_cents === Math.round(afterPay.data.price_cents * 8766 / 10000), 'oferta mantém a parte de 87,66% fixada na criação do pedido');

    console.log('Aceite atómico (M3)');
    const [a1, a2] = await Promise.all([
      api('POST', `/courier/orders/${orderId}/accept`, { token: c1.token }),
      api('POST', `/courier/orders/${orderId}/accept`, { token: c2.token }),
    ]);
    if (receipt) {
      ok((await api('POST','/alerts/display',{body:{receipt}})).status===204,'recibo atrasado já não mostra uma oferta aceite');
      await api('POST','/alerts/disable',{token:adminToken});
    }
    const acceptedAlerts = await alerts(cli.token);
    ok(acceptedAlerts.length===1 && acceptedAlerts[0].body==='A sua encomenda foi aceite.' &&
      acceptedAlerts[0].path==='/cliente/encomendas/'+orderId && Object.keys(acceptedAlerts[0]).sort().join(',')==='body,id,path,title'
      && (await alerts(adminToken)).length===0 && (await alerts(c2.token)).length===0, 'um só aviso de aceite ao cliente sem códigos e sem oferta caducada');
    const winner = a1.status === 200 ? c1 : c2;
    const other0 = a1.status === 200 ? c2 : c1;
    ok([a1.status, a2.status].sort().join(',') === '200,409', 'dois estafetas em simultâneo: só um aceita');
    const loser = winner === c1 ? c2 : c1;
    ok((await api('GET', `/courier/orders/${orderId}`, { token: loser.token })).status === 404, 'o outro estafeta deixa de ver o pedido');

    console.log('Recolha, transporte e entrega (BR-09)');
    ok((await api('POST', `/courier/orders/${orderId}/deliver`, { token: winner.token, body: { code: deliveryCode, checklist: [] } })).status === 409, 'não entrega sem recolher');
    const insp = { packaging_condition: 'intacta', external_match: 'sim', seal_code: 'LACRE-001' };
    ok((await api('POST', `/courier/orders/${orderId}/pickup`, { token: winner.token, body: { ...insp, pickup_code: pickupCode } })).data.error === 'fotos', 'recolha sem fotografia é rejeitada');
    const ph1 = await photo(winner.token);
    const sendFile = async (path, token, bytes, type, fields = {}) => {
      const form = new FormData();
      for (const [k,v] of Object.entries(fields)) form.append(k,v);
      form.append('file', new Blob([bytes], {type}), 'ficheiro');
      return api('POST', path, {token, form});
    };
    const pdf = Buffer.from('%PDF-1.4\n%%EOF');
    const incidentFile = await sendFile('/courier/proofs/upload', winner.token, pdf, 'application/octet-stream');
    ok(incidentFile.status === 201, 'aceita anexo PDF de ocorrência enviado sem tipo pelo Android');
    ok((await api('POST', `/courier/orders/${orderId}/pickup`, { token: winner.token, body: { ...insp, pickup_code: pickupCode, photo_keys:[incidentFile.data.photo_key] } })).data.error === 'fotos',
      'um PDF não substitui a fotografia da recolha');
    const report = await api('POST', `/courier/orders/${orderId}/incident`, {
      token: winner.token, body: { kind:'outro', description:'Anexo da ocorrência do estafeta', photo_keys:[incidentFile.data.photo_key] },
    });
    ok(report.status===201 && !!report.data.protocol, 'o estafeta anexa um PDF à ocorrência da sua tarefa');
    ok((await sendFile('/courier/documents',winner.token,PNG,'application/octet-stream',{kind:'outro'})).status===201, 'ficheiro de candidatura sem tipo reconhecido pelos bytes');
    ok((await sendFile('/courier/documents',winner.token,Buffer.from('texto'),'image/jpeg',{kind:'outro'})).status===400, 'recusa texto apresentado como fotografia');
    ok((await sendFile('/evidence/upload',cli.token,Buffer.alloc(0),'image/png')).status===400, 'recusa provas vazias');
    ok((await sendFile('/profile/photo',cli.token,pdf,'application/pdf')).status===400, 'fotografia do perfil não admite PDF');
    ok((await sendFile('/profile/photo',cli.token,PNG,'application/octet-stream')).status===200, 'guarda a fotografia do titular');
    ok((await api('GET','/profile/photo',{token:winner.token})).status===404, 'outra conta não acede à fotografia do titular');
    ok((await api('GET','/profile/photo')).status===401, 'fotografia de perfil exige sessão');
    ok((await api('DELETE','/profile/photo',{token:cli.token})).status===200 && (await api('GET','/profile/photo',{token:cli.token})).status===404, 'o titular consegue remover a fotografia');
    ok((await api('POST', `/courier/orders/${orderId}/pickup`, { token: other0.token, body: { ...insp, pickup_code: pickupCode, photo_keys: [ph1] } })).status === 404, 'estafeta não atribuído não confirma recolha alheia');
    const wrongPick = pickupCode === '0000' ? '1111' : '0000';
    ok((await api('POST', `/courier/orders/${orderId}/pickup`, { token: winner.token, body: { ...insp, pickup_code: wrongPick, photo_keys: [ph1] } })).data.error === 'codigo_errado', 'código de recolha errado não muda o estado');
    const pk = await api('POST', `/courier/orders/${orderId}/pickup`, { token: winner.token, body: { ...insp, pickup_code: pickupCode, photo_keys: [ph1], measured_weight_kg: 1 } });
    ok(pk.status === 200 && pk.data.status === 'RECOLHIDO', 'recolha confirmada com inspecção, foto e código do remetente');
    ok((await api('POST', `/courier/orders/${orderId}/pickup`, { token: winner.token, body: { ...insp, pickup_code: pickupCode, photo_keys: [ph1] } })).data.status === 'RECOLHIDO', 'repetir o toque não cria segunda recolha');
    ok((await adminSql(dbUrl, `SELECT count(*)::int AS n FROM custody_events WHERE order_id = '${orderId}' AND event_type = 'recolha_confirmada'`)).rows[0].n === 1, 'um só evento de custódia de recolha');
    ok(!(await api('GET', `/orders/${orderId}`, {token:cli.token})).data.courier_location, 'aceitação e recolha sem enviar localização');
    ok((await api('POST', '/courier/location', { token:winner.token, body:{order_id:'outra-tarefa',lat:-17.87,lon:36.89} })).data.stored === false, 'não partilha posição de uma tarefa anterior');
    await api('POST', '/courier/location', { token: winner.token, body: { order_id:orderId, lat: -17.87, lon: 36.89 } });
    ok((await api('POST', `/courier/orders/${orderId}/start`, { token: winner.token })).status === 200, 'em transporte');
    const track = await api('GET', `/orders/${orderId}`, { token: cli.token });
    ok(track.data.courier_location && track.data.courier?.name === winner.user.name.split(' ')[0], 'cliente vê posição e primeiro nome do estafeta');
    const wrong = deliveryCode === '0000' ? '1111' : '0000';
    ok((await api('POST', `/courier/orders/${orderId}/deliver`, { token: winner.token, body: { code: wrong, seal_code: 'LACRE-001' } })).data.error === 'codigo_errado', 'código errado rejeitado');
    ok((await api('POST', `/courier/orders/${orderId}/deliver`, { token: winner.token, body: { code: deliveryCode } })).data.error === 'lacre', 'entrega pede o lacre registado na recolha');
    ok((await api('POST', `/courier/orders/${orderId}/deliver`, { token: winner.token, body: { code: deliveryCode, packaging_condition: 'intacta', recipient_verdict: 'sem_anomalias', seal_code: 'lacre-001' } })).status === 200, 'entrega finalizada com código válido e lacre igual');
    ok((await api('POST', `/courier/orders/${orderId}/deliver`, { token: winner.token, body: { code: deliveryCode, checklist: [] } })).status === 409, 'entrega não se finaliza duas vezes');
    const done = await api('GET', `/orders/${orderId}`, { token: cli.token });
    ok(done.data.status === 'ENTREGUE' && !done.data.courier_location, 'estado final ENTREGUE e localização deixa de ser exposta');
    ok(done.data.events.map((e) => e.to_status).join('>') === 'AGUARDA_PAGAMENTO>PENDENTE_ATRIBUICAO>ACEITE>RECOLHIDO>EM_TRANSPORTE>ENTREGUE', 'linha temporal completa reconstituída (BR-10)');
    ok((await api('GET', `/orders/${orderId}/receipt`, { token: cli.token })).data.code === o1.data.code, 'comprovativo disponível');
    const earn = await api('GET', '/courier/earnings?period=day', { token: winner.token });
    ok(earn.data.total === offer.earning_cents && earn.data.entries.length === 1, 'extrato do estafeta concilia com a entrega');
    ok((await api('POST', `/admin/orders/${orderId}/status`, { token: adminToken, body: { to: 'CANCELADO', reason: 'teste' } })).status === 409, 'admin não altera estado final');
    ok(done.data.custody.map((x) => x.event_type).join('>') === 'recolha_confirmada>entrega_confirmada', 'cliente vê a cadeia de custódia');
    let immutable = false;
    try { await adminSql(dbUrl, `DELETE FROM custody_events WHERE order_id = '${orderId}'`); } catch { immutable = true; }
    let evidenceSafe = false;
    try { await adminSql(dbUrl, `DELETE FROM file_blobs WHERE key = '${ph1}'`); } catch { evidenceSafe = true; }
    ok(immutable && evidenceSafe, 'eventos de custódia e fotos de prova não se apagam');

    console.log('Isolamento (BR-05)');
    const other = await register('Gil Outro', '846000001');
    ok((await api('GET', `/orders/${orderId}`, { token: other.token })).status === 404, 'cliente não vê pedido alheio');
    ok((await api('GET', '/orders', { token: other.token })).data.items.length === 0, 'lista só com pedidos próprios');

    console.log('Reembolso com dupla validação');
    const q2 = await api('POST', '/quotes', { token: cli.token, body: { pickup: A, dropoff: B, weight_kg: 1, service_type: 'normal' } });
    const o2 = await api('POST', '/orders', { token: cli.token, body: { ...orderBody, quote_id: q2.data.quote_id }, idem: 'pedido-0003' });
    const pi2 = await api('POST', '/payments/intents', { token: cli.token, body: { order_id: o2.data.id, provider: 'sandbox', msisdn: '842000001' }, idem: 'pag-0003' });
    await api('POST', `/payments/intents/${pi2.data.id}/simulate`, { token: cli.token, body: { outcome: 'succeeded' } });
    ok((await api('POST', `/orders/${o2.data.id}/cancel`, { token: cli.token, body: { reason: 'Já não preciso' } })).status === 200, 'cliente cancela antes do aceite');
    const pays = await api('GET', '/admin/payments', { token: adminToken });
    const refund = pays.data.refunds.find((r) => r.intent_id === pi2.data.id);
    ok(!!refund && refund.status === 'requested', 'cancelamento pago gera pedido de reembolso');
    ok((await api('POST', `/admin/refunds/${refund.id}/decide`, { token: admin2Token, body: { decision: 'approved' } })).status === 200, 'outro admin aprova o reembolso');
    const cancelled = await api('GET', `/orders/${o2.data.id}`, { token: cli.token });
    ok(cancelled.data.payment_status === 'refunded', 'pedido fica reembolsado');

    console.log('Subscrição (BR-07)');
    const plan = await api('POST', '/admin/plans', { token: adminToken, body: { name: 'Plano Teste', price_cents: 50000, period_days: 30, deliveries_included: 1, max_weight_kg: 15, service_types: ['normal'] } });
    await api('POST', `/admin/plans/${plan.data.id}/status`, { token: adminToken, body: { status: 'published', reason: 'Teste' } });
    const sub = await api('POST', '/subscriptions', { token: cli.token, body: { plan_id: plan.data.id } });
    const normalTrip = { pickup: A, dropoff: B, weight_kg: 1, service_type: 'normal' };
    const beforeActivation = await api('POST', '/quotes', { token: cli.token, body: normalTrip });
    ok(beforeActivation.data.total_cents > 0 && !beforeActivation.data.covered_by_subscription, 'subscrição pendente não impede uma viagem avulsa');
    const spi = await api('POST', '/payments/intents', { token: cli.token, body: { subscription_id: sub.data.id, provider: 'sandbox', msisdn: '842000001' }, idem: 'pag-sub-1' });
    await api('POST', `/payments/intents/${spi.data.id}/simulate`, { token: cli.token, body: { outcome: 'succeeded' } });
    await testLiveIsolation(dbUrl, cli.user.id, orderId, sub.data.id);
    const stale = await api('POST', '/orders', { token: cli.token, body: { ...orderBody, quote_id: beforeActivation.data.quote_id }, idem: 'stale-paid-0001' });
    ok(stale.status === 409 && stale.data.error === 'saldo_alterado', 'não cobra a cotação anterior à activação do pacote');
    const outside = await api('POST', '/quotes', { token: cli.token, body: { ...normalTrip, service_type: 'expressa' } });
    ok(outside.data.total_cents > 0 && !outside.data.covered_by_subscription && outside.data.plan_remaining === 1, 'serviço fora do pacote tem preço avulso e conserva saldo');
    const q3 = await api('POST', '/quotes', { token: cli.token, body: normalTrip });
    const secondQuote = await api('POST', '/quotes', { token: cli.token, body: normalTrip });
    ok(q3.data.covered_by_subscription && q3.data.total_cents === 0 && q3.data.plan_remaining === 1, 'cotação coberta pela subscrição');
    const candidates = [q3, secondQuote].map((q, i) => ({ token: cli.token, body: { ...orderBody, quote_id: q.data.quote_id, payment_method: 'subscricao' }, idem: 'pedido-0004-' + i }));
    const raced = await Promise.all(candidates.map(args => api('POST', '/orders', args)));
    ok(raced.filter(r => r.status === 201).length === 1 && raced.some(r => r.status === 409 && r.data.error === 'saldo_alterado'), 'dois pedidos concorrentes não gastam duas vezes a última viagem');
    const o3 = raced.find(r => r.status === 201) ?? raced[0];
    ok(o3.data.status === 'PENDENTE_ATRIBUICAO' && o3.data.payment_status === 'not_required', 'pedido coberto vai directo para atribuição');
    const replayTrip = await api('POST', '/orders', candidates[raced.indexOf(o3)]);
    ok(replayTrip.status === 200 && replayTrip.data.id === o3.data.id, 'repetir pedido incluído não duplica viagem');
    ok((await api('GET', '/home', {token: cli.token})).data.subscription.remaining === 0, 'saldo correcto após a última viagem');
    const q4 = await api('POST', '/quotes', { token: cli.token, body: { pickup: A, dropoff: B, weight_kg: 1, service_type: 'normal' } });
    ok(!q4.data.covered_by_subscription && q4.data.total_cents > 0, 'benefício consumido uma só vez');

    ok((await api('POST', '/courier/orders/'+o3.data.id+'/decline', {token:winner.token})).status===200 &&
      !(await alerts(winner.token)).some(a=>a.path.endsWith(o3.data.id)) &&
      !(await api('GET','/courier/orders/available',{token:winner.token})).data.items.some(o=>o.id===o3.data.id) &&
      (await alerts(loser.token)).some(a=>a.path.endsWith(o3.data.id)), 'recusar uma oferta aberta não a retira aos outros estafetas');
    console.log('Atribuição manual pelo Admin');
    const changeLink = (who,previous,link_type,token=adminToken) =>
      api('POST','/admin/couriers/'+who.user.id+'/link',{token,body:{previous,link_type}});
    ok((await changeLink(loser,'independente','interno',admin2Token)).status===403,'o ADM comum não pode alterar o vínculo');
    ok((await changeLink(loser,'independente','interno')).status===200 &&
       (await changeLink(loser,'independente','proprio')).status===409,'a alteração individual rejeita uma ficha antiga');
    const busy = await api('POST', `/admin/orders/${o3.data.id}/assign`, { token: adminToken, body: { courier_id: loser.user.id, reason: 'Mais próximo' } });
    ok(busy.status === 200, 'admin atribui pedido a estafeta elegível');
    ok((await alerts(loser.token)).some(a=>a.path.endsWith(o3.data.id) && a.body.includes('atribuída')) &&
      !(await alerts(adminToken)).some(a=>a.path.endsWith(o3.data.id)), 'atribuição directa alerta apenas o destinatário');
    const offered = await api('GET', '/courier/orders/available', { token: loser.token });
    ok((await changeLink(loser,'interno','independente')).status===409,'a tarefa atribuída protege o vínculo em vigor');
    ok(offered.data.items.some((x) => x.id === o3.data.id && x.internal && x.earning_cents===0),'o interno vê a oferta sem comissão');
    ok(offered.data.items.some((x) => x.id === o3.data.id && x.offered_to_me), 'estafeta vê a tarefa atribuída');
    const audit = await api('GET', '/admin/audit?entity=order', { token: adminToken });
    ok(audit.data.some((a) => a.action === 'order.assign' && a.reason === 'Mais próximo'), 'acção administrativa auditada com motivo');

    console.log('Relatórios');
    const dash = await api('GET', '/admin/dashboard', { token: adminToken });
    ok(dash.data.orders.total >= 3 && dash.data.orders.delivered === 1, 'dashboard com totais reais');
    const internalStep = (step,body={}) => api('POST', '/courier/orders/'+o3.data.id+'/'+step, {token:loser.token,body});
    const beforeTrip = (await api('GET','/wallet',{token:adminToken})).data.summary.available;
    ok((await internalStep('accept')).status===200,'interno aceita a viagem atribuída');
    const collect = await internalStep('pickup',{...insp,seal_code:'INTERNO-02',pickup_code:o3.data.pickup_code,
      photo_keys:[await photo(loser.token)],measured_weight_kg:1});
    ok(collect.status===200 && (await internalStep('start')).status===200,'interno recolhe e inicia o transporte');
    const deliveredInternal = await internalStep('deliver',{code:o3.data.delivery_code,packaging_condition:'intacta',
      recipient_verdict:'sem_anomalias',seal_code:'INTERNO-02'});
    const personalTrips = await api('GET','/wallet/trips',{token:loser.token});
    const trail = personalTrips.data.entries.find(row=>row.code===o3.data.code);
    ok(deliveredInternal.status===200 && trail?.amount_cents===0 && trail.courier_link_type==='interno' &&
      (await api('GET','/wallet',{token:adminToken})).data.summary.available===beforeTrip,
      'viagem interna concluída gera histórico sem retirar comissão à plataforma');
    ok((await changeLink(loser,'interno','independente')).status===200 &&
      (await api('GET','/wallet/trips',{token:loser.token})).data.entries.find(row=>row.id===trail?.id)?.courier_link_type==='interno',
      'uma mudança posterior não reescreve o histórico de viagens');
    const csv = await fetch(`${BASE}/admin/orders/export.csv`, { headers: { authorization: `Bearer ${adminToken}` } });
    ok(csv.headers.get('content-type')?.startsWith('text/csv') && (await csv.text()).includes(o1.data.code), 'exportação CSV');


    {
    console.log('Pagamentos manuais M-Pesa e e-Mola');
    const curPay = (await api('GET', '/admin/settings', { token: adminToken })).data.settings.find((x) => x.key === 'payments')?.value ?? {};
    ok((await api('PUT', '/admin/settings/payments', { token: adminToken, body: { value: { ...curPay, mpesa_enabled: true, mpesa_number: '' }, reason: 'Ligar sem número' } })).status === 200 && (await api('GET', '/config')).data.payment_methods.mpesa === false, 'M-Pesa sem número de recepção fica escondido');
    ok((await api('PUT', '/admin/settings/payments', { token: adminToken, body: { value: { ...curPay, mpesa_enabled: true, emola_enabled: true, mpesa_number: '841234567', emola_number: '861234567', account_name: 'LevaGo Lda' }, reason: 'Pagamentos manuais' } })).status === 200, 'super-admin liga M-Pesa e e-Mola manuais');
    ok((await api('GET', '/config')).data.payment_methods.mpesa === true, 'M-Pesa aparece com número configurado');
    const mq = await api('POST', '/quotes', { token: cli.token, body: { pickup: A, dropoff: B, weight_kg: 1, service_type: 'normal' } });
    const mo = await api('POST', '/orders', { token: cli.token, body: { ...orderBody, quote_id: mq.data.quote_id, payment_method: 'mpesa' }, idem: 'pedido-mpesa-1' });
    ok(mo.status === 201 && mo.data.status === 'AGUARDA_PAGAMENTO', 'encomenda M-Pesa aguarda pagamento');
    const mixed = await api('POST', '/payments/intents', { token: cli.token, body: { order_id: mo.data.id, provider: 'sandbox', msisdn: '842000001' }, idem: 'pag-mixed' });
    ok(mixed.status === 409 && mixed.data.error === 'ambiente_pagamento', 'uma encomenda M-Pesa não aceita uma simulação');
    const mpi = await api('POST', '/payments/intents', { token: cli.token, body: { order_id: mo.data.id, provider: 'mpesa', msisdn: '842000001' }, idem: 'pag-mpesa-1' });
    const wrong = JSON.stringify({ event_id:'evt-wrong-provider', intent_id:mpi.data.id, status:'succeeded', amount_cents:mpi.data.amount_cents });
    const cross = await fetch(`${BASE}/payments/webhook/sandbox`, {method:'POST',body:wrong,headers:{'x-levago-signature':createHmac('sha256','segredo-teste').update(wrong).digest('hex')}});
    ok(cross.status === 400 && (await cross.json()).error==='provedor_divergente', 'um webhook de teste assinado não confirma M-Pesa');
    ok(mpi.status === 201 && mpi.data.manual?.number === '841234567' && mpi.data.manual.reference === mo.data.code, 'cliente recebe número, valor e referência para transferir');
    ok((await api('POST', `/admin/payments/${mpi.data.id}/manual-review`, { token: adminToken, body: { decision: 'confirmar', reason: 'Vi no extracto' } })).status === 400, 'não confirma sem código da transacção');
    ok((await api('POST', `/payments/intents/${mpi.data.id}/manual-reference`, { token: cli.token, body: { txn_ref: 'ABC12XYZ9' } })).status === 200, 'cliente indica o código da transacção');
    ok((await api('GET', `/orders/${mo.data.id}`, { token: cli.token })).data.status === 'AGUARDA_PAGAMENTO', 'código indicado pelo cliente não confirma o pagamento');
    ok((await api('POST', `/admin/payments/${mpi.data.id}/manual-review`, { token: admin2Token, body: { decision: 'confirmar', reason: 'Vi no extracto' } })).status === 403, 'admin sem papel financeiro não confirma pagamentos');
    ok((await api('POST', `/admin/payments/${mpi.data.id}/manual-review`, { token: adminToken, body: { decision: 'confirmar' } })).status === 200, 'super-admin confirma o pagamento sem justificação');
    ok((await api('GET', `/orders/${mo.data.id}`, { token: cli.token })).data.status === 'PENDENTE_ATRIBUICAO', 'pedido avança depois da confirmação');
    ok((await api('POST', `/admin/payments/${mpi.data.id}/manual-review`, { token: adminToken, body: { decision: 'confirmar', reason: 'de novo' } })).status === 409, 'confirmação não se repete');
    const mq2 = await api('POST', '/quotes', { token: cli.token, body: { pickup: A, dropoff: B, weight_kg: 1, service_type: 'normal' } });
    const mo2 = await api('POST', '/orders', { token: cli.token, body: { ...orderBody, quote_id: mq2.data.quote_id, payment_method: 'mpesa' }, idem: 'pedido-mpesa-2' });
    const mpi2 = await api('POST', '/payments/intents', { token: cli.token, body: { order_id: mo2.data.id, provider: 'mpesa', msisdn: '842000001' }, idem: 'pag-mpesa-2' });
    ok((await api('POST', `/payments/intents/${mpi2.data.id}/manual-reference`, { token: cli.token, body: { txn_ref: 'abc12xyz9' } })).status === 409, 'o mesmo código de transacção não paga dois pedidos');
    await api('POST', `/payments/intents/${mpi2.data.id}/manual-reference`, { token: cli.token, body: { txn_ref: 'FAKE00001' } });
    ok((await api('POST', `/admin/payments/${mpi2.data.id}/manual-review`, { token: adminToken, body: { decision: 'rejeitar' } })).data.status === 'failed', 'pagamento rejeitado sem justificação');

    console.log('Protecção da encomenda e cadeia de custódia');
    const sq = await api('POST', '/quotes', { token: cli.token, body: { pickup: A, dropoff: B, weight_kg: 1, service_type: 'normal' } });
    const so = await api('POST', '/orders', { token: cli.token, body: { ...orderBody, quote_id: sq.data.quote_id }, idem: 'pedido-seg-1' });
    const sspi = await api('POST', '/payments/intents', { token: cli.token, body: { order_id: so.data.id, provider: 'sandbox', msisdn: '842000001' }, idem: 'pag-seg-1' });
    await api('POST', `/payments/intents/${sspi.data.id}/simulate`, { token: cli.token, body: { outcome: 'succeeded' } });
    ok((await api('POST', `/courier/orders/${so.data.id}/accept`, { token: winner.token })).status === 200, 'estafeta aceita novo pedido');
    const sp1 = await photo(winner.token);
    const blocked = await api('POST', `/courier/orders/${so.data.id}/pickup`, { token: winner.token, body: { packaging_condition: 'aberta', external_match: 'nao_verificavel', photo_keys: [sp1], notes: 'Fita rasgada' } });
    ok(blocked.data.status === 'RECOLHA_BLOQUEADA' && /^OC-/.test(blocked.data.incident), 'embalagem aberta suspende a recolha e abre ocorrência');
    ok((await api('POST', `/courier/orders/${so.data.id}/start`, { token: winner.token })).status === 409, 'recolha suspensa não segue para transporte');
    ok((await api('POST', `/orders/${so.data.id}/cancel`, { token: cli.token, body: { reason: 'quero' } })).status === 409, 'cliente não cancela durante a análise');
    ok((await api('POST', `/admin/orders/${so.data.id}/status`, { token: adminToken, body: { to: 'ACEITE', reason: 'Remetente reembalou com fita nova' } })).status === 200, 'admin autoriza retomar a recolha, com motivo');
    const sp2 = await photo(winner.token);
    ok((await api('POST', `/courier/orders/${so.data.id}/pickup`, { token: winner.token, body: { packaging_condition: 'intacta', external_match: 'sim', photo_keys: [sp1], pickup_code: so.data.pickup_code } })).data.error === 'fotos', 'foto já usada como prova não se reutiliza');
    ok((await api('POST', `/courier/orders/${so.data.id}/pickup`, { token: winner.token, body: { packaging_condition: 'intacta', external_match: 'sim', seal_code: 'L-777', photo_keys: [sp2], pickup_code: so.data.pickup_code } })).data.status === 'RECOLHIDO', 'recolha retomada');
    await api('POST', `/courier/orders/${so.data.id}/start`, { token: winner.token });
    const sdWrong = so.data.delivery_code === '0000' ? '1111' : '0000';
    for (let k = 0; k < 3; k++) await api('POST', `/courier/orders/${so.data.id}/deliver`, { token: winner.token, body: { code: sdWrong, packaging_condition: 'intacta', recipient_verdict: 'sem_anomalias', seal_code: 'L-777' } });
    const sp3 = await photo(winner.token);
    const sealBad = await api('POST', `/courier/orders/${so.data.id}/deliver`, { token: winner.token, body: { photo_keys: [sp3], code: so.data.delivery_code, packaging_condition: 'intacta', recipient_verdict: 'sem_anomalias', seal_code: 'L-000' } });
    ok(sealBad.data.status === 'FALHA_ENTREGA', 'lacre diferente impede a entrega e regista falha');
    ok((await api('GET', `/orders/${so.data.id}`, { token: cli.token })).data.status === 'FALHA_ENTREGA', 'pedido não fica entregue');
    const cph = await photo(cli.token, '/evidence/upload');
    const inc1 = await api('POST', `/orders/${so.data.id}/incidents`, { token: cli.token, body: { category: 'aberto_violado', description: 'O destinatário diz que a caixa chegou aberta', photo_keys: [cph] }, idem: 'reclama-0001' });
    const inc1b = await api('POST', `/orders/${so.data.id}/incidents`, { token: cli.token, body: { category: 'aberto_violado', description: 'O destinatário diz que a caixa chegou aberta' }, idem: 'reclama-0001' });
    ok(inc1.status === 201 && inc1b.data.id === inc1.data.id, 'reclamação com protocolo, sem duplicar ao repetir');
    ok((await api('POST', `/orders/${so.data.id}/incidents`, { token: other.token, body: { category: 'outro', description: 'tentativa alheia' }, idem: 'reclama-0002' })).status === 404, 'outro cliente não reclama pedido alheio');
    const list = await api('GET', '/admin/security/incidents', { token: adminToken });
    ok(list.data.items.filter((x) => x.order_id === so.data.id).length === 3, 'centro de ocorrências mostra as 3 ocorrências do pedido');
    const dossier = await api('GET', `/admin/security/incidents/${inc1.data.id}`, { token: adminToken });
    ok(dossier.data.custody.length >= 3 && dossier.data.inspections.length === 3 && dossier.data.evidence.length === 4, 'dossiê com custódia, inspecções e provas');
    ok(dossier.data.order.otp.validated === false && dossier.data.order.otp.failed_attempts === 3 && !JSON.stringify(dossier.data).includes(so.data.delivery_code_hash ?? 'xx-nunca'), 'dossiê mostra só o resultado do código, nunca o código');
    const evd = dossier.data.evidence[0];
    const evRes = await fetch(`${BASE}/admin/security/evidence/${evd.id}`, { headers: { authorization: `Bearer ${adminToken}` } });
    ok(evRes.status === 200 && evRes.headers.get('x-content-sha256') === evd.sha256, 'admin vê a prova com checksum');
    ok((await fetch(`${BASE}/admin/security/evidence/${evd.id}`, { headers: { authorization: `Bearer ${cli.token}` } })).status === 403, 'cliente não descarrega provas privadas');
    ok((await api('POST', `/admin/security/incidents/${inc1.data.id}/action`, { token: adminToken, body: { action: 'pedir_esclarecimento' } })).status === 400, 'pedido de esclarecimento continua a exigir uma mensagem');
    ok((await api('POST', `/admin/security/incidents/${inc1.data.id}/action`, { token: adminToken, body: { action: 'pedir_esclarecimento', body: 'Envie foto da caixa aberta, por favor.' } })).data.status === 'aguarda_provas', 'admin pede esclarecimentos');
    ok((await api('POST', `/incidents/${inc1.data.id}/reply`, { token: cli.token, body: { body: 'Já enviei a foto.' } })).status === 201, 'cliente responde');
    ok((await api('POST', `/admin/security/incidents/${inc1.data.id}/action`, { token: adminToken, body: { action: 'resolver' } })).data.status === 'resolvida', 'admin resolve a ocorrência sem texto');
    const mine = await api('GET', `/incidents/${inc1.data.id}`, { token: cli.token });
    ok(mine.data.status === 'resolvida' && mine.data.notes.some((n) => n.kind === 'decisao'), 'cliente vê a decisão');
    const risks = await api('GET', '/admin/security/risk-signals', { token: adminToken });
    const codes = risks.data.map((x) => x.rule_code);
    ok(['RECOLHA_SUSPENSA', 'LACRE_DIVERGENTE', 'OTP_FALHADO', 'CODIGO_PAGAMENTO_REPETIDO'].every((c) => codes.includes(c)), 'LevaGo Safe regista sinais para revisão humana');
    ok((await api('POST', `/admin/security/risk-signals/${risks.data[0].id}/review`, { token: adminToken, body: { status: 'descartado' } })).status === 200, 'admin descarta o sinal sem nota');
    const audit = await api('GET', `/admin/security/audit?entity=evidence`, { token: adminToken });
    ok(audit.data.items.some((x) => x.action === 'evidence.view'), 'acesso à prova fica na auditoria');
    ok((await api('GET', '/admin/security/summary', { token: adminToken })).data.by_category.length > 0, 'indicadores de segurança');
    }
    console.log('Prioridade da subscrição, saldo e tarifa por viagem');
    const pc = await register('Paula Plano', '844000002');
    const p_h0 = await api('GET', '/home', { token: pc.token });
    ok(p_h0.data.needs_plan && ['plano-basico','plano-essencial','plano-plus','plano-empresarial'].every((id) => p_h0.data.plans.some((x) => x.id === id)), 'cliente novo vê os 4 planos na página inicial');
    const basic = p_h0.data.plans.find(x => x.id === 'plano-basico');
    ok(basic.price_cents === 15000 && basic.deliveries_included === 1 && basic.period_days === 60, 'Básico de 150 MT para uma entrega, válido por 60 dias');
    const oldBasic = await api('POST','/subscriptions',{token:pc.token,body:{plan_id:basic.id}});
    await adminSql(dbUrl, `UPDATE subscriptions SET plan_snapshot=(plan_snapshot::jsonb || '{"price_cents":30000,"deliveries_included":3}'::jsonb)::text WHERE id=$1`, [oldBasic.data.id]);
    const p_s2 = await api('POST', '/subscriptions', { token: pc.token, body: { plan_id: 'plano-basico' } });
    ok(p_s2.data.id !== oldBasic.data.id && p_s2.data.amount_cents===15000, 'escolher a nova oferta não reutiliza um pagamento pendente de 300 MT');
    const p_sp2 = await api('POST', '/payments/intents', { token: pc.token, body: { subscription_id: p_s2.data.id, provider: 'sandbox', msisdn: '842000002' }, idem: 'pag-sub-2' });
    await api('POST', `/payments/intents/${p_sp2.data.id}/simulate`, { token: pc.token, body: { outcome: 'succeeded' } });
    const p_h1 = await api('GET', '/home', { token: pc.token });
    ok(!p_h1.data.needs_plan && p_h1.data.subscription.remaining === 1, 'com plano activo a página inicial mostra o saldo (1)');
    ok((await api('POST','/account/delete',{token:pc.token,body:{password:'segredo123',confirm_user_id:pc.user.id}})).data.error==='credito_activo',
       'viagens pagas por utilizar ficam protegidas');
    const p_qn2 = await api('POST', '/quotes', { token: pc.token, body: { pickup: A, dropoff: B, weight_kg: 1, service_type: 'normal' } });
    ok(p_qn2.data.total_cents === 0 && p_qn2.data.breakdown.plan_unit, 'Normal com plano: sem custo, desconta 1 encomenda');
    await adminSql(dbUrl, "UPDATE subscriptions SET current_period_end='2020-01-01T00:00:00.000Z' WHERE id=$1", [p_s2.data.id]);
    const expiredTrip = await api('POST', '/quotes', { token: pc.token, body: normalTrip });
    ok(expiredTrip.data.total_cents > 0 && !expiredTrip.data.covered_by_subscription, 'pacote expirado permite pagar uma viagem');
    const oldQuote = await api('POST', '/orders', { token: pc.token, body: { ...orderBody, quote_id: p_qn2.data.quote_id, payment_method: 'subscricao' }, idem: 'expired-plan-1' });
    ok(oldQuote.status === 409 && oldQuote.data.error === 'saldo_alterado', 'expiração após cotação não gera cobrança automática');
    await adminSql(dbUrl, 'UPDATE subscriptions SET current_period_end=$1 WHERE id=$2', [p_h1.data.subscription.period_end, p_s2.data.id]);
    const p_qe2 = await api('POST', '/quotes', { token: pc.token, body: { pickup: A, dropoff: B, weight_kg: 1, service_type: 'expressa' } });
    ok(p_qe2.data.total_cents === 0 && p_qe2.data.covered_by_subscription && p_qe2.data.plan_remaining === 1, 'Expressa incluída, sem suplemento');
    const p_oe2 = await api('POST', '/orders', { token: pc.token, body: { ...orderBody, quote_id: p_qe2.data.quote_id, payment_method: 'sandbox' }, idem: 'pedido-p001' });
    ok(p_oe2.data.status === 'PENDENTE_ATRIBUICAO' && p_oe2.data.payment_method === 'subscricao' && p_oe2.data.price_cents === 0, 'o servidor dá prioridade ao pacote mesmo se receber método de pagamento');
    const p_pe2 = await api('POST', '/payments/intents', { token: pc.token, body: { order_id: p_oe2.data.id, provider: 'sandbox', msisdn: '842000002' }, idem: 'pag-p001' });
    ok(p_pe2.status === 409 && p_pe2.data.error === 'pagamento_desnecessario', 'API impede cobrança de uma viagem do pacote');
    ok((await api('GET', '/home', { token: pc.token })).data.subscription.remaining === 0, 'Expressa desconta 1 viagem');
    const p_ce2 = await api('POST', `/orders/${p_oe2.data.id}/cancel`, { token: pc.token, body: { reason: 'Mudei de ideias' } });
    const p_h2 = await api('GET', '/home', { token: pc.token });
    ok(p_ce2.data.status === 'CANCELADO' && p_h2.data.subscription.remaining === 1 && p_h2.data.express_credits === 0, 'cancelar antes da recolha devolve só a viagem');
    await adminSql(dbUrl, "UPDATE pricing_versions SET status='retired' WHERE id='pricing-test-1'");
    const noRates = (await api('GET', '/config')).data;
    const unpriced = await api('POST', '/quotes', {token: cli.token, body: normalTrip});
    ok(!noRates.pricing_published && !noRates.trip_rates.length && unpriced.status === 503, 'não se inventam preços quando falta o tarifário por viagem');
    const p_qr = await api('POST', '/quotes', { token: pc.token, body: { pickup: A, dropoff: B, weight_kg: 1, service_type: 'normal' } });
    ok(p_qr.status === 200 && p_qr.data.total_cents === 0 && p_qr.data.pricing_version == null, 'subscrição funciona sem tarifa publicada');
    await adminSql(dbUrl, "UPDATE pricing_versions SET status='published' WHERE id='pricing-test-1'");
    const p_bad1 = await api('POST', '/orders', { token: pc.token, body: { ...orderBody, quote_id: p_qr.data.quote_id, payment_method: 'subscricao', order_kind: 'recolha' }, idem: 'pedido-p003' });
    ok(p_bad1.status === 400, 'recolha exige os dados do estabelecimento');
    const p_or1 = await api('POST', '/orders', { token: pc.token, body: { ...orderBody, quote_id: p_qr.data.quote_id, payment_method: 'subscricao', order_kind: 'recolha', pickup_details: { establishment_type: 'farmacia', establishment_name: 'Farmácia Central', order_ref: 'F-12', paid_confirmed: true } }, idem: 'pedido-p004' });
    ok(p_or1.status === 201 && p_or1.data.order_kind === 'recolha' && p_or1.data.pickup_details.establishment_name === 'Farmácia Central', '«Pedir recolha» criado com o plano');

    ok((await api('POST', `/orders/${p_or1.data.id}/cancel`, {token:pc.token,body:{reason:'Recolha retirada'}})).data.status==='CANCELADO','cancelar a recolha repõe a entrega do Básico');
    console.log('Testes por função e por ecrã');
    const ids = await testarFuncoes({ api, ok, register, login, photo, adminSql, dbUrl, adminToken, admin2Token, cli, winner, orderId, orderBody, pc, BASE });
    const phoneOnly = {name:'Conta SMS de teste', phone:'844222608', password:'conta-teste123',
      app:'cliente', consent_terms:true, consent_privacy:true, legal_version:'2026-12-07'};
    const sms = await api('POST','/auth/register/start',{body:phoneOnly});
    ok(sms.status === 201 && sms.data.token && !sms.data.verification_id, 'Registo directo também funciona apenas com telemóvel');
    const checks = await adminSql(dbUrl, "SELECT COUNT(*)::int AS n FROM phone_verifications WHERE purpose = 'register'");
    ok(checks.rows[0].n === 0, 'Registo com ou sem e-mail não gera códigos');
    const reset = await api('POST','/auth/reset/start',{body:{phone:phoneOnly.phone}});
    const resetDone = await api('POST','/auth/reset/finish',{body:{verification_id:reset.data.verification_id,code:reset.data.dev_code,password:'nova-conta123'}});
    ok(resetDone.status === 200, 'Conta sem e-mail recupera o acesso com o código SMS');
    await testarConfigPaySuite({ok,api,adminToken,admin2Token,clientToken:cli.token,workers,adminSql,dbUrl});
    await testarWallet({ok,api,BASE,adminToken,admin2Token,cli,winner,adminSql,dbUrl,workers});
    if (!workers) await testarPaySuite({ok,api,BASE,register,adminToken,admin2Token,orderBody,A,B,adminSql,dbUrl,otherCustomer:cli.token});
    await testCourierRegistration({api, adminToken, admin2Token, cli, login, ok, PNG});
    if (process.env.E2E_SCREENS !== '0') {
      console.log('Testes de ecrã (browser)');
      await testarEcras({ ok, api, pc, other, adminSql, dbUrl, admin2Token, PNG, apiOrigin: `http://127.0.0.1:${PORT}`, cli, winner, adminToken, bike, reviewVehicleId: retry.data.vehicle_id, orderId, ...ids });
    }
  } catch (e) {
    failures++;
    console.error(e);
    console.error(log.slice(-3000));
  } finally {
    try { process.kill(-dev.pid, 'SIGTERM'); } catch {}
    await new Promise((r) => setTimeout(r, 500));
    await adminSql(ADMIN_URL, `DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`).catch(() => {});
  }
  console.log(failures ? `\n${failures} verificação(ões) falharam.` : '\nTodas as verificações passaram.');
  process.exit(failures ? 1 : 0);
}

main();
