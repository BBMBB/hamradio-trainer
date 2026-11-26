const main = document.querySelector('main');
const goalDisplay = document.querySelector('#exam-goal');
const navigation = document.querySelector('.sidebar nav');
const themeButton = document.querySelector('#theme');
const notice = document.querySelector('#notice');
const confirmation = document.querySelector('#confirmation');
const resetConfirmation = document.querySelector('#reset-confirmation');
const dateFormat = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
const numberFormat = new Intl.NumberFormat('de-DE');

const labels = {
  overview: 'Übersicht', learn: 'Lernen', exam: 'Prüfung', cards: 'Lernkarten',
  progress: 'Lernstand', aids: 'Hilfsmittel', sources: 'Quellen und Lizenz',
};
const modes = { all: 'Gemischt', new: 'Unbeantwortet', errors: 'Letzte Antwort falsch', favorites: 'Favoriten' };
const escape = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);
const count = value => numberFormat.format(value);
const percent = (part, total) => total ? Math.round(part / total * 100) : 0;
const date = value => dateFormat.format(value);
const option = (value, label, selected) => `<option value="${escape(value)}"${value === selected ? ' selected' : ''}>${escape(label)}</option>`;
const link = (href, label, className = '') => `<a href="${escape(href)}"${className ? ' class="' + className + '"' : ''}>${escape(label)}</a>`;
const button = (label, action, className = '', attributes = '') =>
  `<button type="button" class="button ${className}" data-action="${action}" ${attributes}>${escape(label)}</button>`;
const heading = (title, description = '') =>
  `<div class="heading"><h1>${escape(title)}</h1>${description ? '<p>' + escape(description) + '</p>' : ''}</div>`;
const partName = part => config.partNames[part];
const sessionLink = session => '#session/' + session.id;
const examSession = data => data.kind === 'exam';
const goalLabel = ({ target, previous }) => previous ? previous + ' → ' + target : 'Klasse ' + target;
const aidLink = (label = 'Prüfungshilfsmittel (PDF)') =>
  `<a href="${escape(config.references.aids)}" target="_blank" rel="noopener">${escape(label)} <span class="sr-only">(Bundesnetzagentur, neuer Tab)</span></a>`;

let config;
let page = 'overview';
let turn = 0;
let busyTurn;
let timer;
let noticeTimer;
let questionState;
let cardState;

