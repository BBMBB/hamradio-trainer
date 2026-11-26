import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { activeCatalog, transaction } from './database.js';

const format = 1;
const parts = ['N', 'E', 'A', 'B', 'V'];
const levels = { N: '1', E: '2', A: '3', B: '1', V: '1' };
const letters = ['a', 'b', 'c', 'd'];
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function importCatalog(db, directory, file) {
  const files = file ? [file] : readdirSync(directory).filter(name => /^fragenkatalog.*\.json$/i.test(name));
  if (files.length !== 1) throw new Error('Select exactly one catalog JSON file.');
  const raw = readFileSync(join(directory, files[0]));
  const source = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''));
  const { edition, issued_on, valid_from, license } = source.metadata ?? {};
  if (typeof edition !== 'string' || !edition.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(issued_on) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(valid_from) || license !== 'DL-DE->BY-2.0') {
    throw new Error('Invalid catalog metadata or unrecognized data license.');
  }
  const questions = new Map();
  const images = new Map();
  const references = new Map();
  function content(entry, key, pictureKey) {
    if (typeof entry[key] !== 'string') throw new Error(`Invalid text in ${entry.number}.${key}`);
    const name = entry[pictureKey];
    if (name === undefined) {
      if (!entry[key].trim()) throw new Error(`Empty text in ${entry.number}.${key}`);
      return { text: entry[key] };
    }
    if (!/^[\w-]+$/.test(name)) throw new Error(`Invalid illustration: ${name}`);
    if (!references.has(name)) {
      const bytes = readFileSync(join(directory, 'svgs', name + '.svg'));
      const id = hash(bytes);
      images.set(id, bytes);
      references.set(name, id);
    }
    return { text: entry[key], image: references.get(name) };
  }
  function visit(section, path = []) {
    if (typeof section.title !== 'string' && path.length) throw new Error('Invalid section title.');
    const topic = [...path, section.title].filter(Boolean);
    for (const entry of section.questions ?? []) {
      const id = entry.number;
      if (!/^[NEABV][A-Z]\d{3}$/.test(id) || questions.has(id) || levels[id[0]] !== entry.class || topic.length < 2) {
        throw new Error(`Invalid or duplicated question: ${id}`);
      }
      questions.set(id, {
        part: id[0],
        topic: topic.slice(1),
        question: content(entry, 'question', 'picture_question'),
        answers: letters.map(letter => content(entry, 'answer_' + letter, 'picture_' + letter)),
      });
    }
    for (const child of section.sections ?? []) {
      if (typeof child.title !== 'string' || !child.title.trim()) throw new Error('Invalid section title.');
      visit(child, topic);
    }
  }
  visit(source);
  for (const part of parts) {
    if ([...questions.values()].filter(q => q.part === part).length < 25) {
      throw new Error(`Incomplete catalog: part ${part}`);
    }
  }
  const digest = createHash('sha256').update(`import-v${format}\0`).update(hash(raw));
  for (const [name, id] of [...references].sort(([first], [second]) => first < second ? -1 : 1)) {
    digest.update(`\0${name}\0${id}`);
  }
  const version = digest.digest('hex');
  return transaction(db, () => {
    const inserted = db.prepare('INSERT OR IGNORE INTO catalog_versions VALUES (?, ?, ?)')
      .run(version, JSON.stringify({ edition, issued_on, valid_from, license, format, count: questions.size }), Date.now());
    if (inserted.changes) {
      const insertImage = db.prepare('INSERT OR IGNORE INTO illustrations VALUES (?, ?)');
      for (const [id, bytes] of images) insertImage.run(id, bytes);
      const insertQuestion = db.prepare('INSERT INTO questions VALUES (?, ?, ?, ?, ?, ?)');
      for (const [id, item] of questions) {
        insertQuestion.run(version, id, item.part, JSON.stringify(item.topic), JSON.stringify(item.question), JSON.stringify(item.answers));
      }
    }
    db.prepare(`
      INSERT INTO settings VALUES ('catalog', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE value != excluded.value
    `).run(version);
    return { ...activeCatalog(db), inserted: Boolean(inserted.changes), illustrations: references.size };
  });
}
