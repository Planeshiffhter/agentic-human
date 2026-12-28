-- Version is the monotonic workspace sequence. The previous checksum and the
-- ingestion timestamp come exclusively from the database, including on retries.
CREATE OR REPLACE FUNCTION r11_replay_digest(item agentic_human_core_f04_state_f04)
RETURNS text LANGUAGE sql STABLE STRICT SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(jsonb_build_array(
    'R11-F04/v1', item.tenant_id, item.id, item.idempotency_key, item.version,
    item.status, item.payload_json, item.prev_checksum, extract(epoch FROM item.created_at)
  )::text, 'UTF8')), 'hex')
$$;

CREATE OR REPLACE FUNCTION r11_replay_append()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  prior agentic_human_core_f04_state_f04%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('r11.teardown', true) = OLD.tenant_id THEN
    RETURN OLD;
  END IF;
  IF TG_OP <> 'INSERT' OR NEW.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'execution replay is append only' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('r11-replay/' || NEW.tenant_id, 0));
  SELECT * INTO prior FROM agentic_human_core_f04_state_f04
    WHERE tenant_id = NEW.tenant_id ORDER BY version DESC LIMIT 1;
  IF FOUND AND prior.audit_checksum IS DISTINCT FROM r11_replay_digest(prior) THEN
    RAISE EXCEPTION 'execution replay head invalid' USING ERRCODE = '23514';
  END IF;
  NEW.version := coalesce(prior.version, 0) + 1;
  NEW.prev_checksum := coalesce(prior.audit_checksum, 'GENESIS');
  NEW.created_at := clock_timestamp();
  NEW.updated_at := NEW.created_at;
  NEW.audit_checksum := r11_replay_digest(NEW::agentic_human_core_f04_state_f04);
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS r11_replay_append_only ON agentic_human_core_f04_state_f04;
CREATE TRIGGER r11_replay_append_only BEFORE INSERT OR UPDATE OR DELETE
  ON agentic_human_core_f04_state_f04 FOR EACH ROW EXECUTE FUNCTION r11_replay_append();
