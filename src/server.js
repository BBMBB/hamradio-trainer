import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { importCatalog } from './catalog.js';
import { createCardService, decks } from './cards.js';
import { activeCatalog, openDatabase } from './database.js';
import { createGoalService } from './goal.js';
import { renderText } from './math.js';
import { references } from './references.js';
import { classParts, examSize, minutes, partNames, passScore } from './rules.js';
import { createTrainer, RequestError } from './trainer.js';

const publicDirectory = new URL('../public/', import.meta.url);
const mathDirectory = new URL('../node_modules/katex/dist/', import.meta.url);
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/mark.svg', ['mark.svg', 'image/svg+xml']],
]);
const headers = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};
const immutable = 'public, max-age=31536000, immutable';

function send(response, status, type, content, options = {}) {
  response.writeHead(status, { ...headers, 'Content-Type': type, ...options });
  response.end(content);
}

function json(response, status, content) {
  send(response, status, 'application/json; charset=utf-8', JSON.stringify(content));
}

async function body(request) {
  if (request.headers['sec-fetch-site'] === 'cross-site' || request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new RequestError('Ungültiger Inhaltstyp.', 415);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16_384) throw new RequestError('Die Anfrage ist zu groß.', 413);
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new RequestError('Ungültige JSON-Anfrage.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RequestError('Ungültige JSON-Anfrage.');
  return value;
}

function rendered(content) {
  return { ...content, html: renderText(content.text) };
}
function presentSession(result) {
  if (result.question) {
    result.question.content = rendered(result.question.content);
    result.question.options = result.question.options.map(rendered);
  }
  return result;
}

export function makeServer(db, { clock = Date.now } = {}) {
  const trainer = createTrainer(db, clock);
  const cards = createCardService(db, clock);
  const goals = createGoalService(db);
  const readImage = db.prepare('SELECT content FROM illustrations WHERE id = ?');

  async function route(request, response) {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost');
    const get = request.method === 'GET';
    const post = request.method === 'POST';
    if (get && pathname === '/healthz') {
      const ready = Boolean(activeCatalog(db));
      return json(response, ready ? 200 : 503, { status: ready ? 'ok' : 'unavailable' });
    }
    if (get && staticFiles.has(pathname)) {
      const [file, type] = staticFiles.get(pathname);
      return send(response, 200, type, readFileSync(new URL(file, publicDirectory)));
    }
    if (get && pathname === '/math/katex.min.css') {
      return send(response, 200, 'text/css; charset=utf-8', readFileSync(new URL('katex.min.css', mathDirectory)));
    }
    const font = pathname.match(/^\/math\/fonts\/(KaTeX_[\w-]+\.(woff2?|ttf))$/);
    if (get && font) {
      const path = new URL('fonts/' + font[1], mathDirectory);
      if (!existsSync(path)) throw new RequestError('Schriftdatei nicht gefunden.', 404);
      return send(response, 200, 'font/' + font[2], readFileSync(path));
    }
    const image = pathname.match(/^\/images\/([a-f0-9]{64})\.svg$/);
    if (get && image) {
      const row = readImage.get(image[1]);
      if (!row) throw new RequestError('Abbildung nicht gefunden.', 404);
      return send(response, 200, 'image/svg+xml', row.content, {
        'Cache-Control': immutable, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      });
    }
    if (get && pathname === '/api/config') {
      return json(response, 200, { classParts, partNames, minutes, examSize, passScore, decks, references, goal: goals.get() });
    }
    if (post && pathname === '/api/setup') {
      return json(response, 201, { goal: goals.initialize(await body(request)) });
    }
    const goal = goals.get();
    if (pathname.startsWith('/api/') && !goal) throw new RequestError('Lege zuerst dein Prüfungsziel fest.', 409);
    if (get && pathname === '/api/stats') {
      return json(response, 200, trainer.stats(goal.target, goal.previous));
    }
    if (post && ['/api/study', '/api/exam'].includes(pathname)) {
      return json(response, 201, trainer.start(pathname.slice(5), { ...await body(request), ...goal }));
    }
    if (post && pathname === '/api/progress/reset') {
      goals.resetProgress((await body(request)).confirm);
      return json(response, 200, { reset: true });
    }
    const session = pathname.match(/^\/api\/sessions\/([a-f0-9-]{36})(?:\/(question|answer|finish|advance))?$/);
    if (session) {
      const [, id, action] = session;
      if (get && !action) return json(response, 200, trainer.sessionAction(id, 'summary', {}, goal));
      if (get && action === 'question') {
        return json(response, 200, presentSession(trainer.sessionAction(id, action, {
          round: searchParams.has('round') ? Number(searchParams.get('round')) : undefined,
          index: searchParams.has('index') ? Number(searchParams.get('index')) : undefined,
        }, goal)));
      }
      if (post && ['answer', 'finish', 'advance'].includes(action)) {
        return json(response, 200, presentSession(trainer.sessionAction(id, action, await body(request), goal)));
      }
    }
    const favorite = pathname.match(/^\/api\/favorites\/([A-Z\d]+)$/);
    if (post && favorite) {
      return json(response, 200, trainer.setFavorite(favorite[1], (await body(request)).favorite));
    }
    if (get && pathname === '/api/cards') {
      const result = cards.queue(searchParams.get('deck') ?? '');
      if (result.card) {
        result.card.front = rendered(result.card.front);
        result.card.back = rendered(result.card.back);
      }
      return json(response, 200, result);
    }
    if (post && pathname === '/api/cards/review') {
      const input = await body(request);
      return json(response, 200, cards.review(input.id, input));
    }
    throw new RequestError('Diese Seite ist nicht vorhanden.', 404);
  }

  return createServer((request, response) => {
    route(request, response).catch(error => {
      if (error instanceof RequestError) return json(response, error.status, { error: error.message });
      console.error(error);
      if (!response.headersSent) return json(response, 500, { error: 'Der Server konnte die Anfrage nicht verarbeiten.' });
      response.destroy();
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const db = openDatabase();
  try {
    if (!activeCatalog(db)) importCatalog(db, process.env.CATALOG_DIR ?? 'data/bnetza');
    const port = Number(process.env.PORT ?? 3080);
    const server = makeServer(db);
    server.listen(port, process.env.HOST ?? '127.0.0.1', () => console.log(`Listening on port ${port}`));
    const stop = () => server.close(() => db.close());
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  } catch (error) {
    db.close();
    throw error;
  }
}
