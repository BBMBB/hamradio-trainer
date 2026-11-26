import { randomInt, randomUUID } from 'node:crypto';
import { activeCatalog, transaction } from './database.js';
import { examSize, minutes, oralScore, passScore, requiredParts } from './rules.js';

export class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function shuffled(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index--) {
    const other = randomInt(index + 1);
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

function round(rows, part, length) {
  return {
    part,
    deadline: null,
    ended: null,
    items: rows.slice(0, length).map(({ id }) => ({
      id, order: shuffled([0, 1, 2, 3]), answer: null,
    })),
  };
}

const modes = new Set(['all', 'errors', 'favorites', 'new']);
function matchesGoal(kind, payload, target, previous) {
  if (payload.target !== target) return false;
  if (kind === 'exam') return (payload.previous ?? '') === previous;
  const parts = requiredParts(target, previous);
  return payload.rounds.every(round => round.items.every(item => parts.includes(item.id[0])));
}

const questionProgress = `
  SELECT q.id, q.part, q.topic, previous.correct, (f.question_id IS NOT NULL) AS favorite
  FROM questions q
  LEFT JOIN attempted_answers previous ON previous.entry = (
    SELECT entry FROM attempted_answers WHERE question_id = q.id ORDER BY answered_at DESC, entry DESC LIMIT 1
  )
  LEFT JOIN favorites f ON f.question_id = q.id
  WHERE q.version = ?
  ORDER BY q.rowid
`;

export function createTrainer(db, clock = Date.now) {
  const selectSession = db.prepare('SELECT * FROM sessions WHERE id = ?');
  const save = db.prepare('UPDATE sessions SET payload = ?, updated_at = ? WHERE id = ?');
  const insert = db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?)');
  const record = db.prepare('INSERT INTO attempted_answers (session_id, question_id, correct, answered_at) VALUES (?, ?, ?, ?)');
  const readQuestion = db.prepare('SELECT * FROM questions WHERE version = ? AND id = ?');
  const readProgress = db.prepare(questionProgress);
  const favorite = db.prepare('SELECT 1 FROM favorites WHERE question_id = ?');

  function persist(session, now) {
    save.run(JSON.stringify(session.payload), now, session.id);
  }

  function finishRound(session, current, now) {
    if (session.kind === 'exam') {
      for (const item of current.items) {
        record.run(session.id, item.id, Number(item.answer !== null && item.order[item.answer] === 0), now);
      }
    }
    current.ended = now;
  }

  function readSession(id, now) {
    const row = selectSession.get(id);
    if (!row) throw new RequestError('Diese Sitzung ist nicht vorhanden.', 404);
    const session = { ...row, payload: JSON.parse(row.payload) };
    const current = session.payload.rounds[session.payload.current];
    if (session.kind === 'exam' && current.ended === null && current.deadline <= now) {
      finishRound(session, current, current.deadline);
      persist(session, now);
    }
    return session;
  }

  function summary(session, now) {
    const { target, previous, current, rounds } = session.payload;
    const complete = rounds.every(round => round.ended !== null);
    const results = rounds.map(({ part, deadline, ended, items }, index) => {
      const result = {
        part, deadline, ended, length: items.length,
        answered: items.map(item => item.answer !== null),
      };
      if (ended !== null) {
        result.score = items.filter(item => item.answer !== null && item.order[item.answer] === 0).length;
        if (session.kind === 'exam') result.passed = result.score >= passScore;
      }
      if (index > current) delete result.answered;
      return result;
    });
    const weak = results.filter(result => result.passed === false);
    return {
      id: session.id, kind: session.kind, target, previous, current, rounds: results, complete, now,
      oralEligible: session.kind === 'exam' && complete && rounds.length === requiredParts(target, previous).length && weak.length === 1 && weak[0].score >= oralScore,
    };
  }

