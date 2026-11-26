import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { importCatalog } from '../src/catalog.js';
import { activeCatalog, openDatabase } from '../src/database.js';
import { createGoalService } from '../src/goal.js';
import { createCardService } from '../src/cards.js';
import { renderText } from '../src/math.js';
import { requiredParts } from '../src/rules.js';
import { makeServer } from '../src/server.js';
import { createTrainer } from '../src/trainer.js';

const source = 'data/bnetza';
const filename = 'fragenkatalog3b.json';

function fixture(t) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const imported = importCatalog(db, source);
  let now = Date.UTC(2026, 0, 1);
  const clock = () => now;
  const advance = ms => { now += ms; };
  return { db, imported, clock, advance, trainer: createTrainer(db, clock) };
}

test('official catalog imports every ID and image reference, idempotently', t => {
  const { db, imported } = fixture(t);
  assert.equal(imported.count, 1750);
  assert.equal(imported.illustrations, 687);
  assert.equal(importCatalog(db, source).inserted, false);
  assert.equal(db.prepare('SELECT count(*) AS count FROM catalog_versions').get().count, 1);
  const rows = db.prepare('SELECT part, count(*) AS count FROM questions GROUP BY part').all();
  assert.deepEqual(Object.fromEntries(rows.map(row => [row.part, row.count])), { A: 716, B: 172, E: 463, N: 195, V: 204 });
  assert.equal(db.prepare('SELECT count(DISTINCT id) AS count FROM questions').get().count, 1750);
  const image = db.prepare('SELECT content FROM illustrations WHERE id = ?');
  let references = 0;
  for (const row of db.prepare('SELECT question, answers FROM questions').iterate()) {
    for (const item of [JSON.parse(row.question), ...JSON.parse(row.answers)]) {
      if (item.image) {
        assert.ok(image.get(item.image)?.content.length);
        references++;
      }
    }
  }
  assert.equal(references, 687);
});

