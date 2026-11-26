import { transaction } from './database.js';
import { requiredParts } from './rules.js';
import { RequestError } from './trainer.js';

export function createGoalService(db) {
  const read = db.prepare("SELECT value FROM settings WHERE key = 'exam_goal'");
  const insert = db.prepare("INSERT OR IGNORE INTO settings VALUES ('exam_goal', ?)");

  function get() {
    const row = read.get();
    return row ? JSON.parse(row.value) : null;
  }

  function initialize({ target, previous }) {
    if (typeof target !== 'string' || typeof previous !== 'string' || !requiredParts(target, previous)) {
      throw new RequestError('Ungültiges Prüfungsziel.');
    }
    const goal = { target, previous };
    if (!insert.run(JSON.stringify(goal)).changes) {
      throw new RequestError('Das Prüfungsziel wurde bereits festgelegt.', 409);
    }
    return goal;
  }

  function resetProgress(confirmed) {
    if (confirmed !== true) throw new RequestError('Bestätige das Zurücksetzen des Lernstands.');
    transaction(db, () => db.exec(`
      DELETE FROM attempted_answers;
      DELETE FROM sessions;
      DELETE FROM favorites;
      DELETE FROM card_reviews;
      DELETE FROM card_state;
    `));
  }

  return { get, initialize, resetProgress };
}
