// Jada Home. No framework, no build step.
// Data lives in a PRIVATE GitHub repo, read and written through the GitHub contents API.
// ?demo=1 reads fake sample data from ./demo/ and keeps writes in memory.

const DEMO = new URLSearchParams(location.search).has('demo');
const REPO = localStorage.getItem('repo') || 'jadalin100/jada-home-data';
const MOODS = { sunny: 'Happy', excited: 'Excited', proud: 'Proud', grateful: 'Grateful', calm: 'Calm', focused: 'Focused',
  busy: 'Busy', tired: 'Tired', stressed: 'Stressed', anxious: 'Anxious', low: 'Low', sad: 'Sad' };
const moodName = m => MOODS[m] || m;
const $view = document.getElementById('view');
const shas = {};           // path -> sha, needed to update a file on GitHub
const memFiles = {};       // demo-mode writes
let cache = {};            // path -> text for this page load

const token = () => { try { return sessionStorage.getItem('ghToken') || localStorage.getItem('ghToken'); } catch { return null; } };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = (d = new Date()) => d.toLocaleDateString('en-CA');
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00'); d.setDate(d.getDate() + n); return today(d); };
const daysUntil = iso => Math.round((new Date(iso + 'T12:00') - new Date(today() + 'T12:00')) / 864e5);
const prettyDate = iso => new Date(iso + 'T12:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600);
}

// ---------- storage ----------
const b64decode = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, '')), c => c.charCodeAt(0)));
function b64encode(text) {
  const bytes = new TextEncoder().encode(text); let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
async function api(path, opts = {}) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
    ...opts,
    headers: { Authorization: `Bearer ${token()}`, Accept: 'application/vnd.github+json', ...(opts.headers || {}) },
    cache: 'no-store',
  });
  if (r.status === 404) return null;
  if (r.status === 401) { lock(); throw new Error('Token rejected. Set up a new one under "Change password or token".'); }
  if (!r.ok) throw new Error(`GitHub said ${r.status} for ${path}`);
  return r.json();
}
async function read(path) {
  if (path in cache) return cache[path];
  let text = null;
  if (DEMO) {
    if (path in memFiles) text = memFiles[path];
    else { const r = await fetch('demo/' + path); text = r.ok ? await r.text() : null; }
  } else {
    const j = await api(path);
    if (j) { shas[path] = j.sha; text = b64decode(j.content); }
  }
  return (cache[path] = text);
}
async function readJSON(path, fallback) { const t = await read(path); return t ? JSON.parse(t) : fallback; }
async function write(path, text, msg) {
  cache[path] = text;
  if (DEMO) { memFiles[path] = text; return; }
  if (!(path in shas)) await api(path).then(j => { if (j) shas[path] = j.sha; });
  const j = await api(path, { method: 'PUT', body: JSON.stringify({ message: msg, content: b64encode(text), sha: shas[path] }) });
  shas[path] = j.content.sha;
}
async function remove(path, msg) {
  delete cache[path];
  if (DEMO) { delete memFiles[path]; return; }
  if (!(path in shas)) await api(path).then(j => { if (j) shas[path] = j.sha; });
  await api(path, { method: 'DELETE', body: JSON.stringify({ message: msg, sha: shas[path] }) });
  delete shas[path];
}
const writeJSON = (path, obj, msg) => write(path, JSON.stringify(obj, null, 1) + '\n', msg);
async function list(dir, ext = '.md') {
  if (DEMO) { const idx = await (await fetch('demo/index.json')).json(); return (idx[dir] || []).sort(); }
  const j = await api(dir);
  return (j || []).map(f => f.name).filter(n => n.endsWith(ext)).sort();
}