function getPreference(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function setPreference(key, value) {
  try { localStorage.setItem(key, value); } catch { /* The browser may block persistent preferences. */ }
}

const systemTheme = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const dark = (getPreference('theme') ?? (systemTheme.matches ? 'dark' : 'light')) === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  themeButton.setAttribute('aria-pressed', String(dark));
  themeButton.setAttribute('aria-label', dark ? 'Dunklen Modus ausschalten' : 'Dunklen Modus einschalten');
}
applyTheme();
systemTheme.addEventListener('change', applyTheme);
themeButton.addEventListener('click', () => {
  setPreference('theme', document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  applyTheme();
});
function message(text) {
  clearTimeout(noticeTimer);
  notice.textContent = text;
  if (text) noticeTimer = setTimeout(() => { notice.textContent = ''; }, 6500);
}

async function api(url, data) {
  const response = await fetch(url, data === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Der Server hat keine gültige Antwort geliefert.');
  }
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error ?? 'Die Anfrage ist fehlgeschlagen.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function view(html) {
  main.innerHTML = html;
}

function setup() {
  const classes = Object.keys(config.classParts);
  const choices = [
    ...classes.map(target => ['', target]),
    ...classes.flatMap((previous, index) => classes.slice(index + 1).map(target => [previous, target])),
  ];
  return `${heading('Prüfungsziel festlegen', 'Wähle die Erstprüfung oder den Aufstieg, auf den du dich vorbereitest.')}
    <form class="panel panel-body filters" data-form="setup">
      <label class="field"><span>Prüfungsziel</span><select name="goal" required aria-describedby="goal-help">
        <option value="" selected disabled>Bitte auswählen</option>
        ${choices.map(([previous, target]) => option(previous + '/' + target,
          previous ? 'Aufstieg von ' + previous + ' nach ' + target : 'Erstprüfung Klasse ' + target)).join('')}
      </select></label>
      <p class="muted section-box" id="goal-help">Die Auswahl gilt für diese Instanz und bleibt auch beim Zurücksetzen des Lernstands bestehen.</p>
      <button class="button primary section-box">Prüfungsziel festlegen</button>
    </form>`;
}

function meter(value, total, name) {
  return `<progress class="progress-track" value="${value}" max="${total}" aria-label="${escape(name)}"></progress>`;
}

function metrics(data, due, fresh) {
  const { totals } = data;
  return `<dl class="panel metrics">
    <div class="metric"><dt>Bearbeitet</dt><dd>${count(totals.seen)} <small>von ${count(totals.total)}</small></dd></div>
    <div class="metric"><dt>Zuletzt richtig</dt><dd>${count(totals.correct)}</dd></div>
    <div class="metric"><dt>Offene Fehler</dt><dd>${count(totals.errors)}</dd><a href="#learn?mode=errors">Fehlertraining</a></div>
    <div class="metric"><dt>Fällige Lernkarten</dt><dd>${count(due)} <small>· ${count(fresh)} neu</small></dd><a href="#cards">Zu den Lernkarten</a></div>
  </dl>`;
}

function actionRow(title, explanation, action) {
  return `<div class="action-row"><div><h3>${escape(title)}</h3><p>${escape(explanation)}</p></div>${action}</div>`;
}

function readiness(data) {
  const attempts = data.parts.flatMap(part => part.simulations);
  if (!attempts.length) return 'Noch keine Simulation ausgewertet';
  if (data.parts.some(part => part.simulations.length < 2)) return 'Noch zu wenige Simulationen';
  if (data.parts.every(part => part.simulations.slice(0, 2).every(result => result.score >= config.passScore) &&
      part.seen >= part.total * 0.8)) return 'Gute Ausgangslage';
  return 'Weiter üben';
}

function overview(data, cards) {
  const { study, exam } = data.resumable;
  const seen = percent(data.totals.seen, data.totals.total);
  const due = cards.counts.reduce((sum, item) => sum + item.due, 0);
  const fresh = cards.counts.reduce((sum, item) => sum + item.fresh, 0);
  return `${heading('Übersicht', 'Dein Prüfungsziel · ' + goalLabel(config.goal))}
    ${metrics(data, due, fresh)}
    <div class="grid training-layout">
      <section class="panel">
        <div class="panel-title"><h2>Training</h2></div>
        ${actionRow('Fragen lernen', 'Prüfungsfragen nach Bereich und Thema bearbeiten.',
          link(study ? sessionLink(study) : '#learn', study ? 'Fortsetzen' : 'Lernen starten', 'button primary'))}
        ${actionRow('Prüfung simulieren', 'Je Teil 25 Fragen mit Zeitlimit und Auswertung.',
          link(exam ? sessionLink(exam) : '#exam', exam ? 'Fortsetzen' : 'Simulation wählen', 'button'))}
        ${actionRow('Favoriten', count(data.totals.favorites) + ' gemerkte Fragen in dieser Zielklasse.',
          link('#learn?mode=favorites', 'Fragen ansehen', 'button'))}
      </section>
      <section class="panel">
        <div class="panel-title row"><h2>Fragenabdeckung</h2><strong>${seen} %</strong></div>
        ${data.parts.map(part => `<div class="part-row">${link('#learn?part=' + part.part, partName(part.part))}
          ${meter(part.seen, part.total, partName(part.part) + ': bearbeitet')}
          <small>${count(part.seen)} / ${count(part.total)}</small></div>`).join('')}
        <div class="panel-footer row"><div><h3>Prüfungsreife</h3><p class="muted">${readiness(data)}</p></div>${link('#progress', 'Details')}</div>
      </section>
    </div>`;
}

function resumePanel(item, label) {
  if (!item) return '';
  return `<div class="panel action-row section-box"><div><h3>${label}</h3>
    <p>Klasse ${item.target} · ${date(item.updated)}</p></div>
    ${link(sessionLink(item), 'Fortsetzen', 'button')}</div>`;
}

function learn(data, params) {
  const part = data.parts.some(item => item.part === params.get('part')) ? params.get('part') : '';
  const mode = Object.hasOwn(modes, params.get('mode')) ? params.get('mode') : 'all';
  return `${heading('Lernen', 'Wähle die Fragen für deine nächste Lerneinheit. Du bekommst nach jeder Antwort eine Rückmeldung.')}
    <form class="panel panel-body filters" data-form="study">
      <div class="form-grid">
        <label class="field"><span>Prüfungsbereich</span><select name="part">
          ${option('', 'Alle Prüfungsteile', part)}${data.parts.map(item => option(item.part, partName(item.part), part)).join('')}
        </select></label>
        <label class="field"><span>Themengebiet</span><select name="topic" disabled></select></label>
        <label class="field" id="subtopic-field" hidden><span>Unterthema</span><select name="subtopic" disabled></select></label>
        <label class="field"><span>Fragenwahl</span><select name="mode">
          ${Object.entries(modes).map(([id, name]) => option(id, name, mode)).join('')}
        </select></label>
        <label class="field"><span>Fragen pro Einheit</span><select name="length">
          ${[10, 25, 50].map(length => option(length, String(length), 25)).join('')}
        </select></label>
        <label class="field"><span>Fragen-ID (optional)</span><input name="questionId" maxlength="5" autocomplete="off" spellcheck="false" placeholder="z. B. NA103"></label>
      </div>
      <button class="button primary">Lerneinheit starten</button>
    </form>
    ${resumePanel(data.resumable.study, 'Offene Lerneinheit')}`;
}

function setupStudyFilters(form, parts) {
  const { part, topic, subtopic } = form.elements;
  const subtopicField = form.querySelector('#subtopic-field');
  const topics = () => parts.find(item => item.part === part.value)?.topics ?? [];

  function updateSubtopics() {
    const parent = topics().find(item => item.id === topic.value);
    const children = parent ? topics().filter(item => item.path.length > 1 && item.path[0] === parent.path[0]) : [];
    subtopic.innerHTML = option('', 'Alle Unterthemen', '') + children.map(item =>
      option(item.id, item.path.slice(1).join(' / '))).join('');
    subtopicField.hidden = subtopic.disabled = !children.length;
  }

  function updateTopics() {
    const groups = topics().filter(item => item.path.length === 1);
    const emptyLabel = groups.length ? 'Alle Themen' : 'Zuerst Prüfungsbereich wählen';
    topic.innerHTML = option('', emptyLabel, '') + groups.map(item => option(item.id, item.path[0])).join('');
    topic.disabled = !groups.length;
    updateSubtopics();
  }

  part.addEventListener('change', updateTopics);
  topic.addEventListener('change', updateSubtopics);
  updateTopics();
}

function exam(data) {
  return `${heading('Prüfungssimulation', 'Dein Prüfungsziel · ' + goalLabel(config.goal))}
    <form class="panel panel-body filters" data-form="exam">
      <div class="form-grid">
        <label class="field"><span>Umfang</span><select name="part">
          ${option('', 'Alle erforderlichen Teile', '')}
          ${data.parts.map(({ part }) => option(part, partName(part))).join('')}
        </select></label>
      </div>
      <p class="muted" id="exam-outline"></p>
      <div class="actions section-box"><button class="button primary">Simulation starten</button>${aidLink()}</div>
    </form>
    ${resumePanel(data.resumable.exam, 'Offene Simulation')}`;
}

function setupExamFilters(form, parts) {
  const { part } = form.elements;
  const outline = form.querySelector('#exam-outline');

  function updateOutline() {
    const selected = parts.filter(item => !part.value || item.part === part.value);
    outline.textContent = selected.map(({ part }) => partName(part) + ' · ' + config.minutes[part] + ' Min.').join(' / ') +
      ' Je Teil bestehen mit ' + config.passScore + ' von ' + config.examSize + ' Punkten.';
  }

  part.addEventListener('change', updateOutline);
  updateOutline();
}

function progress(data) {
  const { totals } = data;
  const recent = data.sessions.map(session =>
    `<li class="row"><div>${link(sessionLink(session), (examSession(session) ? 'Prüfung' : 'Lerneinheit') + ' · Klasse ' + session.target)}
      <p class="muted">${date(session.updated)} · ${session.complete ? 'Abgeschlossen' : 'Offen'}</p></div>
      <small>${session.parts.map(partName).join(' · ')}</small></li>`).join('');
  return `${heading('Lernstand', 'Bearbeitete Fragen und Simulationsergebnisse für ' + goalLabel(config.goal) + '.')}
    <section class="panel">
      <div class="panel-title"><h2>Prüfungsreife · ${readiness(data)}</h2>
      <p class="muted">Die Einschätzung lautet „Gute Ausgangslage“, wenn je Teil mindestens 80 % der Fragen bearbeitet und die letzten zwei Simulationen bestanden wurden.</p></div>
      ${data.parts.map(part => `<details><summary>${partName(part.part)} · ${percent(part.seen, part.total)} % bearbeitet</summary>
        <p>${count(part.seen)} von ${count(part.total)} bearbeitet, ${count(part.correct)} zuletzt richtig, ${count(part.errors)} offene Fehler.</p>
        <p class="muted">Letzte Simulationen: ${part.simulations.map(result => result.score + '/' + config.examSize + ' (' + date(result.ended) + ')').join(' · ') || 'keine'}</p>
        <ul>${part.topics.filter(topic => topic.path.length === 1).map(topic =>
          `<li>${escape(topic.path[0])} · ${topic.seen} / ${topic.total}</li>`).join('')}</ul></details>`).join('')}
      <div class="panel-title">Gesamt: ${count(totals.seen)} von ${count(totals.total)} Fragen bearbeitet</div>
    </section>
    <section class="panel section-box"><div class="panel-title"><h2>Letzte Sitzungen</h2></div>
    ${recent ? '<ul class="list">' + recent + '</ul>' : '<p class="panel-body muted">Noch keine Sitzungen begonnen.</p>'}</section>
    <section class="panel panel-body section-box">
      <h2>Lernstand zurücksetzen</h2>
      <p class="muted">Löscht den gesamten Lernfortschritt dieser Instanz. Dein Prüfungsziel bleibt bestehen.</p>
      <div class="actions section-box">${button('Lernstand zurücksetzen', 'reset-progress', 'danger')}</div>
    </section>`;
}

function content(value, alt) {
  return `<span>${value.html}</span>${value.image ?
    '<img src="/images/' + value.image + '.svg" alt="' + escape(alt) + '">' : ''}`;
}

function quizIndex(data) {
  const unanswered = data.rounds[data.current].answered.indexOf(false);
  return unanswered < 0 ? 0 : unanswered;
}

function sessionPath(data, round = data.current, index = quizIndex(data)) {
  return `#session/${data.id}/${round}/${index}`;
}

function renderSessionSummary(data) {
  const isExam = examSession(data);
  const current = data.rounds[data.current];
  const finished = data.rounds.filter(round => round.ended !== null);
  const passed = isExam && finished.every(round => round.passed);
  const title = data.complete ? (isExam ? 'Prüfungsergebnis' : 'Lerneinheit abgeschlossen') :
    partName(current.part) + ' abgegeben';
  view(`${heading(title, isExam ? 'Klasse ' + data.target + (data.previous ? ' · Aufstieg von Klasse ' + data.previous : '') : '')}
    <section class="panel"><div class="panel-title">
      <h2>${isExam ? (data.complete ? (passed ? 'Bestanden' : 'Nicht bestanden') : 'Zwischenergebnis') : current.score + ' von ' + current.length + ' richtig'}</h2>
      ${data.oralEligible ? '<p>Eine mündliche Nachprüfung wäre nach der Prüfungsordnung möglich.</p>' : ''}
      </div><ul class="list">
      ${finished.map((round, index) => `<li class="row"><div><strong>${round.part ? partName(round.part) : 'Fragen der Lerneinheit'}</strong>
        <p class="muted">${round.score} / ${round.length} richtig${isExam ? ' · ' + (round.passed ? 'bestanden' : 'nicht bestanden') : ''}</p>
        </div>${link(sessionPath(data, index, 0), 'Antworten ansehen', 'button')}</li>`).join('')}
      </ul></section>
    <div class="actions section-box">
      ${!data.complete ? button('Nächsten Teil starten', 'advance', 'primary') :
        link(isExam ? '#exam' : '#learn', isExam ? 'Neue Simulation' : 'Neue Lerneinheit', 'button primary')}
      ${data.complete ? link('#learn?mode=errors', 'Fehlertraining', 'button') : aidLink()}
    </div>`);
}

function startCountdown(data, round) {
  clearInterval(timer);
  if (!round.deadline || round.ended !== null) return;
  const display = document.querySelector('.countdown');
  if (!display) return;
  const localStart = performance.now();
  function tick() {
    const left = Math.max(0, Math.ceil((round.deadline - data.now - (performance.now() - localStart)) / 1000));
    const clockText = String(Math.floor(left / 60)).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0');
    display.textContent = clockText;
    display.classList.toggle('urgent', left <= 300);
    if (!left) {
      clearInterval(timer);
      if (busyTurn !== turn) navigate(sessionLink(data));
      else timer = setInterval(tick, 500);
    }
  }
  timer = setInterval(tick, 250);
  tick();
}

function renderQuestion(data, roundIndex, index, focus = false) {
  const question = data.question;
  const round = data.rounds[roundIndex];
  const isExam = examSession(data);
  const reviewing = round.ended !== null;
  const graded = question.correct !== undefined;
  const answered = question.selected !== null;
  const feedback = graded ? (!answered ? 'Unbeantwortet' : question.selected === question.correct ? 'Richtig' : 'Falsch') : '';
  const topic = question.topic.at(-1);
  view(`
    <div class="session-info"><div><h1>${isExam ? partName(round.part) : 'Lerneinheit'}</h1>
      <span class="legend">${reviewing ? 'Auswertung · ' : ''}Frage ${index + 1} von ${round.length}</span></div>
      ${isExam && !reviewing ? '<div class="countdown" role="timer" aria-label="Verbleibende Zeit"></div>' : ''}
    </div>
    ${isExam ? '<ol class="exam-parts" aria-label="Prüfungsteile">' + data.rounds.map((item, position) =>
      `<li${position === roundIndex ? ' aria-current="step"' : ''}>${partName(item.part)}${item.ended !== null ? ' · abgegeben' : ''}</li>`).join('') + '</ol>' : ''}
    <div class="grid question-layout">
      <section class="panel panel-body">
        <div class="row"><span class="question-id">${escape(question.id)} · ${escape(topic)}</span>
        ${(!isExam || reviewing) ? button(question.favorite ? 'Gemerkt' : 'Merken', 'favorite', 'subtle',
          'aria-pressed="' + question.favorite + '" aria-label="Frage merken"') : ''}</div>
        <h2 class="question-title question-content" tabindex="-1">${content(question.content, 'Abbildung zur Frage ' + question.id)}</h2>
        <ol class="answers" aria-label="Antwortmöglichkeiten">
        ${question.options.map((answer, position) => {
          const selected = question.selected === position;
          const state = graded && question.correct === position ? 'correct' : graded && selected ? 'incorrect' : selected ? 'selected' : '';
          const status = state === 'correct' ? 'Richtige Antwort' : state === 'incorrect' ? 'Falsche Antwort' : '';
          return `<li><button type="button" class="answer ${state}" data-action="answer" data-index="${position}"
              aria-pressed="${selected}" ${reviewing || (!isExam && answered) ? 'disabled' : ''}>
              <span class="answer-key" aria-hidden="true">${position + 1}</span>
              <span class="question-content">${content(answer, 'Abbildung zu Antwort ' + (position + 1))}
              ${status ? '<span class="sr-only"> ' + status + '</span>' : ''}</span>
            </button></li>`;
        }).join('')}
        </ol>
        <p class="feedback ${feedback === 'Falsch' ? 'error' : ''}" aria-live="polite">${feedback}</p>
        <div class="actions session-controls">
          ${button('Zurück', 'question', 'subtle', 'data-index="' + (index - 1) + '"' + (index === 0 ? ' disabled' : ''))}
          ${index + 1 < round.length ? button('Weiter', 'question', 'primary', 'data-index="' + (index + 1) + '"') : ''}
          ${reviewing ? link(sessionLink(data), 'Zur Auswertung', 'button') : ''}
          ${isExam && !reviewing ? button('Teil abgeben', 'finish') : ''}
          ${!isExam && !reviewing && index === round.length - 1 ? button('Nächste offene Frage', 'open-question') : ''}
        </div>
      </section>
      <aside class="panel panel-body" aria-label="Fragenübersicht">
        <div class="question-grid">
          ${round.answered.map((chosen, position) => button(String(position + 1), 'question', chosen ? 'answered' : '',
            `data-index="${position}" aria-label="Frage ${position + 1}, ${chosen ? 'beantwortet' : 'offen'}" ${index === position ? 'aria-current="true"' : ''}`)).join('')}
        </div>
        <p class="legend section-box">${round.answered.filter(Boolean).length} / ${round.length} beantwortet</p>
        ${isExam && !reviewing ? '<p class="section-box">' + aidLink('Hilfsmittel (PDF)') + '</p>' : ''}
        <p class="legend section-box">Tastatur: 1–4 antworten, Pfeiltasten wechseln die Frage.</p>
      </aside>
    </div>`);
  questionState = { data, roundIndex, index };
  startCountdown(data, round);
  if (focus) main.querySelector('.question-title').focus();
}

function cardsView(data, deck, revealed = false) {
  const card = data.card;
  const active = data.counts.find(item => item.id === deck);
  const due = active?.due ?? data.counts.reduce((sum, item) => sum + item.due, 0);
  const fresh = active?.fresh ?? data.counts.reduce((sum, item) => sum + item.fresh, 0);
  const front = card ? content(card.front, 'Abbildung zur Lernkarte') : '';
  const back = card ? content(card.back, 'Abbildung zur Lösung') : '';
  cardState = { data, deck, revealed };
  view(`${heading('Lernkarten', 'Übe im eigenen Tempo. Deine Bewertung bestimmt den nächsten Wiederholungszeitpunkt.')}
    <form class="panel panel-body" id="deck-form">
      <div class="row"><label class="field"><span>Kartenstapel</span><select id="deck">
      ${option('', 'Alle Stapel', deck)}${data.counts.map(item =>
        option(item.id, config.decks[item.id], deck)).join('')}
      </select></label><p class="muted">${due} fällig · ${fresh} neu</p></div>
    </form>
    <section class="panel panel-body section-box flashcard">
      ${card ? `<p class="question-id">${escape(config.decks[card.deck])}${card.source && card.source !== 'NATO' ? ' · ' + escape(card.source) : ''}</p>
        <h2 class="flashcard-front question-content" tabindex="-1">${front}</h2>
        ${revealed ? `<div class="flashcard-back question-content"><p class="muted">Antwort</p><p>${back}</p></div>
          <div class="rating">${['Nochmal', 'Schwer', 'Gut', 'Einfach'].map((label, index) =>
            button(label, 'rate', index === 2 ? 'primary' : '', 'data-grade="' + (index + 1) + '"')).join('')}</div>
          <p class="legend section-box">Tastatur: 1–4 bewerten.</p>` :
          '<div class="actions section-box">' + button('Antwort aufdecken', 'reveal', 'primary') + '</div>'}` :
        '<h2>Alle Karten dieses Stapels sind bearbeitet</h2><p class="muted">' +
        (data.nextDue ? 'Nächste Wiederholung am ' + date(data.nextDue) + '.' : 'Für diesen Stapel stehen keine Karten zur Verfügung.') + '</p>'}
    </section>`);
}

function aids() {
  return `${heading('Prüfungshilfsmittel', 'Unterlagen, die die Bundesnetzagentur bei der schriftlichen Prüfung bereitstellt.')}
    <div class="aid-list"><section class="panel panel-body"><h2>Offizielle Unterlagen</h2>
    <ul><li>Anlage 1 der Amateurfunkverordnung</li><li>Rufzeichenplan</li><li>IARU-Bandplanauszüge für 2 m und 70 cm</li>
    <li>Formelsammlung für die Technik-Prüfungsteile</li></ul>
    <p>${aidLink('Prüfungshilfsmittel bei der Bundesnetzagentur öffnen')}</p>
    <p>Das Hilfsmittel-PDF enthält den Rufzeichenplan von 2024. Die Bundesnetzagentur veröffentlicht den seit April 2025 geltenden Plan separat.</p>
    <p>${link(config.references.callsigns, 'Aktueller Rufzeichenplan (PDF)')}</p></section>
    <section class="panel panel-body"><h2>Schriftliche Prüfung</h2>
    <p>Mitbringen: Stift und einen einfachen wissenschaftlichen Taschenrechner oder einen nicht programmierbaren Taschenrechner ohne Textspeicher.</p>
    <p>Bei den Technik-Prüfungsteilen steht zusätzlich Entwurfspapier für Berechnungen zur Verfügung.</p>
    <p>${link(config.references.rules, 'Prüfungsordnung (PDF)')}</p></section></div>
    <p class="section-box">${link('#sources', 'Quellen und Lizenz')}</p>`;
}

function sources(data) {
  const refs = config.references;
  return `${heading('Quellen und Lizenz')}
    <div class="stack">
    <section class="panel panel-body"><h2>Prüfungsfragen</h2>
    <p>Prüfungsfragen zum Erwerb von Amateurfunkprüfungsbescheinigungen, Bundesnetzagentur, ${escape(data.catalog.edition)}.
    ${link(refs.agency, 'bundesnetzagentur.de/amateurfunk')}. ${link(refs.license, 'Datenlizenz Deutschland – Namensnennung – Version 2.0')}.</p>
    <p>Für die Webdarstellung wurden die Daten aufbereitet. Dazu gehören die Darstellung der Formeln, die zufällige Reihenfolge der Antworten und die aus Kataloginhalten abgeleiteten Lernkarten.</p>
    <p>${link(refs.catalog, 'Offizieller Fragenkatalog (PDF)')} · ${count(data.catalog.count)} Fragen</p>
    <p class="question-id">Importversion ${escape(data.catalog.id.slice(0, 12))} · gültig ab ${escape(data.catalog.valid_from)}</p>
    </section><section class="panel panel-body"><h2>Weitere Quellen</h2>
    <ul><li>${link(refs.rules, 'Vfg. 29/2024 zur Durchführung von Amateurfunkprüfungen')}</li>
    <li>${link(refs.aids, 'Offizielle Prüfungshilfsmittel der Bundesnetzagentur')}</li>
    <li>${link(refs.alphabet, 'NATO: Internationales Buchstabieralphabet')}</li>
    <li>${link(refs.fsrs, 'ts-fsrs: Wiederholungsplanung')}</li></ul></section></div>`;
}

async function renderRoute({ focus = false } = {}) {
  const request = ++turn;
  clearInterval(timer);
  questionState = null;
  cardState = null;
  const [path, query = ''] = (location.hash.slice(1) || 'overview').split('?');
  const params = new URLSearchParams(query);
  const [name, id, round, index, extra] = path.split('/');
  page = Object.hasOwn(labels, name) ? name : name === 'session' ? name : 'overview';
  const displayPage = page === 'session' ? 'Übungssitzung' : labels[page];
  document.querySelector('#breadcrumb').textContent = displayPage;
  document.title = displayPage + ' · HamRadio Trainer';
  for (const item of document.querySelectorAll('[data-page]')) {
    if (item.dataset.page === page) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  main.setAttribute('aria-busy', 'true');
  try {
    config ??= await api('/api/config');
    if (request !== turn) return;
    navigation.hidden = goalDisplay.hidden = !config.goal;
    if (!config.goal) {
      document.querySelector('#breadcrumb').textContent = 'Einrichtung';
      document.title = 'Einrichtung · HamRadio Trainer';
      view(setup());
      if (focus) main.focus();
      return;
    }
    goalDisplay.textContent = goalLabel(config.goal);
    if (page === 'cards') {
      const deck = Object.hasOwn(config.decks, params.get('deck')) ? params.get('deck') : '';
      const result = await api('/api/cards?deck=' + deck);
      if (request === turn) cardsView(result, deck);
    } else if (page === 'aids') {
      if (request === turn) view(aids());
    } else if (page === 'session') {
      if (!id || extra || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('Ungültige Sitzung.');
      const result = round !== undefined && index !== undefined ?
        await api('/api/sessions/' + id + '/question?round=' + encodeURIComponent(round) + '&index=' + encodeURIComponent(index)) :
        await api('/api/sessions/' + id);
      if (request !== turn) return;
      const active = result.rounds[result.current];
      document.querySelector('[data-page="' + (examSession(result) ? 'exam' : 'learn') + '"]').setAttribute('aria-current', 'page');
      document.querySelector('#breadcrumb').textContent = examSession(result) ? 'Prüfungssimulation' : 'Lerneinheit';
      if (result.question) {
        renderQuestion(result, Number(round), Number(index), focus);
        focus = false;
      } else if (active.ended !== null) {
        questionState = { data: result, roundIndex: result.current };
        renderSessionSummary(result);
      } else {
        const position = quizIndex(result);
        history.replaceState(null, '', sessionPath(result, result.current, position));
        const first = await api('/api/sessions/' + id + '/question?round=' + result.current + '&index=' + position);
        if (request === turn) {
          if (first.rounds[first.current].ended !== null) {
            questionState = { data: first, roundIndex: first.current };
            history.replaceState(null, '', sessionLink(first));
            renderSessionSummary(first);
          } else {
            renderQuestion(first, first.current, position, focus);
            focus = false;
          }
        }
      }
    } else {
      const [data, cards] = await Promise.all([
        api('/api/stats'), page === 'overview' ? api('/api/cards') : null,
      ]);
      if (request !== turn) return;
      document.querySelector('#catalog-edition').textContent = data.catalog.edition;
      if (page === 'overview') view(overview(data, cards));
      if (page === 'learn') {
        view(learn(data, params));
        setupStudyFilters(main.querySelector('form'), data.parts);
      }
      if (page === 'exam') {
        view(exam(data));
        setupExamFilters(main.querySelector('form'), data.parts);
      }
      if (page === 'progress') view(progress(data));
      if (page === 'sources') view(sources(data));
    }
    if (request === turn && focus) main.focus();
  } catch (error) {
    if (request === turn) {
      view(heading('Seite konnte nicht geladen werden') +
        '<p class="error" role="alert">' + escape(error.message) + '</p><p class="section-box">' +
        button('Erneut laden', 'retry') + '</p>');
      if (focus) main.focus();
    }
  } finally {
    if (request === turn) main.removeAttribute('aria-busy');
  }
}

function navigate(hash) {
  if (location.hash === hash) return renderRoute({ focus: true });
  location.hash = hash;
}

async function act(work) {
  const request = turn;
  if (busyTurn === request) return;
  busyTurn = request;
  main.setAttribute('aria-busy', 'true');
  message('');
  try { await work(() => request === turn); }
  catch (error) {
    if (request === turn) {
      message(error.message);
      if (error.status === 409) {
        if (!config?.goal) config = undefined;
        renderRoute();
      }
    }
  } finally {
    if (busyTurn === request) busyTurn = undefined;
    if (request === turn) main.removeAttribute('aria-busy');
  }
}

main.addEventListener('submit', event => {
  event.preventDefault();
  const kind = event.target.dataset.form;
  if (!kind) return;
  let fields = Object.fromEntries(new FormData(event.target));
  if (kind === 'setup') {
    const [previous, target] = fields.goal.split('/');
    act(async current => {
      const { goal } = await api('/api/setup', { previous, target });
      config.goal = goal;
      if (current()) navigate('#overview');
    });
    return;
  }
  if (kind === 'study') {
    const { subtopic, ...filters } = fields;
    fields = { ...filters, topic: subtopic || filters.topic, length: Number(filters.length) };
  }
  act(async current => {
    const result = await api('/api/' + kind, fields);
    if (current()) navigate(sessionLink(result));
  });
});

main.addEventListener('change', event => {
  if (event.target.id === 'deck') navigate('#cards' + (event.target.value ? '?deck=' + event.target.value : ''));
});

function confirmAction(dialog) {
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true }));
}

