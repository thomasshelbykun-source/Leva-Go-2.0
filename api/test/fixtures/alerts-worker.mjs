import { deliverAlerts } from '../../src/lib/order-alerts.ts';
import { base64url } from 'jose';

export default {
  async fetch(req) {
    const pair = await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
    const p256dh = base64url.encode(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey)));
    const auth = base64url.encode(crypto.getRandomValues(new Uint8Array(16)));
    let stored;
    const done = [];
    const event = {app:'admin',event_id:'test',order_id:'1',kind:'PENDENTE_ATRIBUICAO',code:'LG111',receipt:crypto.randomUUID()};
    const rows = [
      {...event,device_id:'browser',transport:'web',address:'https://fcm.googleapis.com/fcm/send/levago-mock',credentials:JSON.stringify({p256dh,auth})},
      {...event,device_id:'phone',transport:'android',address:'token'},
    ];
    const DB = {prepare:sql=>({bind:(...args)=>({
      first:async()=>stored, all:async()=>({results:rows}), run:async()=>{
        if (sql.includes('INSERT INTO alert_vapid')) stored={public_key:args[0],private_key:args[1]};
        if (sql.includes('SET next_attempt=NULL')) done.push(args[0]);
      },
    })})};
    await deliverAlerts({FCM_SERVICE_ACCOUNT:await req.text(),DB});
    return Response.json(done.sort());
  },
};
