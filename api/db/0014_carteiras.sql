-- Apenas os textos da entrega no formulário mudam. Mantém modalidades e regras do pacote.
UPDATE system_settings SET value=jsonb_set(jsonb_set(value::jsonb,
  '{normal,estimate}', '"De 1 a 3 horas"', false),
  '{expressa,estimate}', '"De 15 minutos a 1 hora"', false)::text,
  updated_at=now_iso(), version=version+1
WHERE key='service_types' AND value::jsonb #>> '{normal,estimate}'='Prioridade normal'
  AND value::jsonb #>> '{expressa,estimate}'='Prioridade máxima, sujeita a disponibilidade';

-- A leitura do extracto é independente da autorização para movimentar dinheiro.
-- Uma alteração das definições PaySuite requer activação expressa para a nova versão.
CREATE TABLE wallet_access (
  version integer PRIMARY KEY REFERENCES paysuite_config(version),
  source text NOT NULL,
  enabled boolean NOT NULL,
  updated_by text NOT NULL REFERENCES users(id),
  updated_at text NOT NULL DEFAULT now_iso()
);

-- O titular vem da sessão. A carteira principal é partilhada só pelos super administradores.
CREATE TABLE wallet_operations (
  id text PRIMARY KEY,
  reference text NOT NULL UNIQUE,
  owner_id text NOT NULL REFERENCES users(id),
  scope text NOT NULL CHECK(scope IN ('admin','cliente','estafeta')),
  kind text NOT NULL CHECK(kind IN ('deposit','withdrawal','earnings')),
  amount_cents bigint NOT NULL CHECK(amount_cents>0),
  status text NOT NULL CHECK(status IN ('review','pending','succeeded','failed')),
  idem text NOT NULL,
  paysuite_version integer REFERENCES paysuite_config(version),
  provider_id text,
  checkout_url text,
  phone text,
  holder text,
  method text,
  reviewed_by text REFERENCES users(id),
  failure_reason text,
  lookup_page integer NOT NULL DEFAULT 1,
  created_at text NOT NULL DEFAULT now_iso(),
  updated_at text NOT NULL DEFAULT now_iso(),
  UNIQUE(owner_id,scope,idem),
  UNIQUE(kind,provider_id),
  CHECK((kind='earnings' AND scope='estafeta' AND status='succeeded') OR
        (kind<>'earnings' AND paysuite_version IS NOT NULL AND (status<>'succeeded' OR provider_id IS NOT NULL))),
  CHECK(kind<>'withdrawal' OR (phone IS NOT NULL AND holder IS NOT NULL AND method IS NOT NULL)),
  CHECK(status<>'review' OR (kind='withdrawal' AND scope<>'admin'))
);
CREATE INDEX wallet_owner ON wallet_operations(owner_id,scope,created_at DESC);
CREATE INDEX wallet_pending ON wallet_operations(updated_at) WHERE status='pending';
ALTER TABLE earnings_ledger ADD COLUMN wallet_id text REFERENCES wallet_operations(id) DEFERRABLE INITIALLY DEFERRED,
  ADD CHECK(payout_id IS NULL OR wallet_id IS NULL);

-- Espelho independente por credencial. Nunca importa beneficiários, telefones ou URLs.
CREATE TABLE wallet_remote (
  source text NOT NULL,
  resource text NOT NULL CHECK(resource IN ('payments','payouts','refunds')),
  provider_id text NOT NULL,
  reference text NOT NULL,
  payment_id text,
  amount_cents bigint NOT NULL CHECK(amount_cents>0),
  status text NOT NULL CHECK(status IN ('pending','succeeded','failed')),
  created_at text,
  seen_at text NOT NULL DEFAULT now_iso(),
  PRIMARY KEY(source,resource,provider_id)
);
CREATE INDEX wallet_remote_payment ON wallet_remote(payment_id) WHERE resource='refunds';
CREATE TABLE wallet_sync (
  source text NOT NULL, resource text NOT NULL, next_page integer NOT NULL, completed_at text, failed_at text,
  PRIMARY KEY(source,resource)
);

-- Uma devolução do mesmo depósito só conta uma vez, mesmo após uma rotação do token.
CREATE VIEW wallet_remote_refunds AS
 SELECT DISTINCT ON (r.provider_id) r.provider_id AS id, r.reference, r.payment_id,
    r.amount_cents, r.status, coalesce(r.created_at,r.seen_at) AS created_at
 FROM wallet_remote r
 WHERE r.resource='refunds'
 ORDER BY r.provider_id,r.seen_at DESC;

