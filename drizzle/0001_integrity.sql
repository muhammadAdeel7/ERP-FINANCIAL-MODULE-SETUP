-- Integrity rules enforced by the database itself, so no code path (or direct SQL) can break them.
-- PDF §10.3 / §15: posted journals are never edited, only reversed; closed periods reject postings;
-- the audit trail is append-only.

ALTER TABLE journal_lines ADD CONSTRAINT journal_lines_amounts_chk
  CHECK (debit >= 0 AND credit >= 0 AND (debit = 0) <> (credit = 0));
--> statement-breakpoint

CREATE OR REPLACE FUNCTION erp_guard_journal_lines() RETURNS trigger AS $$
DECLARE
  st journal_status;
BEGIN
  SELECT status INTO st FROM journals WHERE id = COALESCE(NEW.journal_id, OLD.journal_id);
  IF st IN ('posted', 'reversed') THEN
    RAISE EXCEPTION 'Journal % is posted: its lines cannot be changed (post a reversal instead)',
      COALESCE(NEW.journal_id, OLD.journal_id) USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.journal_id <> NEW.journal_id THEN
    SELECT status INTO st FROM journals WHERE id = OLD.journal_id;
    IF st IN ('posted', 'reversed') THEN
      RAISE EXCEPTION 'Cannot move lines out of posted journal %', OLD.journal_id USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER journal_lines_guard
  BEFORE INSERT OR UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION erp_guard_journal_lines();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION erp_guard_journals() RETURNS trigger AS $$
DECLARE
  dr numeric; cr numeric; n integer; pst period_status;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('posted', 'reversed') THEN
      RAISE EXCEPTION 'Posted journal % cannot be deleted', OLD.number USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status IN ('posted', 'reversed') THEN
    -- The only permitted change to a posted journal: marking it reversed.
    IF NOT (OLD.status = 'posted' AND NEW.status = 'reversed' AND NEW.reversed_by_id IS NOT NULL
            AND NEW.journal_date = OLD.journal_date AND NEW.period_id = OLD.period_id
            AND NEW.number = OLD.number AND NEW.description = OLD.description
            AND NEW.company_id = OLD.company_id AND NEW.source = OLD.source) THEN
      RAISE EXCEPTION 'Journal % is posted and cannot be edited (post a reversal instead)', OLD.number
        USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status = 'posted' THEN
    SELECT COALESCE(SUM(debit), 0), COALESCE(SUM(credit), 0), COUNT(*)
      INTO dr, cr, n FROM journal_lines WHERE journal_id = NEW.id;
    IF n < 2 OR dr <> cr OR dr = 0 THEN
      RAISE EXCEPTION 'Journal % is not balanced (debits %, credits %, % lines)', NEW.number, dr, cr, n
        USING ERRCODE = 'P0001';
    END IF;
    SELECT status INTO pst FROM periods WHERE id = NEW.period_id;
    IF pst <> 'open' THEN
      RAISE EXCEPTION 'Period for journal % is closed: posting rejected', NEW.number USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER journals_guard
  BEFORE UPDATE OR DELETE ON journals
  FOR EACH ROW EXECUTE FUNCTION erp_guard_journals();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION erp_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint

CREATE TRIGGER doc_tax_lines_append_only
  BEFORE UPDATE OR DELETE ON document_tax_lines
  FOR EACH ROW EXECUTE FUNCTION erp_append_only();
--> statement-breakpoint

-- Posted AR/AP documents keep their amounts and parties; only settlement / e-invoice fields may change.
CREATE OR REPLACE FUNCTION erp_guard_posted_docs() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'posted' THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'Posted document % cannot be deleted', OLD.number USING ERRCODE = 'P0001';
    END IF;
    IF NEW.subtotal <> OLD.subtotal OR NEW.tax_total <> OLD.tax_total OR NEW.total <> OLD.total
       OR NEW.number <> OLD.number OR NEW.journal_id IS DISTINCT FROM OLD.journal_id
       OR NEW.status NOT IN ('posted', 'cancelled') THEN
      RAISE EXCEPTION 'Posted document % cannot be edited (issue a credit or debit note)', OLD.number
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER ar_invoices_guard BEFORE UPDATE OR DELETE ON ar_invoices
  FOR EACH ROW EXECUTE FUNCTION erp_guard_posted_docs();
--> statement-breakpoint

CREATE TRIGGER ap_bills_guard BEFORE UPDATE OR DELETE ON ap_bills
  FOR EACH ROW EXECUTE FUNCTION erp_guard_posted_docs();
