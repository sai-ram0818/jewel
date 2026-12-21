-- IGI lab certificate system - PostgreSQL schema (Neon).
-- Safe to run repeatedly: everything is IF NOT EXISTS / idempotent.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

/* ------------------------------------------------------------------ labs */
CREATE TABLE IF NOT EXISTS labs (
  id                 serial PRIMARY KEY,
  name               text NOT NULL,
  short_name         text NOT NULL DEFAULT '',
  lab_code           text NOT NULL UNIQUE,
  cert_prefix        text NOT NULL,
  plan_name          text NOT NULL DEFAULT 'CertFyr Pro',
  plan_cert_quota    integer,
  plan_period_start  date,
  plan_period_end    date,
  logo_url           text,
  address            text,
  phone              text,
  terms_url          text,
  gstin              text,
  whatsapp_template  text NOT NULL DEFAULT 'Your {lab} certificate {cert_no} is ready: {url}',
  default_report_format text NOT NULL DEFAULT 'CC',
  suffix_map         jsonb NOT NULL DEFAULT '{"JD":"ART","GS":"ART","LD":"ART","RD":"ART"}'::jsonb,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

/* ----------------------------------------------------------------- users */
CREATE TABLE IF NOT EXISTS users (
  id            serial PRIMARY KEY,
  lab_id        integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  username      text NOT NULL,
  display_name  text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'staff' CHECK (role IN ('admin','staff','grader')),
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lab_id, username)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id    integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lab_id     integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

/* ------------------------------------------------------------- customers */
CREATE TABLE IF NOT EXISTS customers (
  id                       serial PRIMARY KEY,
  lab_id                   integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  code                     text,
  phone                    text NOT NULL,
  name                     text NOT NULL,
  contact_person           text,
  address                  text,
  gst                      text,
  branch                   integer NOT NULL DEFAULT 0,
  default_report_format    text,
  last_report_format_used  text,
  membership_until         date,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  deleted_at               timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_code ON customers(lab_id, code) WHERE code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_phone ON customers(lab_id, phone) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_customers_name ON customers USING gin (name gin_trgm_ops);

/* -------------------------------------------------------------- counters */
CREATE TABLE IF NOT EXISTS counters (
  lab_id integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  name   text NOT NULL,
  value  bigint NOT NULL,
  PRIMARY KEY (lab_id, name)
);

/* ------------------------------------------------------------- documents */
CREATE TABLE IF NOT EXISTS documents (
  id                      serial PRIMARY KEY,
  lab_id                  integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  number                  bigint NOT NULL,
  customer_id             integer NOT NULL REFERENCES customers(id),
  customer_name_snapshot  text,
  phone_snapshot          text,
  contact_person          text,
  submitted_by            text,
  reception_detail        text,
  item_type               text,
  comments                text,
  received_at             timestamptz NOT NULL DEFAULT now(),
  delivery_date           date,
  status                  text NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  closed_at               timestamptz,
  closed_by               integer REFERENCES users(id),
  created_by              integer REFERENCES users(id),
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  deleted_at              timestamptz,
  UNIQUE (lab_id, number)
);
CREATE INDEX IF NOT EXISTS idx_documents_list ON documents(lab_id, status, number DESC);
CREATE INDEX IF NOT EXISTS idx_documents_customer ON documents(customer_id);

/* ---------------------------------------------------------- certificates */
CREATE TABLE IF NOT EXISTS certificates (
  id                serial PRIMARY KEY,
  lab_id            integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  serial_no         integer NOT NULL,
  cert_no           text NOT NULL,
  long_code         text NOT NULL,
  alpax_code        char(5) NOT NULL,
  customer_id       integer NOT NULL REFERENCES customers(id),
  document_id       integer REFERENCES documents(id),
  document_line_id  integer,
  report_type       text NOT NULL DEFAULT 'JD' CHECK (report_type IN ('JD','GS','LD','RD')),
  status            text NOT NULL DEFAULT 'not_finished' CHECK (status IN ('not_finished','finished')),
  description       text,
  shape_cut         text,
  total_est_weight  text,
  color             text,
  clarity           text,
  comments          text,
  report_format     text,
  weight_g          numeric(12,3),
  receipt_notes     jsonb NOT NULL DEFAULT '{}'::jsonb,
  builder_state     jsonb NOT NULL DEFAULT '{}'::jsonb,
  primary_photo_id  integer,
  pdf_cache_key     text,
  finished_at       timestamptz,
  finished_by       integer REFERENCES users(id),
  created_by        integer REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  UNIQUE (lab_id, serial_no),
  UNIQUE (lab_id, cert_no),
  UNIQUE (lab_id, long_code),
  UNIQUE (lab_id, alpax_code)
);
CREATE INDEX IF NOT EXISTS idx_cert_status_finished ON certificates(lab_id, status, finished_at DESC);
CREATE INDEX IF NOT EXISTS idx_cert_customer ON certificates(customer_id);
CREATE INDEX IF NOT EXISTS idx_cert_document ON certificates(document_id);
CREATE INDEX IF NOT EXISTS idx_cert_description ON certificates USING gin (description gin_trgm_ops);

/* --------------------------------------------------------- document lines */
CREATE TABLE IF NOT EXISTS document_lines (
  id             serial PRIMARY KEY,
  document_id    integer NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  serial         integer NOT NULL,
  report_type    text NOT NULL DEFAULT 'JD' CHECK (report_type IN ('JD','GS','LD','RD')),
  description    text NOT NULL,
  weight_g       numeric(12,3),
  ct_wt          numeric(12,3),
  pcs            integer,
  metal          text,
  style          text,
  certificate_id integer REFERENCES certificates(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lines_document ON document_lines(document_id, serial);

DO $fk1$ BEGIN
  ALTER TABLE certificates
    ADD CONSTRAINT fk_cert_line FOREIGN KEY (document_line_id) REFERENCES document_lines(id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $fk1$;

/* ---------------------------------------------------------------- photos */
CREATE TABLE IF NOT EXISTS photos (
  id             serial PRIMARY KEY,
  lab_id         integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  certificate_id integer REFERENCES certificates(id) ON DELETE SET NULL,
  storage_key    text NOT NULL,
  thumb_key      text,
  mime           text,
  width          integer,
  height         integer,
  bytes          integer,
  source         text NOT NULL DEFAULT 'upload' CHECK (source IN ('upload','inbox','scan')),
  variant_of     integer REFERENCES photos(id) ON DELETE SET NULL,
  original_name  text,
  created_by     integer REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz
);
CREATE INDEX IF NOT EXISTS idx_photos_cert ON photos(certificate_id);
CREATE INDEX IF NOT EXISTS idx_photos_inbox ON photos(lab_id) WHERE certificate_id IS NULL;

DO $fk2$ BEGIN
  ALTER TABLE certificates
    ADD CONSTRAINT fk_cert_photo FOREIGN KEY (primary_photo_id) REFERENCES photos(id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $fk2$;

/* ------------------------------------------------------- reference lists */
CREATE TABLE IF NOT EXISTS lookup_values (
  id         serial PRIMARY KEY,
  lab_id     integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  kind       text NOT NULL,
  value      text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active  boolean NOT NULL DEFAULT true,
  UNIQUE (lab_id, kind, value)
);
CREATE INDEX IF NOT EXISTS idx_lookup_kind ON lookup_values(lab_id, kind, sort_order);

CREATE TABLE IF NOT EXISTS comment_templates (
  id          serial PRIMARY KEY,
  lab_id      integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  text        text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0,
  report_type text,
  UNIQUE (lab_id, text)
);

/* ------------------------------------------------------------- audit log */
CREATE TABLE IF NOT EXISTS audit_log (
  id        bigserial PRIMARY KEY,
  lab_id    integer NOT NULL,
  user_id   integer,
  entity    text NOT NULL,
  entity_id text,
  action    text NOT NULL,
  diff      jsonb,
  at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(lab_id, entity, entity_id, at DESC);

/* --------------------------------------------------------------- billing */
CREATE TABLE IF NOT EXISTS price_list (
  id          serial PRIMARY KEY,
  lab_id      integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  report_type text NOT NULL,
  price       numeric(12,2) NOT NULL DEFAULT 0,
  UNIQUE (lab_id, report_type)
);

CREATE TABLE IF NOT EXISTS invoices (
  id          serial PRIMARY KEY,
  lab_id      integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  customer_id integer NOT NULL REFERENCES customers(id),
  document_id integer REFERENCES documents(id),
  number      text NOT NULL,
  date        date NOT NULL DEFAULT CURRENT_DATE,
  lines       jsonb NOT NULL DEFAULT '[]'::jsonb,
  subtotal    numeric(12,2) NOT NULL DEFAULT 0,
  gst_rate    numeric(5,2) NOT NULL DEFAULT 18,
  cgst        numeric(12,2) NOT NULL DEFAULT 0,
  sgst        numeric(12,2) NOT NULL DEFAULT 0,
  igst        numeric(12,2) NOT NULL DEFAULT 0,
  total       numeric(12,2) NOT NULL DEFAULT 0,
  status      text NOT NULL DEFAULT 'draft',
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lab_id, number)
);

/* Columns added after the first release are applied here, idempotently. */
ALTER TABLE labs ADD COLUMN IF NOT EXISTS gstin text;

ALTER TABLE users ADD COLUMN IF NOT EXISTS email text;
CREATE INDEX IF NOT EXISTS users_email_idx ON users (lower(email));

-- Membership badge: official logo in stored_files + its wording.
ALTER TABLE labs ADD COLUMN IF NOT EXISTS member_badge_key text;
ALTER TABLE labs ADD COLUMN IF NOT EXISTS member_badge_text text;

-- Certificate code builder: base code + colour + attributes -> item_code, e.g. GEM@E-F@ut.
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS item_code text;
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS code_attributes jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Photo folders, maintenance due date, and the software vendor's invoices to the lab.
ALTER TABLE photos ADD COLUMN IF NOT EXISTS folder text NOT NULL DEFAULT '';
ALTER TABLE labs ADD COLUMN IF NOT EXISTS maintenance_due date;
CREATE TABLE IF NOT EXISTS vendor_invoices (
  id          serial PRIMARY KEY,
  lab_id      integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  number      text NOT NULL,
  kind        text NOT NULL DEFAULT 'invoice' CHECK (kind IN ('invoice','maintenance')),
  issued_on   date NOT NULL DEFAULT CURRENT_DATE,
  description text,
  amount      numeric(12,2) NOT NULL DEFAULT 0,
  pdf_key     text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lab_id, number)
);

-- Amounts on certificates and lines, invoice discount and payments.
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS amount numeric(12,2);
ALTER TABLE document_lines ADD COLUMN IF NOT EXISTS amount numeric(12,2);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS paid numeric(12,2) NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS invoice_payments (
  id         serial PRIMARY KEY,
  invoice_id integer NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  lab_id     integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  amount     numeric(12,2) NOT NULL CHECK (amount > 0),
  mode       text NOT NULL,
  paid_on    date NOT NULL DEFAULT CURRENT_DATE,
  note       text,
  created_by integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_invoice_payments_invoice ON invoice_payments(invoice_id);
