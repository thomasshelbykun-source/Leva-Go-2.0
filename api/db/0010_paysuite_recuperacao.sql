-- Posição na lista de pagamentos da conta quando a criação perdeu a resposta.
ALTER TABLE payment_intents ADD COLUMN IF NOT EXISTS paysuite_lookup_page INTEGER NOT NULL DEFAULT 1;