// ---------- journal format ----------
// Plain markdown so the 7am agent and future-you can read it without this site.
function serialize(e) {
  const todo = e.todo.filter(t => t.t.trim()).map(t => `- [${t.done ? 'x' : ' '}] ${t.t}`).join('\n');
  return `---\ndate: ${e.date}\nmood: ${e.mood || ''}\ntags: ${e.tags.join(', ')}\n---\n\n## Thoughts\n${e.thoughts.trim()}\n\n## Wins\n${e.wins.trim()}\n\n## Tomorrow\n${todo}\n`;
}
function parse(text, date) {
  const e = { date, mood: '', tags: [], thoughts: '', wins: '', todo: [] };
  if (!text) return e;
  const fm = text.match(/^---\n([\s\S]*?)\n---/);
  if (fm) for (const line of fm[1].split('\n')) {
    const [k, ...v] = line.split(':'); const val = v.join(':').trim();
    if (k === 'mood') e.mood = val;
    if (k === 'tags') e.tags = val ? val.split(',').map(s => s.trim()) : [];
  }
  const sec = name => (text.split(new RegExp(`^## ${name}\\s*$`, 'm'))[1] || '').split(/^## /m)[0].trim();
  e.thoughts = sec('Thoughts'); e.wins = sec('Wins');
  e.todo = sec('Tomorrow').split('\n').map(l => l.match(/^- \[( |x)\] (.*)$/)).filter(Boolean).map(m => ({ t: m[2], done: m[1] === 'x' }));
  return e;
}
async function allEntries() {
  const names = await list('journal');
  const texts = await Promise.all(names.map(n => read('journal/' + n)));
  return names.map((n, i) => ({ ...parse(texts[i], n.slice(0, 10)), raw: texts[i] || '' })).reverse();
}

// ---------- views ----------
function setMood(m) { document.body.dataset.mood = MOODS[m] ? m : 'calm'; }
const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

// To-dos are rated on 3 scales: effort and importance (1-3 each) and an optional due date.
// Home shows Now -> This week -> Later, then Big -> Quick inside each, then High -> Low importance.
const EFFORT = ['Quick', 'Solid', 'Big'], IMP = ['Low', 'Medium', 'High'], LEVELS = ['Now', 'This week', 'Later'];
const dueLevel = it => 3 - closeness(it.due);   // closeness() lives in dragons.js: 3 = today/tomorrow/overdue, 2 = this week, 1 = later
const dueText = d => { const n = daysUntil(d); return n < 0 ? 'overdue' : n === 0 ? 'today' : n === 1 ? 'tomorrow' : new Date(d + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
function rankTodos(todos) {
  const rows = todos.map((it, i) => ({ it, i, lv: dueLevel(it), ef: it.effort || 2, im: it.imp || 2 }))
    .sort((a, b) => a.lv - b.lv || b.ef - a.ef || b.im - a.im);
  return rows.map((r, n) => ({ ...r,
    head: n === 0 || rows[n - 1].lv !== r.lv ? LEVELS[r.lv] : '',
    sub: n === 0 || rows[n - 1].lv !== r.lv || rows[n - 1].ef !== r.ef ? EFFORT[r.ef - 1] : '' }));
}

// ---------- Christmas theme + holiday to-do: both switch themselves off after HOLIDAY.end ----------
const HOLIDAY = { start: '2026-12-24', end: '2027-01-03' };
const isHoliday = () => today() >= HOLIDAY.start && today() <= HOLIDAY.end;
function holidayTheme() {
  const on = isHoliday(); document.body.classList.toggle('xmas', on);
  const old = document.getElementById('xmas');
  if (!on) { old?.remove(); return; }
  if (old) return;
  const el = document.createElement('div'); el.id = 'xmas'; el.setAttribute('aria-hidden', 'true');
  const r = (a, b) => (a + Math.random() * (b - a)).toFixed(1);
  el.innerHTML = `<div class="lights"></div>` + Array.from({ length: 28 }, () => {
    const z = r(4, 10), t = r(12, 26);
    return `<i style="left:${r(0, 100)}%;width:${z}px;height:${z}px;animation-duration:${t}s;animation-delay:-${r(0, t)}s"></i>`;
  }).join('');
  document.querySelector('.sky').after(el);   // after the sky, so the glow doesn't wash out the lights
}
// After the end date the card only appears if something is unfinished, so nothing gets lost.
function holidayCard(items) {
  const row = (it, i) => `<li><input type="checkbox" id="hol${i}" data-hol="${i}" ${it.done ? 'checked' : ''}><label for="hol${i}" class="${it.done ? 'done' : ''}">${esc(it.t)}</label>
    <button class="x" data-holdel="${i}" aria-label="Delete ${esc(it.t)}">×</button></li>`;
  if (today() > HOLIDAY.end) {
    if (!items.some(x => !x.done)) return '';
    return `<div class="card holiday"><h2>Left over from break</h2><ul class="checks">${items.map((it, i) => it.done ? '' : row(it, i)).join('')}</ul>
      <p><button id="holMove">Move to my to-do list</button></p></div>`;
  }
  if (!isHoliday()) return '';
  const left = daysUntil(HOLIDAY.end), done = items.filter(x => x.done).length;
  return `<div class="card holiday"><h2>Holiday to-do</h2>
    <p class="small muted">Dec 24 to Jan 3 · ${left === 0 ? 'last day' : left === 1 ? '1 day left' : left + ' days left'}${items.length ? ` · ${done} of ${items.length} done` : ''}</p>
    <ul class="checks">${items.map(row).join('')}</ul>
    <div class="row"><input type="text" id="newHol" placeholder="Add something for break and press Enter" aria-label="New holiday to-do"></div></div>`;
}

// ---------- daily schedule: data/schedule.json = { "YYYY-MM-DD": { "8": "text", ... "23": "text" } } ----------
const HOURS = Array.from({ length: 16 }, (_, i) => i + 8);   // 8am to 11pm
const hourName = h => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
let sched = {}, schedDay = null, schedDirty = false, schedTimer, schedChain = Promise.resolve();
// Saves wait for a short pause and run one at a time, so filling rows quickly can't make two saves collide.
function saveSched(wait = 900) {
  schedDirty = true; clearTimeout(schedTimer);
  schedTimer = setTimeout(() => {
    schedChain = schedChain.then(async () => {
      const text = JSON.stringify(sched, null, 1) + '\n';
      try { await save('data/schedule.json', text, 'Update schedule'); if (text === JSON.stringify(sched, null, 1) + '\n') schedDirty = false; }
      catch { toast("Schedule didn't save. Edit any row to try again."); }
    });
  }, wait);
}
addEventListener('beforeunload', ev => { if (schedDirty) ev.preventDefault(); });
function drawSched() {
  const el = document.getElementById('sched'); if (!el) return;
  const t = today(), day = schedDay || t, plan = sched[day] || {}, now = day === t ? new Date().getHours() : -1;
  el.innerHTML = `<h2>Schedule</h2>
    <div class="row schednav"><button class="ghost" data-go="-1" aria-label="Previous day">←</button><strong>${day === t ? 'Today · ' : ''}${esc(prettyDate(day))}</strong><button class="ghost" data-go="1" aria-label="Next day">→</button>
      ${day === t ? '' : '<button class="ghost" data-go="0">Back to today</button>'}</div>
    <div class="hours">${HOURS.map(h => `<label class="${h === now ? 'now' : ''}"><span>${hourName(h)}</span><input type="text" data-h="${h}" value="${esc(plan[h] || '')}" aria-label="${hourName(h)}"></label>`).join('')}</div>`;
  el.querySelectorAll('[data-go]').forEach(b => b.onclick = () => {
    const n = +b.dataset.go, d = n ? addDays(day, n) : t;
    schedDay = d === t ? null : d; drawSched();
  });
  el.querySelectorAll('[data-h]').forEach((inp, i, all) => {
    inp.oninput = () => {
      const p = (sched[day] ||= {}), v = inp.value.trim();
      if (v) p[inp.dataset.h] = v; else delete p[inp.dataset.h];
      if (!Object.keys(p).length) delete sched[day];
      saveSched();
    };
    inp.onkeydown = ev => { if (ev.key === 'Enter') all[i + 1]?.focus(); };
  });
}

let priEdit = false;   // Home priorities card: view or edit mode
async function viewHome() {
  const t = today();
  const [inbox, projects] = await Promise.all([readJSON('data/inbox.json', []), readJSON('data/projects.json', [])]);
  const [quoteText, todos, deadlines, yText, routineNames, study] = await Promise.all([
    read(`quotes/${t}.md`), readJSON('data/todos.json', []), readJSON('data/deadlines.json', []),
    read(`journal/${addDays(t, -1)}.md`), list('routines'), readJSON('data/study.json', { tracks: [] }),
  ]);
  const school = await readJSON('school/week.json', { items: [] });
  const pri = await readJSON('data/priorities.json', { items: [] });
  const hol = await readJSON('data/holiday.json', { items: [] });
  const freshSched = await readJSON('data/schedule.json', {});
  if (!schedDirty) sched = freshSched;   // never replace rows that are still being saved
  const priSorted = [...pri.items].sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  const days = [...new Set(school.items.filter(e => e.date >= t).map(e => e.date))].sort().slice(0, 7);
  const y = parse(yText, addDays(t, -1));
  setMood(parse(await read(`journal/${t}.md`), t).mood || y.mood);
  const [quote, who] = (quoteText || '').trim().split(/\n+—\s*|\n+-\s+/);
  const soon = deadlines.filter(d => daysUntil(d.date) >= 0).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 10);
  const routines = await Promise.all(routineNames.map(async n => [n, await read('routines/' + n)]));

  $view.innerHTML = `
    <div class="hero">
      <div class="date">${esc(prettyDate(t))}</div>
      <h1>${greeting()},<br>Jada.</h1>
      <div id="dotd"></div>
      <p class="quote">${quote ? esc(quote) + (who ? `<cite>— ${esc(who)}</cite>` : '') : '<span class="muted">Your quote lands here with the 7am email.</span>'}</p>
    </div>

    ${holidayCard(hol.items)}
    <div class="card" id="sched"></div>

    ${priEdit ? `<div class="card pri"><h2>Priorities <button class="ghost" id="priDone">Done</button></h2>
      ${pri.items.map((p, i) => `<div class="priedit" data-pi="${i}">
        <input type="text" data-f="t" value="${esc(p.t)}" aria-label="Priority name">
        <input type="text" data-f="when" value="${esc(p.when || '')}" placeholder="Deadline, in words" aria-label="Deadline in words">
        <input type="date" data-f="due" value="${esc(p.due || '')}" aria-label="Due date (for sorting)">
        <button class="x" data-pdel="${i}" aria-label="Delete ${esc(p.t)}">×</button>
        <textarea data-f="steps" rows="${Math.max(2, p.steps.length)}" placeholder="Action steps, one per line" aria-label="Action steps">${esc(p.steps.join('\n'))}</textarea></div>`).join('')}
      <p class="row"><button class="ghost" id="priAdd">+ Add priority</button></p>
      <label class="field" for="priNotes">Notes (one per line)</label><textarea id="priNotes" rows="2">${esc((pri.notes || []).join('\n'))}</textarea></div>`
    : `<div class="card pri"><h2>Priorities <button class="ghost" id="priEdit">Edit</button></h2>${priSorted.length ? '' : '<p class="muted small">No priorities yet. Tap Edit to add some.</p>'}<div class="prilist">${priSorted.map(p => {
      const n = p.due ? daysUntil(p.due) : null;
      return `<details><summary><span class="pd ${n !== null && n <= 7 ? 'soon' : ''}">${n === null ? '–' : n <= 0 ? 'now' : n + 'd'}</span>${esc(p.t)}<span class="muted small"> · ${esc(p.when)}</span></summary>
        <ul>${p.steps.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>`;
    }).join('')}</div>${(pri.notes || []).length ? `<p class="small muted">Notes: ${pri.notes.map(esc).join(' · ')}</p>` : ''}</div>`}

    <div class="split">
      <div class="card">
        <h2>To-do</h2>
        <ul class="checks" id="anytime">${rankTodos(todos).map(({ it, i, head, sub }) => `${head ? `<li class="lvl">${head}</li>` : ''}${sub ? `<li class="sub">${sub}</li>` : ''}
          <li><input type="checkbox" id="at${i}" data-a="${i}" ${it.done ? 'checked' : ''}><label for="at${i}" class="${it.done ? 'done' : ''}">${esc(it.t)}
            ${it.project ? `<span class="tag">${esc((projects.find(p => p.id === it.project) || {}).name || it.project)}</span>` : ''}</label>
          <span class="rate"><button class="chip" data-cyc="effort" data-i="${i}" title="Time and effort (tap to change)">${EFFORT[(it.effort || 2) - 1]}</button><button class="chip" data-cyc="imp" data-i="${i}" title="Importance (tap to change)">${IMP[(it.imp || 2) - 1]}</button><button class="chip" data-due="${i}" title="Due date (tap to change)">${it.due ? dueText(it.due) : 'no date'}</button></span>
          <button class="x" data-del="${i}" aria-label="Delete ${esc(it.t)}">×</button></li>`).join('')}</ul>
        <div class="row"><input type="text" id="newTodo" placeholder="Add a to-do and press Enter" aria-label="New to-do"></div>
        <div class="row addrate">
          <select id="ntEffort" aria-label="Time and effort">${EFFORT.map((l, i) => `<option value="${i + 1}" ${i === 1 ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <input type="date" id="ntDue" aria-label="Due date (optional)">
          <select id="ntImp" aria-label="Importance">${IMP.map((l, i) => `<option value="${i + 1}" ${i === 1 ? 'selected' : ''}>${l} imp.</option>`).join('')}</select>
          <select id="ntProj" aria-label="Project (optional)"><option value="">No project</option>${projects.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>
        </div>
        ${todos.some(x => x.done) ? '<p><button class="ghost" id="clearDone">Clear checked</button></p>' : ''}
      </div>
      <div class="card">
        <h2><a href="#study">Streaks</a></h2>
        <ul class="streaks">${study.tracks.map((tr, ti) => `<li><span>${esc(tr.name)}</span><span class="d">${streak(tr.days || [])}</span>
          ${studyBtn(tr, ti, 'ghost')}</li>`).join('')}</ul>
      </div>
    </div>

    ${days.length ? `<section><h2><a href="#school">School this week</a></h2><div class="card school">${days.map(d => `
      <div class="sday"><div class="kind">${esc(prettyDate(d))}</div><ul>${school.items.filter(e => e.date === d).map(e => `
        <li><span class="cls">${esc(e.cls)}</span> ${esc(e.title)}${e.time ? ` <span class="muted">${esc(e.time)}</span>` : ''}</li>`).join('')}</ul></div>`).join('')}
      <p class="muted">Updated ${esc(school.updated || '')} by the 7am task.</p></div></section>` : ''}

    ${inbox.length ? `<section><h2>Found by competition scout</h2><div class="grid">${inbox.map((c, i) => `
      <div class="card">
        <div class="kind">${esc(c.tier || '')} · ${esc(c.field || '')}</div>
        <h3><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.name)} ↗</a></h3>
        <p class="small">${esc(c.deadline_text || '')}</p>
        <p class="small muted">${esc(c.submit || '')}${c.cost ? ' · ' + esc(c.cost) : ''}</p>
        ${c.fit ? `<p class="small">Could fit: ${esc(c.fit)}</p>` : ''}
        <label class="field" for="ibd${i}">Deadline</label><input type="date" id="ibd${i}" value="${esc(c.deadline || '')}">
        <label class="field" for="ibp${i}">Project</label><select id="ibp${i}"><option value="">No project</option>${projects.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>
        <p class="row"><button data-approve="${i}">Add to deadlines</button><button class="ghost" data-dismiss="${i}">Dismiss</button></p>
      </div>`).join('')}</div></section>` : ''}

    <section>
      <h2>Coming up</h2>
      <div class="deadlines">${soon.map(d => {
        const n = daysUntil(d.date);
        return `<div class="card dl ${n <= 7 ? 'soon' : ''}">
          <div class="days">${n === 0 ? 'Today' : n}</div><div class="small muted">${n === 0 ? '' : n === 1 ? 'day' : 'days'} · ${esc(d.date)}</div>
          <p>${esc(d.label)}</p>
          ${d.verified ? '' : '<span class="tag warn">unverified</span>'}</div>`;
      }).join('') || '<p class="muted">No deadlines saved.</p>'}</div>
    </section>

    <section>
      <h2>Routine emails</h2>
      <div class="grid">${routines.map(([n, txt]) => `
        <details class="card"><summary><span class="kind">${esc(n.replace('.md', ''))}</span><br>${esc((txt || '').split('\n').find(l => l.trim()) || '')}</summary>
        <div class="prose small">${esc(txt)}</div></details>`).join('') || '<p class="muted">Briefs show up here after the 7am run.</p>'}</div>
    </section>`;

  const saveInbox = msg => save('data/inbox.json', JSON.stringify(inbox, null, 1) + '\n', msg);
  $view.querySelectorAll('[data-approve]').forEach(b => b.onclick = async () => {
    const i = +b.dataset.approve, c = inbox[i], date = document.getElementById('ibd' + i).value;
    if (!date) return toast('Pick the deadline date first.');
    deadlines.push({ date, label: c.name, project: document.getElementById('ibp' + i).value, source: c.url,
      verified: c.found || today(), note: [c.deadline_text, c.submit, c.cost].filter(Boolean).join(' · ') });
    await save('data/deadlines.json', JSON.stringify(deadlines, null, 1) + '\n', `Add ${c.name} from competition scout`);
    inbox.splice(i, 1); await saveInbox(`Approve ${c.name}`); route();
  });
  $view.querySelectorAll('[data-dismiss]').forEach(b => b.onclick = async () => {
    const c = inbox.splice(+b.dataset.dismiss, 1)[0]; await saveInbox(`Dismiss ${c.name}`); route();
  });
  const saveTodos = async msg => { await save('data/todos.json', JSON.stringify(todos, null, 1) + '\n', msg); route(); };
  $view.querySelectorAll('[data-a]').forEach(cb => cb.onchange = async () => {
    const it = todos[cb.dataset.a]; it.done = cb.checked;
    await saveTodos('Check off to-do');
    if (cb.checked) tameFlow({ key: `todo|${it.t}|${it.added || ''}`, text: it.t, effort: it.effort || 2, due: it.due, imp: it.imp || 2, project: it.project });
  });
  $view.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { todos.splice(b.dataset.del, 1); saveTodos('Delete to-do'); });
  $view.querySelectorAll('[data-cyc]').forEach(b => b.onclick = () => { const it = todos[b.dataset.i], f = b.dataset.cyc; it[f] = (it[f] || 2) % 3 + 1; saveTodos(`Change ${f}`); });
  $view.querySelectorAll('[data-due]').forEach(b => b.onclick = () => {
    const it = todos[b.dataset.due], v = prompt('Due date (YYYY-MM-DD), blank for none', it.due || today());
    if (v === null) return;
    if (v.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return toast('Use the format 2026-10-15.');
    if (v.trim()) it.due = v.trim(); else delete it.due;
    saveTodos('Change due date');
  });
  drawSched();
  const saveHol = async msg => { await save('data/holiday.json', JSON.stringify(hol, null, 1) + '\n', msg); route(); };
  $view.querySelectorAll('[data-hol]').forEach(cb => cb.onchange = async () => {
    const it = hol.items[cb.dataset.hol]; it.done = cb.checked;
    await saveHol('Check off holiday to-do');
    if (cb.checked) tameFlow({ key: `holiday|${it.t}|${it.added || ''}`, text: it.t, effort: 2, imp: 2 });
  });
  $view.querySelectorAll('[data-holdel]').forEach(b => b.onclick = () => { hol.items.splice(b.dataset.holdel, 1); saveHol('Delete holiday to-do'); });
  const nh = document.getElementById('newHol');
  if (nh) nh.onkeydown = async ev => {
    if (ev.key !== 'Enter' || !nh.value.trim()) return;
    hol.items.push({ t: nh.value.trim(), done: false, added: t }); await saveHol('Add holiday to-do');
    document.getElementById('newHol')?.focus();
  };
  const hm = document.getElementById('holMove');
  if (hm) hm.onclick = async () => {
    todos.push(...hol.items.filter(x => !x.done).map(x => ({ t: x.t, done: false, added: t, effort: 2, imp: 2 })));
    await save('data/todos.json', JSON.stringify(todos, null, 1) + '\n', 'Move leftover holiday to-dos');
    hol.items = hol.items.filter(x => x.done); await saveHol('Clear moved holiday to-dos');
  };
  const nt = document.getElementById('newTodo');
  nt.onkeydown = ev => {
    if (ev.key !== 'Enter' || !nt.value.trim()) return;
    const it = { t: nt.value.trim(), done: false, added: t, effort: +document.getElementById('ntEffort').value, imp: +document.getElementById('ntImp').value };
    const due = document.getElementById('ntDue').value, proj = document.getElementById('ntProj').value;
    if (due) it.due = due; if (proj) it.project = proj;
    todos.push(it); saveTodos('Add to-do');
  };
  // priorities edit mode: read every row back from the form, then save once
  const priFromForm = () => {
    pri.items = [...$view.querySelectorAll('.priedit')].map(row => {
      const f = k => row.querySelector(`[data-f="${k}"]`).value.trim();
      return { t: f('t'), when: f('when'), due: f('due'), steps: f('steps').split('\n').map(x => x.trim()).filter(Boolean) };
    }).filter(p => p.t);
    pri.notes = document.getElementById('priNotes').value.split('\n').map(x => x.trim()).filter(Boolean);
  };
  const savePri = msg => save('data/priorities.json', JSON.stringify(pri, null, 1) + '\n', msg);
  const pe = document.getElementById('priEdit');
  if (pe) pe.onclick = () => { priEdit = true; route(); };
  const pd = document.getElementById('priDone');
  if (pd) pd.onclick = async () => { priFromForm(); priEdit = false; await savePri('Edit priorities'); route(); };
  const pa = document.getElementById('priAdd');
  if (pa) pa.onclick = () => { priFromForm(); pri.items.push({ t: 'New priority', when: '', due: '', steps: [] }); savePri('Add priority').then(route); };
  $view.querySelectorAll('[data-pdel]').forEach(b => b.onclick = () => {
    priFromForm(); const p = pri.items[b.dataset.pdel];
    if (p && confirm(`Delete ${p.t}?`)) { pri.items.splice(b.dataset.pdel, 1); savePri('Delete priority').then(route); }
  });
  fillDotd(document.getElementById('dotd'));
  const cd = document.getElementById('clearDone');
  if (cd) cd.onclick = () => { todos.splice(0, todos.length, ...todos.filter(x => !x.done)); saveTodos('Clear checked to-dos'); };
  bindStudyBtns(study);
}

// one "studied today" button per study track; used on Home and Study
const studyBtn = (tr, ti, cls = '') => {
  const done = (tr.days || []).includes(today());
  return `<button class="${cls}" data-day="${ti}" ${done ? 'disabled' : ''}>${done ? 'Done today ✓' : tr.btn || 'Studied today'}</button>`;
};
function bindStudyBtns(study) {
  $view.querySelectorAll('[data-day]').forEach(b => b.onclick = async () => {
    const tr = study.tracks[b.dataset.day];
    (tr.days ||= []).push(today());
    await save('data/study.json', JSON.stringify(study, null, 1) + '\n', `${tr.name} studied ${today()}`); route();
    breedPointRoll(streak(tr.days));
  });
}

function streak(days) {
  const set = new Set(days); let n = 0, d = today();
  if (!set.has(d)) d = addDays(d, -1);
  while (set.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

async function save(path, text, msg) {
  try { await write(path, text, msg); toast('Saved'); }
  catch (e) { toast(e.message); throw e; }
}

// Notebook page: spiral rings, washi tape, binder clip, colored tabs, on a doodle backdrop.
const CLIP = `<svg class="clip" viewBox="0 0 60 64" aria-hidden="true"><path d="M8 26h44l-6 34H14z" fill="var(--ink)"/>
  <path d="M18 28 L14 4 Q14 0 18 0 L22 0 Q26 0 26 4 L24 28 M42 28 L36 4 Q36 0 40 0 L44 0 Q48 0 46 4 L40 28" fill="none" stroke="#b8b3c4" stroke-width="3"/></svg>`;
// A different pastel each day, same color all day. Days since 2000-01-01 picks it.
const DAY_COLORS = ['#c7c1f3', '#f6c3d6', '#f7d3b2', '#c6dcf4', '#fbe0a0', '#cfe6d3', '#e3c9ef'];
const dayColor = (iso = today()) => DAY_COLORS[Math.round((new Date(iso + 'T12:00') - new Date('2000-01-01T12:00')) / 864e5) % DAY_COLORS.length];
const notebook = (inner, extra = '', iso) => `
  <div class="doodle ${extra}" style="--day:${dayColor(iso)}"><article class="notebook">
    <span class="tape"></span>${CLIP}<div class="tabs" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
    ${inner}
  </article></div>`;

async function viewJournal(date = today()) {
  const [text, projects] = await Promise.all([read(`journal/${date}.md`), readJSON('data/projects.json', [])]);
  const e = parse(text, date);
  if (!e.todo.length) e.todo.push({ t: '', done: false });
  setMood(e.mood);
  $view.innerHTML = notebook(`
      <div class="date">${esc(prettyDate(date))}</div><h1 class="nb-title">Dear diary</h1>
      <label class="field">How was today?</label>
      <div class="moods">${Object.entries(MOODS).map(([k, v]) => `<button type="button" data-mood="${k}" aria-pressed="${e.mood === k}">${v}</button>`).join('')}</div>
      <input type="text" id="moodOwn" placeholder="Or in your own words…" value="${MOODS[e.mood] ? '' : esc(e.mood)}" aria-label="Your own mood" style="margin-top:.6rem;max-width:22rem">
      <label class="field" for="thoughts">Thoughts</label>
      <textarea id="thoughts" class="big" placeholder="What happened, what you noticed, what's on your mind.">${esc(e.thoughts)}</textarea>
      <label class="field" for="wins">Wins today</label>
      <textarea id="wins" placeholder="Anything you finished, learned, or are proud of.">${esc(e.wins)}</textarea>
      <label class="field">Tomorrow's to-do <span class="muted">(emailed to you at 7am)</span></label>
      <ul class="checks" id="todo"></ul>
      <button type="button" class="ghost" id="addTodo">Add item</button>
      <label class="field">Which projects came up?</label>
      <div class="chips">${projects.map(p => `<button type="button" data-tag="${esc(p.id)}" aria-pressed="${e.tags.includes(p.id)}">${esc(p.name)}</button>`).join('')}</div>
      <p style="margin-top:1.6rem"><button id="saveEntry">Save entry</button></p>`, '', date);

  const todoEl = document.getElementById('todo');
  const drawTodo = () => {
    todoEl.innerHTML = e.todo.map((it, i) => `<li><input type="text" data-i="${i}" value="${esc(it.t)}" aria-label="To-do ${i + 1}"></li>`).join('');
    todoEl.querySelectorAll('input').forEach(inp => {
      inp.oninput = () => e.todo[inp.dataset.i].t = inp.value;
      inp.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); e.todo.push({ t: '', done: false }); drawTodo(); todoEl.lastElementChild.querySelector('input').focus(); } };
    });
  };
  drawTodo();
  document.getElementById('addTodo').onclick = () => { e.todo.push({ t: '', done: false }); drawTodo(); };
  $view.querySelectorAll('.moods [data-mood]').forEach(b => b.onclick = () => {
    e.mood = e.mood === b.dataset.mood ? '' : b.dataset.mood; setMood(e.mood);
    $view.querySelectorAll('.moods [data-mood]').forEach(x => x.setAttribute('aria-pressed', x.dataset.mood === e.mood));
    document.getElementById('moodOwn').value = '';
  });
  document.getElementById('moodOwn').oninput = ev => {
    e.mood = ev.target.value.replace(/[\n:,]+/g, ' ').replace(/\s+/g, ' ').trim(); setMood(e.mood);
    $view.querySelectorAll('.moods [data-mood]').forEach(x => x.setAttribute('aria-pressed', false));
  };
  $view.querySelectorAll('[data-tag]').forEach(b => b.onclick = () => {
    const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', on);
    e.tags = on ? [...e.tags, b.dataset.tag] : e.tags.filter(x => x !== b.dataset.tag);
  });
  document.getElementById('saveEntry').onclick = async () => {
    e.thoughts = document.getElementById('thoughts').value;
    e.wins = document.getElementById('wins').value;
    await save(`journal/${date}.md`, serialize(e), `Journal ${date}`);
  };
  const past = document.createElement('div'); past.className = 'past'; $view.append(past);
  await viewArchive('', past);
}

async function viewArchive(q = '', host = $view) {
  const [entries, weeks] = await Promise.all([allEntries(), list('weekly')]);
  host.innerHTML = `
    <div class="hero"><h1>Past entries</h1><p class="muted">${entries.length} entries. Search words, projects, or moods to pull out threads.</p>
      <input type="search" id="q" placeholder="Search every entry" value="${esc(q)}" aria-label="Search entries" style="max-width:32rem"></div>
    <div id="results" class="pages"></div>
    <section><h2>Weekly summaries</h2><div class="pages">
      ${weeks.slice().reverse().map(w => `<a class="page" href="#week/${esc(w)}"><span class="tape"></span><span class="d">Week ${esc(w.replace('.md', '').split('-W')[1] || w)}</span><div class="small muted">${esc(w.replace('.md', ''))}</div></a>`).join('') || '<p class="muted">The first one arrives Sunday at 7am.</p>'}
    </div></section>`;
  const qEl = document.getElementById('q'), out = document.getElementById('results');
  const draw = () => {
    const words = qEl.value.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = entries.filter(e => words.every(w => e.raw.toLowerCase().includes(w)));
    out.innerHTML = hits.map(e => {
      const body = (e.thoughts || e.wins).replace(/\s+/g, ' ');
      let snip = esc(body.slice(0, 180));
      if (words[0]) {
        const i = body.toLowerCase().indexOf(words[0]);
        if (i > 60) snip = '…' + esc(body.slice(i - 60, i + 120));
        for (const w of words) snip = snip.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), m => `<mark>${m}</mark>`);
      }
      return `<a class="page" style="border-left-color:${dayColor(e.date)}" href="#entry/${e.date}"><span class="tape"></span>
        <span class="d">${esc(prettyDate(e.date))}</span>
        <div>${e.mood ? `<span class="tag">${esc(moodName(e.mood))}</span> ` : ''}${e.tags.map(t => `<span class="tag">${esc(t)}</span>`).join(' ')}</div>
        <p class="small">${snip}</p></a>`;
    }).join('') || '<p class="muted">No entries match.</p>';
  };
  qEl.oninput = draw; draw();
}

async function viewEntry(date) {
  const e = parse(await read(`journal/${date}.md`), date);
  setMood(e.mood);
  $view.innerHTML = notebook(`
      <div class="date">${esc(prettyDate(date))}</div><h1 class="nb-title">${esc(moodName(e.mood) || 'Entry')}</h1>
      <h3>Thoughts</h3><p class="prose ruled">${esc(e.thoughts) || '<span class="muted">—</span>'}</p>
      <h3>Wins</h3><p class="prose ruled">${esc(e.wins) || '<span class="muted">—</span>'}</p>
      <h3>Tomorrow</h3><ul class="checks">${e.todo.map(t => `<li><span class="${t.done ? 'done' : ''}">${esc(t.t)}</span></li>`).join('')}</ul>
      <p class="row"><a class="btn" href="#journal/${date}">Edit</a><a href="#entries" class="small">All entries</a></p>`, '', date);
}

async function viewWeek(name) {
  $view.innerHTML = `<div class="hero"><h1>Week ${esc(name.replace('.md', ''))}</h1></div><div class="card prose">${esc(await read('weekly/' + name))}</div>`;
}

const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
const saveJSON = (path, obj, msg) => save(path, JSON.stringify(obj, null, 1) + '\n', msg);

// Per-project work log: logs/<project-id>.json = { "YYYY-MM-DD": "what I did" }
const logPath = id => `logs/${id}.json`;
const saveLog = (id, log, msg) => save(logPath(id), JSON.stringify(log, null, 1) + '\n', msg);

async function viewProjects() {
  const [projects, deadlines, study, clubs] = await Promise.all([readJSON('data/projects.json', []), readJSON('data/deadlines.json', []),
    readJSON('data/study.json', { tracks: [] }), readJSON('data/clubs.json', [])]);
  const t = today();
  const logs = await Promise.all(projects.map(p => readJSON(logPath(p.id), {})));
  deadlines.sort((a, b) => a.date.localeCompare(b.date));
  const group = (label, xs, sel) => `<optgroup label="${label}">` + xs.map(p => `<option value="${esc(p.id)}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join('') + '</optgroup>';
  const opts = sel => `<option value="">None</option>` + group('Projects', projects, sel) + group('Study', study.tracks, sel) + group('Clubs', clubs, sel);
  $view.innerHTML = `
    <div class="hero"><h1>Projects</h1></div>
    <div class="card">
      <h2>Today's work log</h2>
      <p class="small muted">${esc(prettyDate(t))} · fill in only the projects you touched.</p>
      <div class="loggrid">${projects.map((p, i) => `
        <label class="field" for="log${i}">${esc(p.name)}</label>
        <textarea id="log${i}" rows="2" placeholder="What did you do?">${esc(logs[i][t] || '')}</textarea>`).join('')}</div>
      <p><button id="saveLogs">Save log</button></p>
    </div>
    <section><h2>All projects</h2>
    <div class="grid">${projects.map(p => `
      <a class="card" href="#project/${esc(p.id)}">
        <div class="kind">${esc(p.kind)}</div><h3>${esc(p.name)}</h3>
        <p class="small">${esc(p.status)}</p>
        ${p.next ? `<p class="small muted">Next: ${esc(p.next)}</p>` : ''}
      </a>`).join('')}
      <div class="card add"><h3>New project</h3>
        <input type="text" id="newP" placeholder="Project name" aria-label="New project name">
        <p><button id="addP">Add project</button></p></div>
    </div>

    </section>

    <section><h2>Deadlines</h2>
      <div class="card">
        <div class="dl-row head small muted" aria-hidden="true"><span>Date</span><span>What's due</span><span>For</span><span>Official page</span><span></span></div>
        <div id="dlRows">${deadlines.map((d, i) => `
          <div class="dl-row" data-i="${i}">
            <input type="date" value="${esc(d.date)}" data-f="date" aria-label="Date">
            <input type="text" value="${esc(d.label)}" data-f="label" aria-label="What's due">
            <select data-f="project" aria-label="Project">${opts(d.project)}</select>
            <input type="text" value="${esc(d.source)}" data-f="source" placeholder="URL, blank if unverified" aria-label="Official page">
            <button class="x" data-del="${i}" aria-label="Delete ${esc(d.label)}">×</button>
            ${d.note ? `<div class="small muted note">${esc(d.note)}</div>` : ''}
          </div>`).join('')}</div>
        <p class="row"><button class="ghost" id="addDl">Add deadline</button><button id="saveDl">Save deadlines</button></p>
        <p class="small muted">A deadline with an official page link counts as checked; one without shows "unverified".</p>
      </div>
    </section>`;

  document.getElementById('saveLogs').onclick = async () => {
    let n = 0; const said = [];
    for (const [i, p] of projects.entries()) {
      const v = document.getElementById('log' + i).value.trim();
      if (v === (logs[i][t] || '')) continue;
      if (v) { logs[i][t] = v; said.push([v, p.name]); } else delete logs[i][t];
      await saveLog(p.id, logs[i], `Work log ${t}: ${p.name}`); n++;
    }
    if (!n) toast('Nothing new to save.');
    said.forEach(([v, name]) => dragonVisit(v, name));   // one visit (and one +0.1) per project logged
  };
  document.getElementById('addP').onclick = async () => {
    const name = document.getElementById('newP').value.trim();
    if (!name) return toast('Give the project a name.');
    let id = slug(name); while (projects.some(p => p.id === id)) id += '-2';
    projects.push({ id, name, kind: 'Project', blurb: '', status: '', next: '', folder: '', links: [] });
    await saveJSON('data/projects.json', projects, `Add project ${name}`);
    location.hash = 'project/' + id;
  };
  const collect = () => [...document.querySelectorAll('#dlRows .dl-row')].map(row => {
    const old = deadlines[row.dataset.i] || {};
    const v = f => row.querySelector(`[data-f=${f}]`).value.trim();
    const source = v('source');
    return { date: v('date'), label: v('label'), project: v('project'), source, note: old.note || '',
      verified: !source ? false : (old.source === source && old.verified) ? old.verified : today() };
  }).filter(d => d.date && d.label);
  document.getElementById('saveDl').onclick = async () => { await saveJSON('data/deadlines.json', collect(), 'Edit deadlines'); route(); };
  document.getElementById('addDl').onclick = () => {
    const i = deadlines.length; deadlines.push({});
    document.getElementById('dlRows').insertAdjacentHTML('beforeend', `
      <div class="dl-row" data-i="${i}"><input type="date" data-f="date" aria-label="Date"><input type="text" data-f="label" placeholder="What's due" aria-label="What's due">
      <select data-f="project" aria-label="Project">${opts('')}</select><input type="text" data-f="source" placeholder="URL, blank if unverified" aria-label="Official page">
      <button class="x" onclick="this.parentElement.remove()" aria-label="Remove row">×</button></div>`);
    document.querySelector(`.dl-row[data-i="${i}"] input`).focus();
  };
  $view.querySelectorAll('#dlRows [data-del]').forEach(b => b.onclick = () => b.parentElement.remove());
}

async function viewProject(id) {
  const [projects, deadlines, entries, log] = await Promise.all([readJSON('data/projects.json', []), readJSON('data/deadlines.json', []), allEntries(), readJSON(logPath(id), {})]);
  const t = today(), days = Object.keys(log).sort().reverse();
  const p = projects.find(x => x.id === id);
  if (!p) { $view.innerHTML = '<div class="hero"><h1>Not found</h1><p><a href="#projects">Back to projects</a></p></div>'; return; }
  const mine = deadlines.filter(d => d.project === id).sort((a, b) => a.date.localeCompare(b.date));
  const mentions = entries.filter(e => e.tags.includes(id));
  const field = (f, label, big) => `<label class="field" for="p-${f}">${label}</label>${big
    ? `<textarea id="p-${f}">${esc(p[f])}</textarea>` : `<input type="text" id="p-${f}" value="${esc(p[f])}">`}`;
  $view.innerHTML = `
    <div class="hero"><div class="date"><a href="#projects">Projects</a> · ${esc(p.kind)}</div><h1>${esc(p.name)}</h1>${p.blurb ? `<p class="quote">${esc(p.blurb)}</p>` : ''}</div>
    <div class="split">
      <div class="card">
        ${field('name', 'Name')}${field('kind', 'Type (Research, DECA, Study…)')}${field('blurb', 'One-line description', true)}
        ${field('status', 'Where it stands', true)}${field('next', 'Next step', true)}${field('folder', 'Folder on your laptop')}
        <label class="field" for="p-links">Links, one per line: label | url</label>
        <textarea id="p-links">${esc(p.links.map(l => `${l.label} | ${l.url}`).join('\n'))}</textarea>
        <p class="row"><button id="saveP">Save project</button><button class="ghost" id="delP">Delete project</button></p>
      </div>
      <div class="card">
        <h2>Deadlines</h2>
        ${mine.map(d => `<p><strong>${esc(d.date)}</strong> · ${esc(d.label)} ${d.verified ? '' : '<span class="tag warn">unverified</span>'}<br>
          <span class="small muted">${esc(d.note)} ${d.source ? `<a href="${esc(d.source)}" target="_blank" rel="noopener">source</a>` : ''}</span></p>`).join('') || '<p class="muted">None yet.</p>'}
        <p class="small"><a href="#projects">Add or edit deadlines</a></p>
        ${p.links.map(l => `<p class="small"><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)} ↗</a></p>`).join('')}
      </div>
    </div>
    <section><h2>Work log</h2>
      <div class="card">
        <label class="field" for="logToday">${esc(prettyDate(t))}</label>
        <textarea id="logToday" rows="3" placeholder="What did you do today?">${esc(log[t] || '')}</textarea>
        <p><button id="saveLogToday">Save log</button></p>
        ${days.filter(d => d !== t).map(d => `<div class="logday"><span class="d">${esc(prettyDate(d))}</span><p class="prose small">${esc(log[d])}</p></div>`).join('')
          || '<p class="muted small">Past days show here once you log them.</p>'}
        ${days.length ? `<p class="small muted">${days.length} day${days.length === 1 ? '' : 's'} logged</p>` : ''}
      </div>
    </section>
    <section><h2>In your journal</h2><div class="pages">
      ${mentions.map(e => `<a class="page" href="#entry/${e.date}"><span class="tape"></span><span class="d">${esc(prettyDate(e.date))}</span><p class="small">${esc((e.thoughts || e.wins).slice(0, 200))}</p></a>`).join('') || '<p class="muted">Tag this project in a journal entry and it shows up here.</p>'}
    </div></section>`;
  document.getElementById('saveLogToday').onclick = async () => {
    const v = document.getElementById('logToday').value.trim();
    if (v) log[t] = v; else delete log[t];
    await saveLog(id, log, `Work log ${t}: ${p.name}`); route();
    if (v) dragonVisit(v, p.name);
  };
  document.getElementById('saveP').onclick = async () => {
    for (const f of ['name', 'kind', 'blurb', 'status', 'next', 'folder']) p[f] = document.getElementById('p-' + f).value.trim();
    p.links = document.getElementById('p-links').value.split('\n').map(l => l.split('|').map(s => s.trim())).filter(([a, b]) => a && b).map(([label, url]) => ({ label, url }));
    await saveJSON('data/projects.json', projects, `Update ${p.name}`); route();
  };
  document.getElementById('delP').onclick = async () => {
    if (!confirm(`Delete ${p.name}? Its journal entries and deadlines stay.`)) return;
    projects.splice(projects.indexOf(p), 1);
    await saveJSON('data/projects.json', projects, `Delete project ${p.name}`);
    location.hash = 'projects';
  };
}

async function viewStudy() {
  const [study, deadlines] = await Promise.all([readJSON('data/study.json', { tracks: [] }), readJSON('data/deadlines.json', [])]);
  const t = today();
  const last21 = Array.from({ length: 21 }, (_, i) => addDays(t, i - 20));
  const block = (ti, title, items) => `
    <div class="card"><h3>${esc(title)}</h3>
      <p class="small muted">${items.filter(i => i.done).length} of ${items.length} done</p>
      <ul class="checks">${items.map((it, i) => `<li><input type="checkbox" id="c${ti}-${esc(title)}-${i}" data-t="${ti}" data-l="${esc(title)}" data-i="${i}" ${it.done ? 'checked' : ''}><label for="c${ti}-${esc(title)}-${i}" class="${it.done ? 'done' : ''}">${esc(it.t)}</label>
        <button class="x" data-rm="${ti}" data-l="${esc(title)}" data-i="${i}" aria-label="Remove ${esc(it.t)}">×</button></li>`).join('')}</ul>
      <div class="row"><input type="text" placeholder="Add a topic" data-add="${ti}" data-l="${esc(title)}" aria-label="Add topic to ${esc(title)}"></div>
    </div>`;
  const links = res => Object.entries(res || {}).map(([k, ls]) => `
    <div class="card"><h3>${esc(k)}</h3>${ls.map(l => `<p class="small"><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)} ↗</a></p>`).join('')}</div>`).join('');
  $view.innerHTML = `
    <div class="hero"><h1>Study</h1>
      <div class="chips" style="margin-top:1rem">${study.tracks.map(tr => `<a class="btn ghostlink" href="#study" data-jump="${esc(tr.id)}">${esc(tr.name)}</a>`).join('')}</div></div>
    ${study.tracks.map((tr, ti) => {
      const dls = deadlines.filter(d => d.project === tr.id && daysUntil(d.date) >= 0).sort((a, b) => a.date.localeCompare(b.date));
      return `<section id="track-${esc(tr.id)}" class="track"><h2>${esc(tr.name)}</h2>
        ${tr.blurb ? `<p class="muted">${esc(tr.blurb)}</p>` : ''}
        <div class="card"><div class="row"><span class="big-num">${streak(tr.days || [])}</span><span class="muted">day streak</span>${studyBtn(tr, ti)}</div>
          <div class="dots" aria-label="Last 21 days">${last21.map(d => `<span class="${(tr.days || []).includes(d) ? 'on' : ''}" title="${d}"></span>`).join('')}</div></div>
        ${dls.length ? `<div class="deadlines">${dls.map(d => `<div class="card dl ${daysUntil(d.date) <= 7 ? 'soon' : ''}"><div class="days">${daysUntil(d.date)}</div>
          <div class="small muted">days · ${esc(d.date)}</div><p>${esc(d.label)}</p>${d.note ? `<p class="small muted">${esc(d.note)}</p>` : ''}</div>`).join('')}</div>` : ''}
        <div class="grid" style="margin-top:1rem">${Object.entries(tr.checklists || {}).map(([name, items]) => block(ti, name, items)).join('')}
          <div class="card add"><h3>New checklist</h3><input type="text" placeholder="e.g. an event name" data-newlist="${ti}" aria-label="New checklist for ${esc(tr.name)}"></div></div>
        <h3 style="margin-top:1.4rem">Helpful sites</h3>
        <div class="grid" style="margin-top:.6rem">${links(tr.resources) || '<p class="muted small">None yet.</p>'}</div>
      </section>`;
    }).join('')}`;

  const persist = msg => save('data/study.json', JSON.stringify(study, null, 1) + '\n', msg);
  const listOf = el => study.tracks[el.dataset.t ?? el.dataset.add ?? el.dataset.rm].checklists[el.dataset.l];
  $view.querySelectorAll('[data-jump]').forEach(a => a.onclick = ev => { ev.preventDefault(); document.getElementById('track-' + a.dataset.jump).scrollIntoView({ behavior: 'smooth' }); });
  $view.querySelectorAll('.checks input[data-t]').forEach(cb => cb.onchange = async () => {
    const it = listOf(cb)[cb.dataset.i]; it.done = cb.checked; await persist('Study checklist'); route();
    if (cb.checked) tameFlow({ key: `study|${study.tracks[cb.dataset.t].id}|${cb.dataset.l}|${it.t}`, text: it.t, kind: 'study' });
  });
  $view.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => { listOf(b).splice(b.dataset.i, 1); await persist('Remove study topic'); route(); });
  $view.querySelectorAll('[data-add]').forEach(inp => inp.onkeydown = async ev => {
    if (ev.key !== 'Enter' || !inp.value.trim()) return;
    listOf(inp).push({ t: inp.value.trim(), done: false }); await persist('Add study topic'); route();
  });
  $view.querySelectorAll('[data-newlist]').forEach(inp => inp.onkeydown = async ev => {
    const name = inp.value.trim(), lists = (study.tracks[inp.dataset.newlist].checklists ||= {});
    if (ev.key !== 'Enter' || !name) return;
    if (lists[name]) return toast('That checklist already exists.');
    lists[name] = []; await persist(`New checklist ${name}`); route();
  });
  bindStudyBtns(study);
}

