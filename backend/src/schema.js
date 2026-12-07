export const coordinatorSql=`
CREATE TABLE IF NOT EXISTS app_users(id UUID PRIMARY KEY,email TEXT UNIQUE NOT NULL,full_name TEXT NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN('ADMIN','TELLER','CUSTOMER')),country TEXT NOT NULL DEFAULT 'MZ',created_at TIMESTAMPTZ DEFAULT NOW());
CREATE TABLE IF NOT EXISTS fx_rates(currency CHAR(3) PRIMARY KEY,mzn_per_unit NUMERIC(20,8) NOT NULL CHECK(mzn_per_unit>0),updated_at TIMESTAMPTZ DEFAULT NOW());
CREATE TABLE IF NOT EXISTS partner_banks(id TEXT PRIMARY KEY,name TEXT NOT NULL,country TEXT NOT NULL,region TEXT NOT NULL,currency CHAR(3) NOT NULL,created_at TIMESTAMPTZ DEFAULT NOW());
CREATE TABLE IF NOT EXISTS account_directory(id UUID PRIMARY KEY,account_number TEXT UNIQUE NOT NULL,owner_id UUID NOT NULL,owner_email TEXT NOT NULL,holder_name TEXT NOT NULL,country TEXT NOT NULL,region TEXT NOT NULL CHECK(region IN('AFRICA','EUROPE','AMERICA')),currency CHAR(3) NOT NULL,status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN('PENDING','ACTIVE','BLOCKED','REJECTED')),created_at TIMESTAMPTZ DEFAULT NOW());
CREATE TABLE IF NOT EXISTS operations(id UUID PRIMARY KEY,idem_key TEXT UNIQUE NOT NULL,payload_hash TEXT NOT NULL,actor_id UUID NOT NULL,region TEXT NOT NULL,kind TEXT NOT NULL,payload JSONB NOT NULL,status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN('PENDING','PROCESSING','COMPLETED','REJECTED')),response JSONB,attempts INT NOT NULL DEFAULT 0,last_error TEXT,next_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
ALTER TABLE account_directory DROP CONSTRAINT IF EXISTS account_directory_region_check;
ALTER TABLE account_directory ADD CONSTRAINT account_directory_region_check CHECK(region IN('AFRICA','EUROPE','AMERICA'));
ALTER TABLE account_directory ADD COLUMN IF NOT EXISTS bank_id TEXT REFERENCES partner_banks(id);
CREATE INDEX IF NOT EXISTS directory_bank_idx ON account_directory(bank_id,country,region);
CREATE TABLE IF NOT EXISTS client_requests (
 id UUID PRIMARY KEY,
 idem_key TEXT UNIQUE NOT NULL,
 payload_hash TEXT NOT NULL,
 actor_id UUID NOT NULL REFERENCES app_users(id),
 kind TEXT NOT NULL CHECK(kind IN('OPEN','DEPOSIT','WITHDRAW','TRANSFER','PAYMENT')),
 payload JSONB NOT NULL,
 status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK(status IN('PENDING_APPROVAL','APPROVING','APPROVED','REJECTED')),
 operation_id UUID,
 reviewed_by UUID,
 review_note TEXT,
 last_error TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 reviewed_at TIMESTAMPTZ,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS client_requests_queue ON client_requests(status,created_at);
CREATE INDEX IF NOT EXISTS operations_queue ON operations(status,next_at);
CREATE TABLE IF NOT EXISTS distributed_transactions(id UUID PRIMARY KEY,idem_key TEXT UNIQUE NOT NULL,payload_hash TEXT NOT NULL,actor_id UUID NOT NULL,source_region TEXT NOT NULL,destination_region TEXT NOT NULL,payload JSONB NOT NULL,status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN('PENDING','PREPARING','ROLLBACK_DECIDED','COMMIT_DECIDED','COMMITTING','FAILOVER_PROCESSING','COMPLETED','REJECTED')),decision TEXT,fail_status TEXT,gid_source TEXT,gid_destination TEXT,prepared_source BOOLEAN NOT NULL DEFAULT FALSE,prepared_destination BOOLEAN NOT NULL DEFAULT FALSE,committed_source BOOLEAN NOT NULL DEFAULT FALSE,committed_destination BOOLEAN NOT NULL DEFAULT FALSE,attempts INT NOT NULL DEFAULT 0,last_error TEXT,next_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
ALTER TABLE distributed_transactions DROP CONSTRAINT IF EXISTS distributed_transactions_status_check;
ALTER TABLE distributed_transactions ADD CONSTRAINT distributed_transactions_status_check CHECK(status IN('PENDING','PREPARING','ROLLBACK_DECIDED','COMMIT_DECIDED','COMMITTING','FAILOVER_PROCESSING','COMPLETED','REJECTED'));
ALTER TABLE distributed_transactions ADD COLUMN IF NOT EXISTS source_node TEXT;
ALTER TABLE distributed_transactions ADD COLUMN IF NOT EXISTS destination_node TEXT;
CREATE INDEX IF NOT EXISTS transfers_queue ON distributed_transactions(status,next_at);
CREATE TABLE IF NOT EXISTS replication_status(region TEXT NOT NULL,target_node TEXT NOT NULL,source_node TEXT NOT NULL,accounts INT NOT NULL DEFAULT 0,ledger INT NOT NULL DEFAULT 0,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(region,target_node));
CREATE TABLE IF NOT EXISTS failover_state(region TEXT PRIMARY KEY,active BOOLEAN NOT NULL DEFAULT FALSE,active_node TEXT,last_error TEXT,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
ALTER TABLE failover_state ADD COLUMN IF NOT EXISTS active_node TEXT;
INSERT INTO failover_state(region,active) VALUES('AFRICA',FALSE),('EUROPE',FALSE),('AMERICA',FALSE) ON CONFLICT(region) DO NOTHING;
CREATE TABLE IF NOT EXISTS beneficiaries(id UUID PRIMARY KEY,owner_id UUID NOT NULL,display_name TEXT NOT NULL,bank_name TEXT NOT NULL,account_reference TEXT NOT NULL,region TEXT NOT NULL,currency CHAR(3) NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS maintenance(region TEXT PRIMARY KEY,enabled BOOLEAN NOT NULL DEFAULT FALSE);
INSERT INTO maintenance VALUES('AFRICA',FALSE),('EUROPE',FALSE),('AMERICA',FALSE) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS audit_events(id UUID PRIMARY KEY,at TIMESTAMPTZ NOT NULL,actor_id UUID,kind TEXT NOT NULL,payload JSONB NOT NULL,previous_hash TEXT NOT NULL,event_hash TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS audit_order ON audit_events(at,id);
`;
export const regionSql=`
CREATE TABLE IF NOT EXISTS accounts(id UUID PRIMARY KEY,account_number TEXT UNIQUE NOT NULL,owner_id UUID NOT NULL,owner_email TEXT NOT NULL,holder_name TEXT NOT NULL,country TEXT NOT NULL,currency CHAR(3) NOT NULL,balance NUMERIC(20,2) NOT NULL DEFAULT 0 CHECK(balance>=0),status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN('ACTIVE','BLOCKED')),created_at TIMESTAMPTZ DEFAULT NOW());
CREATE TABLE IF NOT EXISTS ledger(id UUID PRIMARY KEY,operation_id UUID NOT NULL,account_id UUID NOT NULL REFERENCES accounts(id),kind TEXT NOT NULL,amount NUMERIC(20,2) NOT NULL,currency CHAR(3) NOT NULL,source_amount NUMERIC(20,2),source_currency CHAR(3),fx_rate NUMERIC(20,8),reference TEXT NOT NULL UNIQUE,integrity_payload JSONB NOT NULL,integrity_hash TEXT NOT NULL,description TEXT,created_at TIMESTAMPTZ DEFAULT NOW());
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS bank_id TEXT;
CREATE INDEX IF NOT EXISTS accounts_bank_idx ON accounts(bank_id,country);
CREATE INDEX IF NOT EXISTS ledger_account_idx ON ledger(account_id,created_at DESC);
CREATE TABLE IF NOT EXISTS cards(id UUID PRIMARY KEY,account_id UUID NOT NULL REFERENCES accounts(id),last_four CHAR(4) NOT NULL,status TEXT NOT NULL DEFAULT 'PENDING',created_at TIMESTAMPTZ DEFAULT NOW());
ALTER TABLE cards DROP CONSTRAINT IF EXISTS cards_status_check;
ALTER TABLE cards ADD CONSTRAINT cards_status_check CHECK(status IN('PENDING','ACTIVE','BLOCKED'));
`;
