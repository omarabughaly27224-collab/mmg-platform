CREATE FUNCTION audit_log_is_add_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is add-only';
END $$;
--> statement-breakpoint
CREATE TRIGGER audit_log_add_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "audit_log" FOR EACH STATEMENT EXECUTE FUNCTION audit_log_is_add_only();
