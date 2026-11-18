import { analysisPlan, byYou, canSend, chosen, decided, generalComments, instructed, isCall, isStale, over, ownPick, pickOf, requestItems, tally, type PlanItem } from '../src/brief';
import { AGENT_ROUNDS, CODEX_ASK, codexAsk, codexRound, isCodex, SCOPES } from '../src/rounds';
import { parsePatch } from '../src/patch';
import { DISMISS, OTHER, prKey } from '../src/protocol';
import type { Brief, BriefChange, BriefDecision, BriefHandled, BriefLine, Choices, DecisionKind, FromWebview, HostState, MergeMethod, PrDetail, PrSummary, ReviewScope, ToWebview } from '../src/protocol';
import { prRow, queueGroups } from '../src/sidebar';
import { bulkMergeable, isDependabot, mergeBlocker, mergeReadiness, mergeStanding, plural, priority, priorityOrder, prStatus, type Tone } from '../src/status';
import { summaryState } from '../src/summary';

// The webview only renders. Everything it knows comes from the host's state messages; what it remembers on
// its own is view state (how the list is grouped, which row is open) and text still being typed.
//
// Two pages in one panel. Home lists every pull request by what it needs. A pull request's page shows what is
// still open on it (before it's analyzed) or the decisions (after), with the finishing step in a bar along the bottom.

interface VsCodeApi { postMessage(msg: FromWebview): void; getState(): unknown; setState(s: unknown): void }
declare function acquireVsCodeApi(): VsCodeApi;
const vscode = acquireVsCodeApi();

interface View {
  /** The one open row of each PR's page, by PR key; '' when all are folded. Unset means the default. */
  open: Record<string, string>;
  /** Open items left out of the analysis (plan keys), by PR key. */
  skip: Record<string, string[]>;
  /** What the next review is asked to look at, per reviewer. */
  scope: { codex?: ReviewScope; claude?: ReviewScope };
  /** The summary's words are showing. */
  summary: boolean;
  /** Home: which pull requests show, in what order, and which groups were folded or unfolded by hand. */
  filter: 'all' | 'mine' | 'review';
  repo: string;
  sort: 'next' | 'updated' | 'oldest';
  groups: Record<string, boolean>;
  /** Decisions whose evidence is showing. */
  evidence: string[];
  /** Options whose code change is showing, as "decision|option". */
  changes: string[];
  method: MergeMethod | null;
}

