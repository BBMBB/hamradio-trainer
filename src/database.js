import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase(path = process.env.DATABASE_PATH ?? 'storage/trainer.sqlite') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    transaction(db, () => {
      const version = db.prepare('PRAGMA user_version').get().user_version;
      if (version > 1) throw new Error('The database schema is newer than this application.');
      if (version === 1) return;
      db.exec(`
        CREATE TABLE catalog_versions (
          id TEXT PRIMARY KEY, metadata TEXT NOT NULL, imported_at INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
        CREATE TABLE illustrations (id TEXT PRIMARY KEY, content BLOB NOT NULL) STRICT;
        CREATE TABLE questions (
          version TEXT NOT NULL REFERENCES catalog_versions(id), id TEXT NOT NULL,
          part TEXT NOT NULL, topic TEXT NOT NULL, question TEXT NOT NULL,
          answers TEXT NOT NULL, PRIMARY KEY (version, id)
        ) STRICT;
        CREATE INDEX questions_part ON questions(version, part, topic);
        CREATE TABLE favorites (question_id TEXT PRIMARY KEY) STRICT;
        CREATE TABLE sessions (
          id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('study', 'exam')),
          version TEXT NOT NULL REFERENCES catalog_versions(id),
          payload TEXT NOT NULL, updated_at INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE attempted_answers (
          entry INTEGER PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
          question_id TEXT NOT NULL, correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
          answered_at INTEGER NOT NULL, UNIQUE (session_id, question_id)
        ) STRICT;
        CREATE INDEX attempts_question ON attempted_answers(question_id, answered_at DESC, entry DESC);
        CREATE TABLE card_state (
          id TEXT PRIMARY KEY, due INTEGER NOT NULL, state TEXT NOT NULL
        ) STRICT;
        CREATE TABLE card_reviews (
          id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES card_state(id),
          reviewed_at INTEGER NOT NULL, grade INTEGER NOT NULL, log TEXT NOT NULL
        ) STRICT;
        CREATE INDEX reviews_card ON card_reviews(card_id);
        PRAGMA user_version = 1;
      `);
    });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function activeCatalog(db) {
  const row = db.prepare(`
    SELECT id, metadata FROM catalog_versions
    JOIN settings ON value = id AND key = 'catalog'
  `).get();
  return row && { id: row.id, ...JSON.parse(row.metadata) };
}