CREATE VIEW wallet_feed AS
 SELECT id,reference,scope,owner_id,kind,amount_cents,status,created_at,provider_id,method,
   failure_reason,checkout_url FROM wallet_operations
 UNION ALL
 SELECT r.id,r.reference,w.scope,w.owner_id,'refund',r.amount_cents,r.status,r.created_at,r.id,NULL,NULL,NULL
 FROM wallet_remote_refunds r JOIN wallet_operations w ON w.provider_id=r.payment_id AND w.kind='deposit'
 UNION ALL
 SELECT r.id,r.reference,'admin',p.customer_id,'refund',r.amount_cents,r.status,r.created_at,r.id,NULL,NULL,NULL
 FROM wallet_remote_refunds r JOIN payment_intents p ON p.provider_ref=r.payment_id AND p.provider='paysuite'
 WHERE NOT EXISTS (SELECT 1 FROM refunds f WHERE f.intent_id=p.id AND f.status='done'
     AND f.amount_cents=r.amount_cents AND f.transfer_reference IN (r.id,r.reference))
 UNION ALL
 SELECT id,'LG'||replace(id,'-',''),'admin',customer_id,
   CASE WHEN order_id IS NULL THEN 'subscription' ELSE 'order' END,amount_cents,
   CASE WHEN status='refunded' THEN 'succeeded' ELSE status END,created_at,provider_ref,NULL,failure_reason,NULL
 FROM payment_intents WHERE provider='paysuite'
 UNION ALL
 SELECT r.id,coalesce(r.transfer_reference,r.id),'admin',p.customer_id,'refund',r.amount_cents,
   CASE r.status WHEN 'done' THEN 'succeeded' WHEN 'rejected' THEN 'failed' ELSE 'pending' END,r.created_at,NULL,NULL,NULL,NULL
 FROM refunds r JOIN payment_intents p ON p.id=r.intent_id WHERE p.provider='paysuite';

-- A visão do prestador é informativa. O limite de levantamento só usa fundos locais confirmados.
-- O administrador não pode gastar depósitos individuais nem a remuneração devida aos estafetas.
CREATE FUNCTION wallet_available(area text, titular text) RETURNS bigint LANGUAGE sql STABLE AS $$
 SELECT coalesce(sum(CASE
   WHEN kind IN ('withdrawal','refund') AND status<>'failed' THEN -amount_cents
   WHEN kind NOT IN ('withdrawal','refund') AND status='succeeded' THEN amount_cents
   ELSE 0 END),0)::bigint
   - CASE WHEN area='admin' THEN
      (SELECT coalesce(sum(amount_cents),0) FROM earnings_ledger)
     ELSE 0 END
 FROM wallet_feed WHERE scope=area AND (area='admin' OR owner_id=titular)
$$;

-- Cada reserva vê os débitos da anterior, incluindo pedidos concorrentes em Workers diferentes.
CREATE FUNCTION wallet_reserve() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('wallet:'||NEW.scope||':'||
      CASE WHEN NEW.scope='admin' THEN '' ELSE NEW.owner_id END,0));
  IF EXISTS (SELECT 1 FROM wallet_operations WHERE owner_id=NEW.owner_id AND scope=NEW.scope AND idem=NEW.idem) THEN
    RETURN NULL;
  END IF;
  IF wallet_available(NEW.scope,NEW.owner_id)<NEW.amount_cents THEN
    RAISE EXCEPTION 'wallet_insufficient' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wallet_reserve_before BEFORE INSERT ON wallet_operations
  FOR EACH ROW WHEN (NEW.kind='withdrawal') EXECUTE FUNCTION wallet_reserve();

CREATE FUNCTION wallet_claim_earnings(titular text, movement text, ref text, expected bigint) RETURNS void LANGUAGE plpgsql AS $$
DECLARE total bigint;
BEGIN
  WITH claimed AS (
    UPDATE earnings_ledger SET wallet_id=movement
    WHERE courier_id=titular AND payout_id IS NULL AND wallet_id IS NULL RETURNING amount_cents
  ) SELECT sum(amount_cents) INTO total FROM claimed;
  IF coalesce(total,0)<=0 OR total IS DISTINCT FROM expected THEN RAISE EXCEPTION 'wallet_no_earnings'; END IF;
  INSERT INTO wallet_operations(id,reference,owner_id,scope,kind,amount_cents,status,idem)
    VALUES(movement,ref,titular,'estafeta','earnings',total,'succeeded',movement);
END $$;

-- A liquidação manual e a incorporação na carteira disputam as mesmas linhas, nunca ambas.
CREATE FUNCTION wallet_check_settlement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.amount_cents IS DISTINCT FROM
      (SELECT sum(amount_cents) FROM earnings_ledger WHERE payout_id=NEW.id AND courier_id=NEW.courier_id)
    THEN RAISE EXCEPTION 'wallet_no_earnings'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER wallet_check_settlement AFTER INSERT ON payouts
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION wallet_check_settlement();
