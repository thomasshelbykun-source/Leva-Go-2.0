-- A primeira versão reconhece as credenciais já fornecidas nos bindings.
CREATE TABLE paysuite_config (
  version integer PRIMARY KEY CHECK (version > 0),
  enabled boolean,
  api_token text,
  webhook_secret text,
  CHECK (version = 1 OR enabled IS NOT NULL)
);

INSERT INTO paysuite_config (version) VALUES (1);

-- As confirmações de pagamentos anteriores continuam a usar a conta que abriu o checkout.
ALTER TABLE payment_intents ADD COLUMN paysuite_version integer REFERENCES paysuite_config(version);
