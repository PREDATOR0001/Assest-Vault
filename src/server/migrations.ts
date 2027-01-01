import "server-only";

/**
 * Version-controlled schema migrations.
 *
 * Each entry runs once, in order, and is recorded in schema_migrations.
 * Statements use IF NOT EXISTS so a re-run after a partial setup is safe.
 */
export interface Migration {
  version: string;
  sql: string;
}

const IMMUTABLE_FN = `
CREATE OR REPLACE FUNCTION av_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END $$;
`;

const INIT_SQL = `
/* ----------------------------- identity ---------------------------------- */
CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  is_demo boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workspaces (
  id text PRIMARY KEY,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('business', 'personal')),
  owner_user_id text REFERENCES users(id) ON DELETE SET NULL,
  rev bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'staff', 'viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX IF NOT EXISTS workspace_members_user_idx ON workspace_members (user_id);

CREATE TABLE IF NOT EXISTS user_sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active_workspace_id text REFERENCES workspaces(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_seen_at timestamptz
);
CREATE INDEX IF NOT EXISTS user_sessions_user_idx ON user_sessions (user_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  key text PRIMARY KEY,
  fails integer NOT NULL DEFAULT 0,
  first_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by text REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

/* ----------------------------- customers --------------------------------- */
CREATE TABLE IF NOT EXISTS customers (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id text NOT NULL,
  code text NOT NULL,
  full_name text NOT NULL,
  mobile text NOT NULL,
  address text NOT NULL DEFAULT '',
  id_type text,
  id_number text,
  notes text NOT NULL DEFAULT '',
  registered_at date NOT NULL DEFAULT CURRENT_DATE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, code)
);
CREATE INDEX IF NOT EXISTS customers_ws_name_idx ON customers (workspace_id, full_name);
CREATE UNIQUE INDEX IF NOT EXISTS customers_ws_mobile_uniq
  ON customers (workspace_id, mobile) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS customer_contacts (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL,
  customer_id text NOT NULL,
  kind text NOT NULL DEFAULT 'mobile',
  value text NOT NULL,
  is_primary boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, customer_id) REFERENCES customers (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS customer_contacts_customer_idx ON customer_contacts (workspace_id, customer_id);

CREATE TABLE IF NOT EXISTS customer_addresses (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL,
  customer_id text NOT NULL,
  line1 text NOT NULL,
  is_primary boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, customer_id) REFERENCES customers (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS customer_addresses_customer_idx ON customer_addresses (workspace_id, customer_id);

/* ------------------------------ ledger ----------------------------------- */
CREATE TABLE IF NOT EXISTS ledger_entries (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id text NOT NULL,
  customer_id text NOT NULL,
  type text NOT NULL CHECK (type IN ('secured', 'unsecured')),
  entry_date date NOT NULL,
  principal_paise bigint NOT NULL CHECK (principal_paise >= 0),
  rate_bp integer NOT NULL DEFAULT 0 CHECK (rate_bp >= 0),
  rate_basis text NOT NULL CHECK (rate_basis IN ('monthly', 'daily')),
  interest_method text NOT NULL CHECK (interest_method IN ('actual_days_30', 'thirty_360', 'actual_365', 'fixed_period')),
  duration_days integer NOT NULL CHECK (duration_days > 0),
  due_date date NOT NULL,
  grace_days integer NOT NULL DEFAULT 0 CHECK (grace_days >= 0),
  additional_charges_paise bigint NOT NULL DEFAULT 0 CHECK (additional_charges_paise >= 0),
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, customer_id) REFERENCES customers (workspace_id, id)
);
CREATE INDEX IF NOT EXISTS ledger_entries_ws_status_idx ON ledger_entries (workspace_id, status);
CREATE INDEX IF NOT EXISTS ledger_entries_ws_customer_idx ON ledger_entries (workspace_id, customer_id);
CREATE INDEX IF NOT EXISTS ledger_entries_ws_due_idx ON ledger_entries (workspace_id, due_date);

CREATE TABLE IF NOT EXISTS ledger_terms (
  workspace_id text NOT NULL,
  entry_id text NOT NULL,
  principal_paise bigint NOT NULL,
  rate_bp integer NOT NULL,
  rate_basis text NOT NULL,
  interest_method text NOT NULL,
  duration_days integer NOT NULL,
  due_date date NOT NULL,
  grace_days integer NOT NULL,
  additional_charges_paise bigint NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, entry_id),
  FOREIGN KEY (workspace_id, entry_id) REFERENCES ledger_entries (workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ledger_disbursements (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL,
  entry_id text NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
  date date NOT NULL,
  method text NOT NULL DEFAULT 'disbursement',
  reference text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, entry_id),
  FOREIGN KEY (workspace_id, entry_id) REFERENCES ledger_entries (workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS interest_rules (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope IN ('workspace', 'entry')),
  entry_id text,
  rate_bp integer NOT NULL DEFAULT 0,
  overdue_rate_bp integer NOT NULL DEFAULT 0,
  rate_basis text NOT NULL DEFAULT 'monthly',
  interest_method text NOT NULL DEFAULT 'actual_days_30',
  grace_days integer NOT NULL DEFAULT 0,
  effective_from date NOT NULL DEFAULT CURRENT_DATE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS interest_rules_ws_scope_uniq
  ON interest_rules (workspace_id) WHERE scope = 'workspace';
CREATE UNIQUE INDEX IF NOT EXISTS interest_rules_entry_uniq
  ON interest_rules (workspace_id, entry_id) WHERE scope = 'entry';

CREATE TABLE IF NOT EXISTS interest_accruals (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL,
  entry_id text NOT NULL,
  as_of_date date NOT NULL,
  basis_status text NOT NULL,
  eligible_days integer NOT NULL,
  base_interest_paise bigint NOT NULL,
  overdue_days integer NOT NULL DEFAULT 0,
  overdue_interest_paise bigint NOT NULL DEFAULT 0,
  total_interest_paise bigint NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, entry_id, as_of_date, basis_status),
  FOREIGN KEY (workspace_id, entry_id) REFERENCES ledger_entries (workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ledger_status_history (
  workspace_id text NOT NULL,
  id text NOT NULL,
  entry_id text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL DEFAULT '',
  field text NOT NULL DEFAULT '',
  from_value text NOT NULL DEFAULT '',
  to_value text NOT NULL DEFAULT '',
  reason text,
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, entry_id) REFERENCES ledger_entries (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ledger_history_entry_idx ON ledger_status_history (workspace_id, entry_id);

CREATE TABLE IF NOT EXISTS ledger_closures (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL,
  entry_id text NOT NULL,
  at timestamptz NOT NULL,
  by_name text NOT NULL DEFAULT '',
  reason text NOT NULL DEFAULT '',
  prior_status text NOT NULL,
  archived_interest_paise bigint NOT NULL DEFAULT 0,
  archived_principal_paise bigint NOT NULL DEFAULT 0,
  UNIQUE (workspace_id, entry_id, at),
  FOREIGN KEY (workspace_id, entry_id) REFERENCES ledger_entries (workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ledger_reopenings (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL,
  entry_id text NOT NULL,
  at timestamptz NOT NULL,
  by_name text NOT NULL DEFAULT '',
  reason text NOT NULL DEFAULT '',
  UNIQUE (workspace_id, entry_id, at),
  FOREIGN KEY (workspace_id, entry_id) REFERENCES ledger_entries (workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS write_offs (
  workspace_id text NOT NULL,
  entry_id text NOT NULL,
  date date NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, entry_id),
  FOREIGN KEY (workspace_id, entry_id) REFERENCES ledger_entries (workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS collateral_items (
  workspace_id text NOT NULL,
  id text NOT NULL,
  entry_id text NOT NULL,
  name text NOT NULL,
  category text NOT NULL,
  description text NOT NULL DEFAULT '',
  agreed_value_paise bigint NOT NULL DEFAULT 0 CHECK (agreed_value_paise >= 0),
  condition text NOT NULL DEFAULT 'good',
  photo_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'in_custody',
  submitted_at date NOT NULL DEFAULT CURRENT_DATE,
  released_at date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, entry_id) REFERENCES ledger_entries (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS collateral_items_entry_idx ON collateral_items (workspace_id, entry_id);

CREATE TABLE IF NOT EXISTS collateral_components (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL,
  collateral_id text NOT NULL,
  metal text NOT NULL,
  label text NOT NULL DEFAULT '',
  gross_weight_mg bigint NOT NULL CHECK (gross_weight_mg >= 0),
  purity_bp integer NOT NULL CHECK (purity_bp >= 0 AND purity_bp <= 10000),
  FOREIGN KEY (workspace_id, collateral_id) REFERENCES collateral_items (workspace_id, id) ON DELETE CASCADE
);

/* ------------------------------ payments --------------------------------- */
CREATE TABLE IF NOT EXISTS payments (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id text NOT NULL,
  receipt_no text NOT NULL,
  customer_id text NOT NULL,
  entry_id text NOT NULL,
  date date NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  method text NOT NULL CHECK (method IN ('cash', 'upi', 'bank_transfer', 'cheque', 'other')),
  kind text NOT NULL DEFAULT 'receipt' CHECK (kind IN ('receipt', 'adjustment')),
  reference text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'reversed')),
  idempotency_key text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, receipt_no),
  FOREIGN KEY (workspace_id, entry_id) REFERENCES ledger_entries (workspace_id, id)
);
CREATE INDEX IF NOT EXISTS payments_ws_entry_idx ON payments (workspace_id, entry_id);
CREATE INDEX IF NOT EXISTS payments_ws_customer_idx ON payments (workspace_id, customer_id);
CREATE UNIQUE INDEX IF NOT EXISTS payments_ws_idem_uniq
  ON payments (workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS payment_allocations (
  workspace_id text NOT NULL,
  payment_id text NOT NULL,
  principal_paise bigint NOT NULL DEFAULT 0 CHECK (principal_paise >= 0),
  interest_paise bigint NOT NULL DEFAULT 0 CHECK (interest_paise >= 0),
  charges_paise bigint NOT NULL DEFAULT 0 CHECK (charges_paise >= 0),
  PRIMARY KEY (workspace_id, payment_id),
  FOREIGN KEY (workspace_id, payment_id) REFERENCES payments (workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS payment_reversals (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL,
  payment_id text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL DEFAULT '',
  by_name text NOT NULL DEFAULT '',
  UNIQUE (workspace_id, payment_id),
  FOREIGN KEY (workspace_id, payment_id) REFERENCES payments (workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS recoveries_after_writeoff (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL,
  entry_id text NOT NULL,
  payment_id text NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
  date date NOT NULL,
  UNIQUE (workspace_id, payment_id),
  FOREIGN KEY (workspace_id, payment_id) REFERENCES payments (workspace_id, id) ON DELETE CASCADE
);

/* --------------------------- personal vault ------------------------------ */
CREATE TABLE IF NOT EXISTS personal_assets (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id text NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  category text NOT NULL,
  purchase_paise bigint NOT NULL DEFAULT 0 CHECK (purchase_paise >= 0),
  purchase_date date NOT NULL,
  photos jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text NOT NULL DEFAULT '',
  valuation_method text NOT NULL DEFAULT 'market_rate',
  manual_value_paise bigint,
  estimated_resale_pct integer NOT NULL DEFAULT 9200,
  status text NOT NULL DEFAULT 'in_vault' CHECK (status IN ('in_vault', 'pledged', 'sold')),
  sale_date date,
  sale_proceeds_paise bigint,
  sale_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, code)
);

CREATE TABLE IF NOT EXISTS asset_components (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL,
  asset_id text NOT NULL,
  metal text NOT NULL,
  label text NOT NULL DEFAULT '',
  gross_weight_mg bigint NOT NULL CHECK (gross_weight_mg >= 0),
  purity_bp integer NOT NULL CHECK (purity_bp >= 0 AND purity_bp <= 10000),
  FOREIGN KEY (workspace_id, asset_id) REFERENCES personal_assets (workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS asset_transactions (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL,
  asset_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('acquisition', 'sale')),
  date date NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, asset_id, kind),
  FOREIGN KEY (workspace_id, asset_id) REFERENCES personal_assets (workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS asset_valuations (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL,
  asset_id text NOT NULL,
  valued_at timestamptz NOT NULL DEFAULT now(),
  method text NOT NULL,
  source text NOT NULL,
  value_paise bigint NOT NULL,
  resale_value_paise bigint NOT NULL,
  net_weight_mg bigint NOT NULL DEFAULT 0,
  FOREIGN KEY (workspace_id, asset_id) REFERENCES personal_assets (workspace_id, id) ON DELETE CASCADE
);

/* ------------------------------- market ---------------------------------- */
CREATE TABLE IF NOT EXISTS market_prices (
  id bigserial PRIMARY KEY,
  workspace_id text REFERENCES workspaces(id) ON DELETE CASCADE,
  metal text NOT NULL,
  label text NOT NULL,
  symbol text NOT NULL DEFAULT '',
  unit text NOT NULL DEFAULT 'per gram',
  price_paise_per_gram bigint NOT NULL CHECK (price_paise_per_gram >= 0),
  previous_close_paise_per_gram bigint NOT NULL DEFAULT 0,
  source text NOT NULL,
  data_kind text NOT NULL DEFAULT 'simulated' CHECK (data_kind IN ('simulated', 'manual', 'live')),
  custom boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS market_prices_system_uniq
  ON market_prices (metal) WHERE workspace_id IS NULL AND custom = false;
CREATE UNIQUE INDEX IF NOT EXISTS market_prices_custom_uniq
  ON market_prices (workspace_id, label) WHERE custom = true;

CREATE TABLE IF NOT EXISTS market_price_history (
  id bigserial PRIMARY KEY,
  workspace_id text REFERENCES workspaces(id) ON DELETE CASCADE,
  metal text NOT NULL,
  date date NOT NULL,
  price_paise_per_gram bigint NOT NULL CHECK (price_paise_per_gram >= 0),
  UNIQUE NULLS NOT DISTINCT (workspace_id, metal, date)
);

CREATE TABLE IF NOT EXISTS price_alerts (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id text NOT NULL,
  metal text NOT NULL,
  condition text NOT NULL,
  threshold bigint NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_triggered_at timestamptz,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE IF NOT EXISTS commodity_settings (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  metal text NOT NULL,
  currency text NOT NULL DEFAULT 'INR',
  unit text NOT NULL DEFAULT 'gram',
  price_source text NOT NULL DEFAULT 'simulated',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, metal)
);

/* ------------------------------ documents -------------------------------- */
CREATE TABLE IF NOT EXISTS documents (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id text NOT NULL,
  number text NOT NULL,
  type text NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  doc_key text,
  customer_id text,
  entry_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text,
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, number)
);

CREATE TABLE IF NOT EXISTS document_revisions (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL,
  document_id text NOT NULL,
  revision integer NOT NULL,
  snapshot jsonb NOT NULL,
  snapshot_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, document_id, revision),
  FOREIGN KEY (workspace_id, document_id) REFERENCES documents (workspace_id, id) ON DELETE RESTRICT
);

CREATE OR REPLACE VIEW document_snapshots AS
  SELECT workspace_id, document_id, revision, snapshot, snapshot_hash, created_at
  FROM document_revisions;

/* ----------------------------- operations -------------------------------- */
CREATE TABLE IF NOT EXISTS notifications (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id text NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  message text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  read boolean NOT NULL DEFAULT false,
  href text,
  dedupe_key text,
  PRIMARY KEY (workspace_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_uniq
  ON notifications (workspace_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS audit_logs (
  id bigserial PRIMARY KEY,
  workspace_id text,
  actor_user_id text,
  actor_name text NOT NULL DEFAULT '',
  action text NOT NULL,
  entity_type text NOT NULL DEFAULT '',
  entity_id text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_ws_at_idx ON audit_logs (workspace_id, at DESC);

CREATE TABLE IF NOT EXISTS app_settings (
  workspace_id text PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  business jsonb NOT NULL DEFAULT '{}'::jsonb,
  default_rate_bp integer NOT NULL DEFAULT 200,
  default_rate_basis text NOT NULL DEFAULT 'monthly',
  default_interest_method text NOT NULL DEFAULT 'actual_days_30',
  default_grace_days integer NOT NULL DEFAULT 5,
  overdue_rate_bp integer NOT NULL DEFAULT 100,
  estimated_resale_pct integer NOT NULL DEFAULT 9200,
  business_workspace_label text NOT NULL DEFAULT 'Business',
  personal_workspace_label text NOT NULL DEFAULT 'Personal',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sequences (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  value bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, name)
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, key)
);

CREATE TABLE IF NOT EXISTS app_meta (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

${IMMUTABLE_FN}
DROP TRIGGER IF EXISTS audit_logs_immutable ON audit_logs;
CREATE TRIGGER audit_logs_immutable BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION av_immutable();
DROP TRIGGER IF EXISTS document_revisions_immutable ON document_revisions;
CREATE TRIGGER document_revisions_immutable BEFORE UPDATE OR DELETE ON document_revisions
  FOR EACH ROW EXECUTE FUNCTION av_immutable();
`;

