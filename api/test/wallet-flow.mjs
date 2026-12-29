import { createHmac, randomUUID } from 'node:crypto';
export async function testarWallet({ ok, api, BASE, adminToken, admin2Token, cli, winner, adminSql, dbUrl, workers }) {
  console.log('Carteiras individuais e conta principal');
  const password = 'segredo123';
  const get = (token, query = '') => api('GET', '/wallet' + query, { token });
  const post = (token, path, body = {}, idem = randomUUID()) => api('POST', '/wallet/' + path, { token, body, idem });
  const available = async (token) => (await get(token)).data.summary.available;
  const make = (token, kind, amount_cents, idem, extra = {}) =>
    post(token, 'operations', { kind, amount_cents, password, ...extra }, idem);
  const check = (token, id) => post(token, id + '/check');
  ok((await get(admin2Token)).status === 403 && (await get()).status === 401, 'só o super admin consulta a conta principal');
  ok(
    (await post(cli.token, 'sync')).status === 403 && (await post(cli.token, 'earnings')).status === 403,
    'cliente sem acesso à importação e aos ganhos'
  );
  ok((await available(cli.token)) === 0, 'pagamentos de compras não creditam a carteira pessoal');
  const settings = '/admin/settings/paysuite';
  const toggle = async (enabled) =>
    api('PUT', settings, { token: adminToken, body: { enabled, version: (await get(adminToken)).data.version } });
  if (workers) await toggle(true);
  const version = (await get(adminToken)).data.version;
  const access = (token, enabled) => post(token, 'access', { enabled, version, password });
  ok(
    (await make(cli.token, 'deposit', 100)).status === 409 && (await access(admin2Token, true)).status === 403,
    'nova chave em modo de consulta e protegida de administradores comuns'
  );
  ok(
    (await access(adminToken, true)).data.enabled && (await get(cli.token)).data.enabled,
    'super admin pode activar as operações'
  );
  ok((await make(cli.token, 'withdrawal', 100)).status === 409, 'não permite sacar sem saldo');
  ok(
    (await make(cli.token, 'withdrawal', 100, undefined, { password: 'incorrecta' })).status === 403,
    'palavra-passe obrigatória para sacar'
  );
  const sql = (s, params = []) => adminSql(dbUrl, s, params);
  await sql("INSERT INTO earnings_ledger (id,courier_id,kind,amount_cents) VALUES ($1,$2,'ajuste',7100)", [
    randomUUID(),
    winner.user.id,
  ]);
  const gains = (await get(winner.token)).data.earnings;
  const claim = (amount_cents) => post(winner.token, 'earnings', { amount_cents });
  ok(
    (await claim(gains + 1)).status === 409 && (await available(winner.token)) === 0,
    'ganhos que mudaram exigem nova confirmação'
  );
  const claims = await Promise.all([claim(gains), claim(gains)]);
  ok(
    gains > 0 && claims.filter((x) => x.status === 201).length === 1 && (await available(winner.token)) === gains,
    'ganhos transferidos uma vez mesmo em concorrência'
  );
  ok(
    (await api('POST', '/admin/payouts', { token: adminToken, body: { courier_id: winner.user.id, reference: 'SEGUNDA' } }))
      .status === 400,
    'ganhos transferidos impedem segunda liquidação'
  );
  if (workers) {
    await toggle(false);
    return;
  }
  const initial = await available(adminToken);
  const idem = randomUUID();
  const deps = await Promise.all([make(cli.token, 'deposit', 10000, idem), make(cli.token, 'deposit', 10000, idem)]);
  const deposit = deps[0].data;
  ok(
    deps[1].data.id === deposit.id && deposit.id && (await available(cli.token)) === 0,
    'um depósito com duas tentativas só cria uma referência, sem crédito antecipado'
  );
  ok((await make(cli.token, 'deposit', 10001, idem)).status === 409, 'não troca o valor ao reutilizar a referência');
  ok((await check(winner.token, deposit.id)).status === 404, 'estafeta não pode tocar num depósito alheio');
  const hook = async (event, row, valid = true) => {
    const body = JSON.stringify({ event, data: { id: row.provider_id, reference: row.reference } });
    const signature = createHmac('sha256', 'webhook-do-painel-de-teste').update(body).digest('hex');
    return fetch(BASE + '/payments/webhook/paysuite', {
      method: 'POST',
      body,
      headers: { 'X-Signature': valid ? signature : 'errada' },
    });
  };
  const find = async (id) => (await sql('SELECT * FROM wallet_operations WHERE id=$1', [id])).rows[0];
  const row = await find(deposit.id);
  ok(
    row.checkout_url.startsWith('https://paysuite.tech/') && (await hook('payment.success', row, false)).status === 403,
    'checkout com assinatura inválida rejeitada'
  );
  await Promise.all([hook('payment.success', row), hook('payment.success', row), check(cli.token, row.id)]);
  ok(
    (await available(cli.token)) === 10000 && (await available(adminToken)) === initial,
    'crédito único após confirmação e fundos pessoais protegidos'
  );
  const pair = await Promise.all([make(cli.token, 'withdrawal', 7000), make(cli.token, 'withdrawal', 7000)]);
  const w = pair.find((x) => x.status === 201)?.data;
  ok(
    w?.status === 'review' && pair.some((x) => x.status === 409) && (await available(cli.token)) === 3000,
    'duas reservas simultâneas não gastam o mesmo saldo'
  );
  const review = (token, id, decision = 'approve') => post(token, id + '/review', { decision, password });
  ok(
    (await review(admin2Token, w.id)).status === 403 && (await review(cli.token, w.id)).status === 403,
    'só super admin decide um levantamento'
  );
  const decisions = await Promise.all([review(adminToken, w.id), review(adminToken, w.id)]);
  ok(
    decisions.filter((x) => x.status === 200).length === 1 && (await find(w.id)).phone === '842000001',
    'aprovação única para o número registado'
  );
  const payout = await find(w.id);
  await hook('payout.success', payout);
  ok(
    (await find(w.id)).status === 'succeeded' && (await available(cli.token)) === 3000,
    'o levantamento confirmado mantém um débito único'
  );
  const denied = await make(cli.token, 'withdrawal', 2000);
  await review(adminToken, denied.data.id, 'decline');
  ok((await available(cli.token)) === 3000, 'recusa liberta o valor reservado');
  const top = await make(adminToken, 'deposit', 50000);
  await check(adminToken, top.data.id);
  ok((await available(adminToken)) === initial + 50000, 'depósito administrativo confirmado entra na conta principal');
  const withdraw = (amount) =>
    make(adminToken, 'withdrawal', amount, undefined, { phone: '861234567', holder: 'Titular Teste' });
  ok(
    (await withdraw(500)).data.status === 'failed' && (await available(adminToken)) === initial + 50000,
    'recusa da PaySuite liberta reserva'
  );
  const lost = await withdraw(600);
  ok(lost.data.status === 'pending' && !(await find(lost.data.id)).provider_id, 'falha da rede mantém a reserva');
  await check(adminToken, lost.data.id);
  ok(
    (await find(lost.data.id)).status === 'succeeded' && (await available(adminToken)) === initial + 49400,
    'encontra o envio pela referência sem novo POST'
  );
  const first = await post(adminToken, 'sync');
  ok(
    first.data.find((i) => i.resource === 'payments').more &&
      (await post(adminToken, 'sync', { resources: ['outro'] })).status === 400,
    'só sincroniza as páginas e os recursos autorizados'
  );
  await post(adminToken, 'sync', { resources: ['payments'] });
  const remote = (await get(adminToken, '?view=paysuite')).data;
  const local = (await get(adminToken)).data.summary;
  ok(
    local.fee_bps === 600 && local.admin_deposits === 50000 &&
      ['gross_sales', 'processing_fees', 'available'].every((key) => Number.isInteger(local[key]) && local[key] === remote.summary[key]) &&
      !('gross_sales' in (await get(cli.token)).data.summary) && !('processing_fees' in (await get(winner.token)).data.summary),
    'o limite e as taxas são locais nos dois extractos e exclusivos do ADM'
  );
  ok(
    remote.summary.received === 250000 &&
      remote.summary.sent === 7600 &&
      remote.history.length === 3 &&
      !JSON.stringify(remote).includes('861234567'),
    'extracto paginado da chave sem duplicação ou beneficiários'
  );
  ok(
    (await available(adminToken)) === initial + 49400 && (await available(cli.token)) === 3000,
    'o extracto externo não autoriza levantamentos indevidos'
  );
  ok((await make(adminToken, 'withdrawal', 700)).status === 400, 'não envia para um destino administrativo implícito');
  const mismatch = await withdraw(700);
  ok(
    (await check(adminToken, mismatch.data.id)).status === 409 &&
      (await find(mismatch.data.id)).status === 'pending' &&
      (await available(adminToken)) === initial + 48700,
    'destino divergente mantém a reserva por confirmar'
  );
  const wrong = await make(cli.token, 'deposit', 915);
  ok(
    (await check(cli.token, wrong.data.id)).status === 409 && (await available(cli.token)) === 3000,
    'montante divergente não credita a carteira'
  );
  const refundBody = JSON.stringify({
    event: 'refund.success',
    data: { id: 'RF001', payment_id: row.provider_id, amount: 99999 },
  });
  const signed = createHmac('sha256', 'webhook-do-painel-de-teste').update(refundBody).digest('hex');
  const refund = () =>
    fetch(BASE + '/payments/webhook/paysuite', { method: 'POST', body: refundBody, headers: { 'X-Signature': signed } });
  const refunded = await Promise.all([refund(), refund()]);
  ok(
    refunded.every((res) => res.ok) &&
      (await available(cli.token)) === 2800 &&
      (await available(adminToken)) === initial + 48700,
    'reembolso confirmado pela API deduz só o valor verificado, uma única vez'
  );
  ok(
    (await api('POST', '/account/delete', { token: cli.token, body: { password, confirm_user_id: cli.user.id } })).data.error === 'carteira_activa',
    'não perde fundos ao eliminar uma conta com saldo'
  );
  const personal = await get(cli.token, '?view=paysuite');
  ok(
    !personal.data.history.length &&
      !personal.data.queue.length &&
      personal.data.entries.every((m) => m.scope === 'cliente'),
    'pedido de extracto global do cliente fica limitado à própria conta'
  );
}
