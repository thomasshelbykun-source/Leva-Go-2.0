-- Não processar a fila antiga sem confirmar de novo a intenção do titular.
-- Uma cotação usada é referenciada pela encomenda. Pode ficar sem pontos
-- geográficos após a eliminação, sem inventar uma rota ou coordenadas.
ALTER TABLE quotes DROP CONSTRAINT quote_measured_or_bairros,
  ADD CONSTRAINT quote_measured_or_bairros CHECK (
    (route_provider = 'bairros' AND pickup_bairro_id IS NOT NULL AND dropoff_bairro_id IS NOT NULL
      AND num_nonnulls(pickup_lat,pickup_lon,dropoff_lat,dropoff_lon,road_distance_m,estimated_duration_s,route_geometry) = 0)
    OR (route_provider NOT IN ('bairros','eliminado')
      AND num_nulls(pickup_lat,pickup_lon,dropoff_lat,dropoff_lon,road_distance_m,estimated_duration_s) = 0)
    OR (route_provider = 'eliminado'
      AND num_nonnulls(pickup_lat,pickup_lon,dropoff_lat,dropoff_lon,route_geometry,pickup_bairro_id,dropoff_bairro_id) = 0)
  ) NOT VALID;
ALTER TABLE quotes VALIDATE CONSTRAINT quote_measured_or_bairros;

-- Evitar reactivação e escritas tardias de pedidos autenticados antes da eliminação.
CREATE FUNCTION protect_deleted_user() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'deleted' THEN RAISE EXCEPTION 'conta_eliminada'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_deleted_user BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION protect_deleted_user();

