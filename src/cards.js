import { createEmptyCard, fsrs } from 'ts-fsrs';
import { activeCatalog, transaction } from './database.js';
import { RequestError } from './trainer.js';

export const decks = {
  alphabet: 'Buchstabieralphabet',
  prefixes: 'Landeskenner',
  qcodes: 'Q-Gruppen',
  abbreviations: 'Betriebliche Abkürzungen',
  practice: 'Frequenzbereiche und Funkbetrieb',
};

const alphabet = 'Alfa Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliett Kilo Lima Mike November Oscar Papa Quebec Romeo Sierra Tango Uniform Victor Whiskey X-ray Yankee Zulu'.split(' ');
const prefixes = [
  ['DA–DR', 'Deutschland', 'BD302'], ['DS–DT', 'Südkorea', 'BD302'], ['DU–DZ', 'Philippinen', 'BD302'],
  ['OE', 'Österreich', 'BD303'], ['ON', 'Belgien', 'BD303'], ['OK', 'Tschechien', 'BD303'],
  ['PA', 'Niederlande', 'BD304'], ['SM', 'Schweden', 'BD304'], ['F', 'Frankreich', 'BD305'],
  ['SP', 'Polen', 'BD305'], ['ZS', 'Südafrika', 'BD306'], ['4X', 'Israel', 'BD307'], ['OZ', 'Dänemark', 'BD307'],
  ['EA', 'Spanien', 'BD308'], ['EI', 'Irland', 'BD308'], ['EK', 'Armenien', 'BD308'], ['EM', 'Ukraine', 'BD308'],
  ['ES', 'Estland', 'BD308'], ['VE', 'Kanada', 'BD309'], ['VK', 'Australien', 'BD309'], ['PY', 'Brasilien', 'BD309'],
  ['HB9', 'Schweiz', 'BD310'], ['LX', 'Luxemburg', 'BD311'], ['W', 'USA', 'BD312'],
  ['ZL', 'Neuseeland', 'BD312'], ['LU', 'Argentinien', 'BD312'], ['BY', 'China', 'BD313'],
];
const qcodes = [
  ['QRM', 'Ich werde gestört.', 'BB201'], ['QRN', 'Ich habe atmosphärische Störungen.', 'BB201'],
  ['QSB?', 'Schwankt die Stärke meiner Zeichen?', 'BB201'],
  ['QRO?', 'Soll ich die Sendeleistung erhöhen?', 'BB202'],
  ['QSO?', 'Können Sie direkt Funkverkehr aufnehmen mit …?', 'BB202'],
  ['QRX?', 'Wann werden Sie mich wieder rufen?', 'BB202'],
  ['QRT', 'Stellen Sie die Übermittlung ein.', 'BB203'],
  ['QRZ?', 'Von wem werde ich gerufen?', 'BB203'],
  ['QSL?', 'Können Sie den Empfang bestätigen?', 'BB203'],
  ['QRV', 'Ich bin bereit.', 'BB204'], ['QRM?', 'Werden Sie gestört?', 'BB204'],
  ['QTH', 'Mein Standort ist …', 'BB204'], ['PSE QRP', 'Bitte verringern Sie die Sendeleistung.', 'BB205'],
  ['PSE QSY …', 'Bitte wechseln Sie auf die angegebene Frequenz.', 'BB206'],
];
const abbreviations = [
  ['CQ', 'Allgemeiner Anruf', 'BB102'], ['DX', 'Große Entfernung', 'BB103'],
  ['TX', 'Sender', 'BB106'], ['RX', 'Empfänger', 'BB106'], ['TRX', 'Sendeempfänger', 'BB106'],
  ['CW', 'Continuous Wave', 'BB107'],
  ['BK', 'Unterbrechung einer laufenden Sendung oder formlose Übergabe', 'BB108'],
  ['K', 'Aufforderung zum Senden am Ende eines Telegrafiedurchgangs', 'BB109'],
  ['R', 'Received (empfangen), am Anfang eines Telegrafiedurchgangs', 'BB110'],
  ['RST', 'Lesbarkeit (1–5), Signalstärke (1–9), Tonqualität (1–9)', 'BE203'],
];

function makeCard(deck, key, prompt, solution, source = null) {
  return {
    id: deck + ':' + key, deck, source,
    front: typeof prompt === 'string' ? { text: prompt } : prompt,
    back: typeof solution === 'string' ? { text: solution } : solution,
  };
}

