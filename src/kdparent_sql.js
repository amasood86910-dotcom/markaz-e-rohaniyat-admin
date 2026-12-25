'use strict';
// Kids Parent Facility schema (v2, owner-approved design). ADDITIVE ONLY: three new tables, no existing table is touched. No Premium / membership / payment column anywhere.
module.exports = `
CREATE TABLE IF NOT EXISTS kd_parent(
  account_id   INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  relation     TEXT NOT NULL DEFAULT '' CHECK(relation IN('','father','mother','guardian','other')),
  consent_ver  INTEGER NOT NULL,
  consent_at   INTEGER NOT NULL,
  dek_wrapped  TEXT NOT NULL,
  active       INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS kd_child(
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  uid          TEXT NOT NULL UNIQUE CHECK(length(uid)=22),
  account_id   INTEGER NOT NULL REFERENCES kd_parent(account_id) ON DELETE CASCADE,
  nick_enc     TEXT NOT NULL DEFAULT '',
  full_enc     TEXT NOT NULL DEFAULT '',
  birth_year   INTEGER CHECK(birth_year IS NULL OR birth_year BETWEEN 1990 AND 2100),
  shared       INTEGER NOT NULL DEFAULT 0 CHECK(shared IN(0,1)),
  archived_at  INTEGER,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  UNIQUE(id,account_id),
  CHECK(nick_enc<>'' OR full_enc<>'')
);
CREATE INDEX IF NOT EXISTS kd_child_acc ON kd_child(account_id,archived_at);
CREATE TABLE IF NOT EXISTS kd_record(
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id     INTEGER NOT NULL,
  account_id   INTEGER NOT NULL,
  kind         TEXT NOT NULL CHECK(kind IN('school','madrasa','hifz','exam','certificate','achievement','deed','badge','reward')),
  rec_date     TEXT NOT NULL CHECK(rec_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  payload_enc  TEXT NOT NULL CHECK(length(payload_enc)<=5700),
  rev          INTEGER NOT NULL DEFAULT 1,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  FOREIGN KEY(child_id,account_id) REFERENCES kd_child(id,account_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS kd_record_child ON kd_record(child_id,kind,rec_date);
CREATE INDEX IF NOT EXISTS kd_record_acc ON kd_record(account_id);
CREATE TRIGGER IF NOT EXISTS kd_child_limit_ins BEFORE INSERT ON kd_child WHEN NEW.archived_at IS NULL
  BEGIN SELECT RAISE(ABORT,'limit: 10 active children') WHERE (SELECT count(*) FROM kd_child WHERE account_id=NEW.account_id AND archived_at IS NULL)>=10; END;
CREATE TRIGGER IF NOT EXISTS kd_child_limit_restore BEFORE UPDATE OF archived_at ON kd_child WHEN OLD.archived_at IS NOT NULL AND NEW.archived_at IS NULL
  BEGIN SELECT RAISE(ABORT,'limit: 10 active children') WHERE (SELECT count(*) FROM kd_child WHERE account_id=NEW.account_id AND archived_at IS NULL)>=10; END;
CREATE TRIGGER IF NOT EXISTS kd_record_limit BEFORE INSERT ON kd_record
  BEGIN SELECT RAISE(ABORT,'limit: 3000 records per child') WHERE (SELECT count(*) FROM kd_record WHERE child_id=NEW.child_id)>=3000; END;
CREATE TRIGGER IF NOT EXISTS kd_child_uid_fixed BEFORE UPDATE OF uid ON kd_child BEGIN SELECT RAISE(ABORT,'a child id (uid) never changes'); END;
CREATE TRIGGER IF NOT EXISTS kd_child_owner_fixed BEFORE UPDATE OF account_id ON kd_child BEGIN SELECT RAISE(ABORT,'a child cannot change its owner'); END;
CREATE TRIGGER IF NOT EXISTS kd_record_owner_fixed BEFORE UPDATE OF account_id,child_id ON kd_record BEGIN SELECT RAISE(ABORT,'a record cannot change its owner or child'); END;
`;
