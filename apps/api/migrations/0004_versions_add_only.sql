CREATE FUNCTION history_is_add_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'saved versions and reviews are add-only';
END $$;
--> statement-breakpoint
CREATE TRIGGER proposal_versions_add_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "proposal_versions" FOR EACH STATEMENT EXECUTE FUNCTION history_is_add_only();
--> statement-breakpoint
CREATE TRIGGER finance_versions_add_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "finance_versions" FOR EACH STATEMENT EXECUTE FUNCTION history_is_add_only();
--> statement-breakpoint
CREATE TRIGGER reviews_add_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "reviews" FOR EACH STATEMENT EXECUTE FUNCTION history_is_add_only();
