import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { importCatalog } from '../src/catalog.js';
import { openDatabase } from '../src/database.js';
import { renderText } from '../src/math.js';

for (const directory of ['src', 'scripts', 'public', 'test']) {
  for (const name of readdirSync(directory).filter(name => name.endsWith('.js'))) {
    const result = spawnSync(process.execPath, ['--check', directory + '/' + name], { stdio: 'inherit' });
    if (result.status !== 0) throw new Error('JavaScript syntax check failed.');
  }
}
const db = openDatabase(':memory:');
try {
  const result = importCatalog(db, 'data/bnetza');
  for (const row of db.prepare('SELECT id, question, answers FROM questions').iterate()) {
    for (const item of [JSON.parse(row.question), ...JSON.parse(row.answers)]) {
      if (renderText(item.text).includes('class="katex-error"')) throw new Error('Unsupported formula in ' + row.id);
    }
  }
  for (const file of ['public/index.html', 'public/style.css', 'public/app.js', 'node_modules/katex/dist/katex.min.css']) {
    if (!readFileSync(file).length) throw new Error('Empty application asset: ' + file);
  }
  console.log(`Build verified: ${result.count} questions, ${result.illustrations} illustrations.`);
} finally {
  db.close();
}
