import { askPrompt, checklist, linkedMark, linkedNote, linkedStatus, SECTIONS, type Cell, type Checklist, type Mark, type Section } from '../src/desk';
import { prKey } from '../src/protocol';
import type { FromWebview, HostState, LinkedGroup, LinkedPr, PrSummary, ToWebview } from '../src/protocol';
import { bulkMergeable, plural } from '../src/status';

// The webview only renders. Everything it knows comes from the host's state messages; what it remembers on its
// own is view state: which tab, how the list is grouped, which row is open, which sections are folded.
//
// One screen, two tabs. "Pull requests" lists every open pull request that involves you as the same short
// checklist, read from GitHub. "Linked work" groups pull requests in different repositories that share a ticket
// or a branch. The one thing to do from either is open a Claude chat that starts from those facts.

interface VsCodeApi { postMessage(msg: FromWebview): void; getState(): unknown; setState(s: unknown): void }
declare function acquireVsCodeApi(): VsCodeApi;
const vscode = acquireVsCodeApi();

interface View {
  tab: 'prs' | 'linked';
  group: 'next' | 'repo';
  /** The open row, by PR key. '' is none; undefined opens the first pull request that needs you. */
  open?: string;
  /** Sections folded or unfolded by hand, by name. */
  fold: Record<string, boolean>;
}

let host: HostState | null = null;
const saved = vscode.getState() as Partial<View> | undefined;
let view: View = { tab: 'prs', group: 'next', fold: {}, ...(saved && typeof saved === 'object' && 'tab' in saved ? saved : {}) };
/** The sidebar pick already shown, so it isn't opened again after the row is closed by hand. */
let shown: string | null = null;
const send = (msg: FromWebview) => vscode.postMessage(msg);
const app = document.getElementById('app')!;

function save(patch: Partial<View>): void {
  view = { ...view, ...patch };
  vscode.setState(view);
  render();
}

/* ---------- Icons: GitHub's Octicons for pull request state, line icons for the rest ---------- */
const oct = (d: string, cls = '') => `<svg class="oct ${cls}" viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
const ico = (d: string, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const GH = {
  open: 'M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM3.75 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm8.25.75a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Z',
  draft: 'M3.25 1A2.25 2.25 0 0 1 4 5.372v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.251 2.251 0 0 1 3.25 1Zm9.5 14a2.25 2.25 0 1 1 0-4.5 2.25 2.25 0 0 1 0 4.5ZM2.5 3.25a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0ZM3.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm9.5 0a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5ZM14 7.5a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0Zm0-4.25a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0Z',
  merged: 'M5.45 5.154A4.25 4.25 0 0 0 9.25 7.5h1.378a2.251 2.251 0 1 1 0 1.5H9.25A5.734 5.734 0 0 1 5 7.123v3.505a2.25 2.25 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.95-.218ZM4.25 13.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm8.5-4.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5ZM5 3.25a.75.75 0 1 0 0 .005V3.25Z',
  closed: 'M3.25 1A2.25 2.25 0 0 1 4 5.372v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.251 2.251 0 0 1 3.25 1Zm9.5 5.5a.75.75 0 0 1 .75.75v3.378a2.251 2.251 0 1 1-1.5 0V7.25a.75.75 0 0 1 .75-.75Zm-2.03-5.273a.75.75 0 0 1 1.06 0l.97.97.97-.97a.748.748 0 0 1 1.265.332.75.75 0 0 1-.205.729l-.97.97.97.97a.751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018l-.97-.97-.97.97a.749.749 0 0 1-1.275-.326.749.749 0 0 1 .215-.734l.97-.97-.97-.97a.75.75 0 0 1 0-1.06ZM2.5 3.25a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0ZM3.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm9.5 0a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z',
};
const I = {
  chev: ico('m9 18 6-6-6-6', 'chev'),
  ext: ico('M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'),
  refresh: ico('M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5'),
};
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function ago(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${plural(h, 'hour')} ago` : `${plural(Math.round(h / 24), 'day')} ago`;
}

const openPrs = (h: HostState) => h.queue.filter((p) => p.state === 'open');
const short = (repo: string) => repo.split('/')[1] ?? repo;
const dot = (m: Mark) => `<i class="dot ${m}" aria-hidden="true"></i>`;
const COLUMNS = ['Checks', 'Conflicts', 'Codex review', 'Reviewer', 'Comments'] as const;
/** One fact. Its column's name is there for screen readers; sighted readers get it from the heading above. */
const cell = (c: Cell, column: (typeof COLUMNS)[number]) => `<span class="c ${c.mark}">${dot(c.mark)}<span class="sr">${column}: </span><span class="ct">${esc(c.text)}</span></span>`;

