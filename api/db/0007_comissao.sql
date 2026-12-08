-- A encomenda fixa a parte do estafeta antes de ser apresentada para aceitação.
CREATE FUNCTION independent_courier_share_bps() RETURNS integer
LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT (value::jsonb->>'independent_share_bps')::integer
                   FROM system_settings WHERE key = 'courier_pay'), 7000)
$$;

ALTER TABLE orders ADD COLUMN independent_share_bps integer CHECK (independent_share_bps BETWEEN 0 AND 10000);
ALTER TABLE orders ALTER COLUMN independent_share_bps SET DEFAULT independent_courier_share_bps();

-- As encomendas em curso conservam a regra em vigor. Para as históricas,
-- o ganho efectivamente lançado já consta do livro do estafeta.
UPDATE orders SET independent_share_bps = independent_courier_share_bps()
WHERE status NOT IN ('ENTREGUE', 'CANCELADO', 'DEVOLVIDO');
ALTER TABLE orders ADD CHECK (independent_share_bps IS NOT NULL OR status IN ('ENTREGUE', 'CANCELADO', 'DEVOLVIDO'));
