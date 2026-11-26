import { existsSync } from 'node:fs';
import { backup } from 'node:sqlite';
import { openDatabase } from '../src/database.js';

const [destination] = process.argv.slice(2);
const source = process.env.DATABASE_PATH ?? 'storage/trainer.sqlite';
if (!destination || existsSync(destination) || !existsSync(source)) {
  throw new Error('Supply a new backup path and an existing source database.');
}
const db = openDatabase(source);
try {
  await backup(db, destination);
} finally {
  db.close();
}
