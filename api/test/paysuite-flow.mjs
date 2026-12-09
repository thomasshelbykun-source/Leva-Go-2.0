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
  const wrongSecret = await write({version:state.version, enabled:false, webhook:'https://outra-app.example/webhook'});
  ok(wrongSecret.status === 400 && wrongSecret.data.error === 'webhook', 'um URL colado como segredo é rejeitado antes de gravar');
  const first = {version: state.version, enabled: false, token: panelToken};
  ok((await write(first, admin2Token)).status === 403 && (await write(first, clientToken)).status === 403, 'só super-admin pode gravar chaves');
  if (workers) ok((await write({version:state.version,enabled:true})).status === 400, 'não activa PaySuite sem token');
  const tokenOnly = await write(first);
  ok(tokenOnly.status === 200 && tokenOnly.data.token_set && !tokenOnly.data.ready, 'guarda um campo com o fornecedor desligado');
  ok((await write({...first, webhook: panelWebhook})).status === 409, 'edição antiga não substitui as chaves novas');
  let version = tokenOnly.data.version;
  if (workers) {
    const apiOnly = await write({version, enabled:true});
    ok(apiOnly.status === 200 && apiOnly.data.ready && !apiOnly.data.webhook_set, 'activa as consultas com o token da LevaGo e sem segredo do webhook');
    version = apiOnly.data.version;
    const unsigned = await api('POST','/payments/webhook/paysuite',{body:{event:'payment.success'}});
    ok(unsigned.status === 403, 'sem segredo o webhook continua a rejeitar notificações');
  }
  const complete = await write({version, enabled: true, webhook: panelWebhook, token: ''});
  ok(complete.status === 200 && complete.data.token_set && complete.data.webhook_set && complete.data.ready, 'segundo campo conserva o token e activa a PaySuite');
  const publicConfig = (await api('GET', '/config')).data;
  ok(publicConfig.payment_methods.paysuite === true, 'API pública reflecte a activação');
  const stored = (await adminSql(dbUrl, 'SELECT api_token,webhook_secret FROM paysuite_config ORDER BY version DESC LIMIT 1')).rows[0];
  const audit = (await adminSql(dbUrl, "SELECT before_json,after_json FROM audit_logs WHERE action='paysuite.update'")).rows;
  const payloads = JSON.stringify([await readConfig(), publicConfig, (await api('GET','/admin/settings',{token:adminToken})).data, audit, stored]);
  const prefix = new URL(dbUrl).password ? 'v1.db.' : 'v1.key.';
  ok(stored.api_token.startsWith(prefix) && stored.webhook_secret.startsWith(prefix) && audit.length === (workers ? 3 : 2) &&
     !payloads.includes(panelToken) && !payloads.includes(panelWebhook), 'base, auditoria e respostas nunca devolvem as chaves em claro');
  if (workers) {
    const off = await write({version: complete.data.version, enabled: false});
    ok(!off.data.ready && !(await api('GET', '/config')).data.payment_methods.paysuite, 'desligar retira o checkout sem apagar as credenciais');
  }
}

