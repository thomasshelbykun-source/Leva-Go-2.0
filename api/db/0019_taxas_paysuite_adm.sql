-- A mesma conta serve o painel e o bloqueio de levantamentos em wallet_reserve.
-- Os valores brutos e o extracto remoto ficam intactos. Só as vendas da LevaGo
-- entram na base da taxa de recebimento. Os depósitos não são vendas.
CREATE VIEW wallet_admin_summary AS
WITH rate AS (SELECT 600 AS fee_bps),
funds AS (
  SELECT
    coalesce(sum(amount_cents) FILTER (WHERE sale),0)::bigint AS gross_sales,
    coalesce(sum(round(amount_cents::numeric * fee_bps / 10000)) FILTER (WHERE sale),0)::bigint AS processing_fees,
    coalesce(sum(amount_cents) FILTER (WHERE kind='deposit' AND status='succeeded'),0)::bigint AS admin_deposits,
    coalesce(sum(amount_cents) FILTER (WHERE kind='withdrawal' AND status<>'failed'),0)::bigint AS admin_withdrawals,
    coalesce(sum(amount_cents) FILTER (WHERE kind='refund' AND status<>'failed'),0)::bigint AS admin_refunds
  FROM (
    SELECT kind,status,amount_cents,kind IN ('order','subscription') AND status='succeeded' AS sale
    FROM wallet_feed WHERE scope='admin'
  ) feed CROSS JOIN rate
), couriers AS (
  SELECT coalesce(sum(amount_cents),0)::bigint AS courier_earnings FROM earnings_ledger
)
SELECT fee_bps, funds.*, courier_earnings,
  gross_sales - processing_fees + admin_deposits - admin_withdrawals - admin_refunds - courier_earnings AS available
FROM rate CROSS JOIN funds CROSS JOIN couriers;

CREATE OR REPLACE FUNCTION wallet_available(area text, titular text) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN area='admin' THEN (SELECT available FROM wallet_admin_summary)
    ELSE (SELECT coalesce(sum(CASE
      WHEN kind IN ('withdrawal','refund') AND status<>'failed' THEN -amount_cents
      WHEN kind NOT IN ('withdrawal','refund') AND status='succeeded' THEN amount_cents
      ELSE 0 END),0)::bigint FROM wallet_feed WHERE scope=area AND owner_id=titular)
  END
$$;

INSERT INTO audit_logs(id,actor_role,action,entity,entity_id,reason,after_json)
SELECT gen_random_uuid()::text,'system','wallet.processing_fee','wallet','admin',
  'Taxa de recebimento PaySuite nas vendas confirmadas, sem movimentar fundos (0019)',
  json_build_object('fee_bps',fee_bps,'gross_sales_cents',gross_sales,
    'processing_fees_cents',processing_fees,'available_cents',available)::text
FROM wallet_admin_summary;
