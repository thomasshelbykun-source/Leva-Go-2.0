-- Mantém os dois vínculos existentes. Apenas o super administrador escolhe o novo vínculo.
ALTER TABLE courier_profiles
  DROP CONSTRAINT courier_profiles_link_type_check,
  ADD CONSTRAINT courier_profiles_link_type_check CHECK (link_type IN ('independente','proprio','interno'));
ALTER TABLE courier_applications
  DROP CONSTRAINT courier_applications_link_type_check,
  ADD CONSTRAINT courier_applications_link_type_check CHECK (link_type IN ('independente','proprio','interno'));

-- A aceitação guarda o vínculo usado para esta viagem. A reatribuição substitui-o
-- no próximo aceite. As encomendas anteriores conservam os seus registos.
ALTER TABLE orders ADD COLUMN courier_link_type text
  CHECK (courier_link_type IN ('independente','proprio','interno'));

-- O contrato e a percentagem dos independentes ficam fixados ao criar a encomenda.
CREATE FUNCTION own_courier_amount() RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT (value::jsonb->>'own_per_delivery_cents')::integer
                    FROM system_settings WHERE key='courier_pay'),0)
$$;
ALTER TABLE orders ADD COLUMN own_pay_cents integer CHECK (own_pay_cents>=0);
ALTER TABLE orders ALTER COLUMN own_pay_cents SET DEFAULT own_courier_amount();

-- Estimativa local de recebimento. A alteração não muda o contrato na PaySuite.
CREATE TABLE wallet_receipt_rate (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  fee_bps integer NOT NULL CHECK (fee_bps BETWEEN 0 AND 10000),
  version integer NOT NULL DEFAULT 1
);
INSERT INTO wallet_receipt_rate (fee_bps) SELECT fee_bps FROM wallet_admin_summary;
CREATE FUNCTION current_receipt_fee() RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT fee_bps FROM wallet_receipt_rate WHERE singleton
$$;
-- A taxa original de 6% permanece em todas as tentativas já criadas.
ALTER TABLE payment_intent_records ADD COLUMN receipt_fee_bps integer NOT NULL DEFAULT 600
  CHECK (receipt_fee_bps BETWEEN 0 AND 10000);
ALTER TABLE payment_intent_records ALTER COLUMN receipt_fee_bps SET DEFAULT current_receipt_fee();

CREATE OR REPLACE VIEW wallet_admin_summary AS
WITH funds AS (
  SELECT
    coalesce(sum(amount_cents) FILTER (WHERE sale),0)::bigint AS gross_sales,
    coalesce(sum(round(amount_cents::numeric * receipt_fee_bps / 10000)) FILTER (WHERE sale),0)::bigint AS processing_fees,
    coalesce(sum(amount_cents) FILTER (WHERE kind='deposit' AND status='succeeded'),0)::bigint AS admin_deposits,
    coalesce(sum(amount_cents) FILTER (WHERE kind='withdrawal' AND status<>'failed'),0)::bigint AS admin_withdrawals,
    coalesce(sum(amount_cents) FILTER (WHERE kind='refund' AND status<>'failed'),0)::bigint AS admin_refunds,
    min(receipt_fee_bps) FILTER (WHERE sale) AS min_fee_bps,
    max(receipt_fee_bps) FILTER (WHERE sale) AS max_fee_bps
  FROM (
    SELECT f.kind, f.status, f.amount_cents, p.receipt_fee_bps,
      f.kind IN ('order','subscription') AND f.status='succeeded' AS sale
    FROM wallet_feed f LEFT JOIN payment_intent_records p ON p.id=f.id AND f.kind IN ('order','subscription')
    WHERE f.scope='admin'
  ) feed
), couriers AS (
  SELECT coalesce(sum(amount_cents),0)::bigint AS courier_earnings,
         coalesce(sum(amount_cents) FILTER (WHERE kind='entrega'),0)::bigint AS trip_earnings
  FROM earnings_ledger
)
SELECT current_receipt_fee() AS fee_bps, gross_sales, processing_fees, admin_deposits, admin_withdrawals,
  admin_refunds, courier_earnings,
  gross_sales - processing_fees + admin_deposits - admin_withdrawals - admin_refunds - courier_earnings AS available,
  min_fee_bps, max_fee_bps, trip_earnings
FROM funds CROSS JOIN couriers;
