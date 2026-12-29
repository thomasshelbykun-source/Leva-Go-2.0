-- Live é o valor por omissão. O painel não pode mudar o ambiente da base.
-- Executar a migração inteira na mesma transacção, sem tráfego financeiro intermédio.
LOCK TABLE orders, payment_intents, subscriptions, subscription_entitlements, entitlement_usages,
  earnings_ledger, invoices, refunds, express_credits, system_settings IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE payment_environment (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  mode text NOT NULL CHECK (mode IN ('live','sandbox'))
);
INSERT INTO payment_environment(mode) VALUES ('live');
CREATE FUNCTION sandbox_database() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM payment_environment WHERE mode='sandbox')
$$;

UPDATE system_settings SET value=jsonb_set(value::jsonb,'{sandbox_enabled}','false')::text,
  version=version+1, updated_at=now_iso(), updated_by=NULL
WHERE key='payments' AND (value::jsonb->'sandbox_enabled') IS DISTINCT FROM 'false'::jsonb;
ALTER TABLE system_settings ADD CONSTRAINT payments_live_only CHECK (
  key<>'payments' OR sandbox_database() OR coalesce(value::jsonb->'sandbox_enabled','false'::jsonb)='false'::jsonb
);

-- Fixar a origem histórica, inclusive depois de uma devolução ou da reposição de uma viagem.
-- Nunca remover da contabilidade um recebimento real nem um ganho já pago.
CREATE TABLE sandbox_subscription_ids (id text PRIMARY KEY REFERENCES subscriptions(id));
INSERT INTO sandbox_subscription_ids
 SELECT DISTINCT subscription_id FROM payment_intents
 WHERE subscription_id IS NOT NULL AND provider='sandbox' AND status IN ('succeeded','refunded');

CREATE TABLE sandbox_order_ids (id text PRIMARY KEY REFERENCES orders(id));
INSERT INTO sandbox_order_ids
 SELECT id FROM orders WHERE payment_method='sandbox'
 UNION SELECT order_id FROM payment_intents
   WHERE order_id IS NOT NULL AND provider='sandbox' AND status IN ('succeeded','refunded')
 UNION SELECT o.id FROM orders o JOIN entitlement_usages u ON u.order_id=o.id
   JOIN subscription_entitlements e ON e.id=u.entitlement_id JOIN sandbox_subscription_ids s ON s.id=e.subscription_id
 UNION SELECT o.id FROM orders o JOIN subscription_entitlements e ON e.id=o.pricing_snapshot::jsonb->>'entitlement_id'
   JOIN sandbox_subscription_ids s ON s.id=e.subscription_id;

-- Parar e exigir reconciliação se houver dinheiro real associado ao histórico a isolar.
CREATE TEMP TABLE verify_sandbox_cutover (
  mixed_payments bigint CHECK (mixed_payments=0),
  transferred_earnings bigint CHECK (transferred_earnings=0)
) ON COMMIT DROP;
INSERT INTO verify_sandbox_cutover
 SELECT (SELECT count(*) FROM payment_intents WHERE provider<>'sandbox' AND status IN ('succeeded','refunded')
           AND (order_id IN (SELECT id FROM sandbox_order_ids) OR subscription_id IN (SELECT id FROM sandbox_subscription_ids))),
        (SELECT count(*) FROM earnings_ledger WHERE order_id IN (SELECT id FROM sandbox_order_ids)
           AND (payout_id IS NOT NULL OR wallet_id IS NOT NULL));

CREATE FUNCTION historical_sandbox_order(oid text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM sandbox_order_ids WHERE id=oid)
$$;
ALTER TABLE orders ADD CONSTRAINT no_new_sandbox_orders CHECK (
  payment_method<>'sandbox' OR sandbox_database() OR historical_sandbox_order(id)
);

-- Manter chaves externas, histórico e a API já instalada. As vistas são actualizáveis.
-- Em Live é proibido abrir cobranças de teste ou cobrar dinheiro real por testes antigos.
-- Conservar também as tentativas reais anteriores de pedidos cancelados para permitir
-- reconciliação de respostas tardias do prestador, sem abrir uma nova tentativa.
CREATE TABLE sandbox_related_intents (id text PRIMARY KEY REFERENCES payment_intents(id));
INSERT INTO sandbox_related_intents SELECT id FROM payment_intents
 WHERE provider='sandbox' OR order_id IN (SELECT id FROM sandbox_order_ids)
    OR subscription_id IN (SELECT id FROM sandbox_subscription_ids);
CREATE FUNCTION allowed_live_intent(pid text, method text, order_key text, sub_key text)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT (method<>'sandbox'
   AND NOT EXISTS (SELECT 1 FROM sandbox_order_ids WHERE id=order_key)
   AND NOT EXISTS (SELECT 1 FROM sandbox_subscription_ids WHERE id=sub_key))
   OR EXISTS (SELECT 1 FROM sandbox_related_intents WHERE id=pid)