let host: HostState | null = null;
const saved = vscode.getState() as Partial<View> | undefined;
let view: View = { open: {}, skip: {}, scope: {}, summary: false, filter: 'all', repo: '', sort: 'next', groups: {}, evidence: [], changes: [], method: null, ...(saved && typeof saved === 'object' && 'open' in saved ? saved : {}) };
/** Instructions being typed, by "PR key|decision id": shown at once, sent to the host a moment later. */
const typing = new Map<string, string>();
let copied = false;
/** The reviewer's "request changes" summary while it's being written. */
let rcOpen = false;
let rcText = '';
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
  check: 'M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z',
  dot: 'M8 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z',
  alert: 'M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  comment: 'M1 2.75C1 1.784 1.784 1 2.75 1h10.5c.966 0 1.75.784 1.75 1.75v7.5A1.75 1.75 0 0 1 13.25 12H9.06l-2.573 2.573A1.458 1.458 0 0 1 4 13.543V12H2.75A1.75 1.75 0 0 1 1 10.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h4.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z',
};
const I = {
  chev: ico('m9 18 6-6-6-6', 'chev'),
  back: ico('m15 18-6-6 6-6'),
  down: ico('m6 9 6 6 6-6'),
  check: ico('M20 6 9 17l-5-5', 'thick'),
  x: ico('M18 6 6 18M6 6l12 12'),
  ext: ico('M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'),
  group: ico('M3 5h18M8 10h13M8 15h13M3 20h18'),
  undo: ico('M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5'),
  refresh: ico('M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5'),
  copy: ico('M11 9h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'),
  goto: ico('M7 17V7h10M17 17 7 7'),
  fix: ico('M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z'),
  reply: ico('M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'),
  ask: ico('M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01'),
  push: ico('M12 19V5M5 12l7-7 7 7'),
};
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function ago(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${plural(h, 'hour')} ago` : `${plural(Math.round(h / 24), 'day')} ago`;
}

/** The pull request to start with: the first one home lists. */
const firstPr = (h: HostState) => h.queue.filter((p) => p.state === 'open').sort(priorityOrder({ queue: h.queue, blockerLabels: h.blockerLabels }))[0];

/* ---------- How it works: shown on first use, and from the sidebar's menu ---------- */

function intro(h: HostState): string {
  return `<div class="pad intro"><header><h1>How Review Desk works</h1><p class="mu">From a pull request to a merge, in three steps.</p></header>
    <ol class="steps">
      <li><b>Pick a pull request</b><span>Home lists them all, across your repositories. Each row says what’s wrong or waiting.</span></li>
      <li><b>Analyze it</b><span>Claude checks the review findings and failing checks, and lists the decisions that need you.</span></li>
      <li><b>Decide, then send</b><span>Your choices go to Claude as one request. Code changes come back for you to read before they’re pushed.</span></li>
    </ol>
    <div class="hact"><button type="button" class="btn primary" data-do="intro"${firstPr(h) ? '' : ' disabled'}>Open the first one that needs you</button><button type="button" class="btn" data-do="home">See all pull requests</button></div></div>`;
}

/* ---------- The brief ---------- */

const KIND: Record<DecisionKind, string> = { defect: 'Confirmed defect', dispute: 'Agents disagree', product: 'Product question', design: 'Design question', conflict: 'Branch conflict' };

/** What the developer has chosen so far, with anything still being typed laid over what the host has. */
function choicesNow(h: HostState): Choices {
  if (!h.pr || !typing.size) return h.choices;
  const key = `${prKey(h.pr)}|`;
  const notes = { ...h.choices.notes };
  for (const [k, v] of typing) if (k.startsWith(key)) notes[k.slice(key.length)] = v;
  return { ...h.choices, notes };
}

/** The one open row: what the reader last opened, else the first question still waiting on them. */
function openRow(pr: PrDetail, b: Brief, c: Choices): string {
  const set = view.open[prKey(pr)];
  if (set !== undefined) return set;
  return b.decisions.find((d) => !decided(d, c))?.id ?? '';
}

/** A code change as the agent has it ready: each file's hunks, added and removed lines marked. */
function diff(changes: BriefChange[]): string {
  return changes.map((c) => `<div class="diff"><div class="dpath">${esc(c.path)}</div>${parsePatch(c.patch).map((l) => (l.kind === 'gap' ? '' : `<div class="dl ${l.kind}"><span class="dn">${l.newNo ?? l.oldNo ?? ''}</span><span class="dm">${l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''}</span><span class="dt">${esc(l.text)}</span></div>`)).join('')}</div>`).join('');
}
/** How big a change is, for the row: "3 lines, 1 file". */
const size = (changes: BriefChange[]) => `${plural(changes.reduce((n, ch) => n + parsePatch(ch.patch).filter((l) => l.kind === 'add' || l.kind === 'del').length, 0), 'line')}, ${plural(changes.length, 'file')}`;

const evidence = (lines: BriefLine[]) => lines.map((l) => `<p class="ev">${l.who ? `<b>${esc(l.who)}</b> ` : ''}${esc(l.text)}</p>`).join('');

/**
 * Every row on the briefing is the same object, whether it's a question for the developer or something already
 * handled: what was found on the left, what happens about it in a column on the right, and the choices inside.
 * A caution has a line of its own under the title, so nothing beside the title ever moves it.
 */
function shell(id: string, open: boolean, o: { lead: string; title: string; sub: string; caution?: string; out: string; outSub: string; need?: boolean; chat?: boolean; body: string }): string {
  return `<div class="item" id="row-${esc(id)}"><button type="button" class="ih" data-row="${esc(id)}" aria-expanded="${open}">${o.lead}
    <span class="it"><span class="itt${o.need || open ? ' b' : ''}">${esc(o.title)}</span>${o.sub ? `<span class="its">${o.sub}</span>` : ''}${o.caution ? `<span class="itc">${oct(GH.alert)}${esc(o.caution)}</span>` : ''}</span>
    <span class="oc${o.need ? ' need' : ''}"><b>${esc(o.out)}</b>${o.outSub ? `<span>${esc(o.outSub)}</span>` : ''}</span>${o.chat ? `<span class="chat" role="img" aria-label="Asked in chat" title="Asked in chat">${oct(GH.comment)}</span>` : ''}<span class="tw${open ? ' open' : ''}">${I.chev}</span></button>${open ? o.body : ''}</div>`;
}

const radio = (attrs: string, on: boolean, title: string, detail: string, tag = '') => `<button type="button" role="radio" class="opt${on ? ' on' : ''}" aria-checked="${on}" ${attrs}><span class="radio"></span><span class="ot"><b>${esc(title)}</b>${detail ? `<span>${esc(detail)}</span>` : ''}</span>${tag ? `<span class="pill${tag === 'Recommended' ? '' : ' lean'}">${tag}</span>` : ''}</button>`;

function decisionRow(d: BriefDecision, c: Choices, open: boolean): string {
  const done = decided(d, c);
  const pick = pickOf(d, c);
  const yours = byYou(d, c);
  const showEv = view.evidence.includes(d.id);
  const asked = c.asked.includes(d.id);
  // An option whose change is ready can be read before it's picked.
  const change = (o: { id: string; changes?: BriefChange[] }) => {
    if (!o.changes) return '';
    const key = `${d.id}|${o.id}`;
    const shown = view.changes.includes(key);
    return `<button type="button" class="more sub" data-chg="${esc(key)}" aria-expanded="${shown}"><span class="tw${shown ? ' open' : ''}">${I.chev}</span>${shown ? 'Hide' : 'Show'} the change</button>${shown ? `<div class="sub">${diff(o.changes)}</div>` : ''}`;
  };
  const option = (id: string, title: string, detail: string, tag = '') => radio(`data-pick="${esc(d.id)}" data-option="${esc(id)}"`, pick === id, title, detail, tag);
  const body = `<div class="body">
    <div class="act${done ? '' : ' wait'}">
      ${d.why ? `<p>${esc(d.why)}</p>` : ''}${d.again ? `<p class="note">Raised again by ${esc(d.again)}.</p>` : ''}
      <div class="opts" role="radiogroup" aria-label="${esc(d.title)}">${d.options.map((o) => option(o.id, o.title, o.detail, o.recommended ? 'Recommended' : o.lean ? 'Claude leans this way' : '') + change(o)).join('')}${option(DISMISS, 'Not a problem', 'Nothing changes. Claude drafts a reply that says so.')}${option(OTHER, 'Something else', 'Tell Claude what to do instead.')}</div>
      ${pick === OTHER ? `<div class="field"><label for="note-${esc(d.id)}">Your instruction to Claude</label><textarea id="note-${esc(d.id)}" data-note="${esc(d.id)}" rows="2" placeholder="Say what Claude should do instead">${esc(c.notes[d.id] ?? '')}</textarea></div>` : ''}
    </div>
    <div class="foot">${d.evidence.length ? `<button type="button" class="more" data-ev="${esc(d.id)}" aria-expanded="${showEv}"><span class="tw${showEv ? ' open' : ''}">${I.chev}</span>${showEv ? 'Hide' : 'Show'} evidence${d.ref ? ` <span class="mono">${esc(d.ref)}</span>` : ''}</button>` : '<span></span>'}
      <span class="askrow">${asked ? '<span class="mu">Asked in chat</span>' : ''}<button type="button" class="lnk" data-ask="${esc(d.id)}">${asked ? 'Ask again' : 'Ask Claude about this'}</button></span></div>
    ${showEv ? `<div class="evs">${evidence(d.evidence)}</div>` : ''}
  </div>`;
  return shell(d.id, open, {
    lead: done ? `<span class="st ok">${I.check}</span>` : '<span class="st"><span class="dot"></span></span>',
    title: d.title,
    sub: [KIND[d.kind], d.severity != null ? `P${d.severity}` : '', esc(d.source)].filter(Boolean).join(' · '),
    out: done ? chosen(d, c)! : 'Your call', outSub: done ? (yours ? 'your choice' : 'recommended') : '', need: !done, chat: asked, body,
  });
}

/** The gate's verdict on a finding in a few words ("Ruled out", "Outside this pull request"), from the start of its outcome. */
const short = (outcome: string) => outcome.split(/ · |: |\. /)[0]!.trim().slice(0, 44);

function handledRow(x: BriefHandled, c: Choices, open: boolean): string {
  const ready = x.status === 'ready';
  const fix = x.kind === 'fix';
  const applied = x.status === 'applied';
  const own = ownPick(x, c);
  const isOver = over(x, c);
  const blank = own && !instructed(x, c);
  const who = x.evidence[0]?.who ?? '';
  const out = x.status === 'done' ? [fix ? 'Pushed' : 'Reply posted', '']
    : applied ? ['Read the change', 'not pushed yet']
    : blank ? ['Write your instruction', '']
    : own ? [c.notes[x.id]!.trim(), 'your choice']
    : isOver ? [fix ? 'Skip the fix' : 'Fix it instead', 'your choice']
    : fix ? ['Fix it', x.changes ? size(x.changes) : ''] : ['Reply', 'no code change'];
  const pick = (how: 'keep' | 'over' | 'other', on: boolean, title: string, detail: string, tag = '') => radio(`data-settle="${esc(x.id)}" data-how="${how}"`, on, title, detail, tag);
  const body = `<div class="body">${x.again ? `<p class="note">Raised again by ${esc(x.again)}. It stays settled unless you change it.</p>` : ''}${evidence(x.evidence)}
    ${x.changes ? `<div class="shown"><span class="sl">${applied ? 'The change, as made on your machine' : x.status === 'done' ? 'The change' : 'The change, if it goes ahead'}</span>${diff(x.changes)}</div>` : ''}
    ${x.reply ? `<div class="shown"><span class="sl">${x.status === 'done' ? 'The reply, as posted' : 'The reply, posted under your name'}</span><blockquote class="quote">${esc(x.reply)}</blockquote></div>` : ''}
    ${ready ? `<div class="act"><span class="sl">What Claude does</span><div class="opts" role="radiogroup" aria-label="What Claude does about: ${esc(x.title)}">
        ${pick('keep', !isOver && !own, fix ? 'Apply this fix' : 'Post this reply', fix ? 'On your machine. It comes back for you to read before it’s pushed.' : 'No code change.', 'Recommended')}
        ${pick('over', isOver, fix ? 'Skip it' : 'Fix it instead', fix ? 'Nothing changes. The finding stays open on GitHub.' : 'Claude drafts a fix and brings it back for you to read.')}
        ${pick('other', own, 'Something else', fix ? 'Tell Claude what to do instead.' : 'Tell Claude what to do, or how to reword the reply.')}</div>
        ${own ? `<div class="field"><label for="note-${esc(x.id)}">Your instruction to Claude</label><textarea id="note-${esc(x.id)}" data-note="${esc(x.id)}" rows="2" placeholder="Say what Claude should do instead">${esc(c.notes[x.id] ?? '')}</textarea></div>` : ''}</div>`
      : applied ? '<span class="hint">Read the change above. It is pushed only when you send it.</span>' : ''}</div>`;
  return shell(x.id, open, {
    lead: applied ? '<span class="st"><span class="dot"></span></span>' : `<span class="st ${isOver || own ? 'over' : 'ok'}">${isOver || own ? I.undo : I.check}</span>`,
    title: x.title,
    sub: [fix ? 'Confirmed' : esc(short(x.outcome)), who ? `raised by ${esc(who)}` : ''].filter(Boolean).join(' · '),
    ...(x.caution && x.status !== 'done' ? { caution: x.caution } : {}),
    out: out[0]!, outSub: `${x.again ? 'raised again · ' : ''}${out[1]}`.replace(/ · $/, ''), need: applied || blank, body,
  });
}

/**
 * What happens when the button is pressed, as a numbered list: what Claude does, what's left for the developer,
 * and the step that finishes the PR. The button sits on the list, so what it starts is what's written above it.
 */
function nextSteps(pr: PrDetail, b: Brief, c: Choices, h: HostState): string {
  const items = requestItems(b, c);
  const ready = b.handled.filter((x) => x.status === 'ready' && !over(x, c) && !ownPick(x, c));
  const unwritten = b.handled.filter((x) => ownPick(x, c) && !instructed(x, c)).length;
  const fixes = ready.filter((x) => x.kind === 'fix').length;
  const replies = ready.filter((x) => x.kind === 'reply');
  const warned = replies.filter((x) => x.caution).length;
  const reopened = b.handled.filter((x) => x.kind === 'reply' && over(x, c)).length;
  const made = b.decisions.filter((d) => decided(d, c));
  const own = b.handled.filter((x) => instructed(x, c)).length;
  const push = b.handled.filter((x) => x.status === 'applied').length;
  const needed = b.decisions.length - made.length;
  const step = (text: string, sub = '', cls = '') => `<li${cls ? ` class="${cls}"` : ''}><b>${esc(text)}</b>${sub ? `<span>${sub}</span>` : ''}</li>`;
  const steps = [
    fixes ? step(`Claude applies ${plural(fixes, 'fix', 'fixes')}`, 'On your machine. You read each change here before it’s pushed.') : '',
    ...(made.length > 3 ? [step(`Claude carries out ${plural(made.length, 'decision')}`)] : made.map((d) => step(`Claude: ${chosen(d, c)}`, esc(d.title)))),
    reopened ? step(`Claude drafts a fix for ${plural(reopened, 'finding')} you reopened`, 'It comes back here for you to read.') : '',
    own ? step(`Claude follows your instruction on ${plural(own, 'finding')}`) : '',
    replies.length ? step(`Claude posts ${plural(replies.length, 'reply', 'replies')}`, `Under your name, as shown above.${warned ? ` <span class="warn">${replies.length === 1 ? 'It has' : warned === replies.length ? 'Each has' : warned === 1 ? '1 has' : `${warned} have`} a caution to read first.</span>` : ''}`) : '',
    push ? step(`Claude pushes ${plural(push, 'change')} you’ve read`) : '',
    unwritten ? step(`You write your instruction for ${plural(unwritten, 'finding')}`, unwritten === 1 ? 'Nothing happens about it until you do.' : 'Nothing happens about them until you do.', 'you') : '',
    needed ? step(`You answer ${plural(needed, 'question')}`, needed === 1 ? 'It’s left out until you do.' : 'They’re left out until you do.', 'you') : '',
    pr.mine && pr.isDraft ? step('You mark it ready for review', 'Once the changes are pushed.', 'you') : !pr.mine && pr.myReview !== 'approved' ? step('You approve it, or request changes', '', 'you') : '',
  ].filter(Boolean).join('');
  const ok = canSend(b, c);
  const pushOnly = ok && items.every((i) => i.kind === 'push' || i.kind === 'open');
  const custom = tally(b, c).byYou > 0;
  const label = h.sentAt ? 'Send again' : pushOnly ? 'Push changes' : custom ? 'Send to Claude' : 'Go with the recommendations';
  const note = h.sentAt ? `Sent ${ago(h.sentAt)}. This page updates when Claude writes back.` : !ok ? 'Answer a question to have something to send.' : pushOnly ? 'Pushes only the changes you’ve read.' : 'Nothing is pushed until you’ve read it.';
  // Once the request is with Claude this PR waits on it, so the way on is the next one that needs you.
  const next = h.sentAt ? h.queue.filter((p) => p.state === 'open' && prKey(p) !== prKey(pr) && !h.working.includes(prKey(p)) && priority(p).section === 'you').sort(priorityOrder({ queue: h.queue, blockerLabels: h.blockerLabels }))[0] : undefined;
  return `<div class="dh sec"><h2>${h.sentAt ? 'With Claude now' : 'Suggested next steps'}</h2></div>
    <div class="items"><ol class="nsl">${steps}</ol><div class="of"><span class="hint">${note}</span><span class="ora"><button type="button" class="btn${h.sentAt ? '' : ' primary'}" data-do="send"${ok ? '' : ' disabled'}>${label}</button>${next ? `<button type="button" class="btn primary" data-pr="${esc(prKey(next))}">Next pull request</button>` : ''}</span></div></div>`;
}

/**
 * An analyzed PR reads as a briefing, top to bottom: the verdict first, then the questions only the developer
 * can answer, then everything already handled (each with what happens about it, changeable in one click), then
 * the next steps with the one button that starts them.
 */
function briefing(pr: PrDetail, b: Brief, h: HostState): string {
  const c = choicesNow(h);
  const t = tally(b, c);
  const open = openRow(pr, b, c);
  const calls = b.decisions.filter(isCall);
  const settled = b.decisions.filter((d) => !isCall(d));
  const fixes = b.handled.filter((x) => x.kind === 'fix');
  const replies = b.handled.filter((x) => x.kind !== 'fix');
  const count = settled.length + b.handled.length;
  const head = [b.verdict, t.needed ? `${plural(t.needed, 'question')} ${t.needed === 1 ? 'needs' : 'need'} your call` : 'Nothing needs your call'].filter(Boolean).join('. ');
  const stale = isStale(b, pr) ? '<p class="note warn">New commits were pushed after this was analyzed. <button type="button" class="lnk" data-do="prepare">Analyze again</button></p>' : '';
  return `<div class="vd"><h2>${esc(head)}.</h2>${b.overview ? `<p>${esc(b.overview)}</p>` : ''}</div>${stale}
    ${calls.length ? `<div class="dh sec"><h2>Needs your call</h2><span class="tally">${t.needed ? `<b class="need">${plural(t.needed, 'question')} to answer</b>` : 'All answered'}</span></div>
      <div class="items">${calls.map((d) => decisionRow(d, c, open === d.id)).join('')}</div>` : ''}
    ${count ? `<div class="dh sec"><h2 class="okh">${I.check}Handled for you</h2><span class="tally">${plural(count, 'finding')}${t.byYou - calls.filter((d) => decided(d, c)).length > 0 ? ` · ${t.byYou - calls.filter((d) => decided(d, c)).length} changed by you` : ''}</span></div>
      <p class="note">Nothing is needed from you unless you disagree. Open one to read it or change it.</p>
      <div class="items">${fixes.map((x) => handledRow(x, c, open === x.id)).join('')}${settled.map((d) => decisionRow(d, c, open === d.id)).join('')}${replies.map((x) => handledRow(x, c, open === x.id)).join('')}</div>` : ''}
    ${nextSteps(pr, b, c, h)}`;
}

const TONE_ICON: Record<Tone, string> = { ok: `<span class="st ok">${I.check}</span>`, bad: `<span class="st bad">${I.x}</span>`, warn: `<span class="st warn">${oct(GH.alert)}</span>`, run: '<span class="st"><span class="dot"></span></span>', muted: '<span class="st"><span class="dot quiet"></span></span>' };

const conflicted = (pr: PrDetail) => pr.mergeable === false || pr.mergeState === 'dirty';
type Step = 'merge' | 'codex' | 'codexwait' | 'ready' | 'depmerge' | 'update' | 'prepare' | 'done' | 'wait' | 'none';
/**
 * Before a PR is analyzed, the one main thing the page offers for it. Whatever it is, its button sits where the
 * thing it acts on is shown: asking Codex on Codex's row, updating the branch on the out-of-date row, analyzing
 * on the list of what's open. Only the steps that finish the PR (merge, approve, ready for review) are in the bar.
 * A draft of yours goes to agents first and people second. A new Codex round is never automatic, and after
 * AGENT_ROUNDS the next step is a person.
 */
function nextStep(pr: PrDetail, h: HostState): Step {
  const s = prStatus(pr);
  if (pr.state !== 'open') return 'none';
  if (mergeStanding(pr, h.queue, h.expected) === 'ready') return 'merge';
  if (pr.isDraft) {
    if (!pr.mine) return 'none';
    const r = codexRound(pr);
    if (r.waiting) return 'codexwait';
    if (r.done && (r.open || generalComments(pr).length)) return 'prepare';
    if (!r.done || (r.stale && r.done < AGENT_ROUNDS)) return 'codex';
    return 'ready';
  }
  if (isDependabot(pr) && !pr.mine && !conflicted(pr) && !pr.checks.failed && !pr.checks.pending && pr.reviewDecision !== 'changes_requested') return 'depmerge';
  if (s.label === 'Approved · behind base' && s.who === 'you') return 'update';
  if (s.who === 'you') return 'prepare';
  // You approved someone else's: they merge it. Merging is still there, but it isn't the job.
  if (!pr.mine && pr.myReview === 'approved') return 'done';
  return pr.mine ? 'wait' : 'none';
}
/** The comment that asks Codex for a review: the reader's own from settings when they have one. */
const codex = (h: HostState) => h.actions.find((a) => /codex/i.test(`${a.label} ${a.comment}`)) ?? { label: 'Request Codex review', comment: CODEX_ASK };

/** A comment's point in one line: no Markdown, no badge images, no P0–P3 marker (the row shows that itself). */
const gist = (t: string) => t.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/<[^>]+>/g, '').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim().replace(/^P[0-3]\b[\s:.-]*/i, '').slice(0, 160);
/** The summary as it will read on GitHub, near enough: headings and bold as bold, code as code. */
const plain = (md: string) => esc(md).replace(/^### (.+)$/gm, '<b>$1</b>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<span class="mono">$1</span>');
const sevTag = (n: number | null | undefined) => (n != null ? `<span class="sev${n === 0 ? ' bad' : n === 1 ? ' warn' : ''}">P${n}</span>` : '<span class="sev none"></span>');
const openLink = (url: string, what: string) => (url && /^https?:\/\/[^/]+\/./.test(url) ? `<button type="button" class="lnk" data-ext="${esc(url)}" aria-label="${esc(what)} on GitHub">Open${I.ext}</button>` : '');
const toggle = (key: string, on: boolean, what: string) => `<button type="button" class="btn sm" data-row="${esc(key)}" aria-expanded="${on}" aria-label="${on ? 'Hide' : 'Show'} ${esc(what)}">${on ? 'Hide' : 'Show'}<span class="tw${on ? ' open' : ''}">${I.chev}</span></button>`;

/**
 * A PR that hasn't been analyzed: what's fine in one line, then everything still open as one list. A row Claude
 * can take on has a checkbox, and the Analyze button sits on the list, so what it will do is what is ticked.
 * A row with its own next step (update the branch, open the PR below, view a log) carries that button itself.
 */
function openCard(pr: PrDetail, h: HostState): string {
  if (pr.state !== 'open') return `<div class="dh"><h2>${esc(prStatus(pr).label)}</h2></div>`;
  const key = prKey(pr);
  const step = nextStep(pr, h);
  const ready = mergeReadiness(pr, h.queue, h.user);
  const plan = analysisPlan(pr, h.expected);
  const skip = view.skip[key] ?? [];
  const shown = view.open[key] ?? '';
  const off = h.busy ? ' disabled' : '';
  const rows: string[] = [];
  let count = 0;
  const row = (lead: string, title: string, detail: string, acts = '', body = '', cls = '') => {
    if (!cls) count++;
    rows.push(`<div class="or${cls}"><div class="orh">${lead}<span class="ort"><b>${title}</b>${detail ? `<span>${detail}</span>` : ''}</span>${acts ? `<span class="ora">${acts}</span>` : ''}</div>${body}</div>`);
  };
  const tick = (it: PlanItem) => `<input type="checkbox" class="ck" data-skip="${esc(it.key)}"${skip.includes(it.key) ? '' : ' checked'} aria-label="Have Claude look at: ${esc(it.title)}">`;
  const planned = (kind: PlanItem['kind']) => plan.filter((it) => it.kind === kind);
  const log = (name: string, label: string) => { const r = pr.checkRuns.find((x) => x.name === name); return r?.url ? `<button type="button" class="lnk" data-ext="${esc(r.url)}" aria-label="${label} for ${esc(name)} on GitHub">${label}${I.ext}</button>` : ''; };

  const stack = ready.find((it) => it.key === 'stack');
  if (stack?.pr) row(TONE_ICON.warn, esc(stack.text), 'This pull request is stacked on it', `<button type="button" class="btn sm" data-pr="${esc(stack.pr)}">Open it</button>`);
  const base = ready.find((it) => it.key === 'base' && it.tone !== 'ok');
  if (base) row(TONE_ICON.warn, esc(base.text), 'Updating runs the checks again', conflicted(pr) ? '' : `<button type="button" class="btn${step === 'update' ? ' primary' : ' sm'}" data-do="update"${off}>Update branch</button>`);
  for (const it of [...planned('update'), ...planned('conflicts')]) row(tick(it), esc(it.title), esc(it.detail));
  for (const it of planned('check')) {
    const name = it.key.slice('check:'.length);
    const required = pr.checkRuns.find((r) => r.name === name)?.required;
    row(tick(it), esc(it.title), esc(it.detail), `${log(name, 'View log')}${required ? '' : `<button type="button" class="btn sm" data-expect="${esc(name)}">It’s expected</button>`}`);
  }
  // A check you called expected stays in sight, settled, with the way to take that back.
  for (const r of pr.checkRuns.filter((x) => h.expected.includes(x.name) && x.status === 'completed' && x.conclusion !== 'success' && x.conclusion !== 'neutral' && x.conclusion !== 'skipped')) {
    row(TONE_ICON.muted, `${esc(r.name)} is failing`, 'You said that’s expected', `${log(r.name, 'View log')}<button type="button" class="btn sm" data-expect="${esc(r.name)}">Undo</button>`, '', ' settled');
  }
  for (const r of pr.checkRuns.filter((x) => x.status !== 'completed')) row(TONE_ICON.run, esc(r.name), `Running · ${r.required ? 'required to merge' : 'not required to merge'}`, log(r.name, 'View run'));
  for (const it of planned('rereview')) row(tick(it), esc(it.title), esc(it.detail));
  for (const it of planned('threads')) {
    const threads = pr.conversation.flatMap((x) => (x.kind === 'thread' && !x.resolved ? [x] : [])).sort((a, b) => (a.severity ?? 9) - (b.severity ?? 9));
    const list = shown !== it.key ? '' : `<div class="fl">${threads.map((t) => `<div class="fi">${sevTag(t.severity)}<span class="fit"><span class="mono">${esc(t.path.split('/').pop())}${t.line ? `:${t.line}` : ''}</span><span>${esc(gist(t.comments[0]?.text ?? ''))}</span></span><span class="mu">${esc(t.comments[0]?.author ?? '')}</span>${openLink(t.comments[0]?.url ?? '', 'Open the thread')}</div>`).join('')}</div>`;
    row(tick(it), esc(it.title), esc(it.detail), toggle(it.key, shown === it.key, 'the threads'), list);
  }
  for (const it of planned('comments')) {
    const list = shown !== it.key ? '' : `<div class="fl">${generalComments(pr).map((c) => `<div class="fi"><span class="sev none"></span><span class="fit"><span>${esc(gist(c.text))}</span></span><span class="mu">${esc(c.author)}</span>${openLink(c.url, 'Open the comment')}</div>`).join('')}</div>`;
    row(tick(it), esc(it.title), esc(it.detail), toggle(it.key, shown === it.key, 'the comments'), list);
  }
  const approval = ready.find((it) => it.key === 'approval' && it.tone !== 'ok');
  // A draft isn't up for approval yet, so the missing approval isn't something that's open.
  if (approval && !pr.isDraft) row(TONE_ICON[approval.tone], esc(approval.text), '');

  const fine = ready.filter((it) => it.tone === 'ok' || (it.tone === 'muted' && it.key !== 'approval')).map((it) => esc(it.text));
  const picked = plan.filter((it) => !skip.includes(it.key)).length;
  const label = !plan.length ? 'Analyze this PR' : picked > 1 ? `Analyze these ${picked}` : picked ? 'Analyze this one' : 'Analyze';
  const says = !plan.length ? 'No review findings yet. Claude reviews the whole change and brings back decisions.' : picked ? 'Claude checks each one against the code and brings back decisions.' : 'Tick what Claude should look at.';
  const heading = count ? 'Still open' : step === 'merge' ? 'Ready to merge' : step === 'done' ? 'Your part is done' : 'Nothing is open';
  const under = count ? '' : step === 'merge' ? 'Nothing is left to decide.' : step === 'done' ? `${esc(pr.author)} merges it.` : '';
  return `<div class="dh"><h2>${heading}</h2>${count ? `<span class="tally"><b class="need">${plural(count, 'thing')}</b></span>` : ''}</div>${under ? `<p class="note">${under}</p>` : ''}
    ${fine.length ? `<p class="fine">${TONE_ICON.ok}<span>${fine.join(' · ')}</span></p>` : ''}
    <div class="items">${rows.join('')}<div class="of"><span class="hint">${says}</span><button type="button" class="btn${step === 'prepare' ? ' primary' : ''}" data-do="prepare"${plan.length && !picked ? ' disabled' : off}>${label}</button></div></div>`;
}

const SAID: Record<string, string> = { approved: 'Approved', changes_requested: 'Requested changes', commented: 'Commented', requested: 'Asked, hasn’t reviewed yet' };

/**
 * Everyone who has reviewed the PR or been asked to, agents and people alike, each with where their review stands.
 * A review is asked for on its reviewer's row. Your own Claude's findings stay private, listed under its row,
 * until you choose which to post. The last row is the summary of what was settled, for the next reviewer.
 */
function reviews(pr: PrDetail, h: HostState): string {
  if (pr.state !== 'open') return '';
  const step = nextStep(pr, h);
  const off = h.busy ? ' disabled' : '';
  const rows: string[] = [];
  const row = (lead: string, title: string, detail: string, acts = '', body = '') => rows.push(`<div class="or"><div class="orh">${lead}<span class="ort"><b>${title}</b>${detail ? `<span>${detail}</span>` : ''}</span>${acts ? `<span class="ora">${acts}</span>` : ''}</div>${body}</div>`);
  const av = (name: string) => `<span class="av">${esc(name.charAt(0).toUpperCase())}</span>`;
  const pick = (who: 'codex' | 'claude') => { const now = view.scope[who] ?? 'all'; return `<label class="btn pick sm" title="What the review looks at">${esc(SCOPES.find((x) => x.scope === now)!.label)}${I.down}<select data-scope="${who}" aria-label="What the review looks at">${SCOPES.map((x) => `<option value="${x.scope}"${x.scope === now ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>`; };
  const openBy = (login: string) => pr.conversation.filter((it) => it.kind === 'thread' && !it.resolved && it.comments[0]?.author === login).length;

  const r = codexRound(pr);
  if (r.done || r.waiting || pr.mine) {
    const detail = r.waiting ? `Reviewing${r.askedAt ? ` · asked ${ago(r.askedAt)}` : ''}` : !r.done ? 'Not asked yet'
      : [r.reviewedAt ? `Reviewed ${ago(r.reviewedAt)}` : 'Reviewed', r.done > AGENT_ROUNDS ? `${r.done} rounds` : `round ${r.done} of ${AGENT_ROUNDS}`, r.open ? `<span class="warn">${plural(r.open, 'finding')} open</span>` : 'nothing open', r.stale ? '<span class="warn">new commits since</span>' : '', r.done >= AGENT_ROUNDS ? 'time for a person' : ''].filter(Boolean).join(' · ');
    row(av('C'), 'Codex', detail, pr.mine && !r.waiting ? `${pick('codex')}<button type="button" class="btn${step === 'codex' && !h.brief ? ' primary' : ' sm'}" data-do="codex" title="Posts a comment on the pull request that asks Codex"${off}>${r.done ? 'Request another review' : 'Request review'}</button>` : '');
  }
  for (const p of pr.reviewers.filter((x) => !isCodex(x.login))) {
    const at = pr.conversation.flatMap((it) => (it.kind === 'review' && it.comment.author === p.login ? [it.comment.createdAt] : [])).at(-1);
    const n = openBy(p.login);
    const name = p.login === h.user ? 'You' : p.login;
    row(av(name), esc(name), [`${SAID[p.state] ?? ''}${at && p.state !== 'requested' ? ` ${ago(at)}` : ''}`, n ? `${plural(n, 'thread')} open` : ''].filter(Boolean).join(' · '));
  }
  const mine = h.drafts.filter((d) => !d.replyTo);
  const kept = mine.filter((d) => d.from === 'you' && !d.sent).length;
  const list = !mine.length ? '' : `<div class="fl">${mine.map((d) => `<div class="fi">${sevTag(d.severity)}<span class="fit"><span class="mono">${esc(d.path.split('/').pop())}${d.line ? `:${d.line}` : ''}</span><span>${esc(gist(d.body))}</span></span>${d.from === 'you' ? '<span class="mu">Kept</span>' : `<button type="button" class="btn sm" data-keep="${esc(d.id)}">Keep</button>`}<button type="button" class="btn sm" data-del="${esc(d.id)}" aria-label="Delete this finding">Delete</button></div>`).join('')}${kept ? `<div class="of"><span class="hint">Posted on GitHub under your name, as one review.</span><button type="button" class="btn" data-do="postkept"${off}>Post ${plural(kept, 'kept finding')}</button></div>` : ''}</div>`;
  row(av('Y'), 'Your Claude', mine.length ? `${plural(mine.length, 'finding')}, private until you post ${mine.length === 1 ? 'it' : 'them'}` : 'Not run. Its findings stay private until you post them', `${pick('claude')}<button type="button" class="btn sm" data-do="review">Review</button>`, list);

  const sum = h.brief ? summaryState(pr, h.brief, choicesNow(h), h.expected, h.user) : null;
  if (sum) {
    const words = view.summary ? `<div class="fl"><blockquote class="quote pre">${plain(sum.text.split('\n').slice(1).join('\n').trim())}</blockquote></div>` : '';
    row(`<span class="st">${I.reply}</span>`, 'Summary for reviewers', !sum.posted ? 'Not posted. One comment that says what was settled and why' : `Posted ${ago(sum.posted.at)} · ${sum.current ? 'up to date' : '<span class="warn">out of date</span>'}`,
      `<button type="button" class="btn sm" data-do="summary" aria-expanded="${view.summary}">${view.summary ? 'Hide' : 'Show'}<span class="tw${view.summary ? ' open' : ''}">${I.chev}</span></button>${sum.current ? '' : `<button type="button" class="btn sm" data-do="postsummary" title="Posts it on the pull request under your name"${off}>${sum.posted ? 'Update summary' : 'Post summary'}</button>`}`, words);
  }
  return `<div class="dh sec"><h2>Reviews</h2></div><div class="items">${rows.join('')}</div>`;
}

function about(pr: PrDetail, h: HostState): string {
  const c = pr.checks;
  const checks = c.failed ? `<span class="bad">${plural(c.failed, 'check')} failing</span>` : c.pending ? `<span class="warn">${plural(c.pending, 'check')} running</span>` : c.total ? `<span class="ok">${c.total} passed</span>` : '<span class="mu">None</span>';
  const summary = h.brief?.summary || pr.body.trim().split('\n')[0] || '';
  const fact = (k: string, v: string) => `<div class="fact"><dt>${k}</dt><dd>${v}</dd></div>`;
  return `<aside class="about" aria-label="About this pull request"><h2>About this pull request</h2>${summary ? `<p>${esc(summary)}</p>` : ''}
    <dl>${fact('Author', `<span class="av">${esc((pr.mine ? 'y' : pr.author).charAt(0).toUpperCase())}</span>${pr.mine ? 'you' : esc(pr.author)}`)}
      ${fact('Branch', `<button type="button" class="chip copy" data-do="copy" title="${copied ? 'Copied' : 'Copy branch name'}" aria-label="${copied ? 'Copied' : 'Copy branch name'}">${esc(pr.headRef)}${copied ? I.check : I.copy}</button><span class="mu">into</span><span class="chip">${esc(pr.baseRef)}</span>${pr.mergeState === 'behind' ? '<span class="warn">behind</span>' : ''}`)}
      ${fact('Changes', `<b class="ok">+${pr.additions}</b><b class="bad">−${pr.deletions}</b><span class="mu">in ${plural(pr.files.length, 'file')}</span>`)}
      ${fact('Checks', checks)}
      ${pr.linear ? fact('Issue', `<span class="chip">${esc(pr.linear.key)}</span>`) : ''}
      ${pr.milestone ? fact('Milestone', esc(pr.milestone.title)) : ''}</dl>
    <div class="fresh"><span role="status">${h.brief ? `Analyzed ${ago(h.brief.updatedAt)}` : h.updatedAt ? `Checked GitHub ${ago(h.updatedAt)}` : ''}</span><button type="button" class="lnk" data-do="refresh">${I.refresh}Refresh</button></div>
  </aside>`;
}

const REVIEWED: Record<string, string> = { approved: 'you approved it', changes_requested: 'you requested changes', commented: 'you commented' };

/**
 * Whose pull request it is and what's asked of you on it. It changes what every button here does: on yours, Claude
 * changes your branch; on someone else's, what you send becomes your review.
 */
function role(pr: PrDetail): string {
  const due = pr.milestone?.dueOn ? `<span>${esc(pr.milestone.title)} due ${new Date(pr.milestone.dueOn).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>` : '';
  if (pr.mine) return `<span class="av">Y</span><b>Your pull request</b>${due}`;
  const said = pr.myReview ? REVIEWED[pr.myReview] ?? '' : '';
  const asked = pr.state !== 'open' ? said.charAt(0).toUpperCase() + said.slice(1) : pr.reviewRequested ? `Review requested from you${pr.requestedAt ? ` ${ago(pr.requestedAt)}` : ''}` : pr.myReview ? `You’re reviewing it: ${REVIEWED[pr.myReview]}` : 'You’re reviewing it';
  return `<span class="av">${esc(pr.author.charAt(0).toUpperCase())}</span><b>${esc(pr.author)}’s pull request</b>${asked ? `<span>${asked}</span>` : ''}${due}`;
}

function brief(h: HostState): string {
  const pr = h.pr;
  if (!pr) {
    if (h.intro) return intro(h);
    // A pull request on its way in, or the very first load: nothing to list yet.
    if (h.loading && (h.view === 'pr' || !h.queue.length)) return '<div class="empty"><span class="spin"></span>Loading</div>';
    return home(h);
  }
  return `<div class="pad"><header class="ph"><div class="pt"><button type="button" class="lnk backl" data-do="home">${I.back}All pull requests</button><h1>${esc(pr.title)}</h1><p class="role">${role(pr)}</p></div><span class="pmeta"><button type="button" class="lnk mono" data-ext="${esc(pr.url)}" title="Open on GitHub" aria-label="Open ${esc(pr.repo)}#${pr.number} on GitHub">${esc(pr.repo)}#${pr.number}${I.ext}</button></span></header>
    <div class="cols"><div class="main">${h.brief ? briefing(pr, h.brief, h) : openCard(pr, h)}${reviews(pr, h)}</div>${about(pr, h)}</div></div>`;
}

/* ---------- Home: every pull request that involves you, across repositories, by what it needs ---------- */

/** Groups you act on start unfolded; the rest start folded, so the page opens on what needs you. */
const UNFOLDED = ['needs', 'mine', 'deps'];
const groupOpen = (bucket: string) => view.groups[bucket] ?? UNFOLDED.includes(bucket);
const TONE_CLASS: Record<Tone, string> = { bad: 'bad', warn: 'warn', ok: 'ok', run: '', muted: 'mu' };

/**
 * The same groups and the same words as the sidebar (queueGroups, prRow), with room for more: whose it is, which
 * repository, when it last changed. A row opens its pull request; the group of dependency updates carries the
 * one action that covers several pull requests at once.
 */
function home(h: HostState): string {
  const repos = [...new Set(h.queue.map((p) => p.repo))].sort();
  const repo = repos.includes(view.repo) ? view.repo : '';
  const shown = h.queue.filter((p) => (view.filter === 'mine' ? p.mine : view.filter === 'review' ? !p.mine : true) && (!repo || p.repo === repo));
  const desk = { outlook: h.outlook, working: h.working };
  const order = view.sort === 'updated' ? (a: PrSummary, b: PrSummary) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
    : view.sort === 'oldest' ? (a: PrSummary, b: PrSummary) => Date.parse(a.createdAt) - Date.parse(b.createdAt) : null;
  const openCount = h.queue.filter((p) => p.state === 'open').length;
  const row = (p: PrSummary) => {
    const r = prRow(p, h.queue, desk);
    const why = r.description || prStatus(p).label;
    const icon = p.state === 'merged' ? oct(GH.merged) : p.isDraft ? oct(GH.draft) : oct(GH.open);
    return `<button type="button" class="hr" data-pr="${esc(prKey(p))}"><span class="hi ${p.state === 'merged' ? 'merged' : p.isDraft ? 'mu' : TONE_CLASS[r.tone] || 'ok'}">${icon}</span>
      <span class="ht"><b>${esc(p.title)}</b><span class="hs"><span class="mono">${esc(repos.length > 1 ? `${p.repo.split('/')[1] ?? p.repo}#${p.number}` : `#${p.number}`)}</span><span>${p.mine ? 'yours' : `by ${esc(p.author)}`}</span><span class="${TONE_CLASS[r.tone]}">${esc(why)}</span></span></span>
      <span class="hu">${ago(p.updatedAt)}</span></button>`;
  };
  const clean = bulkMergeable(h.queue).length;
  const bulk = h.busy === 'bulk' && h.bulk ? `<button type="button" class="btn sm" disabled>Merging ${Math.min(h.bulk.done + 1, h.bulk.total)} of ${h.bulk.total}</button>`
    : clean ? `<button type="button" class="btn sm" data-do="bulk"${h.busy ? ' disabled' : ''}>Merge ${plural(clean, 'clean update')}</button>` : '';
  const groups = queueGroups(shown, h.blockerLabels).map((g) => {
    const on = groupOpen(g.bucket);
    const prs = order ? [...g.prs].sort(order) : g.prs;
    return `<section class="hgrp"><div class="hg"><button type="button" class="hgb" data-group="${g.bucket}" aria-expanded="${on}"><span class="tw${on ? ' open' : ''}">${I.chev}</span><b>${esc(g.label)}</b><span class="mu">${g.prs.length}</span></button>${g.bucket === 'deps' ? bulk : ''}</div>${on ? `<div class="items">${prs.map(row).join('')}</div>` : ''}</section>`;
  }).join('');
  const seg = (id: View['filter'], label: string) => `<button type="button" role="radio" aria-checked="${view.filter === id}" class="sg${view.filter === id ? ' on' : ''}" data-filter="${id}">${label}</button>`;
  const select = (id: string, label: string, options: [string, string][], now: string) => `<label class="btn pick sm">${esc(options.find(([v]) => v === now)?.[1] ?? label)}${I.down}<select id="${id}" aria-label="${label}">${options.map(([v, t]) => `<option value="${esc(v)}"${v === now ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  return `<div class="pad home"><header class="ph"><div class="pt"><h1>Your pull requests</h1><p class="role"><span>${openCount ? `${openCount} open${repos.length > 1 ? ` across ${repos.length} repositories` : repos[0] ? ` in ${esc(repos[0])}` : ''}` : 'None open'}</span></p></div>
      <div class="fresh"><span role="status">${h.loading ? '<span class="spin"></span>Checking GitHub' : h.updatedAt ? `Checked GitHub ${ago(h.updatedAt)}` : ''}</span><button type="button" class="lnk" data-do="refresh">${I.refresh}Refresh</button></div></header>
    ${h.notice ? `<div class="notice" role="status"><span>${esc(h.notice)}</span><button type="button" class="lnk" data-do="dismiss">Dismiss</button></div>` : ''}
    <div class="hc"><div class="seg" role="radiogroup" aria-label="Which pull requests">${seg('all', 'All')}${seg('mine', 'Yours')}${seg('review', 'To review')}</div>
      ${repos.length > 1 ? select('hrepo', 'Repository', [['', 'All repositories'], ...repos.map((x): [string, string] => [x, x.split('/')[1] ?? x])], repo) : ''}
      ${select('hsort', 'Order', [['next', 'What to do next'], ['updated', 'Recently updated'], ['oldest', 'Oldest first']], view.sort)}</div>
    ${groups || `<div class="empty">${h.queue.length ? 'Nothing matches.' : 'No open pull requests.'}</div>`}</div>`;
}

/* ---------- The bar along the bottom: the request and the one main button ---------- */

const VERB: Record<MergeMethod, string> = { squash: 'Squash and merge', merge: 'Merge pull request', rebase: 'Rebase and merge' };

function bar(h: HostState): string {
  const pr = h.pr;
  if (!pr || pr.state !== 'open') return '';
  const wrap = (inner: string) => `<div class="bar"><div class="barrow">${inner}</div></div>`;
  const method = view.method && pr.mergeMethods.includes(view.method) ? view.method : pr.mergeMethods[0] ?? 'squash';
  const b = h.brief;
  if (b) {
    // Analyzed: the request and its button are on the page, under the next steps. The bar keeps only what finishes
    // the PR, and a finishing step that would jump ahead of the request (ready for review, merge) waits until
    // there is nothing left to send.
    const busy = h.busy ? ' disabled' : '';
    const pending = canSend(b, choicesNow(h));
    const stand = pending ? null : mergeStanding(pr, h.queue, h.expected);
    const ready = pr.mine && pr.isDraft && !pending;
    const approve = !pr.mine && pr.myReview !== 'approved';
    if (!ready && !approve && !stand) return '';
    return wrap(`<b>${stand ? (stand === 'ready' ? 'Ready to merge' : 'Approved') : ready ? 'Draft' : 'Your review'}</b><span class="barnote">${stand === 'anyway' ? 'Some findings or checks are still open.' : ready ? 'Everything you sent has been carried out.' : ''}</span>
      ${approve ? `<button type="button" class="btn${pending ? '' : ' primary'}" data-do="approve"${busy}>Approve</button>` : ''}
      ${ready ? `<button type="button" class="btn primary" data-do="ready"${busy}>Ready for review</button>` : ''}
      ${stand ? `<button type="button" class="btn${stand === 'ready' ? ' primary' : ''}" data-do="merge" data-method="${method}"${busy}>${VERB[method]}</button>` : ''}`);
  }
  const step = nextStep(pr, h);
  if (step === 'merge') {
    return wrap(`<b>Ready to merge</b><span class="barnote">GitHub is checked again before merging.</span>
      ${pr.mergeMethods.length > 1 ? `<label class="btn pick" title="Choose a merge method">Method${I.down}<select id="method" aria-label="Merge method">${pr.mergeMethods.map((m) => `<option value="${m}"${m === method ? ' selected' : ''}>${VERB[m]}</option>`).join('')}</select></label>` : ''}
      <button type="button" class="btn primary" data-do="merge" data-method="${method}"${h.busy ? ' disabled' : ''}>${VERB[method]}</button>`);
  }
  // Not analyzed. The bar holds only what finishes the PR: merging, your verdict as a reviewer, taking a draft out
  // of draft, closing a dependency update. Everything else has its button where the thing it acts on is shown.
  const off = h.busy ? ' disabled' : '';
  const btn = (label: string, attrs: string, primary = false) => `<button type="button" class="btn${primary ? ' primary' : ''}" ${attrs}${off}>${label}</button>`;
  const r = codexRound(pr);
  const dep = isDependabot(pr) && !pr.mine;
  const closeDep = dep ? btn('Close this update', 'data-do="closedep"') : '';
  const ready = (primary = false) => btn('Ready for review', 'data-do="ready"', primary);
  if (step === 'codex') return wrap(`<b>Draft</b><span class="barnote">${r.stale ? 'New commits since Codex reviewed.' : 'Agents review first, then people.'}</span>${ready()}`);
  if (step === 'codexwait') return wrap(`<b>Codex is reviewing</b><span class="barnote">${r.askedAt ? `Asked ${ago(r.askedAt)}. ` : ''}Its findings show up here.</span>${ready()}`);
  if (step === 'ready') return wrap(`<b>Draft</b><span class="barnote">${r.done >= AGENT_ROUNDS ? `${r.done} agent rounds done. Time for a person.` : 'Codex reviewed. Nothing is open.'}</span>${ready(true)}`);
  if (step === 'depmerge') return wrap(`<b>Dependabot update</b><span class="barnote">Checks passed and nothing conflicts.</span>${closeDep}${btn('Approve and merge', `data-do="approvemerge" data-method="${method}"`, true)}`);
  if (step === 'done') return wrap(`<b>Approved</b><span class="barnote">Your part is done. ${esc(pr.author)} merges it.</span>${mergeBlocker(pr, h.queue) ? '' : btn(VERB[method], `data-do="merge" data-method="${method}"`)}`);
  if (step !== 'prepare') return '';
  if (rcOpen && !pr.mine) {
    return wrap(`<label class="rcl" for="rc"><b>What needs to change?</b></label><textarea id="rc" class="rc" rows="2" aria-label="What needs to change">${esc(rcText)}</textarea>
      ${btn('Cancel', 'data-do="rccancel"')}<button type="button" class="btn primary" data-do="rcsend"${rcText.trim() && !h.busy ? '' : ' disabled'}>Request changes</button>`);
  }
  // Dependabot can't act on a review, so its updates get merge or close, never "request changes".
  const review = !pr.mine && !dep && pr.myReview !== 'approved' ? btn('Request changes', 'data-do="rc"') + btn('Approve', 'data-do="approve"') : '';
  // GitHub would allow the merge, but something is still open: it's offered quietly, and names what's open before it runs.
  const anyway = mergeStanding(pr, h.queue, h.expected) === 'anyway' ? btn(VERB[method], `data-do="merge" data-method="${method}" title="You’re told what is still open, and asked to confirm"`) : '';
  const buttons = `${closeDep}${pr.mine && pr.isDraft ? ready() : ''}${review}${anyway}`;
  if (!buttons) return '';
  return wrap(`<b>${anyway ? 'Approved' : !pr.mine && !dep ? 'Your review' : esc(prStatus(pr).label)}</b><span class="barnote">${anyway ? 'Some things are still open.' : ''}</span>${buttons}`);
}

/* ---------- Render ---------- */

const SCROLLERS = ['.scroll'];

function render(): void {
  if (!host) return;
  const h = host;
  // Redrawing replaces everything: keep each scrolling area where it was, and the text box being typed in.
  const scrolls = SCROLLERS.map((sel) => app.querySelector<HTMLElement>(sel)?.scrollTop ?? 0);
  const active = document.activeElement instanceof HTMLTextAreaElement ? { id: document.activeElement.id, at: document.activeElement.selectionStart } : null;
  const err = h.error ? `<div class="err" role="alert">${esc(h.error)}<button type="button" class="btn" data-do="refresh">Try again</button></div>` : '';
  app.innerHTML = `<div class="rd"><main class="pane"><div class="scroll">${err}${brief(h)}</div>${bar(h)}</main></div>`;
  SCROLLERS.forEach((sel, i) => { const el = app.querySelector<HTMLElement>(sel); if (el && scrolls[i]) el.scrollTop = scrolls[i]!; });
  if (active?.id) {
    const el = document.getElementById(active.id) as HTMLTextAreaElement | null;
    if (el) { el.focus(); el.setSelectionRange(active.at, active.at); }
  }
}

/* ---------- Events ---------- */

window.addEventListener('message', (e: MessageEvent<ToWebview>) => {
  const msg = e.data;
  if (msg.type === 'state') {
    host = msg.state;
    // What was typed has reached the host once its notes say the same.
    for (const [k, v] of typing) { const [pr, id] = k.split('|'); if (host.pr && pr === prKey(host.pr) && host.choices.notes[id ?? ''] === v) typing.delete(k); }
    render();
  } else if (msg.type === 'toast') {
    const t = document.getElementById('toast')!;
    t.textContent = msg.text;
    t.classList.add('show');
    clearTimeout((t as unknown as { timer?: number }).timer);
    // Long enough to read: about a second per 20 characters, between 2.5 and 8 seconds.
    (t as unknown as { timer?: number }).timer = window.setTimeout(() => t.classList.remove('show'), Math.min(8000, Math.max(2500, msg.text.length * 50)));
  }
});

let noteTimer: number | undefined;
document.addEventListener('input', (e) => {
  const t = e.target as HTMLTextAreaElement;
  if (t.id === 'rc') { rcText = t.value; render(); return; }
  const id = t.dataset?.note;
  if (!id || !host?.pr) return;
  typing.set(`${prKey(host.pr)}|${id}`, t.value);
  // The row and the bar follow what's typed at once; the host hears a moment after typing stops.
  render();
  clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => send({ type: 'note', decision: id, text: t.value }), 300);
});

document.addEventListener('change', (e) => {
  const t = e.target as HTMLSelectElement & HTMLInputElement;
  if (t.id === 'method') save({ method: t.value as MergeMethod });
  else if (t.id === 'hrepo') save({ repo: t.value });
  else if (t.id === 'hsort') save({ sort: t.value as View['sort'] });
  else if (t.dataset.scope) save({ scope: { ...view.scope, [t.dataset.scope]: t.value as ReviewScope } });
  else if (t.dataset.skip && host?.pr) {
    const key = prKey(host.pr);
    const was = view.skip[key] ?? [];
    save({ skip: { ...view.skip, [key]: t.checked ? was.filter((k) => k !== t.dataset.skip) : [...was, t.dataset.skip] } });
  }
});

document.addEventListener('click', (e) => {
  const t = (e.target as HTMLElement).closest<HTMLElement>('[data-pr],[data-group],[data-filter],[data-expect],[data-keep],[data-del],[data-row],[data-pick],[data-over],[data-ev],[data-chg],[data-ask],[data-settle],[data-ext],[data-do]');
  if (!t || (t as HTMLButtonElement).disabled || !host) return;
  const d = t.dataset;
  const pr = host.pr;
  if (d.pr) { if (!pr || prKey(pr) !== d.pr) send({ type: 'openPr', key: d.pr }); }
  else if (d.group) save({ groups: { ...view.groups, [d.group]: !groupOpen(d.group) } });
  else if (d.filter) save({ filter: d.filter as View['filter'] });
  else if (d.expect) send({ type: 'expectCheck', name: d.expect });
  else if (d.keep) send({ type: 'keepDraft', id: d.keep });
  else if (d.del) send({ type: 'deleteDraft', id: d.del });
  else if (d.row && pr) save({ open: { ...view.open, [prKey(pr)]: (host.brief ? openRow(pr, host.brief, choicesNow(host)) : view.open[prKey(pr)] ?? '') === d.row ? '' : d.row } });
  else if (d.settle && d.how) send({ type: 'settle', id: d.settle, how: d.how as 'keep' | 'over' | 'other' });
  else if (d.pick && d.option && pr && host.brief) {
    // The recommendation is already in force: pressing it again changes nothing.
    const at = host.brief.decisions.find((x) => x.id === d.pick);
    if (at && !host.choices.picks[at.id] && pickOf(at, host.choices) === d.option) return;
    // Keep the row open on "Something else" (there's an instruction to write); otherwise let it move on to the next decision.
    const open = { ...view.open };
    if (d.option === OTHER) open[prKey(pr)] = d.pick; else delete open[prKey(pr)];
    view = { ...view, open };
    vscode.setState(view);
    send({ type: 'pick', decision: d.pick, option: d.option });
  }
  else if (d.over) send({ type: 'overrule', id: d.over });
  else if (d.ev) save({ evidence: view.evidence.includes(d.ev) ? view.evidence.filter((k) => k !== d.ev) : [...view.evidence, d.ev] });
  else if (d.chg) save({ changes: view.changes.includes(d.chg) ? view.changes.filter((k) => k !== d.chg) : [...view.changes, d.chg] });
  else if (d.ask) send({ type: 'ask', decision: d.ask });
  else if (d.ext) send({ type: 'openExternal', url: d.ext });
  else if (d.do === 'send') send({ type: 'sendRequest' });
  else if (d.do === 'prepare') send({ type: 'prepareBrief', skip: pr ? view.skip[prKey(pr)] ?? [] : [] });
  else if (d.do === 'home') send({ type: 'back' });
  else if (d.do === 'bulk') send({ type: 'mergeDependabot' });
  else if (d.do === 'dismiss') send({ type: 'dismissNotice' });
  else if (d.do === 'codex') send({ type: 'comment', body: codexAsk(view.scope.codex ?? 'all', codex(host).comment) });
  else if (d.do === 'review') send({ type: 'reviewWithAgent', scope: view.scope.claude ?? 'all' });
  else if (d.do === 'postkept') send({ type: 'submitReview', event: 'COMMENT', body: '' });
  else if (d.do === 'summary') save({ summary: !view.summary });
  else if (d.do === 'postsummary') send({ type: 'postSummary' });
  else if (d.do === 'intro') send({ type: 'introDone', open: true });
  else if (d.do === 'update') send({ type: 'updateBranch' });
  else if (d.do === 'ready') send({ type: 'markReady' });
  else if (d.do === 'approve') send({ type: 'approve' });
  else if (d.do === 'approvemerge') send({ type: 'approveMerge', method: (d.method as MergeMethod) ?? 'squash' });
  else if (d.do === 'closedep') send({ type: 'closeDependabot' });
  else if (d.do === 'rc') { rcOpen = true; render(); document.getElementById('rc')?.focus(); }
  else if (d.do === 'rccancel') { rcOpen = false; render(); }
  else if (d.do === 'rcsend' && rcText.trim()) { send({ type: 'submitReview', event: 'REQUEST_CHANGES', body: rcText.trim() }); rcOpen = false; rcText = ''; render(); }
  else if (d.do === 'merge') send({ type: 'merge', method: (d.method as MergeMethod) ?? 'squash' });
  else if (d.do === 'refresh') send({ type: 'refresh' });
  else if (d.do === 'scope') send({ type: 'switchRepository' });
  else if (d.do === 'copy' && pr) {
    void navigator.clipboard?.writeText(pr.headRef).catch(() => {});
    copied = true;
    render();
    window.setTimeout(() => { copied = false; render(); }, 1600);
  }
});

send({ type: 'ready' });