  function stats(target, previous = '') {
    const required = requiredParts(target, previous);
    if (!required) throw new RequestError('Ungültiges Prüfungsziel.');
    return transaction(db, () => {
      const now = clock();
      // Expired parts count even if the browser closed before the countdown ended.
      for (const row of db.prepare("SELECT id FROM sessions WHERE kind = 'exam' AND json_extract(payload, '$.rounds[' || json_extract(payload, '$.current') || '].ended') IS NULL").all()) {
        readSession(row.id, now);
      }
      const catalog = activeCatalog(db);
      const rows = readProgress.all(catalog.id).filter(row => required.includes(row.part));
      const totals = { total: rows.length, seen: 0, correct: 0, errors: 0, favorites: 0 };
      const recent = db.prepare('SELECT id, kind, updated_at, payload FROM sessions ORDER BY updated_at DESC, rowid DESC')
        .all().map(row => ({ ...row, payload: JSON.parse(row.payload) }));
      const parts = required.map(part => {
        const selected = rows.filter(row => row.part === part);
        const topics = new Map();
        const result = { part, total: selected.length, seen: 0, correct: 0, errors: 0, favorites: 0, topics: [] };
        for (const row of selected) {
          const path = JSON.parse(row.topic);
          for (let depth = 1; depth <= path.length; depth++) {
            const topic = JSON.stringify(path.slice(0, depth));
            if (!topics.has(topic)) topics.set(topic, { id: topic, path: path.slice(0, depth), total: 0, seen: 0 });
            const group = topics.get(topic);
            group.total++;
            group.seen += Number(row.correct !== null);
          }
          for (const counts of [totals, result]) {
            counts.seen += Number(row.correct !== null);
            counts.correct += Number(row.correct === 1);
            counts.errors += Number(row.correct === 0);
            counts.favorites += row.favorite;
          }
        }
        result.topics = [...topics.values()];
        result.simulations = recent.filter(row => row.kind === 'exam').flatMap(row => {
          const round = row.payload.rounds.find(round => round.part === part && round.ended !== null);
          return round ? [{
            score: round.items.filter(item => item.answer !== null && item.order[item.answer] === 0).length,
            ended: round.ended,
          }] : [];
        }).sort((a, b) => b.ended - a.ended).slice(0, 3);
        return result;
      });
      const sessions = recent.filter(row => matchesGoal(row.kind, row.payload, target, previous)).map(row => {
        const value = row.payload;
        return {
          id: row.id, kind: row.kind, target: value.target, updated: row.updated_at,
          complete: value.rounds.every(round => round.ended !== null),
          parts: value.rounds.map(round => round.part).filter(Boolean),
        };
      });
      return { catalog, totals, parts, sessions: sessions.slice(0, 8),
        resumable: Object.fromEntries(['study', 'exam'].map(kind => [kind, sessions.find(session => session.kind === kind && !session.complete)])) };
    });
  }

  function start(kind, input) {
    return transaction(db, () => {
      const now = clock();
      const { id: version } = activeCatalog(db);
      const { target, previous = '' } = input;
      const parts = requiredParts(target, previous);
      if (!parts) throw new RequestError('Ungültiges Prüfungsziel.');
      const rows = readProgress.all(version).filter(row => parts.includes(row.part));
      let rounds;
      if (kind === 'exam') {
        if (input.part && !parts.includes(input.part)) throw new RequestError('Ungültiger Prüfungsteil.');
        rounds = (input.part ? [input.part] : parts).map(part => round(shuffled(rows.filter(row => row.part === part)), part, examSize));
        rounds[0].deadline = now + minutes[rounds[0].part] * 60_000;
      } else {
        const { part = '', topic = '', mode = 'all', length = 25 } = input;
        if ((part && !parts.includes(part)) || !modes.has(mode) || ![10, 25, 50].includes(length) ||
            typeof topic !== 'string' || (topic && !part)) throw new RequestError('Ungültige Lernfilter.');
        if (input.questionId !== undefined && typeof input.questionId !== 'string') throw new RequestError('Ungültige Fragen-ID.');
        let prefix;
        if (topic) {
          try { prefix = JSON.parse(topic); } catch { throw new RequestError('Ungültiges Themengebiet.'); }
          if (!Array.isArray(prefix) || !prefix.length || prefix.some(item => typeof item !== 'string')) {
            throw new RequestError('Ungültiges Themengebiet.');
          }
        }
        const filtered = rows.filter(row => {
          if (part && row.part !== part) return false;
          if (prefix && !prefix.every((title, index) => title === JSON.parse(row.topic)[index])) return false;
          if (input.questionId && input.questionId.trim().toUpperCase() !== row.id) return false;
          if (mode === 'errors') return row.correct === 0;
          if (mode === 'favorites') return Boolean(row.favorite);
          if (mode === 'new') return row.correct === null;
          return true;
        });
        if (!filtered.length) throw new RequestError('Für diese Auswahl gibt es keine Fragen.', 422);
        const sorted = shuffled(filtered);
        if (mode === 'all' && !input.questionId) {
          const priority = { 0: 0, null: 1, 1: 2 };
          sorted.sort((a, b) => priority[a.correct] - priority[b.correct]);
        }
        rounds = [round(sorted, part, length)];
      }
      const session = { id: randomUUID(), kind, version, payload: { target, previous, current: 0, rounds } };
      insert.run(session.id, kind, version, JSON.stringify(session.payload), now);
      return summary(session, now);
    });
  }

