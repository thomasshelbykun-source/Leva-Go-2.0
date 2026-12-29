import pg from 'pg';
import assert from 'node:assert/strict';

// Apenas na base efémera do e2e. A API noutras ligações continua a ver o Sandbox.
export async function testLiveIsolation(dbUrl, customer, order, plan) {
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  const sql = (query, args) => client.query(query, args);
  const scalar = async (query, args) => Object.values((await sql(query, args)).rows[0])[0];
  const blocked = async (query, args, code) => {
    await sql('SAVEPOINT expected_failure');
    await assert.rejects(sql(query, args), { code });
    await sql('ROLLBACK TO SAVEPOINT expected_failure');
  };
  try {
    await sql('BEGIN');
    assert.equal(await scalar('SELECT sandbox_database()'), true);
    await sql("INSERT INTO sandbox_order_ids SELECT id FROM orders WHERE payment_method='sandbox'");
    await sql('INSERT INTO sandbox_subscription_ids VALUES ($1)', [plan]);
    await sql("INSERT INTO sandbox_related_intents SELECT id FROM payment_intents WHERE provider='sandbox'");
    await sql("UPDATE system_settings SET value=jsonb_set(value::jsonb,'{sandbox_enabled}','false')::text WHERE key='payments'");
    await sql("UPDATE payment_environment SET mode='live'");
    const courier = await scalar('SELECT assigned_courier_id FROM orders WHERE id=$1', [order]);
    await sql("INSERT INTO payment_intents(id,customer_id,provider,amount_cents,msisdn,idempotency_key,status) VALUES ('real-fixture',$1,'paysuite',30000,'','real-fixture','succeeded') ON CONFLICT DO NOTHING", [customer]);
    const limit = () => scalar("SELECT wallet_available('admin',NULL)::int");
    assert.equal(await limit(), 28200);
    const totals = async () => (await sql(`SELECT fee_bps, gross_sales::int, processing_fees::int, available::int
      FROM wallet_admin_summary`)).rows[0];
    assert.deepEqual(await totals(), { fee_bps: 600, gross_sales: 30000, processing_fees: 1800, available: 28200 });

    // A reserva só existe nesta transacção de teste. Não há chamadas ao prestador.
    await sql('SAVEPOINT fees');
    const reserve = `INSERT INTO wallet_operations(id,reference,owner_id,scope,kind,amount_cents,status,idem,paysuite_version,phone,holder,method)
      VALUES ('out-test','LGW-test',$1,'admin','withdrawal',$2,'pending','out-test',1,'841234567','Teste','mpesa')`;
    await blocked(reserve, [customer,28201], 'P0001');
    await sql(reserve, [customer,28200]);
    assert.equal(await limit(), 0);
    await sql("UPDATE wallet_operations SET status='failed' WHERE id='out-test'");
    assert.equal(await limit(), 28200);
    // Duas taxas de 6,54 centavos arredondam individualmente para 7 centavos cada.
    await sql(`INSERT INTO payment_intents(id,customer_id,provider,amount_cents,msisdn,idempotency_key,status)
      SELECT 'fee-'||i,$1,'paysuite',109,'','fee-'||i,status
      FROM (VALUES (1,'succeeded'),(2,'succeeded'),(3,'pending'),(4,'failed')) AS samples(i,status)`, [customer]);
    assert.deepEqual(await totals(), { fee_bps: 600, gross_sales: 30218, processing_fees: 1814, available: 28404 });
    await sql('UPDATE wallet_receipt_rate SET fee_bps=500');
    assert.equal(await limit(),28404);
    await sql(`INSERT INTO payment_intents(id,customer_id,provider,amount_cents,msisdn,idempotency_key,status)
      VALUES ('season',$1,'paysuite',10000,'','season','succeeded')`, [customer]);
    assert.deepEqual(await totals(), { fee_bps: 500, gross_sales: 40218, processing_fees: 2314, available: 37904 });
    assert.equal(await limit(),37904);
    await sql('ROLLBACK TO SAVEPOINT fees');
    console.log('  ✓ Taxa por pagamento confirmado e reserva limitada ao líquido');

    assert.equal(await scalar("SELECT count(*)::int FROM payment_intents WHERE provider='sandbox'"), 0);
    assert.equal(await scalar("SELECT count(*)::int FROM invoices WHERE subscription_id=$1", [plan]), 0);
    assert.equal(await scalar('SELECT count(*)::int FROM subscriptions WHERE id=$1', [plan]), 0);
    assert.equal(await scalar('SELECT count(*)::int FROM subscription_records WHERE id=$1', [plan]), 1);
    await sql("INSERT INTO earnings_ledger(id,courier_id,order_id,kind,amount_cents) VALUES ('historic',$1,$2,'ajuste',7250) ON CONFLICT DO NOTHING", [courier,order]);
    assert.equal(await scalar("SELECT count(*)::int FROM earnings_ledger_entries WHERE id='historic'"), 1);
    assert.equal(await scalar("SELECT count(*)::int FROM earnings_ledger WHERE order_id=$1", [order]), 0);
    assert.equal(await limit(), 28200);
    await blocked("SELECT wallet_claim_earnings($1,'blocked','blocked',7250)", [courier], 'P0001');
    await blocked("INSERT INTO payment_intents(id,customer_id,provider,amount_cents,msisdn,idempotency_key) VALUES ('mock',$1,'sandbox',1,'','mock')", [customer], '23514');
    await blocked("UPDATE system_settings SET value=jsonb_set(value::jsonb,'{sandbox_enabled}','true')::text WHERE key='payments'", [], '23514');
    await sql("INSERT INTO earnings_ledger(id,courier_id,kind,amount_cents) VALUES ('real-credit',$1,'ajuste',1200)", [courier]);
    assert.equal(await limit(), 27000);
    await sql("SELECT wallet_claim_earnings($1,'real-claim','real-claim',1200)", [courier]);
    assert.equal(await scalar("SELECT wallet_id FROM earnings_ledger_entries WHERE id='historic'"), null);
    assert.equal(await scalar("SELECT wallet_available('estafeta',$1)::int", [courier]), 1200);
    console.log('  ✓ Live isola testes e conserva o saldo, as reservas e os ganhos reais');
  } finally {
    await sql('ROLLBACK');
    await client.end();
  }
}