/* ---------- Pull requests ---------- */

/** Which row is open: the one picked by hand, else the first pull request that needs you. */
function openKey(h: HostState, lists: PrSummary[][]): string {
  if (view.open !== undefined) return view.open;
  const first = lists.flat().find((p) => checklist(p).section === 'you');
  return first ? prKey(first) : '';
}

function detail(p: PrSummary, c: Checklist, h: HostState): string {
  const key = prKey(p);
  const here = h.here.includes(p.repo);
  const lines = c.lines.map((l) => `<li class="ln">${dot(l.mark)}<span class="lt"><span class="l1">${esc(l.text)}</span>${l.more ? ` <span class="l2">${esc(l.more)}</span>` : ''}</span>${l.action === 'codex' ? `<button type="button" class="lnk" data-codex="${esc(key)}" data-f="codex:${esc(key)}"${h.busy ? ' disabled' : ''}>Request a Codex review</button>` : ''}</li>`).join('');
  return `<div class="detail">
    <section class="col" aria-label="Where it stands on GitHub">
      <h3 class="cap">Where it stands on GitHub</h3>
      <ul class="lines">${lines}</ul>
    </section>
    <section class="col" aria-label="Ask Claude">
      <h3 class="cap">What Claude will be asked</h3>
      <p class="prompt">${esc(askPrompt(p))}</p>
      ${here || h.sample ? '' : `<p class="note">${esc(p.repo)} isn’t open in this window, so the chat starts in the folder that is. Open that repository first if Claude should work on its code.</p>`}
      <div class="acts">
        <button type="button" class="btn primary" data-ask="${esc(key)}" data-f="ask:${esc(key)}">Ask Claude about #${p.number}</button>
        <button type="button" class="lnk" data-ext="${esc(p.url)}" data-f="ext:${esc(key)}">Open #${p.number} on GitHub${I.ext}</button>
      </div>
    </section>
  </div>`;
}

function row(p: PrSummary, h: HostState, open: boolean, withRepo: boolean): string {
  const key = prKey(p);
  const c = checklist(p, h.asked.includes(key));
  const ref = `${withRepo ? p.repo : short(p.repo)}#${p.number}`;
  const rest = [p.linear?.key, p.mine ? '' : `by ${p.author}`].filter(Boolean).map((t) => ` · ${t}`).join('');
  const cells: [Cell, (typeof COLUMNS)[number]][] = [[c.checks, 'Checks'], [c.conflicts, 'Conflicts'], [c.codex, 'Codex review'], [c.reviewer, 'Reviewer'], [c.comments, 'Comments']];
  // In a narrow panel the five columns are hidden; what's wrong or waiting shows under the title instead.
  // There is no column heading beside them there, so each says what it is about: "Checks failing", "2 open comments".
  const named = (x: Cell, col: (typeof COLUMNS)[number]) => (col === 'Checks' ? `Checks ${x.text.toLowerCase()}` : col === 'Codex review' ? `Codex review ${x.text.toLowerCase()}` : col === 'Comments' ? plural(p.unresolvedThreads, 'open comment') : x.text);
  const flags = cells.filter(([x]) => x.mark === 'bad' || x.mark === 'warn').map(([x, col]) => `<span class="c ${x.mark}">${dot(x.mark)}<span class="ct">${esc(named(x, col))}</span></span>`).join('');
  return `<div class="item${open ? ' open' : ''}" data-item="${esc(key)}">
    <button type="button" class="row" data-key="${esc(key)}" data-f="row:${esc(key)}" aria-expanded="${open}">
      ${oct(p.isDraft ? GH.draft : GH.open, p.isDraft ? 'st-draft' : 'st-open')}
      <span class="t"><span class="t1">${esc(p.title)}</span><span class="t2"><span class="mono">${esc(ref)}</span>${esc(rest)}</span>${flags ? `<span class="flags">${flags}</span>` : ''}</span>
      <span class="nx${c.section === 'you' ? ' you' : ''}"><span class="sr">Next step: </span>${esc(c.next)}</span>
      ${cells.map(([x, col]) => cell(x, col)).join('')}
      ${I.chev}
    </button>
    ${open ? detail(p, c, h) : ''}
  </div>`;
}

