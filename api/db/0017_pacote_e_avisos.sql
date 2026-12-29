-- Alterar só a oferta antiga. Os direitos e as fotografias dos planos já pagos ficam intactos.
WITH changed AS (
  UPDATE subscription_plans SET price_cents=15000, deliveries_included=1,
         description='Uma entrega normal ou expressa.', updated_at=now_iso()
   WHERE id='plano-basico' AND price_cents=30000 AND deliveries_included=3
   RETURNING *
)
INSERT INTO audit_logs(id,actor_role,action,entity,entity_id,reason,after_json)
SELECT gen_random_uuid()::text,'system','plan.update','subscription_plan',id,
       'Pacote de uma entrega por 150 MT (0017)',row_to_json(changed)::text FROM changed;

-- O evento de encomenda já é gravado na transacção da confirmação, atribuição ou aceite.
-- Só se devolvem ofertas ainda disponíveis. A decisão é revista também ao recuperar a rede.
CREATE INDEX idx_alert_declined ON assignments(order_id,courier_id) WHERE status='declined';
CREATE VIEW session_order_alerts AS
SELECT s.id AS session_id, s.app, e.id AS event_id, e.created_at, e.to_status AS kind, o.id AS order_id, o.code
FROM sessions s JOIN users u ON u.id=s.user_id
JOIN orders o ON (
    (s.app='cliente' AND o.customer_id=u.id AND o.status IN ('ACEITE','RECOLHIDO','EM_TRANSPORTE'))
 OR (s.app='admin' AND o.status='PENDENTE_ATRIBUICAO')
 OR (s.app='estafeta' AND (
      (o.status='ATRIBUIDO' AND o.assigned_courier_id=u.id)
   OR (o.status='PENDENTE_ATRIBUICAO'
       AND (o.scheduled_at IS NULL OR o.scheduled_at::timestamptz <= now()+interval '30 minutes')
       AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.order_id=o.id AND a.courier_id=u.id AND a.status='declined'))
 )))
JOIN LATERAL (
  SELECT id,created_at,to_status FROM order_events
  WHERE order_id=o.id AND to_status=CASE WHEN s.app='cliente' THEN 'ACEITE' ELSE o.status END
  ORDER BY created_at DESC,id DESC LIMIT 1
) e ON true
WHERE u.status='active' AND s.revoked_at IS NULL AND s.expires_at>now_iso()
 AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND (
     (s.app='admin' AND r.role IN ('admin','super_admin'))
  OR (s.app='cliente' AND r.role='customer')
  OR (s.app='estafeta' AND r.role='courier')))
 AND (s.app<>'estafeta' OR (
   EXISTS (SELECT 1 FROM courier_profiles cp WHERE cp.user_id=u.id AND cp.status='active' AND cp.is_online=1)
   AND (SELECT v.capacity_kg FROM vehicles v WHERE v.courier_id=u.id AND v.status='approved' ORDER BY v.created_at LIMIT 1) >= o.weight_kg
   AND NOT EXISTS (SELECT 1 FROM orders busy WHERE busy.assigned_courier_id=u.id
                    AND busy.status IN ('ACEITE','RECOLHIDO','EM_TRANSPORTE'))
 ));

-- Uma ligação por dispositivo e painel. Revogar a sessão corta imediatamente o acesso.
CREATE TABLE alert_devices (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  app TEXT NOT NULL CHECK (app IN ('cliente','estafeta','admin')),
  transport TEXT NOT NULL CHECK (transport IN ('android','web')),
  address TEXT NOT NULL,
  credentials TEXT,
  UNIQUE(session_id, transport)
);
CREATE INDEX idx_alerts_address ON alert_devices(address,app);
CREATE TABLE alert_deliveries (
  device_id TEXT NOT NULL REFERENCES alert_devices(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES order_events(id) ON DELETE CASCADE,
  receipt TEXT NOT NULL UNIQUE DEFAULT gen_random_uuid()::text,
  next_attempt TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(device_id,event_id)
);
-- Fora das definições públicas e do painel de administração.
CREATE TABLE alert_vapid (
  singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK(singleton),
  public_key TEXT NOT NULL, private_key TEXT NOT NULL
);
