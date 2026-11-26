import { openDatabase } from '../src/database.js';
import { importCatalog } from '../src/catalog.js';

const [directory = process.env.CATALOG_DIR ?? 'data/bnetza', file] = process.argv.slice(2);
const db = openDatabase();
try {
  console.log(JSON.stringify(importCatalog(db, directory, file), null, 2));
} finally {
  db.close();
}