/** A foldable group of rows. `extra` sits at the right of its heading (the bulk merge, for dependency updates). */
function group(id: string, label: string, count: string, warn: boolean, prs: PrSummary[], h: HostState, open: string, folded: boolean, withRepo: boolean, extra = ''): string {
  return `<section class="grp" aria-label="${esc(label)}">
    <div class="gh">
      <h2><button type="button" class="gt" data-fold="${esc(id)}" data-f="fold:${esc(id)}" aria-expanded="${!folded}">${I.chev}<span class="gl">${esc(label)}</span><span class="gc${warn ? ' warn' : ''}">${esc(count)}</span></button></h2>
      ${extra}
    </div>
    ${folded ? '' : prs.map((p) => row(p, h, prKey(p) === open, withRepo)).join('')}
  </section>`;
}

function bulk(h: HostState): string {
  if (h.busy === 'bulk' && h.bulk) return `<span class="mu" role="status">Merging update ${h.bulk.done + 1} of ${h.bulk.total}…</span>`;
  const n = bulkMergeable(h.queue).length;
  return n ? `<button type="button" class="btn" data-do="bulk" data-f="bulk"${h.busy ? ' disabled' : ''}>Merge ${plural(n, 'passing update')}</button>` : '';
}

function prList(h: HostState): string {
  const prs = openPrs(h);
  if (!prs.length) return `<p class="empty" role="status">${h.loading ? 'Loading pull requests…' : 'No open pull requests involve you.'}</p>`;
  const several = new Set(prs.map((p) => p.repo.split('/')[0])).size > 1;
  const by = (s: Section) => prs.filter((p) => checklist(p).section === s);
  let groups: string;
  if (view.group === 'repo') {
    const repos = [...new Set(prs.map((p) => p.repo))].map((repo) => ({ repo, prs: prs.filter((p) => p.repo === repo) }))
      .map((r) => ({ ...r, need: r.prs.filter((p) => checklist(p).section === 'you').length }))
      .sort((a, b) => b.need - a.need || b.prs.length - a.prs.length || a.repo.localeCompare(b.repo));
    const open = openKey(h, repos.map((r) => r.prs));
    groups = repos.map((r) => group(`repo:${r.repo}`, r.repo, r.need ? `${plural(r.need, 'pull request')} need${r.need === 1 ? 's' : ''} you` : plural(r.prs.length, 'pull request'), !!r.need, r.prs, h, open, view.fold[`repo:${r.repo}`] ?? false, false)).join('');
  } else {
    const lists = SECTIONS.map((s) => ({ ...s, prs: by(s.section) })).filter((s) => s.prs.length);
    const open = openKey(h, lists.map((s) => s.prs));
    // Dependency updates are many and settled together, so they start folded.
    groups = lists.map((s) => group(s.section, s.label, plural(s.prs.length, 'pull request'), s.section === 'you', s.prs, h, open, view.fold[s.section] ?? s.section === 'deps', several, s.section === 'deps' ? bulk(h) : '')).join('');
  }
  return `<div class="scroll"><div class="table">
    <div class="cols" aria-hidden="true"><span></span><span>Pull request</span><span>Next step</span>${COLUMNS.map((c) => `<span class="c">${c}</span>`).join('')}<span></span></div>
    ${groups}
  </div></div>`;
}

/* ---------- Linked work ---------- */

const STATE_ICON: Record<LinkedPr['state'], string> = { open: oct(GH.open, 'st-open'), draft: oct(GH.draft, 'st-draft'), merged: oct(GH.merged, 'st-merged'), closed: oct(GH.closed, 'st-closed') };
/** Every pull request still open is listed; of the rest, the newest few, with the others counted. When some are
 *  left out, a sentence above the rows says where the whole group stands; otherwise the rows say it themselves. */
const KEPT = 3;

function linkedRow(p: LinkedPr): string {
  const live = p.state === 'open' || p.state === 'draft';
  return `<li class="lr${live ? ' live' : ''}">${STATE_ICON[p.state]}<button type="button" class="lnk lref" data-ext="${esc(p.url)}" data-f="lref:${esc(p.repo)}#${p.number}" title="Open on GitHub">${esc(short(p.repo))}#${p.number}</button><span class="ltitle">${esc(p.title)}</span><span class="lwho">${esc(p.author)}</span><span class="lnote c ${linkedMark(p)}">${dot(linkedMark(p))}<span class="ct">${esc(linkedNote(p))}</span></span></li>`;
}

