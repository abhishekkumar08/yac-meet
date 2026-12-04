create table orgs (
  id uuid primary key,
  slug text not null unique,
  name text not null,
  status text not null default 'active' check (status in ('active', 'closing')),
  closing_at timestamptz,
  brand jsonb not null default '{}',
  settings jsonb not null default '{}',
  demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table users (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  email text not null unique,
  name text not null,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  pass_hash text,
  password_changed_at bigint not null default 0,
  totp_enabled boolean not null default false,
  totp_secret text,
  totp_pending text,
  totp_last_step bigint,
  feed_hash text unique,
  disabled boolean not null default false,
  deleted_at timestamptz,
  sso_subject text,
  created_at bigint not null
);
create index users_org on users (org_id);

create table sessions (
  token_hash text primary key,
  user_id uuid not null references users (id) on delete cascade,
  org_id uuid not null references orgs (id) on delete cascade,
  last_seen bigint not null
);
create index sessions_user on sessions (user_id);

create table meetings (
  code text primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  owner_id uuid references users (id) on delete set null,
  title text not null,
  starts_at timestamptz,
  personal boolean not null default false,
  banned jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create index meetings_org on meetings (org_id);
create index meetings_owner on meetings (owner_id);
create unique index meetings_one_personal on meetings (owner_id) where personal;

create table recordings (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  owner_id uuid references users (id) on delete set null,
  code text not null,
  title text not null,
  mime text not null,
  key_sealed text not null,
  started_at bigint not null,
  size bigint not null default 0,
  done boolean not null default false,
  duration_ms integer
);
create index recordings_org on recordings (org_id, started_at desc);

create table invites (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin', 'member')),
  token_hash text not null unique,
  invited_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz
);
create index invites_org on invites (org_id);

create table org_assets (
  org_id uuid not null references orgs (id) on delete cascade,
  kind text not null check (kind in ('logo_light', 'logo_dark', 'favicon')),
  mime text not null,
  data bytea not null,
  updated_at timestamptz not null default now(),
  primary key (org_id, kind)
);

create table licences (
  org_id uuid primary key references orgs (id) on delete cascade,
  body text not null,
  installed_at timestamptz not null default now()
);

create table subscriptions (
  org_id uuid primary key references orgs (id) on delete cascade,
  plan text not null,
  status text not null check (status in ('trialing', 'active', 'past_due', 'unpaid', 'canceled')),
  trial_ends_at timestamptz,
  current_period_end timestamptz,
  provider text not null,
  provider_ref text,
  failed_attempts integer not null default 0,
  updated_at timestamptz not null default now()
);

create table invoices (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  number text not null unique,
  plan text not null,
  amount_minor integer not null,
  currency text not null,
  status text not null check (status in ('open', 'paid', 'uncollectible', 'void')),
  period_start timestamptz not null,
  period_end timestamptz not null,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index invoices_org on invoices (org_id, created_at desc);

create table audit_events (
  id bigint generated always as identity primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  actor_id uuid,
  action text not null,
  target text,
  meta jsonb not null default '{}',
  at timestamptz not null default now()
);
create index audit_org on audit_events (org_id, at desc);

create table consents (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  user_id uuid references users (id) on delete set null,
  kind text not null,
  version text not null,
  at timestamptz not null default now()
);
create index consents_org on consents (org_id);

create table deletion_requests (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  user_id uuid references users (id) on delete set null,
  requested_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'done', 'rejected')),
  processed_at timestamptz,
  processed_by uuid
);
create index deletion_org on deletion_requests (org_id);

create table sso_configs (
  org_id uuid primary key references orgs (id) on delete cascade,
  protocol text not null check (protocol in ('oidc', 'saml')),
  issuer text not null,
  client_id text not null,
  client_secret_sealed text,
  allowed_domains jsonb not null default '[]',
  default_role text not null default 'member' check (default_role in ('admin', 'member')),
  enabled boolean not null default false
);

create table sso_states (
  state text primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  nonce text not null,
  verifier text not null,
  created_at bigint not null
);

create table outbox (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  to_email text not null,
  subject text not null,
  body text not null,
  created_at timestamptz not null default now()
);
create index outbox_org on outbox (org_id, created_at desc);