export async function testarPaySuite({ok, api, BASE, register, adminToken, admin2Token, orderBody, A, B, adminSql, dbUrl, otherCustomer}) {
  const phone = '845222411';
  const {token} = await register('Cliente de teste PaySuite', phone);
  const post = (path, body, idem) => api('POST', path, {token, body, idem});
  const quote = await post('/quotes', {pickup:A,dropoff:B,weight_kg:1,service_type:'expressa'});
  const order = await post('/orders', {...orderBody, quote_id:quote.data.quote_id, payment_method:'paysuite'}, 'paysuite-order');
  const plan = await post('/subscriptions',{plan_id:'plano-basico'});
  const resumed = await post('/subscriptions',{plan_id:'plano-basico'});
  ok(plan.status === 201 && resumed.data.id === plan.data.id, 'Reabrir um pacote pendente conserva o mesmo pagamento');
  const switcher = await register('Troca de pacote', '845222413');
  const choose = plan_id => api('POST', '/subscriptions', {token:switcher.token, body:{plan_id}});
  const basic = await choose('plano-basico');
  const started = await api('POST', '/payments/intents', {token:switcher.token, idem:'troca-basico',
    body:{provider:'paysuite',subscription_id:basic.data.id,msisdn:'845222413'}});
  const same = await choose('plano-basico');
  const plus = await choose('plano-plus');
  const previous = await api('GET', '/subscriptions/'+basic.data.id, {token:switcher.token});
  ok(started.status === 201 && same.data.checkout_url === started.data.checkout_url && plus.status === 201 &&
    plus.data.id !== basic.data.id && previous.data.status === 'cancelled', 'Trocar um pacote com checkout aberto mantém o histórico e permite pagar o novo');
  await adminSql(dbUrl, "UPDATE payment_intents SET updated_at='2020-01-01' WHERE id=$1", [started.data.id]);
  await api('GET','/payments/intents/'+started.data.id,{token:switcher.token});
  const refunds = await adminSql(dbUrl, 'SELECT amount_cents FROM refunds WHERE intent_id=$1', [started.data.id]);
  ok(refunds.rows.length === 1 && refunds.rows[0].amount_cents === started.data.amount_cents,
    'Recebimento tardio do pacote substituído encaminhado para reembolso integral');
  // O prestador de teste usa estes dois preços para simular a perda de resposta
  // depois de abrir o checkout e a falta de ligação antes de o abrir.
  for (const cents of [31101, 31102]) {
    const phoneRecovery = '8460' + cents;
    const account = await register('Teste de recuperação', phoneRecovery);
    const call = (method, path, body, idem) => api(method,path,{token:account.token,body,idem});
    const sub = await call('POST','/subscriptions',{plan_id:'plano-basico'});
    await adminSql(dbUrl, `UPDATE subscriptions SET plan_snapshot=jsonb_set(plan_snapshot::jsonb,'{price_cents}','${cents}')::text WHERE id='${sub.data.id}'`);
    const input = {subscription_id:sub.data.id,provider:'paysuite',msisdn:phoneRecovery};
    const initial = await call('POST','/payments/intents',input,'abertura-'+cents);
    ok(initial.status === 202 && initial.data.status === 'pending' && !initial.data.checkout_url,'abertura incerta devolve a referência do cliente '+cents);
    const iid = initial.data.id;
    await adminSql(dbUrl, `UPDATE payment_intents SET created_at='2020-01-01' WHERE id='${iid}'`);
    const path = '/payments/intents/'+iid;
    const resume = () => call('POST',path+'/resume',{});
    ok((await post(path+'/resume',{})).status === 404, 'outro cliente não pode retomar '+cents);
    if (cents === 31102) {
      ok((await resume()).status === 503 && !(await call('GET',path)).data.checkout_url,'consulta indisponível conserva a tentativa sem abrir um checkout');
    }
    const first = await resume();
    ok(first.data.message?.includes('procura continua'), 'continua a procurar na página seguinte '+cents);
    const back = await resume();
    const recovered = (await call('GET',path)).data;
    ok(back.status === 200 && recovered.id === iid && recovered.status === 'pending' && recovered.checkout_url?.startsWith('https://checkout.example.test/'), 'recupera o link da mesma tentativa '+cents);
    ok((await resume()).status === 200 && (await call('GET',path)).data.checkout_url === recovered.checkout_url, 'voltar a carregar mantém o link '+cents);
    const row = await adminSql(dbUrl, `SELECT (SELECT count(*) FROM payment_intents WHERE subscription_id='${sub.data.id}') AS intents,
      (SELECT count(*) FROM payment_transactions WHERE intent_id='${iid}') AS charges`);
    ok(Number(row.rows[0].intents)===1 && Number(row.rows[0].charges)===0,'abrir o link não confirma cobrança '+cents);
  }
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
    const age = async () => {
      await adminSql(dbUrl, `UPDATE payment_intents SET updated_at='2020-01-01', created_at='2020-01-01' WHERE id='${intent.data.id}'`);
    };
    if (key === 'order_id') {
      const foreign = JSON.stringify({event:'payment.success',data:{id:providerId,reference:'UQorder1'}});
      const notify = sig => fetch(BASE+'/payments/webhook/paysuite', {method:'POST', body:foreign, headers:{'X-Signature':sig}});
      const ignored = await notify(createHmac('sha256',panelWebhook).update(foreign).digest('hex'));
      ok(ignored.status === 200 && (await ignored.json()).ignored && (await notify('')).status === 403, 'a mesma assinatura permite ignorar com segurança o evento de outra aplicação');
      await adminSql(dbUrl, `UPDATE orders SET created_at='2020-01-01' WHERE id='${id}'`);
      const sweep = () => api('GET','/internal/housekeeping',{token:'agenda-apenas-do-teste'});
      for (const condition of ['indisponível', 'pendente']) {
        await age();
        const result = await sweep();
        const subject = await api('GET','/orders/'+id,{token});
        ok(result.status === 200 && subject.data.status === 'AGUARDA_PAGAMENTO', 'pedido com mais de 30 minutos aguarda a PaySuite ' + condition);
      }
      await age();
      await sweep();
      ok((await api('GET','/orders/'+id,{token})).data.status === 'PENDENTE_ATRIBUICAO', 'tarefa periódica confirma o pedido sem webhook e com o telemóvel fechado');
    }
    if (key === 'subscription_id') {
      const state = (await api('GET', endpoint, {token: adminToken})).data;
      const rotated = await api('PUT', endpoint, {token:adminToken,body:{version:state.version,enabled:false,token:'novo-token-teste',webhook:'novo-webhook-teste'}});
      ok(rotated.status === 200 && !rotated.data.ready, 'desliga e troca credenciais após abrir o checkout');
      await age();
      const path = '/payments/intents/'+intent.data.id;
      ok((await api('GET',path,{token:otherCustomer})).status === 404, 'apenas o cliente titular pode consultar a tentativa');
      const reopened = await api('GET',path,{token});
      ok(reopened.status === 200 && reopened.data.status === 'succeeded', 'reabrir confirma automaticamente o pacote com a chave original e sem webhook');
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