function cardsFor(db) {
  const { id } = activeCatalog(db);
  const readQuestion = db.prepare('SELECT question, answers FROM questions WHERE version = ? AND id = ?');
  const cards = [];
  for (const [index, word] of alphabet.entries()) {
    const letter = String.fromCharCode(65 + index);
    cards.push(makeCard('alphabet', letter, `Wie wird „${letter}“ buchstabiert?`, word, 'NATO'));
  }
  for (const [prefix, country, source] of prefixes) {
    cards.push(makeCard('prefixes', prefix, `Welchem Land ist „${prefix}“ zugeordnet?`, country, source));
    cards.push(makeCard('prefixes', prefix + '/reverse', `Welcher Landeskenner gehört zu „${country}“? Nenne das Beispiel aus ${source}.`, prefix, source));
  }
  for (const [code, meaning, source] of qcodes) {
    cards.push(makeCard('qcodes', code, `Was bedeutet „${code}“?`, meaning, source));
  }
  for (const [code, meaning, source] of abbreviations) {
    cards.push(makeCard('abbreviations', code, `Was bedeutet „${code}“ im Funkbetrieb?`, meaning, source));
  }
  for (const source of ['BC101', 'BC102', 'BC103', 'BC104', 'BC105', 'BC106', 'BE201', 'BE204', 'BE205', 'BE206', 'BE207', 'BE208', 'BE209']) {
    const row = readQuestion.get(id, source);
    if (row) cards.push(makeCard('practice', source, JSON.parse(row.question), JSON.parse(row.answers)[0], source));
  }
  return cards;
}

export function createCardService(db, clock = Date.now) {
  const engine = fsrs({ request_retention: 0.9 });
  const getState = db.prepare('SELECT * FROM card_state WHERE id = ?');
  const getReview = db.prepare('SELECT id, card_id FROM card_reviews WHERE id = ?');
  const lastReview = db.prepare('SELECT id FROM card_reviews WHERE card_id = ? ORDER BY rowid DESC LIMIT 1');
  const writeState = db.prepare(`
    INSERT INTO card_state VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET due = excluded.due, state = excluded.state
  `);
  const writeReview = db.prepare('INSERT INTO card_reviews VALUES (?, ?, ?, ?, ?)');

  function queue(deck = '') {
    if (deck && !Object.hasOwn(decks, deck)) throw new RequestError('Unbekannter Kartenstapel.', 404);
    const now = clock();
    const counts = Object.keys(decks).map(id => ({ id, due: 0, fresh: 0, later: 0, nextDue: null }));
    const countsByDeck = new Map(counts.map(count => [count.id, count]));
    let nextDue = null;
    let next;
    for (const card of cardsFor(db)) {
      const row = getState.get(card.id);
      const due = row?.due ?? now;
      const count = countsByDeck.get(card.deck);
      if (!row) count.fresh++;
      else if (due <= now) count.due++;
      else {
        count.later++;
        if (count.nextDue === null || due < count.nextDue) count.nextDue = due;
        if ((!deck || deck === card.deck) && (nextDue === null || due < nextDue)) nextDue = due;
      }
      if ((!deck || deck === card.deck) && due <= now && (!next || due < next.due || (due === next.due && row && !next.reviewed))) {
        next = { ...card, due, reviewed: Boolean(row), revision: lastReview.get(card.id)?.id ?? null };
      }
    }
    return { counts, card: next ?? null, nextDue };
  }

  function review(id, { grade, revision, requestId }) {
    if (![1, 2, 3, 4].includes(grade) || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) {
      throw new RequestError('Ungültige Bewertung.');
    }
    return transaction(db, () => {
      const card = cardsFor(db).find(card => card.id === id);
      if (!card) throw new RequestError('Diese Karte ist nicht vorhanden.', 404);
      const duplicate = getReview.get(requestId);
      if (duplicate?.card_id === id) return { saved: true };
      const now = clock();
      const row = getState.get(id);
      if (duplicate || (row && row.due > now) || (lastReview.get(id)?.id ?? null) !== revision) {
        throw new RequestError('Die Karte wurde bereits bewertet. Lade den Stapel erneut.', 409);
      }
      const date = new Date(now);
      const state = row ? JSON.parse(row.state) : createEmptyCard(date);
      if (row) {
        state.due = new Date(state.due);
        if (state.last_review) state.last_review = new Date(state.last_review);
      }
      const result = engine.next(state, date, grade);
      writeState.run(id, result.card.due.getTime(), JSON.stringify(result.card));
      writeReview.run(requestId, id, now, grade, JSON.stringify(result.log));
      return { saved: true };
    });
  }
  return { queue, review };
}