const V2_PRODUCTION_SQL = `
/* ------------------ extended domain columns (safe adds) ------------------ */
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS risk_rating text NOT NULL DEFAULT 'low' CHECK (risk_rating IN ('low', 'medium', 'high')),
  ADD COLUMN IF NOT EXISTS guarantor_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS guarantor_mobile text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS nominee_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS nominee_relation text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS consent_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS customers_ws_mobile_norm_uniq
  ON customers (workspace_id, (regexp_replace(lower(mobile), '\\s+', '', 'g')))
  WHERE archived_at IS NULL;

ALTER TABLE ledger_entries
  ADD COLUMN IF NOT EXISTS parent_entry_id text,
  ADD COLUMN IF NOT EXISTS renewal_kind text CHECK (renewal_kind IS NULL OR renewal_kind IN ('renewal', 'rollover', 'top_up'));

ALTER TABLE collateral_items
  ADD COLUMN IF NOT EXISTS packet_no text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS locker_location text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS seal_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS hallmark_huid text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS test_method text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS deduction_weight_mg bigint NOT NULL DEFAULT 0 CHECK (deduction_weight_mg >= 0),
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;

ALTER TABLE personal_assets
  ADD COLUMN IF NOT EXISTS making_charges_paise bigint NOT NULL DEFAULT 0 CHECK (making_charges_paise >= 0),
  ADD COLUMN IF NOT EXISTS gst_paise bigint NOT NULL DEFAULT 0 CHECK (gst_paise >= 0),
  ADD COLUMN IF NOT EXISTS insurance_policy text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS locker_location text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS nominee_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS disposal_notes text NOT NULL DEFAULT '';

/* --------------------- notification preferences ------------------------- */
CREATE TABLE IF NOT EXISTS notification_preferences (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  due_reminders boolean NOT NULL DEFAULT true,
  overdue_reminders boolean NOT NULL DEFAULT true,
  price_alerts boolean NOT NULL DEFAULT true,
  security_alerts boolean NOT NULL DEFAULT true,
  email_enabled boolean NOT NULL DEFAULT false,
  sms_enabled boolean NOT NULL DEFAULT false,
  push_enabled boolean NOT NULL DEFAULT false,
  due_within_days integer NOT NULL DEFAULT 7 CHECK (due_within_days >= 1 AND due_within_days <= 60),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);

/* ----------------------- market spreads / overrides --------------------- */
CREATE TABLE IF NOT EXISTS market_spreads (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  metal text NOT NULL,
  spread_bp integer NOT NULL DEFAULT 0 CHECK (spread_bp >= -5000 AND spread_bp <= 5000),
  override_price_paise bigint CHECK (override_price_paise IS NULL OR override_price_paise >= 0),
  override_reason text NOT NULL DEFAULT '',
  updated_by text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, metal)
);

/* ------------------------ maker-checker approvals ----------------------- */
CREATE TABLE IF NOT EXISTS approval_requests (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id text NOT NULL,
  action_type text NOT NULL CHECK (action_type IN ('write_off', 'payment_reversal', 'waiver', 'large_disbursement', 'collateral_release')),
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  amount_paise bigint NOT NULL DEFAULT 0 CHECK (amount_paise >= 0),
  reason text NOT NULL DEFAULT '',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by_user_id text,
  requested_by_name text NOT NULL DEFAULT '',
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by_user_id text,
  decided_by_name text,
  decided_at timestamptz,
  decision_note text,
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX IF NOT EXISTS approval_requests_ws_status_idx ON approval_requests (workspace_id, status, requested_at DESC);

/* --------------------- day-book & cash drawer closes -------------------- */
CREATE TABLE IF NOT EXISTS day_book_closes (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  close_date date NOT NULL,
  opening_cash_paise bigint NOT NULL DEFAULT 0,
  cash_in_paise bigint NOT NULL DEFAULT 0,
  cash_out_paise bigint NOT NULL DEFAULT 0,
  upi_in_paise bigint NOT NULL DEFAULT 0,
  bank_in_paise bigint NOT NULL DEFAULT 0,
  cheque_in_paise bigint NOT NULL DEFAULT 0,
  other_in_paise bigint NOT NULL DEFAULT 0,
  expected_cash_paise bigint NOT NULL DEFAULT 0,
  counted_cash_paise bigint NOT NULL DEFAULT 0,
  variance_paise bigint NOT NULL DEFAULT 0,
  notes text NOT NULL DEFAULT '',
  closed_by text NOT NULL DEFAULT '',
  closed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, close_date)
);

/* ----------------------- collateral custody & auctions ------------------ */
CREATE TABLE IF NOT EXISTS collateral_custody_logs (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id text NOT NULL,
  entry_id text NOT NULL,
  collateral_id text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('sealed', 'moved', 'verified', 'inspected', 'released', 'forfeited')),
  packet_no text NOT NULL DEFAULT '',
  locker_location text NOT NULL DEFAULT '',
  seal_id text NOT NULL DEFAULT '',
  actor_name text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX IF NOT EXISTS custody_logs_entry_idx ON collateral_custody_logs (workspace_id, entry_id, at DESC);

CREATE TABLE IF NOT EXISTS ledger_repayment_schedules (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entry_id text NOT NULL,
  instalment_no integer NOT NULL,
  due_date date NOT NULL,
  principal_due_paise bigint NOT NULL DEFAULT 0 CHECK (principal_due_paise >= 0),
  interest_due_paise bigint NOT NULL DEFAULT 0 CHECK (interest_due_paise >= 0),
  total_due_paise bigint NOT NULL DEFAULT 0 CHECK (total_due_paise >= 0),
  status text NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming', 'paid', 'overdue')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, entry_id, instalment_no),
  FOREIGN KEY (workspace_id, entry_id) REFERENCES ledger_entries (workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS collateral_auctions (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id text NOT NULL,
  entry_id text NOT NULL,
  collateral_id text NOT NULL,
  notice_date date,
  auction_date date,
  reserve_price_paise bigint NOT NULL DEFAULT 0 CHECK (reserve_price_paise >= 0),
  hammer_price_paise bigint NOT NULL DEFAULT 0 CHECK (hammer_price_paise >= 0),
  amount_due_paise bigint NOT NULL DEFAULT 0 CHECK (amount_due_paise >= 0),
  surplus_paise bigint NOT NULL DEFAULT 0,
  shortfall_paise bigint NOT NULL DEFAULT 0,
  buyer_name text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'notice_sent' CHECK (status IN ('notice_sent', 'scheduled', 'completed', 'cancelled')),
  notes text NOT NULL DEFAULT '',
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);

/* ----------------------- double-entry accounting ------------------------ */
CREATE TABLE IF NOT EXISTS journal_entries (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id text NOT NULL,
  entry_date date NOT NULL,
  source_type text NOT NULL,
  source_id text NOT NULL,
  memo text NOT NULL DEFAULT '',
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, source_type, source_id)
);
CREATE INDEX IF NOT EXISTS journal_entries_ws_date_idx ON journal_entries (workspace_id, entry_date DESC);

CREATE TABLE IF NOT EXISTS journal_lines (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL,
  journal_id text NOT NULL,
  account_code text NOT NULL,
  account_name text NOT NULL,
  debit_paise bigint NOT NULL DEFAULT 0 CHECK (debit_paise >= 0),
  credit_paise bigint NOT NULL DEFAULT 0 CHECK (credit_paise >= 0),
  FOREIGN KEY (workspace_id, journal_id) REFERENCES journal_entries (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS journal_lines_ws_acct_idx ON journal_lines (workspace_id, account_code);

/* ------------------------ automated reconciliation ---------------------- */
CREATE TABLE IF NOT EXISTS reconciliation_runs (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id text NOT NULL,
  ok boolean NOT NULL,
  checked_payments integer NOT NULL DEFAULT 0,
  checked_documents integer NOT NULL DEFAULT 0,
  checked_entries integer NOT NULL DEFAULT 0,
  journal_balanced boolean NOT NULL DEFAULT true,
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  run_by text NOT NULL DEFAULT '',
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);

/* ----------------------- private document / file vault ------------------ */
CREATE TABLE IF NOT EXISTS document_files (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id text NOT NULL,
  entity_type text NOT NULL CHECK (entity_type IN ('customer', 'ledger_entry', 'collateral', 'asset', 'document', 'kyc')),
  entity_id text NOT NULL,
  category text NOT NULL DEFAULT 'attachment',
  original_name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  sha256 text NOT NULL,
  storage_key text NOT NULL,
  expiry_date date,
  uploaded_by text NOT NULL DEFAULT '',
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX IF NOT EXISTS document_files_entity_idx ON document_files (workspace_id, entity_type, entity_id);

/* --------------------------- TOTP MFA ----------------------------------- */
CREATE TABLE IF NOT EXISTS user_mfa (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_enc text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  recovery_hashes jsonb NOT NULL DEFAULT '[]'::jsonb,
  enabled_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

/* ---------------------- defense-in-depth RLS policies ------------------- */
/* Active whenever app.workspace_id is set on a DB session/tx.             */
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'customers','ledger_entries','payments','personal_assets','documents',
    'notifications','price_alerts','document_files','approval_requests',
    'day_book_closes','journal_entries','reconciliation_runs',
    'collateral_custody_logs','collateral_auctions'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS av_ws_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY av_ws_isolation ON %I USING (
         current_setting(''app.workspace_id'', true) IS NULL
         OR current_setting(''app.workspace_id'', true) = ''''
         OR workspace_id = current_setting(''app.workspace_id'', true)
       )',
      tbl
    );
  END LOOP;
END $$;
`;

