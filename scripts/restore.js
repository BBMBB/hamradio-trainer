import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { activeCatalog, openDatabase } from '../src/database.js';

const [input] = process.argv.slice(2);
const destination = process.env.DATABASE_PATH ?? 'storage/trainer.sqlite';
if (!input || !existsSync(input) || resolve(input) === resolve(destination)) {
  throw new Error('Supply a separate backup file. Stop the application before restoring.');
}
mkdirSync(dirname(destination), { recursive: true });
const directory = mkdtempSync(join(dirname(destination), '.restore-'));
const workingCopy = join(directory, 'input.sqlite');
const staged = join(directory, 'restored.sqlite');
let source;
try {
  // A backup may retain WAL mode. SQLite needs a writable parent to open its sidecar files.
  copyFileSync(input, workingCopy);
  source = new DatabaseSync(workingCopy);
  const version = source.prepare('PRAGMA user_version').get().user_version;
  if (version !== 1 || !activeCatalog(source) ||
      source.prepare('PRAGMA integrity_check').all().some(row => row.integrity_check !== 'ok') ||
      source.prepare('PRAGMA foreign_key_check').get()) {
    throw new Error('Invalid or incompatible backup.');
  }
  await backup(source, staged);
  if (existsSync(destination) && (existsSync(destination + '-wal') || existsSync(destination + '-shm'))) {
    const current = openDatabase(destination);
    try {
      if (current.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy !== 0) {
        throw new Error('The active database is busy. Stop all database writers.');
      }
    } finally {
      current.close();
    }
  }
  if (existsSync(destination + '-wal') || existsSync(destination + '-shm')) {
    throw new Error('Database sidecar files are still in use.');
  }
  renameSync(staged, destination);
  console.log('Database restored.');
} finally {
  source?.close();
  rmSync(directory, { recursive: true, force: true });
}