function linkedGroup(g: LinkedGroup): string {
  const live = g.prs.filter((p) => p.state === 'open' || p.state === 'draft');
  const rest = g.prs.filter((p) => !live.includes(p));
  const hidden = rest.length - KEPT;
  return `<section class="lg" aria-label="${esc(g.id)}">
    <div class="lgh">
      <h2 class="lid">${esc(g.id)}</h2>
      <span class="mu">${plural(g.prs.length, 'pull request')} in ${plural(g.repos, 'repository', 'repositories')} · linked by ${g.by === 'ticket' ? 'ticket number' : 'branch name'}</span>
      <button type="button" class="btn" data-askg="${esc(g.id)}" data-f="askg:${esc(g.id)}">Ask Claude about ${esc(g.id)}</button>
    </div>
    ${hidden > 0 ? `<p class="lgs">${esc(linkedStatus(g))}</p>` : ''}
    <ul class="lrs">${[...live, ...rest.slice(0, KEPT)].map(linkedRow).join('')}</ul>
    ${hidden > 0 ? `<p class="lmore">${plural(hidden, 'more pull request')} merged or closed earlier.</p>` : ''}
  </section>`;
}

function linked(h: HostState): string {
  if (!h.linkedLoaded) return '<p class="empty" role="status">Looking across repositories…</p>';
  if (!h.linked.length) return '<p class="empty">No work spans repositories right now. Pull requests are linked when they share a ticket number, or a branch name, in two or more repositories.</p>';
  return `<p class="lead">Pull requests in different repositories that share a ticket number, or a branch name, shown as one piece of work.</p>${h.linked.map(linkedGroup).join('')}`;
}

/* ---------- The page ---------- */

function page(h: HostState): string {
  const prs = openPrs(h);
  const repos = new Set(prs.map((p) => p.repo)).size;
  const count = h.loading && !prs.length ? '' : `${plural(prs.length, 'open pull request')}${repos > 1 ? ` in ${repos} repositories` : ''}`;
  // Tabs as the pattern asks: only the selected one is in the tab order, and the arrow keys move between them.
  const tab = (id: View['tab'], label: string, n: number | null) => `<button type="button" role="tab" id="tab-${id}" aria-controls="panel" class="tab${view.tab === id ? ' on' : ''}" data-tab="${id}" data-f="tab:${id}" aria-selected="${view.tab === id}" tabindex="${view.tab === id ? 0 : -1}">${label}${n === null ? '' : `<span class="tn">${n}</span>`}</button>`;
  return `<div class="desk">
    <header class="top">
      <h1>Review Desk</h1>
      <span class="mu">${esc(count)}</span>
      ${h.sample ? '<span class="tag">Sample data</span>' : ''}
      <span class="sp"></span>
      <span class="meta">
        <span class="mu">Showing <button type="button" class="lnk" data-do="scope" data-f="scope" title="Choose which pull requests to show">${esc(h.scope)}</button></span>
        <span class="mu" id="upd">${h.updatedAt ? `Updated ${ago(h.updatedAt)}` : ''}</span>
        <button type="button" class="lnk" data-do="refresh" data-f="refresh"${h.loading ? ' disabled' : ''}>${I.refresh}${h.loading ? 'Refreshing…' : 'Refresh'}</button>
      </span>
    </header>
    ${h.error ? `<div class="banner bad" role="alert"><span>${esc(h.error)}</span><button type="button" class="lnk" data-do="refresh" data-f="retry">Load pull requests again</button></div>` : ''}
    ${h.notice ? `<div class="banner" role="status"><span>${esc(h.notice)}</span><button type="button" class="lnk" data-do="dismiss" data-f="dismiss">Hide this message</button></div>` : ''}
    <div class="bar">
      <div class="tabs" role="tablist" aria-label="Views">${tab('prs', 'Pull requests', prs.length)}${tab('linked', 'Linked work', h.linkedLoaded ? h.linked.length : null)}</div>
      <span class="sp"></span>
      ${view.tab === 'prs' ? `<label class="field" for="grp">Group by</label><select id="grp" class="sel" data-f="grp"><option value="next"${view.group === 'next' ? ' selected' : ''}>Next step</option><option value="repo"${view.group === 'repo' ? ' selected' : ''}>Repository</option></select>` : ''}
    </div>
    <main class="body"><div role="tabpanel" id="panel" aria-labelledby="tab-${view.tab}">${view.tab === 'prs' ? prList(h) : linked(h)}</div></main>
  </div>`;
}