const V3_MFA_AND_RLS_SQL = `
/* --------------------- MFA login challenges (single-use) ---------------- */
CREATE TABLE IF NOT EXISTS mfa_challenges (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempt_count int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mfa_challenges_user_idx ON mfa_challenges (user_id, expires_at);

/* ----------- Strengthen RLS with WITH CHECK + FORCE RLS ----------------- */
/* Queries without app.workspace_id (migrations/cron) still pass, while any */
/* transaction calling set_config('app.workspace_id', id, true) is strictly */
/* locked to that workspace for reads and writes — even as table owner.     */
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'customers','ledger_entries','payments','personal_assets','documents',
    'notifications','price_alerts','document_files','approval_requests',
    'day_book_closes','journal_entries','reconciliation_runs',
    'collateral_custody_logs','collateral_auctions'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS av_ws_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY av_ws_isolation ON %I
       USING (
         current_setting(''app.workspace_id'', true) IS NULL
         OR current_setting(''app.workspace_id'', true) = ''''
         OR workspace_id = current_setting(''app.workspace_id'', true)
       )
       WITH CHECK (
         current_setting(''app.workspace_id'', true) IS NULL
         OR current_setting(''app.workspace_id'', true) = ''''
         OR workspace_id = current_setting(''app.workspace_id'', true)
       )',
      tbl
    );
  END LOOP;
END $$;
`;

