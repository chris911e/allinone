// Entry point: load data, then route by hash.
import { ApiError, app, load, show, toast } from './app.ts';
import { catalog } from './catalog.ts';
import { h } from './dom.ts';
import { home } from './home.ts';
import { quizSetup } from './quiz.ts';
import { stats } from './stats.ts';
import { studyWeek } from './study.ts';

const routes: Record<string, () => void> = { '#/': home, '#/quiz': quizSetup, '#/statistik': stats, '#/woerter': catalog };

function route(): void {
  const week = app.content.weeks.find((w) => location.hash === `#/woche/${w.id}`);
  const hash = location.hash in routes ? location.hash : '#/';
  for (const a of document.querySelectorAll('nav a')) {
    if (a.getAttribute('href') === hash) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  if (week) studyWeek(week);
  else routes[hash]!();
}

async function logout(): Promise<void> {
  const res = await fetch('logout', { method: 'POST' }).catch(() => null);
  if (res?.ok) location.replace('./');
  else toast('Abmelden hat nicht geklappt. Läuft der Server noch?');
}

function problem(title: string, text: string, action: Node): void {
  show(h('div', { class: 'study' }, h('h1', null, title), h('p', { class: 'lead' }, text), action));
}

try {
  await load();
  document.querySelector('header')!.hidden = false;
  document.getElementById('user')!.textContent = app.progress.email;
  document.getElementById('logout')!.addEventListener('click', () => void logout());
  if (location.search) history.replaceState(null, '', location.pathname + location.hash);
  addEventListener('hashchange', route);
  // A click on the current section goes back to its start page.
  document.querySelector('header')!.addEventListener('click', (e) => {
    if ((e.target as Element).closest('a')?.getAttribute('href') === (location.hash || '#/')) route();
  });
  route();
} catch (err) {
  if (!(err instanceof ApiError && err.status === 401)) {
    problem('Der Lernserver läuft nicht', 'Der AE-Trainer läuft lokal auf deinem Computer. Starte ihn im Ordner tools/ae-trainer und lade die Seite neu.', h('pre', null, 'npm start'));
  } else if (new URLSearchParams(location.search).get('login') === 'failed') {
    problem('Anmeldung fehlgeschlagen', 'Das hat nicht geklappt. Versuch es nochmals.', h('div', { class: 'row' }, h('a', { class: 'btn primary', href: 'login' }, 'Anmelden')));
  } else location.replace('login'); // the server normally does this already
}
