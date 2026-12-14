-- Só uma viagem incluída no pacote pode dispensar uma tabela de preços.
ALTER TABLE quotes ALTER COLUMN pricing_version_id DROP NOT NULL,
  ADD CONSTRAINT quote_requires_pricing_or_package CHECK (
    pricing_version_id IS NOT NULL OR (
      total_cents = 0 AND (breakdown::jsonb @> '{"plan_unit":true}'::jsonb)
      AND (breakdown::jsonb ->> 'entitlement_id') IS NOT NULL
    )
  ) NOT VALID;
ALTER TABLE quotes VALIDATE CONSTRAINT quote_requires_pricing_or_package;

-- Compatibilidade com aplicações anteriores. Não tocar em pedidos ou cobranças já criados.
WITH changed AS (
  UPDATE system_settings SET value=jsonb_set(value::jsonb,'{express_supplement_cents}','0')::text,
    version=version+1, updated_at=now_iso(), updated_by=NULL
  WHERE key='plans' AND (value::jsonb ->> 'express_supplement_cents') IS DISTINCT FROM '0'
  RETURNING key, value
)
INSERT INTO audit_logs(id, actor_role, action, entity, entity_id, reason, after_json)
SELECT gen_random_uuid()::text, 'system', 'settings.update', 'system_setting', key,
       'Viagens incluídas no pacote sem suplemento (0013)', value FROM changed;