const V4_FILE_VERSIONS_SQL = `
ALTER TABLE document_files
  ADD COLUMN IF NOT EXISTS version_no int NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS previous_file_id text;
CREATE INDEX IF NOT EXISTS document_files_expiry_idx ON document_files (workspace_id, expiry_date) WHERE expiry_date IS NOT NULL;
`;

const V5_APPROVAL_LATE_FEES_SQL = `
ALTER TABLE approval_requests
  DROP CONSTRAINT IF EXISTS approval_requests_action_type_check;
ALTER TABLE approval_requests
  ADD CONSTRAINT approval_requests_action_type_check
  CHECK (action_type IN (
    'write_off', 'payment_reversal', 'waiver', 'large_disbursement',
    'collateral_release', 'late_fee_post', 'late_fee_waiver'
  ));
`;

const V6_WAVE6_FINANCIAL_INTEGRITY_SQL = `
/* ------------------ append-only journal protection ---------------------- */
DROP TRIGGER IF EXISTS journal_entries_immutable ON journal_entries;
CREATE TRIGGER journal_entries_immutable BEFORE UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION av_immutable();

DROP TRIGGER IF EXISTS journal_lines_immutable ON journal_lines;
CREATE TRIGGER journal_lines_immutable BEFORE UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION av_immutable();

/* --------------- collateral valuation history (append-only) ------------- */
CREATE TABLE IF NOT EXISTS collateral_valuations (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entry_id text NOT NULL,
  collateral_id text NOT NULL,
  gross_weight_mg bigint NOT NULL DEFAULT 0 CHECK (gross_weight_mg >= 0),
  deduction_weight_mg bigint NOT NULL DEFAULT 0 CHECK (deduction_weight_mg >= 0),
  net_weight_mg bigint NOT NULL DEFAULT 0 CHECK (net_weight_mg >= 0),
  purity_bp integer NOT NULL DEFAULT 0 CHECK (purity_bp >= 0 AND purity_bp <= 10000),
  spot_price_paise_per_gram bigint NOT NULL DEFAULT 0 CHECK (spot_price_paise_per_gram >= 0),
  spread_bp integer NOT NULL DEFAULT 0 CHECK (spread_bp >= -5000 AND spread_bp <= 5000),
  effective_price_paise_per_gram bigint NOT NULL DEFAULT 0 CHECK (effective_price_paise_per_gram >= 0),
  override_price_paise bigint CHECK (override_price_paise IS NULL OR override_price_paise >= 0),
  override_reason text NOT NULL DEFAULT '',
  valuation_paise bigint NOT NULL DEFAULT 0 CHECK (valuation_paise >= 0),
  ltv_bp integer NOT NULL DEFAULT 0 CHECK (ltv_bp >= 0),
  valued_by text NOT NULL DEFAULT '',
  valued_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS collateral_valuations_entry_idx
  ON collateral_valuations (workspace_id, entry_id, valued_at DESC);

DROP TRIGGER IF EXISTS collateral_valuations_immutable ON collateral_valuations;
CREATE TRIGGER collateral_valuations_immutable BEFORE UPDATE OR DELETE ON collateral_valuations
  FOR EACH ROW EXECUTE FUNCTION av_immutable();

ALTER TABLE collateral_valuations ENABLE ROW LEVEL SECURITY;
ALTER TABLE collateral_valuations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS av_ws_isolation ON collateral_valuations;
CREATE POLICY av_ws_isolation ON collateral_valuations
  USING (
    current_setting('app.workspace_id', true) IS NULL
    OR current_setting('app.workspace_id', true) = ''
    OR workspace_id = current_setting('app.workspace_id', true)
  )
  WITH CHECK (
    current_setting('app.workspace_id', true) IS NULL
    OR current_setting('app.workspace_id', true) = ''
    OR workspace_id = current_setting('app.workspace_id', true)
  );
`;

