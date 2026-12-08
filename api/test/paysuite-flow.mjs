import { createHmac } from 'node:crypto';

const endpoint = '/admin/settings/paysuite';
const panelToken = 'token-do-painel-de-teste';
const panelWebhook = 'webhook-do-painel-de-teste';

export async function testarConfigPaySuite({ok, api, adminToken, admin2Token, clientToken, workers, adminSql, dbUrl}) {
  const readConfig = () => api('GET', endpoint, {token: adminToken}).then(r => r.data);
  const write = (body, token = adminToken) => api('PUT', endpoint, {token, body});
  const state = await readConfig();
  ok(state.version === 1 && state.ready === !workers, 'configuração inicial respeita as credenciais já instaladas');
  ok((await api('GET', endpoint, {token: clientToken})).status === 403, 'cliente não acede ao cofre');
  const first = {version: state.version, enabled: false, token: panelToken};
  ok((await write(first, admin2Token)).status === 403 && (await write(first, clientToken)).status === 403, 'só super-admin pode gravar chaves');
  if (workers) ok((await write({...first, enabled: true})).status === 400, 'não activa PaySuite sem o segredo do webhook');
  const tokenOnly = await write(first);
  ok(tokenOnly.status === 200 && tokenOnly.data.token_set && !tokenOnly.data.ready, 'guarda um campo com o fornecedor desligado');
  ok((await write({...first, webhook: panelWebhook})).status === 409, 'edição antiga não substitui as chaves novas');
  const complete = await write({version: tokenOnly.data.version, enabled: true, webhook: panelWebhook, token: ''});
  ok(complete.status === 200 && complete.data.token_set && complete.data.webhook_set && complete.data.ready, 'segundo campo conserva o token e activa a PaySuite');
  const publicConfig = (await api('GET', '/config')).data;
  ok(publicConfig.payment_methods.paysuite === true, 'API pública reflecte a activação');
  const stored = (await adminSql(dbUrl, 'SELECT api_token,webhook_secret FROM paysuite_config WHERE version=3')).rows[0];
  const audit = (await adminSql(dbUrl, "SELECT before_json,after_json FROM audit_logs WHERE action='paysuite.update'")).rows;
  const payloads = JSON.stringify([await readConfig(), publicConfig, (await api('GET','/admin/settings',{token:adminToken})).data, audit, stored]);
  const prefix = new URL(dbUrl).password ? 'v1.db.' : 'v1.key.';
  ok(stored.api_token.startsWith(prefix) && stored.webhook_secret.startsWith(prefix) && audit.length === 2 &&
     !payloads.includes(panelToken) && !payloads.includes(panelWebhook), 'base, auditoria e respostas nunca devolvem as chaves em claro');
  if (workers) {
    const off = await write({version: complete.data.version, enabled: false});
    ok(!off.data.ready && !(await api('GET', '/config')).data.payment_methods.paysuite, 'desligar retira o checkout sem apagar as credenciais');
  }
}

export async function testarPaySuite({ok, api, BASE, register, adminToken, admin2Token, orderBody, A, B}) {
  const phone = '845222411';
  const {token} = await register('Cliente de teste PaySuite', phone);
  const post = (path, body, idem) => api('POST', path, {token, body, idem});
  const quote = await post('/quotes', {pickup:A,dropoff:B,weight_kg:1,service_type:'expressa'});
  const order = await post('/orders', {...orderBody, quote_id:quote.data.quote_id, payment_method:'paysuite'}, 'paysuite-order');
  const plan = await post('/subscriptions',{plan_id:'plano-basico'});
  const resumed = await post('/subscriptions',{plan_id:'plano-basico'});
  ok(plan.status === 201 && resumed.data.id === plan.data.id, 'Reabrir um pacote pendente conserva o mesmo pagamento');
  for (const [key, id] of [['order_id', order.data.id],['subscription_id', plan.data.id]]) {
    const body = {[key]:id, provider:'paysuite', msisdn:phone};
    const intent = await post('/payments/intents', body, 'paysuite-' + key);
    if (intent.status !== 201) throw Error('Checkout de teste falhou: ' + JSON.stringify(intent));
    const replay = await post('/payments/intents', body, 'paysuite-' + key);
    ok(replay.data.checkout_url === intent.data.checkout_url && replay.data.id === intent.data.id, 'PaySuite retoma o checkout de ' + key);
    const providerId = new URL(intent.data.checkout_url).pathname.slice(1);
    const raw = JSON.stringify({event:'payment.success',data:{id:providerId,reference:'LG'+intent.data.id.replaceAll('-','')}});
    const signature = createHmac('sha256',panelWebhook).update(raw).digest('hex');
    const callback = (sig) => fetch(BASE + '/payments/webhook/paysuite',{method:'POST',body:raw,headers:{'X-Signature':sig}});
    ok((await callback('')).status === 403,'PaySuite exige confirmação assinada para ' + key);
    if (key === 'subscription_id') {
      const state = (await api('GET', endpoint, {token: adminToken})).data;
      const rotated = await api('PUT', endpoint, {token:adminToken,body:{version:state.version,enabled:false,token:'novo-token-teste',webhook:'novo-webhook-teste'}});
      ok(rotated.status === 200 && !rotated.data.ready, 'desliga e troca credenciais após abrir o checkout');
      const check = await post('/payments/intents/'+intent.data.id+'/check', {});
      ok(check.data.status === 'succeeded', 'O cliente recupera a confirmação do pacote quando o webhook se atrasa');
    }
    const replies = await Promise.all([callback(signature),callback(signature)]);
    ok(replies.every(r=>r.status === 200),'PaySuite aceita repetição do mesmo evento para ' + key);
    const subject = await api('GET', (key === 'order_id' ? '/orders/' : '/subscriptions/') + id,{token});
    ok(subject.data.status === (key === 'order_id' ? 'PENDENTE_ATRIBUICAO' : 'active'), 'PaySuite confirma ' + key);
    const detail = () => api('GET','/admin/payments/'+intent.data.id,{token:adminToken}).then(r=>r.data);
    ok((await detail()).transactions.filter(tx=>tx.kind==='charge').length === 1,'A repetição só regista uma cobrança para ' + key);
    if (key !== 'order_id') continue;
    const total = intent.data.amount_cents;
    const amounts = [Math.floor(total/2), total-Math.floor(total/2)];
    for (const [i, amount] of amounts.entries()) {
      const rf = await api('POST','/admin/payments/'+intent.data.id+'/refunds',{token:adminToken,body:{amount_cents:amount,reason:'Reembolso parcial de teste'}});
      const base = '/admin/refunds/'+rf.data.id;
      const approved = await api('POST',base+'/decide',{token:admin2Token,body:{decision:'approved',reason:'Dupla validação'}});
      ok(approved.status === 200 && (await detail()).refunded_cents === (i===0 ? 0 : amounts[0]),'A aprovação aguarda a transferência da parcela ' + (i+1));
      const settle = await api('POST',base+'/settle',{token:admin2Token,body:{reference:'TESTE-'+i,reason:'Transferência de teste'}});
      ok(settle.status === 200 && (await detail()).refunded_cents === (i===0 ? amounts[0] : total),'Soma da devolução após a parcela ' + (i+1));
    }
    ok((await api('GET','/orders/'+id,{token})).data.payment_status === 'refunded','Duas devoluções parciais completam o reembolso do pedido');
  }
}
