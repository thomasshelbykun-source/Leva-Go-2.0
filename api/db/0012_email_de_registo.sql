-- Protege novas escritas concorrentes, mesmo em instalações com contactos antigos repetidos.
CREATE INDEX IF NOT EXISTS ix_users_email_login ON users (lower(email)) WHERE email IS NOT NULL;

CREATE FUNCTION check_user_email() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.email IS NULL OR (TG_OP = 'UPDATE' AND lower(NEW.email) IS NOT DISTINCT FROM lower(OLD.email)) THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(lower(NEW.email)));
  IF EXISTS (SELECT 1 FROM users WHERE lower(email) = lower(NEW.email) AND id <> NEW.id) THEN
    RAISE unique_violation USING MESSAGE = 'Email já registado', CONSTRAINT = 'users_email_login';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER users_check_email BEFORE INSERT OR UPDATE OF email ON users
FOR EACH ROW EXECUTE FUNCTION check_user_email();
