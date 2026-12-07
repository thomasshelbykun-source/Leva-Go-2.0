-- O limite aprovado é por estrada. Os percursos históricos mantêm a distância original.
UPDATE system_settings SET value = jsonb_set(value::jsonb, '{max_road_distance_m}', '25000')::text,
  version = version + 1, updated_at = now_iso()
WHERE key = 'limits' AND value::jsonb->>'max_road_distance_m' IS DISTINCT FROM '25000';

ALTER TABLE subscriptions ALTER COLUMN auto_renew SET DEFAULT 0;
-- O histórico conserva as preferências registadas quando o plano foi contratado.
-- A plataforma só renova mediante uma nova compra.

ALTER TABLE users ADD COLUMN consent_terms_version TEXT, ADD COLUMN consent_privacy_version TEXT;
ALTER TABLE payment_intents DROP CONSTRAINT payment_intents_provider_check;
ALTER TABLE payment_intents ADD CHECK (provider IN ('mpesa','emola','sandbox','paysuite'));
ALTER TABLE orders DROP CONSTRAINT orders_payment_method_check;
ALTER TABLE orders ADD CHECK (payment_method IN ('mpesa','emola','sandbox','na_entrega','subscricao','paysuite'));
ALTER TABLE payment_intents ADD COLUMN checkout_url TEXT;
CREATE UNIQUE INDEX paysuite_open_order ON payment_intents(order_id) WHERE provider='paysuite' AND status='pending';
CREATE UNIQUE INDEX paysuite_open_plan ON payment_intents(subscription_id) WHERE provider='paysuite' AND status='pending';

ALTER TABLE refunds ADD COLUMN transfer_reference TEXT;
CREATE UNIQUE INDEX refunds_transfer_reference ON refunds (upper(transfer_reference)) WHERE transfer_reference IS NOT NULL;
ALTER TABLE payment_intents ADD COLUMN refund_reserved_cents INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN refunded_cents INTEGER NOT NULL DEFAULT 0;
UPDATE payment_intents p SET refund_reserved_cents = r.reserved, refunded_cents = r.done
FROM (SELECT intent_id, SUM(amount_cents) FILTER (WHERE status <> 'rejected') AS reserved,
  COALESCE(SUM(amount_cents) FILTER (WHERE status = 'done'), 0) AS done
  FROM refunds GROUP BY intent_id) r WHERE p.id = r.intent_id AND r.reserved IS NOT NULL;
UPDATE payment_intents SET status='refunded' WHERE status='succeeded' AND refunded_cents >= amount_cents;
UPDATE orders o SET payment_status='refunded' FROM payment_intents p
WHERE p.order_id=o.id AND p.status='refunded' AND o.payment_status='succeeded';

-- A reserva usa a mesma linha mesmo quando dois administradores agem em simultâneo.
CREATE FUNCTION account_refund() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE payment_intents SET refund_reserved_cents = refund_reserved_cents + NEW.amount_cents
    WHERE id=NEW.intent_id AND status='succeeded' AND refund_reserved_cents + NEW.amount_cents <= amount_cents;
    IF NOT FOUND THEN RAISE EXCEPTION 'refund_exceeds_paid_amount' USING ERRCODE='P0001'; END IF;
  ELSIF NEW.status='rejected' AND OLD.status <> 'rejected' THEN
    UPDATE payment_intents SET refund_reserved_cents=refund_reserved_cents-NEW.amount_cents WHERE id=NEW.intent_id;
  ELSIF NEW.status='done' AND OLD.status <> 'done' THEN
    UPDATE payment_intents SET refunded_cents=refunded_cents+NEW.amount_cents,
      status=CASE WHEN refunded_cents+NEW.amount_cents >= amount_cents THEN 'refunded' ELSE status END,
      updated_at=now_iso() WHERE id=NEW.intent_id;
    UPDATE orders o SET payment_status='refunded', updated_at=now_iso() FROM payment_intents p
      WHERE p.id=NEW.intent_id AND p.order_id=o.id AND p.status='refunded';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER account_refund AFTER INSERT OR UPDATE OF status ON refunds FOR EACH ROW EXECUTE FUNCTION account_refund();