test('catalog updates preserve progress and existing sessions; an invalid import leaves the active version intact', t => {
  const { db, trainer, imported } = fixture(t);
  const session = trainer.start('study', { target: 'N', questionId: 'NA103' });
  const result = trainer.sessionAction(session.id, 'question', { index: 0 });
  const firstText = result.question.content.text;
  trainer.setFavorite('NA103', true);
  trainer.sessionAction(session.id, 'answer', { index: 0, answer: 0 });
  const directory = mkdtempSync(join(tmpdir(), 'trainer-catalog-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  cpSync(source, directory, { recursive: true });
  const path = join(directory, filename);
  const original = JSON.parse(readFileSync(path, 'utf8'));
  const entry = original.sections[0].sections[0].sections[0].questions.find(item => item.number === 'NA103');
  entry.question += ' (Teständerung)';
  writeFileSync(path, JSON.stringify(original));
  const next = importCatalog(db, directory);
  assert.notEqual(next.id, imported.id);
  assert.equal(trainer.stats('N').totals.seen, 1);
  assert.equal(trainer.stats('N').totals.favorites, 1);
  assert.equal(trainer.sessionAction(session.id, 'question', { index: 0 }).question.content.text, firstText);
  const newer = trainer.start('study', { target: 'N', mode: 'favorites' });
  assert.match(trainer.sessionAction(newer.id, 'question', { index: 0 }).question.content.text, /Teständerung/);
  entry.picture_question = 'missing_image';
  writeFileSync(path, JSON.stringify(original));
  assert.throws(() => importCatalog(db, directory), /missing_image/);
  assert.equal(activeCatalog(db).id, next.id);
  assert.equal(importCatalog(db, source).inserted, false);
  assert.equal(activeCatalog(db).id, imported.id);
});

test('learning filters use the last attempt, and repeat submits do not record duplicate progress', t => {
  const { db, trainer } = fixture(t);
  const state = trainer.stats('N');
  const topic = state.parts.find(part => part.part === 'N').topics.find(item => item.path[0].startsWith('Allgemeine')).id;
  const filtered = trainer.start('study', { target: 'N', part: 'N', topic, length: 10, mode: 'new' });
  const question = trainer.sessionAction(filtered.id, 'question', { index: 0 }).question;
  assert.equal(question.part, 'N');
  assert.equal(question.topic[0], JSON.parse(topic)[0]);
  assert.equal(question.correct, undefined);
  const session = trainer.start('study', { target: 'N', questionId: 'NA103' });
  const initial = trainer.sessionAction(session.id, 'question', { index: 0 });
  const wrong = initial.question.options.findIndex(item => item.text !== '26,2 m');
  assert.equal(trainer.sessionAction(session.id, 'answer', { index: 0, answer: wrong }).complete, true);
  trainer.sessionAction(session.id, 'answer', { index: 0, answer: wrong });
  assert.equal(db.prepare('SELECT count(*) AS count FROM attempted_answers').get().count, 1);
  assert.equal(trainer.stats('N').totals.errors, 1);
  const next = trainer.start('study', { target: 'N', mode: 'errors' });
  const retry = trainer.sessionAction(next.id, 'question', { index: 0 });
  assert.equal(retry.question.id, 'NA103');
  const correct = retry.question.options.findIndex(item => item.text === '26,2 m');
  const response = trainer.sessionAction(next.id, 'answer', { index: 0, answer: correct });
  assert.equal(response.rounds[0].score, 1);
  assert.equal(trainer.stats('N').totals.errors, 0);
});

test('exam routes, question uniqueness, deadlines, scoring and next part are enforced server-side', t => {
  const { trainer, clock, advance, db } = fixture(t);
  assert.deepEqual(requiredParts('N', ''), ['V', 'B', 'N']);
  assert.deepEqual(requiredParts('E', ''), ['V', 'B', 'N', 'E']);
  assert.deepEqual(requiredParts('A', 'N'), ['E', 'A']);
  assert.deepEqual(requiredParts('A', 'E'), ['A']);
  assert.equal(requiredParts('E', 'A'), null);
  const exam = trainer.start('exam', { target: 'A', previous: 'N' });
  assert.equal(exam.rounds[0].deadline - clock(), 45 * 60_000);
  assert.equal(exam.rounds[1].deadline, null);
  assert.throws(() => trainer.sessionAction(exam.id, 'question', { round: 1, index: 0 }), { status: 404 });
  const seen = new Set();
  for (let index = 0; index < 25; index++) {
    const { question } = trainer.sessionAction(exam.id, 'question', { index });
    assert.equal(question.correct, undefined);
    assert.equal(question.part, 'E');
    seen.add(question.id);
    const { items } = JSON.parse(db.prepare('SELECT payload FROM sessions WHERE id = ?').get(exam.id).payload).rounds[0];
    const answer = items[index].order.indexOf(0);
    if (index < 19) trainer.sessionAction(exam.id, 'answer', { index, answer });
  }
  assert.equal(seen.size, 25);
  advance(45 * 60_000);
  assert.throws(() => trainer.sessionAction(exam.id, 'answer', { round: 0, index: 0, answer: 1 }), { status: 409 });
  const closed = trainer.sessionAction(exam.id, 'summary');
  assert.equal(closed.rounds[0].score, 19);
  assert.equal(closed.rounds[0].passed, true);
  assert.equal(trainer.sessionAction(exam.id, 'question', { round: 0, index: 0 }).question.selected,
    trainer.sessionAction(exam.id, 'question', { round: 0, index: 0 }).question.correct);
  const next = trainer.sessionAction(exam.id, 'advance', { round: 0 });
  assert.equal(next.rounds[1].deadline - clock(), 60 * 60_000);
  const duplicate = trainer.sessionAction(exam.id, 'advance', { round: 0 });
  assert.equal(duplicate.rounds[1].deadline, next.rounds[1].deadline);
  const complete = trainer.sessionAction(exam.id, 'finish', { round: 1 });
  assert.equal(complete.complete, true);
  assert.equal(complete.rounds[1].score, 0);
  assert.equal(trainer.stats('A').totals.errors, 31);
});

test('oral examination eligibility needs exactly one part with at least 17 points', t => {
  const { trainer, db } = fixture(t);
  const exam = trainer.start('exam', { target: 'E', previous: 'N' });
  const { items } = JSON.parse(db.prepare('SELECT payload FROM sessions WHERE id = ?').get(exam.id).payload).rounds[0];
  for (const [index, item] of items.slice(0, 17).entries()) {
    trainer.sessionAction(exam.id, 'answer', { index, answer: item.order.indexOf(0) });
  }
  const done = trainer.sessionAction(exam.id, 'finish', { round: 0 });
  assert.equal(done.rounds[0].passed, false);
  assert.equal(done.oralEligible, true);
});

test('FSRS review stores the schedule and protects against duplicate and stale reviews', t => {
  const { db, clock, advance } = fixture(t);
  const cards = createCardService(db, clock);
  const queue = cards.queue('qcodes');
  const { id, revision } = queue.card;
  assert.equal(queue.counts.find(deck => deck.id === 'alphabet').fresh, 26);
  assert.equal(queue.counts.find(deck => deck.id === 'qcodes').fresh, 14);
  const input = { grade: 1, revision, requestId: '01e84dfa-10f3-4f98-86ac-129902a70730' };
  assert.deepEqual(cards.review(id, input), { saved: true });
  assert.deepEqual(cards.review(id, input), { saved: true });
  assert.throws(() => cards.review(id, { ...input, requestId: '02e84dfa-10f3-4f98-86ac-129902a70730' }), { status: 409 });
  const row = db.prepare('SELECT due, state FROM card_state WHERE id = ?').get(id);
  assert.ok(row.due > clock());
  assert.equal(db.prepare('SELECT count(*) AS count FROM card_reviews').get().count, 1);
  advance(row.due - clock() + 1);
  const next = createCardService(db, clock).queue('qcodes');
  assert.equal(next.card.id, id);
  assert.equal(next.card.revision, input.requestId);
  cards.review(id, { grade: 3, revision: next.card.revision, requestId: '03e84dfa-10f3-4f98-86ac-129902a70730' });
  assert.equal(db.prepare('SELECT count(*) AS count FROM card_reviews').get().count, 2);
});

test('formulas render as accessible markup and ordinary content is escaped', () => {
  assert.match(renderText('Ein Wert von $\\frac{1}{2}$'), /<math/);
  assert.equal(renderText('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(renderText('4 \\mOhm'), '4 mΩ');
});

test('a live SQLite backup restores the catalog, favorites and an open session', t => {
  const directory = mkdtempSync(join(tmpdir(), 'trainer-backup-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const sourcePath = join(directory, 'source.sqlite');
  const backupPath = join(directory, 'backup.sqlite');
  const restoredPath = join(directory, 'restored.sqlite');
  const db = openDatabase(sourcePath);
  let session;
  try {
    importCatalog(db, source);
    createGoalService(db).initialize({ target: 'N', previous: '' });
    const trainer = createTrainer(db);
    trainer.setFavorite('NA103', true);
    session = trainer.start('study', { target: 'N', mode: 'favorites' });
    execFileSync(process.execPath, ['scripts/backup.js', backupPath], {
      env: { ...process.env, DATABASE_PATH: sourcePath },
    });
  } finally {
    db.close();
  }
  execFileSync(process.execPath, ['scripts/restore.js', backupPath], {
    env: { ...process.env, DATABASE_PATH: restoredPath },
  });
  const restored = openDatabase(restoredPath);
  try {
    const trainer = createTrainer(restored);
    assert.equal(activeCatalog(restored).count, 1750);
    assert.deepEqual(createGoalService(restored).get(), { target: 'N', previous: '' });
    assert.equal(trainer.stats('N').totals.favorites, 1);
    assert.equal(trainer.sessionAction(session.id, 'question', { index: 0 }).question.id, 'NA103');
  } finally {
    restored.close();
  }
});

test('HTTP smoke test covers health, assets, learning, illustrations, external exam aids and validation', async t => {
  const { db, clock } = fixture(t);
  const server = makeServer(db, { clock });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = path => fetch(base + path);
  const post = (path, data) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  assert.deepEqual(await (await get('/healthz')).json(), { status: 'ok' });
  assert.match(await (await get('/')).text(), /<html lang="de">/);
  assert.equal((await get('/app.js')).status, 200);
  assert.equal((await get('/math/katex.min.css')).status, 200);
  assert.equal((await get('/math/fonts/KaTeX_Main-Regular.woff2')).headers.get('content-type'), 'font/woff2');
  assert.equal((await post('/api/setup', { target: 'A', previous: '' })).status, 201);
  assert.equal((await get('/api/stats?target=N')).status, 200);
  assert.equal((await get('/api/cards?deck=alphabet')).status, 200);
  assert.equal((await post('/api/study', null)).status, 400);
  const started = await post('/api/study', { target: 'A', questionId: 'AB108' });
  assert.equal(started.status, 201);
  const session = await started.json();
  const result = await (await get('/api/sessions/' + session.id + '/question?index=0')).json();
  assert.equal(result.question.id, 'AB108');
  const image = await get('/images/' + result.question.content.image + '.svg');
  assert.equal(image.headers.get('content-type'), 'image/svg+xml');
  assert.match(await image.text(), /<svg/);
  const config = await (await get('/api/config')).json();
  const aids = new URL(config.references.aids);
  assert.equal(aids.origin, 'https://www.bundesnetzagentur.de');
  assert.match(aids.pathname, /\/Hilfsmittel_[^/]+\.pdf$/);
  assert.equal((await get('/aids.pdf')).status, 404);
});

test('one-time setup limits new and existing sessions, and a confirmed reset preserves the goal and catalog', async t => {
  const { db, trainer, clock, imported } = fixture(t);
  const legacy = trainer.start('study', { target: 'N', questionId: 'NA103' });
  trainer.sessionAction(legacy.id, 'answer', { index: 0, answer: 0 });
  const server = makeServer(db, { clock });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = path => fetch(base + path);
  const post = (path, data) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

  assert.equal((await (await get('/api/config')).json()).goal, null);
  assert.equal((await get('/api/stats')).status, 409);
  assert.equal((await post('/api/setup', { target: 'E', previous: 'A' })).status, 400);
  assert.equal((await post('/api/setup', { target: 'A', previous: 'E' })).status, 201);
  assert.equal((await post('/api/setup', { target: 'N', previous: '' })).status, 409);
  assert.equal(db.prepare('SELECT count(*) AS count FROM attempted_answers').get().count, 1);
  assert.equal((await get('/api/sessions/' + legacy.id)).status, 404);
  const stats = await (await get('/api/stats?target=N')).json();
  assert.deepEqual(stats.parts.map(part => part.part), ['A']);
  const exam = await (await post('/api/exam', { target: 'N', previous: '' })).json();
  assert.deepEqual(exam.rounds.map(round => round.part), ['A']);
  assert.equal(exam.target, 'A');
  assert.equal((await post('/api/study', { part: 'N' })).status, 400);

  const study = await (await post('/api/study', { questionId: 'AB108' })).json();
  assert.equal((await post('/api/sessions/' + study.id + '/answer', { index: 0, answer: 0 })).status, 200);
  assert.equal((await post('/api/favorites/AB108', { favorite: true })).status, 200);
  const { card } = await (await get('/api/cards')).json();
  assert.equal((await post('/api/cards/review', {
    id: card.id, revision: card.revision, requestId: '01e84dfa-10f3-4f98-86ac-129902a70730', grade: 3,
  })).status, 200);
  assert.equal((await post('/api/progress/reset', { confirm: false })).status, 400);
  assert.equal((await (await get('/api/stats')).json()).totals.seen, 1);
  assert.deepEqual(await (await post('/api/progress/reset', { confirm: true })).json(), { reset: true });

  for (const table of ['attempted_answers', 'sessions', 'favorites', 'card_reviews', 'card_state']) {
    assert.equal(db.prepare('SELECT count(*) AS count FROM ' + table).get().count, 0);
  }
  assert.equal((await get('/api/sessions/' + study.id)).status, 404);
  assert.equal(activeCatalog(db).id, imported.id);
  assert.deepEqual((await (await get('/api/config')).json()).goal, { target: 'A', previous: 'E' });
});