$$;
ALTER TABLE payment_intents RENAME TO payment_intent_records;
CREATE VIEW payment_intents AS SELECT p.* FROM payment_intent_records p
 WHERE sandbox_database() OR p.provider<>'sandbox' WITH LOCAL CHECK OPTION;
ALTER TABLE payment_intent_records ADD CONSTRAINT no_mixed_order_charge CHECK (
  sandbox_database() OR allowed_live_intent(id, provider, order_id, subscription_id)
);
ALTER TABLE refunds RENAME TO refund_records;
CREATE VIEW refunds AS SELECT r.* FROM refund_records r
 WHERE sandbox_database() OR EXISTS (SELECT 1 FROM payment_intents p WHERE p.id=r.intent_id)
 WITH LOCAL CHECK OPTION;
ALTER TABLE express_credits RENAME TO express_credit_records;
CREATE VIEW express_credits AS SELECT e.* FROM express_credit_records e
 WHERE sandbox_database() OR NOT historical_sandbox_order(e.origin_order_id);
ALTER TABLE subscriptions RENAME TO subscription_records;
CREATE VIEW subscriptions AS SELECT s.* FROM subscription_records s
 WHERE sandbox_database() OR NOT EXISTS (SELECT 1 FROM sandbox_subscription_ids x WHERE x.id=s.id)
 WITH LOCAL CHECK OPTION;
ALTER TABLE invoices RENAME TO invoice_records;
CREATE VIEW invoices AS SELECT i.* FROM invoice_records i
 WHERE sandbox_database() OR (NOT EXISTS (SELECT 1 FROM sandbox_subscription_ids x WHERE x.id=i.subscription_id)
   AND NOT EXISTS (SELECT 1 FROM sandbox_order_ids x WHERE x.id=i.order_id)) WITH LOCAL CHECK OPTION;

-- Aceitar o registo histórico se uma entrega de teste em curso terminar. Nunca fica
-- disponível em wallet_available, wallet_claim_earnings, liquidações ou relatórios Live.
ALTER TABLE earnings_ledger RENAME TO earnings_ledger_entries;
CREATE VIEW earnings_ledger AS SELECT l.* FROM earnings_ledger_entries l
 WHERE sandbox_database() OR NOT EXISTS (SELECT 1 FROM sandbox_order_ids x WHERE x.id=l.order_id);
ALTER TABLE earnings_ledger_entries ADD CONSTRAINT no_sandbox_settlement CHECK (
  (wallet_id IS NULL AND payout_id IS NULL) OR sandbox_database() OR NOT historical_sandbox_order(order_id)
);

-- O direito à eliminação de dados pessoais estende-se também ao histórico isolado.
ALTER FUNCTION erase_own_account(text,text,text,text) RENAME TO erase_live_account;
CREATE FUNCTION erase_own_account(uid text, sid text, verified_hash text, receipt text)
RETURNS text LANGUAGE sql AS $$
  WITH result AS MATERIALIZED (SELECT erase_live_account(uid,sid,verified_hash,receipt) AS outcome),
  scrub_events AS (
    UPDATE payment_transactions SET raw=NULL WHERE (SELECT outcome FROM result)='done' AND NOT sandbox_database()
      AND intent_id IN (SELECT id FROM payment_intent_records WHERE customer_id=uid AND provider='sandbox')
  ), scrub_payments AS (
    UPDATE payment_intent_records SET msisdn='',checkout_url=NULL,failure_reason=NULL
    WHERE (SELECT outcome FROM result)='done' AND NOT sandbox_database() AND customer_id=uid AND provider='sandbox'
  ), stop_test_plans AS (
    UPDATE subscription_records SET status='cancelled',auto_renew=0,cancelled_at=now_iso()
    WHERE (SELECT outcome FROM result)='done' AND NOT sandbox_database() AND customer_id=uid
      AND id IN (SELECT id FROM sandbox_subscription_ids) AND status IN ('active','pending_payment')
  )
  SELECT outcome FROM result
$$;

INSERT INTO audit_logs(id,actor_role,action,entity,entity_id,reason,after_json)
SELECT gen_random_uuid()::text,'system','payments.live','system_setting','payments',
 'Isolamento do histórico Sandbox, sem transferir fundos (0018)',
 json_build_object('mode','live','sandbox_orders',(SELECT count(*) FROM sandbox_order_ids),
  'sandbox_subscriptions',(SELECT count(*) FROM sandbox_subscription_ids),
  'sandbox_earnings_cents',(SELECT coalesce(sum(amount_cents),0) FROM earnings_ledger_entries
      WHERE order_id IN (SELECT id FROM sandbox_order_ids)),
  'live_limit_cents',wallet_available('admin',NULL))::text;
