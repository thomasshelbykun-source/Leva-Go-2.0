import { afterEach, expect, it, vi } from 'vitest';
import { base64url, exportPKCS8, generateKeyPair } from 'jose';
import { deliverAlerts, orderAlert, pushEndpoint } from '../src/lib/order-alerts.js';
import type { Env } from '../src/lib/core.js';

afterEach(() => vi.unstubAllGlobals());

const event = { app:'estafeta' as const, event_id:'event', kind:'PENDENTE_ATRIBUICAO', order_id:'order', code:'LG-1' };

it('rejeita endereços arbitrários mesmo se incluírem o nome do serviço de push', () => {
  expect(pushEndpoint('https://fcm.googleapis.com/fcm/send/123')).toBe(true);
  for (const url of ['http://web.push.apple.com/test','https://web.push.apple.com.exemplo.org/test',
    'https://fcm.googleapis.com@localhost/fcm/send/a','https://fcm.googleapis.com/v1/projects/x/messages:send',
    'https://updates.push.services.mozilla.com:8080/a']) expect(pushEndpoint(url)).toBe(false);
});

it('limita as notificações aos modelos de encomenda, sem texto livre ou contactos', () => {
  const input = {...event, note:'PIN 123456',phone:'+258841234567'};
  expect(orderAlert(input).path).toBe('/estafeta/tarefa/order');
  expect(orderAlert({...input,app:'cliente'})).toEqual({
    title:'LevaGo · LG-1',id:'event',path:'/cliente/encomendas/order',body:'A sua encomenda foi aceite.',
  });
});

it('envia Web Push cifrado e sinal FCM sem dados da encomenda, só com transportes simulados', async () => {
  const pair = await crypto.subtle.generateKey({ name:'ECDH',namedCurve:'P-256' },true,['deriveBits']);
  const key = base64url.encode(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey)));
  const account = await generateKeyPair('RS256',{extractable:true});
  const endpoint = 'https://fcm.googleapis.com/fcm/send/test';
  const rows = [
    {...event,device_id:'phone',transport:'android',address:'token-test'},
    {...event,receipt:crypto.randomUUID(),device_id:'browser',transport:'web',address:endpoint,credentials:JSON.stringify({
      auth:base64url.encode(crypto.getRandomValues(new Uint8Array(16))),p256dh:key,
    })},
  ];
  let vapid: unknown;
  const confirmed: string[] = [];
  const env = {
    FCM_SERVICE_ACCOUNT:JSON.stringify({client_email:'test@example.test',project_id:'test',private_key:await exportPKCS8(account.privateKey)}),
    DB:{prepare:(sql:string)=>({bind:(...args:string[])=>({
      all:async()=>({results:rows}),
      first:async()=>vapid,
      run:async()=>{
        if(sql.includes('INSERT INTO alert_vapid')) vapid={public_key:args[0],private_key:args[1]};
        if(sql.includes('SET next_attempt=NULL')) confirmed.push(args[0]);
      },
    })})},
  } as unknown as Env;
  const fake = vi.fn(async (url:string, _options:RequestInit) => url.includes('oauth2.')
    ? Response.json({access_token:'temporary'}) : new Response(null,{status:201}));
  vi.stubGlobal('fetch',fake);
  await deliverAlerts(env);
  expect(confirmed.sort()).toEqual(['browser','phone']);
  const web = fake.mock.calls.find(([url])=>url===endpoint)![1];
  expect(web.redirect).toBe('manual');
  expect(new Headers(web.headers).get('content-encoding')).toBe('aes128gcm');
  expect(new Headers(web.headers).get('authorization')).toMatch(/^vapid /);
  expect(Buffer.from(web.body as Uint8Array).includes('LG-1')).toBe(false);
  const android = fake.mock.calls.find(([url])=>url.endsWith('/messages:send'))![1];
  expect(new Headers(android.headers).get('Authorization')).toBe('Bearer temporary');
  const message = JSON.parse(String(android.body)).message;
  expect(message.data).toEqual({event:'orders'});
  expect(message.android.restricted_package_name).toBe('mz.levago.levago.nova');
});