// ---------- clubs ----------
async function viewClubs() {
  const clubs = await readJSON('data/clubs.json', []);
  $view.innerHTML = `
    <div class="hero"><h1>Clubs</h1><p class="muted">${clubs.length} boards.</p></div>
    <div class="grid clubs">${clubs.map((c, i) => `
      <div class="card club" data-i="${i}">
        <input type="text" class="clubname" data-f="name" value="${esc(c.name)}" aria-label="Club name">
        <label class="field">Your role</label><input type="text" data-f="role" value="${esc(c.role)}" placeholder="Not set">
        <label class="field">To-do</label>
        <ul class="checks">${c.todo.map((it, j) => `<li><input type="checkbox" id="cl${i}-${j}" data-todo="${j}" ${it.done ? 'checked' : ''}><label for="cl${i}-${j}" class="${it.done ? 'done' : ''}">${esc(it.t)}</label>
          <button class="x" data-rmtodo="${j}" aria-label="Remove ${esc(it.t)}">×</button></li>`).join('')}</ul>
        <input type="text" data-addtodo placeholder="Add a to-do and press Enter" aria-label="Add to-do for ${esc(c.name)}">
        <label class="field">Notes (meetings, events, money)</label><textarea data-f="notes" rows="3">${esc(c.notes)}</textarea>
        <label class="field">Links, one per line: label | url</label><textarea data-f="links" rows="2">${esc(c.links.map(l => `${l.label} | ${l.url}`).join('\n'))}</textarea>
        <p class="row"><button data-save>Save</button><button class="x" data-del>Remove club</button></p>
      </div>`).join('')}
      <div class="card add"><h3>New club</h3><input type="text" id="newClub" placeholder="Club name" aria-label="New club name"><p><button id="addClub">Add club</button></p></div>
    </div>`;
  const persist = msg => save('data/clubs.json', JSON.stringify(clubs, null, 1) + '\n', msg);
  $view.querySelectorAll('.club').forEach(el => {
    const c = clubs[el.dataset.i];
    const grab = () => {
      for (const f of ['name', 'role', 'notes']) c[f] = el.querySelector(`[data-f=${f}]`).value.trim();
      c.links = el.querySelector('[data-f=links]').value.split('\n').map(l => l.split('|').map(s => s.trim())).filter(([a, b]) => a && b).map(([label, url]) => ({ label, url }));
    };
    el.querySelector('[data-save]').onclick = async () => { grab(); await persist(`Update ${c.name}`); };
    el.querySelectorAll('[data-todo]').forEach(cb => cb.onchange = async () => {
      grab(); const it = c.todo[cb.dataset.todo]; it.done = cb.checked; await persist(`${c.name} to-do`); route();
      if (cb.checked) tameFlow({ key: `club|${c.name}|${it.t}`, text: `${it.t} ${c.name}`, kind: 'club' });
    });
    el.querySelectorAll('[data-rmtodo]').forEach(b => b.onclick = async () => { grab(); c.todo.splice(b.dataset.rmtodo, 1); await persist(`${c.name} to-do`); route(); });
    const add = el.querySelector('[data-addtodo]');
    add.onkeydown = async ev => { if (ev.key === 'Enter' && add.value.trim()) { grab(); c.todo.push({ t: add.value.trim(), done: false }); await persist(`${c.name} to-do`); route(); } };
    el.querySelector('[data-del]').onclick = async () => { if (!confirm(`Remove ${c.name}?`)) return; clubs.splice(el.dataset.i, 1); await persist(`Remove ${c.name}`); route(); };
  });
  document.getElementById('addClub').onclick = async () => {
    const name = document.getElementById('newClub').value.trim();
    if (!name) return toast('Give the club a name.');
    clubs.push({ id: slug(name), name, role: '', notes: '', todo: [], links: [] }); await persist(`Add ${name}`); route();
  };
}

