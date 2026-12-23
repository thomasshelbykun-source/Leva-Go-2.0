-- Um bairro activo permite entregar por referência sem inventar coordenadas.
-- Os pedidos anteriores e as rotas medidas conservam os respectivos valores.
ALTER TABLE quotes
  ALTER COLUMN pickup_lat DROP NOT NULL,
  ALTER COLUMN pickup_lon DROP NOT NULL,
  ALTER COLUMN dropoff_lat DROP NOT NULL,
  ALTER COLUMN dropoff_lon DROP NOT NULL,
  ALTER COLUMN road_distance_m DROP NOT NULL,
  ALTER COLUMN estimated_duration_s DROP NOT NULL,
  ADD COLUMN pickup_bairro_id TEXT,
  ADD COLUMN dropoff_bairro_id TEXT,
  ADD CONSTRAINT quote_measured_or_bairros CHECK (
    (route_provider = 'bairros' AND pickup_bairro_id IS NOT NULL AND dropoff_bairro_id IS NOT NULL
      AND num_nonnulls(pickup_lat, pickup_lon, dropoff_lat, dropoff_lon, road_distance_m, estimated_duration_s, route_geometry) = 0)
    OR
    (route_provider <> 'bairros'
      AND num_nulls(pickup_lat, pickup_lon, dropoff_lat, dropoff_lon, road_distance_m, estimated_duration_s) = 0)
  ) NOT VALID;
ALTER TABLE quotes VALIDATE CONSTRAINT quote_measured_or_bairros;
ALTER TABLE orders
  ALTER COLUMN road_distance_m DROP NOT NULL,
  ADD CONSTRAINT order_distance_or_bairros CHECK (
    road_distance_m IS NOT NULL OR (
      (pickup_snapshot::jsonb ->> 'bairro_id') IS NOT NULL
      AND (dropoff_snapshot::jsonb ->> 'bairro_id') IS NOT NULL
    )
  ) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT order_distance_or_bairros;