function render(): void {
  if (!host) { app.innerHTML = '<div class="desk"><header class="top"><h1>Review Desk</h1></header><p class="empty" role="status">Loading pull requests…</p></div>'; return; }
  // Keep the keyboard where it was: the page is redrawn whole, so the focused control is found again by name.
  const focused = (document.activeElement as HTMLElement | null)?.dataset?.f;
  const top = document.scrollingElement?.scrollTop ?? 0;
  app.innerHTML = page(host);
  if (document.scrollingElement) document.scrollingElement.scrollTop = top;
  if (focused) app.querySelector<HTMLElement>(`[data-f="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(text: string): void {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 5000);
}

window.addEventListener('message', (e: MessageEvent<ToWebview>) => {
  const msg = e.data;
  if (msg.type === 'toast') { toast(msg.text); return; }
  if (msg.type !== 'state') return;
  host = msg.state;
  // A pull request picked in the sidebar opens its row here, once per pick.
  const pick = host.focus;
  if (pick && pick !== shown && host.queue.some((p) => prKey(p) === pick)) {
    shown = pick;
    const p = host.queue.find((q) => prKey(q) === pick)!;
    view = { ...view, tab: 'prs', open: pick, fold: { ...view.fold, [view.group === 'repo' ? `repo:${p.repo}` : checklist(p).section]: false } };
    vscode.setState(view);
    render();
    app.querySelector(`[data-item="${CSS.escape(pick)}"]`)?.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (!pick) shown = null;
  render();
});

document.addEventListener('change', (e) => {
  const t = e.target as HTMLElement;
  if (t.id === 'grp') save({ group: (t as HTMLSelectElement).value === 'repo' ? 'repo' : 'next', open: undefined });
});

document.addEventListener('click', (e) => {
  const t = (e.target as HTMLElement).closest<HTMLElement>('[data-key], [data-fold], [data-tab], [data-ask], [data-askg], [data-codex], [data-ext], [data-do]');
  if (!t || (t as HTMLButtonElement).disabled || !host) return;
  const d = t.dataset;
  if (d.key !== undefined) {
    // One row open at a time; the open one closes on a second click.
    const now = app.querySelector('.item.open')?.getAttribute('data-item') ?? '';
    save({ open: now === d.key ? '' : d.key });
  } else if (d.fold !== undefined) {
    const folded = t.getAttribute('aria-expanded') === 'true';
    save({ fold: { ...view.fold, [d.fold]: folded } });
  } else if (d.tab) save({ tab: d.tab === 'linked' ? 'linked' : 'prs' });
  else if (d.ask) send({ type: 'askClaude', key: d.ask });
  else if (d.askg) send({ type: 'askLinked', id: d.askg });
  else if (d.codex) send({ type: 'requestCodex', key: d.codex });
  else if (d.ext) send({ type: 'openExternal', url: d.ext });
  else if (d.do === 'refresh') send({ type: 'refresh' });
  else if (d.do === 'scope') send({ type: 'switchRepository' });
  else if (d.do === 'bulk') send({ type: 'mergeDependabot' });
  else if (d.do === 'dismiss') send({ type: 'dismissNotice' });
});

// "Updated 3 min ago" keeps counting while the panel sits open. Only that text changes, so focus and a screen
// reader's place are left alone.
setInterval(() => {
  const el = document.getElementById('upd');
  if (el && host?.updatedAt && !document.hidden) el.textContent = `Updated ${ago(host.updatedAt)}`;
}, 60_000);

// Left and right arrows move between the tabs, as in VS Code's own tab strips.
document.addEventListener('keydown', (e) => {
  const t = (e.target as HTMLElement).closest<HTMLElement>('[role="tab"]');
  if (!t || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
  e.preventDefault();
  save({ tab: view.tab === 'prs' ? 'linked' : 'prs' });
  app.querySelector<HTMLElement>(`#tab-${view.tab}`)?.focus();
});

render();
send({ type: 'ready' });