// ---------- DECA Stock Market Game (copied from ~/deca-smg each morning by the 7am agent) ----------
async function viewSMG() {
  const [holdings, names] = await Promise.all([read('smg/holdings.txt'), list('smg/briefs', '.txt')]);
  const rows = (holdings || '').split('\n').filter(l => l.trim() && !l.startsWith('#')).map(l => {
    const [main, note = ''] = l.split(/#(.*)/s);
    const [ticker, shares, cost, cls] = main.split('|').map(s => s.trim());
    return { ticker, shares, cost, cls, note: note.trim() };
  });
  const updated = ((holdings || '').match(/Last updated:\s*(\S+)/) || [])[1];
  const latest = names.at(-1);
  const briefs = await Promise.all(names.slice(-14).reverse().map(async n => [n, await read('smg/briefs/' + n)]));
  $view.innerHTML = `
    <div class="hero"><div class="date">DECA Stock Market Game</div><h1>SMG</h1>
      <p class="muted">${updated ? `Holdings last updated ${esc(updated)}.` : 'Holdings arrive with the 7am run.'}</p></div>
    <div class="card"><h2>Holdings</h2>
      ${rows.map(r => `<div class="holding"><span class="d">${esc(r.ticker)}</span>
        <span>${esc(r.cls === 'CASH' ? '$' + Number(r.shares).toLocaleString() : r.shares + ' sh' + (r.cost && r.cost !== '-' ? ' @ $' + r.cost : ''))}
        ${Number(r.shares) < 0 ? '<span class="tag">short</span>' : ''}</span>
        <span class="small muted">${esc(r.note)}</span></div>`).join('') || '<p class="muted">No holdings yet.</p>'}
    </div>
    <section><h2>Briefs</h2>
      ${briefs.map(([n, t], i) => `<details class="card" ${i === 0 ? 'open' : ''} style="margin-bottom:1rem">
        <summary><span class="d">${esc(prettyDate(n.slice(0, 10)))}</span>${n === latest ? ' <span class="tag">latest</span>' : ''}</summary>
        <div class="prose small">${esc(t)}</div></details>`).join('') || '<p class="muted">Briefs arrive with the 7am run.</p>'}
    </section>`;
}

// ---------- email drafts (written by prof-scout into drafts/*.json) ----------
async function viewEmails() {
  const names = await list('drafts', '.json');
  const drafts = (await Promise.all(names.map(async n => ({ path: 'drafts/' + n, ...JSON.parse(await read('drafts/' + n)) }))))
    .sort((a, b) => b.date.localeCompare(a.date));
  const open = drafts.filter(d => d.status !== 'sent'), sent = drafts.filter(d => d.status === 'sent');
  const card = (d, i) => {
    const gaps = (d.body.match(/\[[^\]]*\]/g) || []).length;
    return `<div class="card draft" data-i="${i}">
      <div class="kind">${esc(d.date)} · ${esc(d.institution)}</div>
      <h3>${esc(d.name)}</h3>
      <p class="small">To: <strong>${esc(d.email)}</strong></p>
      ${d.paper ? `<p class="small muted">${esc(d.paper)}</p>` : ''}
      ${gaps ? `<p class="small"><span class="tag warn">${gaps} unfilled [bracket] ${gaps === 1 ? 'spot' : 'spots'}</span> Fix before sending.</p>` : ''}
      <details><summary class="small">Read and edit</summary>
        <label class="field">Subject</label><input type="text" data-f="subject" value="${esc(d.subject)}">
        <label class="field">Email</label><textarea data-f="body" class="big">${esc(d.body)}</textarea>
        <p><button class="ghost" data-act="save">Save edits</button></p>
      </details>
      <p class="row">
        <button data-act="gmail">Open in Gmail</button>
        <button class="ghost" data-act="mail">Mail app</button>
        <button class="ghost" data-act="copy">Copy</button>
      </p>
      <p class="row small"><button class="ghost" data-act="sent">I sent it</button><button class="x" data-act="del" aria-label="Delete draft">Delete</button></p>
    </div>`;
  };
  $view.innerHTML = `
    <div class="hero"><h1>Emails</h1><p class="muted">${open.length} professor drafts from prof-scout. Open one in Gmail, read it, then press send there.</p></div>
    <div class="grid">${open.map(d => card(d, drafts.indexOf(d))).join('') || '<p class="muted">No drafts right now. Prof-scout adds new ones on weekday mornings.</p>'}</div>
    ${sent.length ? `<section><h2>Sent</h2>${sent.map(d => `<p class="small">${esc(d.sent || '')} · <strong>${esc(d.name)}</strong> · ${esc(d.email)}</p>`).join('')}</section>` : ''}`;

  $view.querySelectorAll('.draft').forEach(el => {
    const d = drafts[el.dataset.i];
    const cur = () => ({ subject: el.querySelector('[data-f=subject]').value, body: el.querySelector('[data-f=body]').value });
    const persist = msg => { const { path, ...rest } = d; return save(path, JSON.stringify(rest, null, 1) + '\n', msg); };
    const ok = () => !/\[[^\]]*\]/.test(cur().body) || confirm('This draft still has an unfilled [bracket] spot. Open it anyway?');
    el.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
      const { subject, body } = cur(), act = b.dataset.act;
      if (act === 'save') { Object.assign(d, { subject, body }); await persist(`Edit draft to ${d.name}`); }
      if (act === 'gmail' && ok()) window.open(`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(d.email)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`, '_blank', 'noopener');
      if (act === 'mail' && ok()) location.href = `mailto:${d.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      if (act === 'copy') { await navigator.clipboard.writeText(`To: ${d.email}\nSubject: ${subject}\n\n${body}`); toast('Copied'); }
      if (act === 'sent' && confirm(`Mark the email to ${d.name} as sent?`)) { Object.assign(d, { subject, body, status: 'sent', sent: today() }); await persist(`Sent: ${d.name}`); route(); }
      if (act === 'del' && confirm(`Delete the draft to ${d.name}?`)) { await remove(d.path, `Delete draft to ${d.name}`); route(); }
    });
  });
}

// ---------- password unlock ----------
// vault.json (public, in the site repo) holds the GitHub token encrypted with her password:
// PBKDF2-SHA256 (600k rounds) -> AES-GCM. Without the password the file is useless, so the password must be long.
const SITE_REPO = 'jadalin100/jada-home';
const ITER = 600000;
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64 = u8 => btoa(String.fromCharCode(...u8));
async function keyFrom(pw, salt, iter = ITER) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function lockToken(tok, pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(pw, salt), new TextEncoder().encode(tok)));
  return { v: 1, iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}
async function unlockToken(vault, pw) {
  const key = await keyFrom(pw, bytes(vault.salt), vault.iter);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(vault.iv) }, key, bytes(vault.ct)));
}
function keepToken(tok, remember) {
  sessionStorage.setItem('ghToken', tok);
  if (remember) localStorage.setItem('ghToken', tok);
}
async function ghFetch(url, opts = {}, tok = token()) {
  return fetch('https://api.github.com/repos/' + url, { ...opts, cache: 'no-store',
    headers: { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github+json' } });
}

async function viewUnlock() {
  const r = await fetch('vault.json', { cache: 'no-store' }).catch(() => null);
  const vault = r && r.ok ? await r.json() : null;
  $view.innerHTML = `
    <div class="hero"><h1>Hello,<br>Jada.</h1></div>
    <div class="card" style="max-width:34rem">
      ${vault ? `
        <label class="field" for="pw">Password</label><input type="password" id="pw" autocomplete="current-password">
        <p class="small"><label><input type="checkbox" id="remember"> Stay unlocked on this device (skip on shared computers)</label></p>
        <p><button id="go">Open journal</button></p>
        <details class="small"><summary>Change password or token</summary><div id="setupSlot"></div></details>`
      : `<p>Set up your password once. After that, any browser opens with just the password.</p><div id="setupSlot"></div>`}
    </div>`;
  document.getElementById('setupSlot').innerHTML = `
    <label class="field" for="tok">New GitHub token</label><input type="password" id="tok" autocomplete="off">
    <p class="small muted">Fine-grained token. Repository access: <strong>${esc(REPO)}</strong> and <strong>${esc(SITE_REPO)}</strong>. Permission: Contents, read and write.</p>
    <label class="field" for="pw1">Password (at least 20 characters, e.g. 4 random words)</label><input type="password" id="pw1" autocomplete="new-password">
    <label class="field" for="pw2">Type it again</label><input type="password" id="pw2" autocomplete="new-password">
    <p><button id="setup">Save password</button></p>`;

  if (vault) {
    const go = async () => {
      const b = document.getElementById('go'); b.disabled = true; b.textContent = 'Unlocking…';
      try { keepToken(await unlockToken(vault, document.getElementById('pw').value), document.getElementById('remember').checked); route(); }
      catch { toast('Wrong password.'); b.disabled = false; b.textContent = 'Open journal'; }
    };
    document.getElementById('go').onclick = go;
    document.getElementById('pw').onkeydown = e => { if (e.key === 'Enter') go(); };
  }
  document.getElementById('setup').onclick = async () => {
    const tok = document.getElementById('tok').value.trim(), p1 = document.getElementById('pw1').value, p2 = document.getElementById('pw2').value;
    if (p1.length < 20) return toast('Use at least 20 characters.');
    if (p1 !== p2) return toast('The two passwords do not match.');
    if (!(await ghFetch(`${REPO}/contents/data`, {}, tok)).ok) return toast(`That token cannot read ${REPO}.`);
    const path = `${SITE_REPO}/contents/vault.json`;
    const old = await ghFetch(path, {}, tok);
    const sha = old.ok ? (await old.json()).sha : undefined;
    const put = await ghFetch(path, { method: 'PUT', body: JSON.stringify({ message: 'Update password vault', sha,
      content: b64encode(JSON.stringify(await lockToken(tok, p1)) + '\n') }) }, tok);
    if (!put.ok) return toast(`That token cannot write to ${SITE_REPO}. Add that repo to the token.`);
    keepToken(tok, false);
    toast('Password saved. It works everywhere in about a minute.');
    route();
  };
}

async function viewSchool() {
  const t = today();
  const [cals, school, hwDone] = await Promise.all([readJSON('data/school.json', []), readJSON('school/week.json', { items: [] }), readJSON('data/homework.json', [])]);
  const hwKey = e => `${e.date}|${e.cls}|${e.title}`;
  const hw = school.items.filter(e => e.date >= t && !['Tennis', 'Event'].includes(e.cls)).sort((a, b) => a.date.localeCompare(b.date));
  const due = d => ({ 0: 'today', 1: 'tomorrow' }[daysUntil(d)] || new Date(d + 'T12:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }));
  const src = cals.map(c => 'src=' + encodeURIComponent(c.id)).join('&');
  const url = mode => `https://calendar.google.com/calendar/embed?${src}&ctz=America%2FNew_York&mode=${mode}&showTitle=0&showPrint=0`;
  $view.innerHTML = `
    <div class="hero"><h1>School</h1><p class="muted">${cals.map(c => esc(c.name)).join(' · ')}</p></div>
    <div class="card"><h2>Homework</h2>${hw.length ? `<ul class="checks">${hw.map((e, i) => { const k = hwKey(e), done = hwDone.includes(k); return `
      <li><input type="checkbox" id="hw${i}" data-hw="${esc(k)}" ${done ? 'checked' : ''}><label for="hw${i}" class="${done ? 'done' : ''}"><span class="cls">${esc(e.cls)}</span> ${esc(e.title)} <span class="muted">· due ${due(e.date)}</span></label></li>`; }).join('')}</ul>
      <p class="muted">From your class calendars, updated ${esc(school.updated || '')} by the 7am task.</p>` : '<p class="muted">Nothing due in the next two weeks.</p>'}</div>
    <p class="row"><button class="ghost" data-mode="AGENDA">List</button><button class="ghost" data-mode="WEEK">Week</button><button class="ghost" data-mode="MONTH">Month</button></p>
    <iframe id="cal" class="cal" src="${url('AGENDA')}" title="School calendar"></iframe>
    <p class="muted">Blank or asking you to sign in? Sign into your school Google account in this browser. In Safari, turn off "Prevent cross-site tracking".</p>`;
  $view.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => $view.querySelector('#cal').src = url(b.dataset.mode));
  $view.querySelectorAll('[data-hw]').forEach(b => b.onchange = async () => {
    const k = b.dataset.hw, keep = hwDone.filter(x => x >= t);  // drop old keys
    const next = b.checked ? [...keep, k] : keep.filter(x => x !== k);
    await save('data/homework.json', JSON.stringify(next, null, 1) + '\n', `Homework ${b.checked ? 'done' : 'undone'}: ${k}`); route();
    const [date, cls, title] = k.split('|');
    if (b.checked) tameFlow({ key: 'hw|' + k, text: `${title} ${cls}`, kind: 'hw', due: date });
  });
}