CREATE FUNCTION check_account_owner() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_key text;
BEGIN
  IF TG_TABLE_NAME = 'file_blobs' THEN
    IF split_part(NEW.key,'/',1) NOT IN ('profiles','customers','couriers') THEN RETURN NEW; END IF;
    owner_key := split_part(NEW.key,'/',2);
  ELSE
    owner_key := to_jsonb(NEW)->>TG_ARGV[0];
  END IF;
  IF owner_key IS NOT NULL AND
     (SELECT status FROM users WHERE id=owner_key FOR KEY SHARE) = 'deleted' THEN
    RAISE EXCEPTION 'conta_eliminada';
  END IF;
  RETURN NEW;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sessions','user_roles','customer_addresses','courier_profiles','courier_applications'] LOOP
    EXECUTE format('CREATE TRIGGER check_owner BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION check_account_owner(''user_id'')',t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['quotes','orders','subscriptions','payment_intents'] LOOP
    EXECUTE format('CREATE TRIGGER check_owner BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION check_account_owner(''customer_id'')',t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['location_updates','courier_documents','vehicles'] LOOP
    EXECUTE format('CREATE TRIGGER check_owner BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION check_account_owner(''courier_id'')',t);
  END LOOP;
END $$;
CREATE TRIGGER check_owner BEFORE INSERT ON wallet_operations FOR EACH ROW EXECUTE FUNCTION check_account_owner('owner_id');
CREATE TRIGGER check_courier BEFORE INSERT OR UPDATE OF assigned_courier_id ON orders FOR EACH ROW EXECUTE FUNCTION check_account_owner('assigned_courier_id');
CREATE TRIGGER check_owner BEFORE INSERT ON file_blobs FOR EACH ROW EXECUTE FUNCTION check_account_owner();
CREATE TRIGGER check_owner BEFORE INSERT ON support_tickets FOR EACH ROW EXECUTE FUNCTION check_account_owner('opened_by');

-- Uma única transacção em PostgreSQL, tanto no servidor local como em Neon HTTP.
-- A API já verificou a palavra-passe. Revalidar a sua versão e a sessão sob bloqueio.
CREATE FUNCTION erase_own_account(uid text, sid text, verified_hash text, receipt text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  account users%ROWTYPE;
  hidden_place constant text := '{"text":"Local eliminado","bairro_id":"eliminado"}';
BEGIN
  SELECT * INTO account FROM users WHERE id=uid FOR UPDATE;
  IF NOT FOUND OR account.status <> 'active' OR account.password_hash IS DISTINCT FROM verified_hash
     OR NOT EXISTS (SELECT 1 FROM sessions WHERE id=sid AND user_id=uid AND app IN ('cliente','estafeta')
                    AND revoked_at IS NULL AND expires_at>now_iso() FOR UPDATE) THEN
    RETURN 'sessao_invalida';
  END IF;
  IF EXISTS (SELECT 1 FROM user_roles WHERE user_id=uid AND role IN ('admin','super_admin')) THEN
    RETURN 'administrador';
  END IF;
  IF wallet_available('cliente',uid)<>0 OR wallet_available('estafeta',uid)<>0
     OR EXISTS (SELECT 1 FROM wallet_operations WHERE owner_id=uid AND scope<>'admin' AND status IN ('pending','review'))
     OR EXISTS (SELECT 1 FROM payouts WHERE courier_id=uid AND status='pending')
     OR EXISTS (SELECT 1 FROM earnings_ledger WHERE courier_id=uid AND payout_id IS NULL AND wallet_id IS NULL HAVING sum(amount_cents)<>0)
     OR EXISTS (SELECT 1 FROM earning_disputes WHERE courier_id=uid AND status='open') THEN
    RETURN 'carteira_activa';
  END IF;
  IF EXISTS (SELECT 1 FROM orders WHERE (customer_id=uid OR assigned_courier_id=uid)
             AND status NOT IN ('ENTREGUE','CANCELADO','DEVOLVIDO')) THEN
    RETURN 'pedido_activo';
  END IF;
  IF EXISTS (SELECT 1 FROM payment_intents p WHERE p.customer_id=uid AND (p.status='pending' OR
             EXISTS (SELECT 1 FROM refunds r WHERE r.intent_id=p.id AND r.status IN ('requested','approved')))) THEN
    RETURN 'pagamento_pendente';
  END IF;
  IF EXISTS (SELECT 1 FROM subscriptions s JOIN subscription_entitlements e ON e.subscription_id=s.id
             WHERE s.customer_id=uid AND s.status='active' AND s.current_period_end>now_iso()
               AND e.period_end>now_iso() AND e.deliveries_used<e.deliveries_total)
     OR EXISTS (SELECT 1 FROM express_credits WHERE customer_id=uid AND status='available') THEN
    RETURN 'credito_activo';
  END IF;

  DELETE FROM sessions WHERE user_id=uid;
  DELETE FROM phone_verifications WHERE phone=account.phone;
  DELETE FROM rate_limits WHERE key IN ('otp:'||account.phone,'reset:'||account.phone,'login:'||account.phone,
                                       'otp-mail:'||lower(account.email),'login:'||lower(account.email));
  DELETE FROM user_roles WHERE user_id=uid;
  DELETE FROM customer_addresses WHERE user_id=uid;
  DELETE FROM notifications WHERE user_id=uid;
  DELETE FROM location_updates WHERE courier_id=uid;
  DELETE FROM file_blobs f
    WHERE (key='profiles/'||uid OR starts_with(key,'couriers/'||uid||'/') OR starts_with(key,'customers/'||uid||'/'))
      AND NOT EXISTS (SELECT 1 FROM evidence_files WHERE storage_key=f.key)
      AND NOT EXISTS (SELECT 1 FROM delivery_proofs WHERE photo_r2_key=f.key);
  DELETE FROM courier_documents WHERE courier_id=uid;
  DELETE FROM courier_applications WHERE user_id=uid;
  DELETE FROM vehicles WHERE courier_id=uid;
  DELETE FROM courier_profiles WHERE user_id=uid;
  DELETE FROM ticket_messages WHERE ticket_id IN (SELECT id FROM support_tickets WHERE opened_by=uid);
  DELETE FROM support_tickets WHERE opened_by=uid;

  -- Guardar referências contabilísticas e a cadeia de custódia protegida, sem a agenda de contactos.
  UPDATE subscriptions SET status='cancelled',auto_renew=0,cancelled_at=now_iso()
    WHERE customer_id=uid AND status IN ('active','pending_payment');
  UPDATE payment_transactions SET raw=NULL WHERE intent_id IN (SELECT id FROM payment_intents WHERE customer_id=uid);
  UPDATE payment_intents SET msisdn='',checkout_url=NULL,failure_reason=NULL WHERE customer_id=uid;
  UPDATE wallet_operations SET phone=CASE WHEN kind='withdrawal' THEN '' END,
    holder=CASE WHEN kind='withdrawal' THEN 'Eliminado' END,checkout_url=NULL,failure_reason=NULL
    WHERE owner_id=uid AND scope<>'admin';
  DELETE FROM quotes q WHERE q.customer_id=uid AND NOT EXISTS (SELECT 1 FROM orders WHERE quote_id=q.id);
  UPDATE quotes SET pickup_lat=NULL,pickup_lon=NULL,dropoff_lat=NULL,dropoff_lon=NULL,route_geometry=NULL,
    pickup_text='Local eliminado',dropoff_text='Local eliminado',pickup_bairro_id=NULL,dropoff_bairro_id=NULL,
    route_provider='eliminado' WHERE customer_id=uid;
  UPDATE ratings SET comment=NULL WHERE order_id IN (SELECT id FROM orders WHERE customer_id=uid);
  UPDATE orders SET pickup_snapshot=hidden_place,dropoff_snapshot=hidden_place,pickup_details=NULL,
    recipient_name='Eliminado',recipient_phone='',description='',notes=NULL,cancel_reason=NULL,
    delivery_code_hash='',pickup_code_hash=NULL WHERE customer_id=uid;
  UPDATE users SET status='deleted',name='Conta eliminada',phone='deleted:'||uid,email=NULL,
    password_hash='',phone_verified_at=NULL,failed_logins=0,locked_until=NULL,
    theme='system',locale='pt-MZ',notify_prefs='{}',updated_at=now_iso() WHERE id=uid;
  UPDATE account_deletion_requests SET reason=NULL,status=CASE WHEN status='pending' THEN 'done' ELSE status END
    WHERE user_id=uid;
  INSERT INTO account_deletion_requests(id,user_id,status) VALUES(receipt,uid,'done');
  RETURN 'done';
END $$;