  function sessionAction(id, action, input = {}, goal) {
    const result = transaction(db, () => {
      const now = clock();
      const session = readSession(id, now);
      if (goal && !matchesGoal(session.kind, session.payload, goal.target, goal.previous)) {
        throw new RequestError('Diese Sitzung gehört zu einem anderen Prüfungsziel.', 404);
      }
      const { current, rounds } = session.payload;
      const roundIndex = input.round ?? current;
      const selectedRound = rounds[roundIndex];
      if (!Number.isInteger(roundIndex) || !selectedRound || roundIndex > current) {
        throw new RequestError('Dieser Prüfungsteil ist noch nicht verfügbar.', 404);
      }
      if (action === 'answer') {
        const item = selectedRound.items[input.index];
        if (!Number.isInteger(input.index) || !item || !Number.isInteger(input.answer) || input.answer < 0 || input.answer > 3) {
          throw new RequestError('Ungültige Antwort.');
        }
        if (selectedRound.ended !== null || roundIndex !== current) {
          if (session.kind === 'exam' || item.answer !== input.answer) return { closed: true };
        } else if (session.kind === 'study' && item.answer !== null) {
          if (item.answer !== input.answer) return { closed: true };
        } else {
          item.answer = input.answer;
          if (session.kind === 'study') {
            record.run(id, item.id, Number(item.order[item.answer] === 0), now);
            if (selectedRound.items.every(item => item.answer !== null)) finishRound(session, selectedRound, now);
          }
          persist(session, now);
        }
      }
      if (action === 'finish') {
        if (session.kind !== 'exam' || !Number.isInteger(input.round)) throw new RequestError('Ungültiger Prüfungsteil.');
        if (selectedRound.ended === null) {
          finishRound(session, selectedRound, now);
          persist(session, now);
        }
      }
      if (action === 'advance') {
        if (!Number.isInteger(input.round) || session.kind !== 'exam' || selectedRound.ended === null || roundIndex + 1 >= rounds.length) {
          throw new RequestError('Es gibt keinen anschließenden Prüfungsteil.', 409);
        }
        if (roundIndex === current) {
          session.payload.current++;
          const next = rounds[roundIndex + 1];
          next.deadline = now + minutes[next.part] * 60_000;
          persist(session, now);
        }
      }
      const result = summary(session, now);
      if (action === 'question' || action === 'answer') {
        const item = selectedRound.items[input.index];
        if (!Number.isInteger(input.index) || !item) throw new RequestError('Diese Frage ist nicht vorhanden.', 404);
        const row = readQuestion.get(session.version, item.id);
        const options = JSON.parse(row.answers);
        const data = {
          id: row.id, part: row.part, topic: JSON.parse(row.topic), content: JSON.parse(row.question),
          options: item.order.map(index => options[index]), selected: item.answer,
          favorite: Boolean(favorite.get(item.id)),
        };
        if (selectedRound.ended !== null || (session.kind === 'study' && item.answer !== null)) data.correct = item.order.indexOf(0);
        result.question = data;
      }
      return result;
    });
    if (result.closed) throw new RequestError('Die Antwort kann nicht mehr geändert werden.', 409);
    return result;
  }

  function setFavorite(id, value) {
    if (typeof value !== 'boolean') throw new RequestError('Ungültige Auswahl.');
    if (!db.prepare('SELECT 1 FROM questions WHERE id = ? LIMIT 1').get(id)) throw new RequestError('Unbekannte Frage.', 404);
    if (value) db.prepare('INSERT OR IGNORE INTO favorites VALUES (?)').run(id);
    else db.prepare('DELETE FROM favorites WHERE question_id = ?').run(id);
    return { favorite: value };
  }
  return { stats, start, sessionAction, setFavorite };
}