function confirmFinish(round) {
  const open = round.answered.filter(answered => !answered).length;
  document.querySelector('#confirmation-message').textContent = open ?
    open + ' offene Fragen werden mit null Punkten gewertet.' : 'Nach der Abgabe sind die Antworten festgeschrieben.';
  return confirmAction(confirmation);
}

function sessionButton(control) {
  const { data, roundIndex, index } = questionState;
  const action = control.dataset.action;
  const url = '/api/sessions/' + data.id + '/';
  if (action === 'question' || action === 'open-question') {
    const position = action === 'question' ? Number(control.dataset.index) : quizIndex(data);
    navigate(sessionPath(data, roundIndex, position));
    return;
  }
  act(async current => {
    if (action === 'answer') {
      const answer = Number(control.dataset.index);
      const result = await api(url + 'answer', { round: roundIndex, index, answer });
      if (current()) {
        const feedback = result.question.correct === undefined ? 'Antwort gespeichert.' :
          result.question.correct === answer ? 'Richtige Antwort.' : 'Falsche Antwort.';
        message(feedback + (result.complete ? ' Lerneinheit abgeschlossen.' : ''));
        renderQuestion(result, roundIndex, index);
        if (examSession(data)) main.querySelector('[data-action="answer"][data-index="' + answer + '"]').focus();
        else (main.querySelector('.session-controls .primary') ?? main.querySelector('.session-controls a') ?? main.querySelector('.session-controls [data-action="open-question"]'))?.focus();
      }
    }
    if (action === 'favorite') {
      const { id, favorite } = data.question;
      const result = await api('/api/favorites/' + id, { favorite: !favorite });
      if (current()) {
        data.question.favorite = result.favorite;
        control.setAttribute('aria-pressed', String(result.favorite));
        control.textContent = result.favorite ? 'Gemerkt' : 'Merken';
        message(result.favorite ? 'Frage gemerkt.' : 'Aus Favoriten entfernt.');
      }
    }
    if (action === 'finish' && await confirmFinish(data.rounds[roundIndex])) {
      const result = await api(url + 'finish', { round: roundIndex });
      if (current()) navigate(sessionLink(result));
    }
    if (action === 'advance') {
      const result = await api(url + 'advance', { round: roundIndex });
      if (current()) navigate(sessionPath(result, result.current, 0));
    }
  });
}

function requestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
}

function cardButton(control) {
  const { data, deck } = cardState;
  if (control.dataset.action === 'reveal') {
    cardsView(data, deck, true);
    main.querySelector('[data-grade="1"]').focus();
  } else if (control.dataset.action === 'rate') {
    act(async current => {
      const { id, revision } = data.card;
      await api('/api/cards/review', { id, revision, requestId: requestId(), grade: Number(control.dataset.grade) });
      const result = await api('/api/cards?deck=' + deck);
      if (current()) {
        cardsView(result, deck);
        (main.querySelector('.flashcard-front') ?? main).focus();
      }
    });
  }
}

main.addEventListener('click', event => {
  const control = event.target.closest('button[data-action]');
  if (!control || control.disabled) return;
  if (control.dataset.action === 'retry') return renderRoute({ focus: true });
  if (page === 'progress' && control.dataset.action === 'reset-progress') {
    act(async current => {
      if (!await confirmAction(resetConfirmation)) return;
      await api('/api/progress/reset', { confirm: true });
      if (current()) {
        message('Der Lernstand wurde zurückgesetzt.');
        await renderRoute({ focus: true });
      }
    });
  }
  if (page === 'session' && questionState) sessionButton(control);
  if (page === 'cards' && cardState) cardButton(control);
});

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.repeat || confirmation.open || resetConfirmation.open ||
      event.target.closest('input, select, textarea, [contenteditable]') || busyTurn === turn) return;
  let control;
  if (page === 'session' && questionState?.data.question) {
    if (/^[1-4]$/.test(event.key)) control = main.querySelector('[data-action="answer"][data-index="' + (Number(event.key) - 1) + '"]');
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const position = questionState.index + (event.key === 'ArrowLeft' ? -1 : 1);
      control = main.querySelector('[data-action="question"][data-index="' + position + '"]');
    }
  }
  if (page === 'cards' && cardState?.revealed && /^[1-4]$/.test(event.key)) {
    control = main.querySelector('[data-grade="' + event.key + '"]');
  }
  if (control && !control.disabled) {
    event.preventDefault();
    control.click();
  }
});

document.querySelector('.skip').addEventListener('click', event => {
  event.preventDefault();
  main.focus();
});
window.addEventListener('hashchange', () => renderRoute({ focus: true }));
document.addEventListener('visibilitychange', () => {
  const data = questionState?.data;
  if (!document.hidden && data?.kind === 'exam' && data.rounds[data.current].ended === null && busyTurn !== turn) renderRoute();
});
renderRoute();