// consecutive logged weeks, counting back from this week (or last week if this week isn't logged yet)
const weekStreak = wk => { let i = wk.length - 1, n = 0; if (!wk[i]) i--; while (i >= 0 && wk[i]) { n++; i--; } return n; };
const WEEKLY = ['Tutoring'];   // ponytail: hard-coded weekly activities; move to data/ if she adds more
async function viewImpact() {
  const log = (await readJSON('data/impact.json', [])).sort((a, b) => b.date.localeCompare(a.date));
  const total = log.reduce((n, e) => n + (+e.hours || 0), 0);
  const by = {}; log.forEach(e => by[e.what] = (by[e.what] || 0) + (+e.hours || 0));
  const kinds = Object.keys(by);
  const mon = addDays(today(), -((new Date(today() + 'T12:00').getDay() + 6) % 7));   // this week's Monday
  const weeks = Array.from({ length: 12 }, (_, i) => addDays(mon, -7 * (11 - i)));
  $view.innerHTML = `
    <div class="hero"><h1>Community Impact</h1><p class="muted">${total} hours logged${kinds.length ? ' · ' + kinds.map(k => `${esc(k)} ${by[k]}h`).join(' · ') : ''}</p></div>
    ${WEEKLY.map(w => { const wk = weeks.map(d => log.some(e => e.what === w && e.date >= d && e.date < addDays(d, 7))); const done = wk[wk.length - 1]; return `
    <div class="card"><h2>${esc(w)} <span class="muted small">weekly</span></h2>
      <div class="row"><span class="big-num">${weekStreak(wk)}</span><span class="muted">week streak</span>
        <button data-week="${esc(w)}" ${done ? 'disabled' : ''}>${done ? 'Logged this week ✓' : 'Log this week'}</button></div>
      <div class="dots" aria-label="Last 12 weeks">${wk.map((on, i) => `<span class="${on ? 'on' : ''}" title="Week of ${weeks[i]}"></span>`).join('')}</div></div>`; }).join('')}
    <div class="card"><h2>Log a session</h2>
      <div class="row"><input type="date" id="imDate" value="${today()}" aria-label="Date">
        <input type="text" id="imWhat" list="imKinds" placeholder="Activity (e.g. Tutoring)" value="${esc(kinds[0] || 'Tutoring')}" aria-label="Activity">
        <datalist id="imKinds">${kinds.map(k => `<option value="${esc(k)}">`).join('')}</datalist>
        <input type="number" id="imHours" min="0" step="0.25" value="1" style="width:6rem" aria-label="Hours"></div>
      <textarea id="imNote" rows="2" placeholder="What you did (optional)" aria-label="Notes"></textarea>
      <p><button id="imAdd">Add</button></p></div>
    <div class="card"><h2>History</h2>${log.length ? `<ul class="checks">${log.map(e => `<li><span><span class="cls">${esc(e.what)}</span> ${esc(prettyDate(e.date))} · ${esc(e.hours)}h${e.note ? ` <span class="muted">— ${esc(e.note)}</span>` : ''}</span>
      <button class="x" data-rm="${esc(e.id)}" aria-label="Remove">×</button></li>`).join('')}</ul>` : '<p class="muted">Nothing logged yet.</p>'}</div>`;
  const put = (next, msg) => save('data/impact.json', JSON.stringify(next, null, 1) + '\n', msg).then(route);
  $view.querySelector('#imAdd').onclick = () => {
    const e = { id: Date.now().toString(36), date: $view.querySelector('#imDate').value, what: $view.querySelector('#imWhat').value.trim() || 'Tutoring', hours: +$view.querySelector('#imHours').value || 0, note: $view.querySelector('#imNote').value.trim() };
    if (!e.date) return;
    put([...log, e], `Impact: ${e.what} ${e.date}`).then(() => dragonVisit(`${e.what} ${e.note}`, e.what));
  };
  $view.querySelectorAll('[data-week]').forEach(b => b.onclick = () => {
    const h = prompt(`Hours of ${b.dataset.week} this week?`, '1'); if (h === null) return;
    const note = prompt('What did you cover? (optional)', '') || '';
    put([...log, { id: Date.now().toString(36), date: today(), what: b.dataset.week, hours: +h || 0, note }], `Impact: ${b.dataset.week} ${today()}`)
      .then(() => dragonVisit(`${b.dataset.week} ${note}`, b.dataset.week));
  });
  $view.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => confirm('Remove this entry?') && put(log.filter(e => e.id !== b.dataset.rm), 'Impact: remove entry'));
}