const V7_FUNCTIONAL_UPGRADES_SQL = `
-- Profile phone for account management (separate from workspace receipt phone)
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone text NOT NULL DEFAULT '';

-- Optional device/activity metadata for active session management
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS user_agent text NOT NULL DEFAULT '';
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS last_active_at timestamptz NOT NULL DEFAULT now();

-- Optional structured purchase receipt metadata for personally owned assets
ALTER TABLE personal_assets ADD COLUMN IF NOT EXISTS seller_name text NOT NULL DEFAULT '';
ALTER TABLE personal_assets ADD COLUMN IF NOT EXISTS invoice_number text NOT NULL DEFAULT '';

-- Tamper-evident internal document signing acknowledgements (append-only)
CREATE TABLE IF NOT EXISTS document_signatures (
  id bigserial PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  document_id text NOT NULL,
  revision integer NOT NULL,
  signer_user_id text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  signer_name text NOT NULL,
  typed_name text NOT NULL DEFAULT '',
  signature_data_url text NOT NULL,
  pdf_sha256 text NOT NULL,
  consent_accepted boolean NOT NULL CHECK (consent_accepted = true),
  signed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, document_id, revision, signer_user_id)
);
CREATE INDEX IF NOT EXISTS document_signatures_doc_idx
  ON document_signatures (workspace_id, document_id, revision, signed_at DESC);

DROP TRIGGER IF EXISTS document_signatures_immutable ON document_signatures;
CREATE TRIGGER document_signatures_immutable BEFORE UPDATE OR DELETE ON document_signatures
  FOR EACH ROW EXECUTE FUNCTION av_immutable();

ALTER TABLE document_signatures ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_signatures FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS av_ws_isolation ON document_signatures;
CREATE POLICY av_ws_isolation ON document_signatures
  USING (
    current_setting('app.workspace_id', true) IS NULL
    OR current_setting('app.workspace_id', true) = ''
    OR workspace_id = current_setting('app.workspace_id', true)
  )
  WITH CHECK (
    current_setting('app.workspace_id', true) IS NULL
    OR current_setting('app.workspace_id', true) = ''
    OR workspace_id = current_setting('app.workspace_id', true)
  );
`;

