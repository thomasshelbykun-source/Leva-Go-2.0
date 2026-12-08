ALTER TABLE courier_applications ADD COLUMN vehicle_id TEXT REFERENCES vehicles(id);

-- Cada candidatura e o seu veículo foram criados na mesma transacção.
UPDATE courier_applications a SET vehicle_id = (
  SELECT min(v.id) FROM vehicles v WHERE v.courier_id = a.user_id AND v.created_at = a.created_at
  HAVING count(*) = 1
);
UPDATE courier_applications a SET vehicle_id = (
  SELECT min(v.id) FROM vehicles v WHERE v.courier_id = a.user_id HAVING count(*) = 1
) WHERE vehicle_id IS NULL AND status = 'pending'
  AND (SELECT count(*) FROM courier_applications WHERE user_id = a.user_id) = 1;

-- A versão anterior da API grava o veículo logo após a candidatura.
CREATE FUNCTION link_application_vehicle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE courier_applications SET vehicle_id = NEW.id
    WHERE user_id = NEW.courier_id AND created_at = NEW.created_at AND vehicle_id IS NULL AND status = 'pending';
  RETURN NEW;
END $$;
CREATE TRIGGER link_application_vehicle AFTER INSERT ON vehicles
  FOR EACH ROW EXECUTE FUNCTION link_application_vehicle();

-- Recupera livretes antigos sem matrícula associada apenas quando o veículo é inequívoco.
UPDATE courier_documents d SET vehicle_id = (
  SELECT min(v.id) FROM vehicles v WHERE v.courier_id = d.courier_id AND v.kind = 'motorizada'
  HAVING count(*) = 1
) WHERE d.kind = 'livrete' AND d.vehicle_id IS NULL;

CREATE FUNCTION courier_missing_documents(owner_id text, vehicle text, kind_vehicle text)
RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT ARRAY(
    SELECT required FROM unnest(CASE WHEN kind_vehicle = 'motorizada'
      THEN ARRAY['bi','foto','carta_conducao','livrete'] ELSE ARRAY['bi','foto'] END) AS required
    WHERE NOT EXISTS (SELECT FROM courier_documents d WHERE d.courier_id = owner_id
      AND d.kind = required AND d.status = 'approved' AND (required <> 'livrete' OR d.vehicle_id = vehicle))
  )
$$;

CREATE FUNCTION check_vehicle_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF cardinality(courier_missing_documents(NEW.courier_id, NEW.id, NEW.kind)) > 0 THEN
    RAISE EXCEPTION 'courier_documents_pending';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_vehicle_review BEFORE UPDATE OF status ON vehicles
  FOR EACH ROW WHEN (NEW.status = 'approved') EXECUTE FUNCTION check_vehicle_review();

CREATE FUNCTION check_application_review() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE vehicle vehicles%ROWTYPE;
BEGIN
  IF OLD.status <> 'pending' THEN RAISE EXCEPTION 'courier_application_reviewed'; END IF;
  IF NEW.status = 'approved' THEN
    SELECT * INTO vehicle FROM vehicles WHERE id = NEW.vehicle_id AND courier_id = NEW.user_id FOR SHARE;
    IF NOT FOUND OR vehicle.status <> 'approved' THEN RAISE EXCEPTION 'courier_vehicle_pending'; END IF;
    IF cardinality(courier_missing_documents(NEW.user_id, vehicle.id, vehicle.kind)) > 0 THEN
      RAISE EXCEPTION 'courier_documents_pending';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_application_review BEFORE UPDATE OF status ON courier_applications
  FOR EACH ROW EXECUTE FUNCTION check_application_review();