function viewFun() {
  const games = [
    ['♈', 'Aries horoscope', 'https://www.horoscope.com/us/horoscopes/general/horoscope-general-daily-today.aspx?sign=1'],
    ['🟩', "Today's Wordle", 'https://www.nytimes.com/games/wordle/index.html'],
    ['🟪', "Today's Connections", 'https://www.nytimes.com/games/connections'],
    ['🔵', "Today's Strands", 'https://www.nytimes.com/games/strands'],
  ];
  $view.innerHTML = `<div class="hero"><h1>Just for fun</h1><p class="muted">Tap the ram for a surprise.</p></div>
    <div class="grid">${games.map(([i, n, u]) => `<a class="card fun-card" href="${u}" target="_blank" rel="noopener"><span class="fun-ico">${i}</span><h3>${n} ↗</h3></a>`).join('')}</div>`;
}

function lock() { sessionStorage.removeItem('ghToken'); localStorage.removeItem('ghToken'); }

// ---------- router ----------
async function route() {
  cache = {}; holidayTheme();
  const [page, arg] = decodeURIComponent(location.hash.slice(1) || 'home').split('/');
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + ({ archive: 'journal', entries: 'journal', entry: 'journal', week: 'journal', project: 'projects' }[page] || page)));
  if (page === 'lock') { lock(); location.hash = 'home'; return; }
  if (!DEMO && !token()) return viewUnlock();
  try {
    await ({ home: viewHome, journal: viewJournal, entries: viewJournal, archive: viewJournal, entry: viewEntry, week: viewWeek, projects: viewProjects, project: viewProject, study: viewStudy, emails: viewEmails, smg: viewSMG, clubs: viewClubs, school: viewSchool, impact: viewImpact, fun: viewFun, dragons: viewDragons }[page] || viewHome)(arg);
    window.scrollTo(0, 0);
    refreshMascot();
  } catch (e) {
    $view.innerHTML = `<div class="hero"><h1>Can't load</h1><p>${esc(e.message)}</p><p><button class="ghost" onclick="route()">Try again</button></p></div>`;
  }
}
addEventListener('hashchange', route);