const V8_FILE_ENCRYPTION_AND_AVATARS_SQL = `
ALTER TABLE document_files ADD COLUMN IF NOT EXISTS encrypted boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_storage_key text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_mime_type text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_updated_at timestamptz;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS photo_file_id text;
`;

const V9_RLS_ALL_CHILD_TABLES_SQL = `
-- Enable and force workspace RLS on every remaining workspace-scoped child table.
-- Global/auth tables with nullable workspace_id (user_sessions, market_prices,
-- market_price_history, audit_logs, app_settings) and workspace_members (queried
-- during membership lookup before app.workspace_id is set) are intentionally excluded.
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'customer_contacts','customer_addresses',
    'ledger_terms','ledger_disbursements','interest_rules','interest_accruals',
    'ledger_status_history','ledger_closures','ledger_reopenings','write_offs',
    'collateral_items','collateral_components',
    'payment_allocations','payment_reversals','recoveries_after_writeoff',
    'asset_components','asset_transactions','asset_valuations',
    'commodity_settings','document_revisions',
    'sequences','idempotency_keys',
    'notification_preferences','market_spreads',
    'collateral_custody_logs','ledger_repayment_schedules','collateral_auctions',
    'journal_lines'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS av_ws_isolation ON %I', tbl);
    EXECUTE format($p$
      CREATE POLICY av_ws_isolation ON %I
      USING (
        current_setting('app.workspace_id', true) IS NULL
        OR current_setting('app.workspace_id', true) = ''
        OR workspace_id = current_setting('app.workspace_id', true)
      )
      WITH CHECK (
        current_setting('app.workspace_id', true) IS NULL
        OR current_setting('app.workspace_id', true) = ''
        OR workspace_id = current_setting('app.workspace_id', true)
      )
    $p$, tbl);
  END LOOP;
END $$;
`;