// ---------- Aries the ram: wanders along the bottom, celebrates checked-off tasks ----------
(() => {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ram = document.createElement('div');
  ram.id = 'ram'; ram.title = 'Baa!';
  ram.innerHTML = `<div class="bubble"></div><svg viewBox="0 0 64 56" aria-hidden="true">
    <g class="legs" stroke="#6b5a4e" stroke-width="3.5" stroke-linecap="round"><path d="M22 44v8M30 45v8M38 45v8M46 44v8"/></g>
    <g fill="#fffaf2" stroke="#e9dccb" stroke-width="1.2"><circle cx="24" cy="34" r="10"/><circle cx="34" cy="30" r="11"/><circle cx="44" cy="35" r="9"/><circle cx="30" cy="41" r="8"/><circle cx="41" cy="42" r="8"/><circle cx="50" cy="30" r="6"/></g>
    <ellipse cx="16" cy="30" rx="8" ry="9.5" fill="#8a7465"/>
    <path d="M18 22c7-6 13 1 9 6-3 4-8 1-6-2" fill="none" stroke="#e8b4b8" stroke-width="3.2" stroke-linecap="round"/>
    <path d="M12 22c-6-4-10 3-6 6 3 2 5-1 4-3" fill="none" stroke="#e8b4b8" stroke-width="3.2" stroke-linecap="round"/>
    <circle cx="13" cy="29" r="1.6" fill="#2b2320"/><circle cx="19" cy="29" r="1.6" fill="#2b2320"/>
    <circle cx="11" cy="33" r="1.8" fill="#f4a6b6" opacity=".7"/><circle cx="21" cy="33" r="1.8" fill="#f4a6b6" opacity=".7"/>
    <path d="M14.5 34q1.5 1.4 3 0" fill="none" stroke="#2b2320" stroke-width="1" stroke-linecap="round"/></svg>`;
  document.body.append(ram);
  let x = 40, busy = false;
  const face = nx => ram.classList.toggle('flip', nx > x);   // svg faces left by default
  const say = (t, ms = 1600) => { const b = ram.querySelector('.bubble'); b.textContent = t; ram.classList.add('talk'); setTimeout(() => ram.classList.remove('talk'), ms); };
  const moveTo = nx => { face(nx); x = nx; ram.style.left = x + 'px'; };
  const wander = () => {
    if (!still && !busy && !document.hidden) {
      const w = innerWidth - 80;
      const nx = Math.max(8, Math.min(w, x + (Math.random() - .5) * 360));
      ram.classList.add('hop'); moveTo(nx); setTimeout(() => ram.classList.remove('hop'), 1600);
      if (Math.random() < .15) setTimeout(() => say(idle[Math.floor(Math.random() * idle.length)]), 1700);
    }
    setTimeout(wander, 6000 + Math.random() * 8000);
  };
  let cheers = ['Nice one!', 'BAA-rilliant!', 'Go Jada!', 'One down ✓', 'Ram-azing!', 'Unstoppable ♈', 'Proud of you!'];
  let idle = ['baa', '✿', 'hi Jada', '♈', '…zzz'], pets = ['Baa!', 'Hehe', '♈ Aries energy', 'Pet me more'];
  // the dragon of the day takes over from Aries once there is one (dragons.js calls this)
  window.mascot = { set(svg, name, lines) {
    if (ram.dataset.svg === svg) return;
    ram.dataset.svg = svg; ram.querySelector('svg').outerHTML = svg; ram.title = name; ram.classList.add('dragon-mascot');
    cheers = [...lines, 'Go Jada!', 'One down ✓']; idle = ['✿', 'hi Jada', '…zzz', name]; pets = ['Hehe', 'Rawr (cutely)', `It's me, ${name}!`, ...lines];
  } };
  const celebrate = () => {
    busy = true; say(cheers[Math.floor(Math.random() * cheers.length)], 2000);
    if (!still) {
      ram.classList.add('party');
      for (let i = 0; i < 7; i++) {
        const h = document.createElement('span'); h.className = 'ram-heart'; h.textContent = ['♥', '✿', '✦'][i % 3];
        h.style.left = (x + 28 + (Math.random() - .5) * 60) + 'px'; h.style.animationDelay = i * 70 + 'ms';
        document.body.append(h); setTimeout(() => h.remove(), 1600);
      }
      setTimeout(() => ram.classList.remove('party'), 1200);
    }
    setTimeout(() => busy = false, 2200);
  };
  document.addEventListener('change', ev => { if (ev.target.type === 'checkbox' && ev.target.checked) celebrate(); }, true);
  document.addEventListener('click', ev => { if (ev.target.closest('[data-day]:not([disabled])')) celebrate(); }, true);
  ram.onclick = () => { if (busy) return; busy = true; say(pets[Math.floor(Math.random() * pets.length)]); if (!still) { ram.classList.add('spin'); setTimeout(() => ram.classList.remove('spin'), 800); } setTimeout(() => busy = false, 900); };
  moveTo(Math.min(innerWidth - 90, innerWidth * .7)); setTimeout(wander, 3000);
})();
route();