const V10_BROKER_AND_OVERDUE_BASIS_SQL = `
ALTER TABLE app_settings
  ADD COLUMN IF NOT EXISTS overdue_rate_basis text NOT NULL DEFAULT 'monthly'
  CHECK (overdue_rate_basis IN ('daily', 'monthly'));

ALTER TABLE ledger_entries
  ADD COLUMN IF NOT EXISTS broker_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS broker_mobile text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS broker_notes text NOT NULL DEFAULT '';
`;

export const MIGRATIONS: Migration[] = [
  { version: "001_normalized_schema", sql: INIT_SQL },
  { version: "002_production_features", sql: V2_PRODUCTION_SQL },
  { version: "003_mfa_challenges_and_rls_force", sql: V3_MFA_AND_RLS_SQL },
  { version: "004_file_versions", sql: V4_FILE_VERSIONS_SQL },
  { version: "005_approval_late_fees", sql: V5_APPROVAL_LATE_FEES_SQL },
  { version: "006_wave6_financial_integrity", sql: V6_WAVE6_FINANCIAL_INTEGRITY_SQL },
  { version: "007_functional_upgrades", sql: V7_FUNCTIONAL_UPGRADES_SQL },
  { version: "008_file_encryption_and_avatars", sql: V8_FILE_ENCRYPTION_AND_AVATARS_SQL },
  { version: "009_rls_all_child_tables", sql: V9_RLS_ALL_CHILD_TABLES_SQL },
  { version: "010_broker_and_overdue_basis", sql: V10_BROKER_AND_OVERDUE_BASIS_SQL },
];
