import { canSend, chosen, decided, isStale, requestItems, tally, type RequestItem } from '../src/brief';
import { OTHER, prKey } from '../src/protocol';
import type { Brief, BriefDecision, BriefHandled, BriefLine, Choices, DecisionKind, FromWebview, HostState, MergeMethod, PrDetail, PrSummary, ToWebview } from '../src/protocol';
import { mergeBlocker, mergeReadiness, plural, priority, priorityOrder, prStatus, type Tone } from '../src/status';

// The webview only renders. Everything it knows comes from the host's state messages; what it remembers on
// its own is view state (how the list is grouped, which row is open) and text still being typed.
//
// One screen: the pull request list on the left, the selected PR's brief beside it, and the request in a bar
// along the bottom.

interface VsCodeApi { postMessage(msg: FromWebview): void; getState(): unknown; setState(s: unknown): void }
declare function acquireVsCodeApi(): VsCodeApi;
const vscode = acquireVsCodeApi();

type Group = 'priority' | 'repo' | 'milestone';
interface View {
  group: Group;
  /** Sections of the list the reader folded, by key. */
  closed: string[];
  /** The one open row of each PR's Decisions list, by PR key; '' when all are folded. Unset means the default. */
  open: Record<string, string>;
  /** Decisions whose evidence is showing. */
  evidence: string[];
  /** The request bar's item list is showing. */
  bar: boolean;
  method: MergeMethod | null;
}

let host: HostState | null = null;
const saved = vscode.getState() as Partial<View> | undefined;
let view: View = { group: 'priority', closed: ['merged'], open: {}, evidence: [], bar: false, method: null, ...(saved && typeof saved === 'object' && 'group' in saved ? saved : {}) };
/** Instructions being typed, by "PR key|decision id": shown at once, sent to the host a moment later. */
const typing = new Map<string, string>();
let copied = false;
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
};
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function ago(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${plural(h, 'hour')} ago` : `${plural(Math.round(h / 24), 'day')} ago`;
}

const short = (repo: string) => repo.split('/')[1] ?? repo;
const needsYou = (p: PrSummary) => priority(p).section === 'you';

/* ---------- The list ---------- */

interface Section { key: string; name: string; mono: boolean; prs: PrSummary[]; showNeed: boolean }

function sections(h: HostState): Section[] {
  const order = priorityOrder({ queue: h.queue, blockerLabels: h.blockerLabels });
  const sorted = (prs: PrSummary[]) => [...prs].sort(order);
  const open = h.queue.filter((p) => p.state === 'open');
  const merged = h.queue.filter((p) => p.state === 'merged');
  const tail = merged.length ? [{ key: 'merged', name: 'Merged', mono: false, prs: sorted(merged), showNeed: false }] : [];
  if (view.group === 'repo') {
    const repos = [...new Set(open.map((p) => p.repo))].sort((a, b) => a.localeCompare(b));
    return [...repos.map((r) => ({ key: `repo:${r}`, name: short(r), mono: true, prs: sorted(open.filter((p) => p.repo === r)), showNeed: true })), ...tail];
  }
  if (view.group === 'milestone') {
    const titles = [...new Set(open.flatMap((p) => (p.milestone ? [p.milestone.title] : [])))];
    const none = open.filter((p) => !p.milestone);
    return [
      ...titles.map((m) => ({ key: `ms:${m}`, name: m, mono: false, prs: sorted(open.filter((p) => p.milestone?.title === m)), showNeed: true })),
      ...(none.length ? [{ key: 'ms:', name: 'No milestone', mono: false, prs: sorted(none), showNeed: true }] : []),
      ...tail,
    ];
  }
  return [
    { key: 'need', name: 'Needs you', mono: false, prs: sorted(open.filter(needsYou)), showNeed: false },
    { key: 'quiet', name: 'No action needed', mono: false, prs: sorted(open.filter((p) => !needsYou(p))), showNeed: false },
    ...tail,
  ];
}

const MARK: Record<Tone, { d: string; cls: string } | null> = {
  bad: { d: GH.alert, cls: 'bad' }, warn: { d: GH.dot, cls: 'warn' }, run: { d: GH.dot, cls: 'warn' }, ok: { d: GH.check, cls: 'ok' }, muted: null,
};

function row(p: PrSummary, h: HostState): string {
  const s = prStatus(p);
  const need = needsYou(p);
  const on = !!h.pr && prKey(h.pr) === prKey(p);
  const state = p.state === 'merged' ? 'merged' : p.isDraft ? 'draft' : 'open';
  const lead = { open: 'Open', draft: 'Draft', merged: 'Merged' }[state];
  const mark = MARK[s.tone] ?? (p.unresolvedThreads ? { d: GH.comment, cls: '' } : null);
  const meta = need ? `${p.mine ? 'yours' : p.author} · ${ago(p.updatedAt)}` : s.label;
  return `<button type="button" class="row${on ? ' on' : ''}" data-pr="${esc(prKey(p))}" aria-pressed="${on}">
    <span class="lead ${state}" role="img" aria-label="${lead} pull request">${oct(GH[state])}</span>
    <span class="rt"><span class="t${need ? ' b' : ''}">${esc(p.title)}</span>${need ? `<span class="ask" title="${esc(s.label)}">${esc(s.label)}</span>` : ''}
      <span class="meta"><span class="ref">${esc(short(p.repo))}#${p.number}</span><span class="m">${esc(meta)}</span>${mark ? `<span class="mark ${mark.cls}" role="img" aria-label="${esc(s.label)}" title="${esc(s.label)}">${oct(mark.d)}</span>` : ''}</span></span>
  </button>`;
}

const GROUPS: Record<Group, string> = { priority: 'Priority', repo: 'Repository', milestone: 'Milestone' };

function listPane(h: HostState): string {
  const body = sections(h).map((sec) => {
    const open = !view.closed.includes(sec.key);
    const nn = sec.prs.filter(needsYou).length;
    return `<div class="sec"><button type="button" class="sh" data-sec="${esc(sec.key)}" aria-expanded="${open}"><span class="sn${sec.mono ? ' mono' : ''}">${esc(sec.name)}</span><span class="sc">${sec.prs.length}</span>${sec.showNeed && nn ? `<span class="need">${nn} ${nn === 1 ? 'needs' : 'need'} you</span>` : ''}<span class="grow"></span><span class="tw${open ? ' open' : ''}">${I.chev}</span></button>
      ${open ? sec.prs.map((p) => row(p, h)).join('') + (sec.prs.length ? '' : '<span class="none">No pull requests here.</span>') : ''}</div>`;
  }).join('');
  return `<nav class="list" aria-label="Pull requests">
    <div class="lhead"><span class="brand">Review Desk</span><label class="ctl" title="Group the list">${I.group}Group: ${GROUPS[view.group]}<select id="group" aria-label="Group pull requests by">${(Object.keys(GROUPS) as Group[]).map((g) => `<option value="${g}"${g === view.group ? ' selected' : ''}>${GROUPS[g]}</option>`).join('')}</select></label></div>
    <button type="button" class="scope" data-do="scope" title="Choose what to review">${esc(h.scope)}${h.sample ? ' · sample' : ''}</button>
    ${h.loading && !h.queue.length ? '<span class="none"><span class="spin"></span>Loading pull requests</span>' : body || '<span class="none">No open pull requests.</span>'}
  </nav>`;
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

/** The one open row: what the reader last opened, else the first decision still waiting on them. */
function openRow(pr: PrDetail, b: Brief, c: Choices): string {
  const set = view.open[prKey(pr)];
  if (set !== undefined) return set;
  return b.decisions.find((d) => !decided(d, c))?.id ?? '';
}

const evidence = (lines: BriefLine[]) => lines.map((l) => `<p class="ev">${l.who ? `<b>${esc(l.who)}</b> ` : ''}${esc(l.text)}</p>`).join('');

function decisionRow(d: BriefDecision, c: Choices, open: boolean): string {
  const done = decided(d, c);
  const pick = c.picks[d.id];
  const said = chosen(d, c);
  const option = (id: string, title: string, detail: string, rec: boolean) => `<button type="button" role="radio" class="opt${pick === id ? ' on' : ''}${rec ? ' rec' : ''}" aria-checked="${pick === id}" data-pick="${esc(d.id)}" data-option="${esc(id)}"><span class="radio"></span><span class="ot"><b>${esc(title)}</b><span>${esc(detail)}</span></span>${rec ? '<span class="pill">Recommended</span>' : ''}</button>`;
  const showEv = view.evidence.includes(d.id);
  const body = !open ? '' : `<div class="body">
    <div class="kind"><b>${KIND[d.kind]}</b>${d.severity != null ? `<span class="sev">P${d.severity}</span>` : ''}<span>${esc(d.source)}</span></div>
    <div class="act${done ? '' : ' wait'}">
      ${d.why ? `<p>${esc(d.why)}</p>` : ''}
      <div class="opts" role="radiogroup" aria-label="${esc(d.title)}">${d.options.map((o) => option(o.id, o.title, o.detail, !!o.recommended)).join('')}${option(OTHER, 'Something else', 'Tell Claude what to do instead.', false)}</div>
      ${pick === OTHER ? `<div class="field"><label for="note-${esc(d.id)}">Your instruction to Claude</label><textarea id="note-${esc(d.id)}" data-note="${esc(d.id)}" rows="2" placeholder="Say what Claude should do instead">${esc(c.notes[d.id] ?? '')}</textarea></div>` : ''}
    </div>
    ${d.evidence.length ? `<button type="button" class="more" data-ev="${esc(d.id)}" aria-expanded="${showEv}"><span class="tw${showEv ? ' open' : ''}">${I.chev}</span>${showEv ? 'Hide' : 'Show'} evidence${d.ref ? ` <span class="mono">${esc(d.ref)}</span>` : ''}</button>${showEv ? `<div class="evs">${evidence(d.evidence)}</div>` : ''}` : ''}
  </div>`;
  return `<div class="item" id="row-${esc(d.id)}"><button type="button" class="ih" data-row="${esc(d.id)}" aria-expanded="${open}">
    ${done ? `<span class="st ok">${I.check}</span>` : '<span class="st"><span class="dot"></span></span>'}
    <span class="it${!done || open ? ' b' : ''}">${esc(d.title)}</span><span class="out${done ? '' : ' need'}">${done ? `You · ${esc(said)}` : 'Decision needed'}</span><span class="tw${open ? ' open' : ''}">${I.chev}</span></button>${body}</div>`;
}

function handledRow(x: BriefHandled, c: Choices, open: boolean): string {
  const over = c.overruled.includes(x.id);
  const fix = x.kind === 'fix';
  const body = !open ? '' : `<div class="body">${evidence(x.evidence)}
    <div class="hact"><button type="button" class="btn" data-over="${esc(x.id)}">${over ? 'Undo' : fix ? 'Skip this fix' : 'Reopen finding'}</button>${over ? `<span class="hint">${fix ? 'Claude won’t change this. The finding stays open on GitHub.' : 'Claude will draft a fix and bring it back for your decision.'}</span>` : ''}</div></div>`;
  return `<div class="item" id="row-${esc(x.id)}"><button type="button" class="ih" data-row="${esc(x.id)}" aria-expanded="${open}">
    <span class="st ${over ? 'over' : 'ok'}">${over ? I.undo : I.check}</span>
    <span class="it${open ? ' b' : ''}">${esc(x.title)}</span><span class="out">${over ? (fix ? 'You · Skipped' : 'You · Reopened') : esc(x.outcome)}</span><span class="tw${open ? ' open' : ''}">${I.chev}</span></button>${body}</div>`;
}

function decisions(pr: PrDetail, b: Brief, h: HostState): string {
  const c = choicesNow(h);
  const t = tally(b, c);
  const open = openRow(pr, b, c);
  const rest = [t.handled ? `${t.handled} handled for you` : '', t.byYou ? `${t.byYou} decided by you` : ''].filter(Boolean).join(' · ');
  const notes = [
    h.sentAt ? `<p class="note">Sent to Claude ${ago(h.sentAt)}. This brief updates when Claude writes back.</p>` : '',
    isStale(b, pr) ? '<p class="note warn">New commits were pushed after this brief was written. <button type="button" class="lnk" data-do="prepare">Ask Claude to update it</button></p>' : '',
  ].join('');
  return `<div class="dh"><h2>Decisions</h2><span class="tally">${rest}${rest && t.needed ? ' · ' : ''}${t.needed ? `<b class="need">${plural(t.needed, 'decision')} needed</b>` : ''}</span></div>${notes}
    <div class="items">${b.decisions.map((d) => decisionRow(d, c, open === d.id)).join('')}${b.handled.map((x) => handledRow(x, c, open === x.id)).join('')}</div>`;
}

const TONE_ICON: Record<Tone, string> = { ok: `<span class="st ok">${I.check}</span>`, bad: `<span class="st bad">${I.x}</span>`, warn: `<span class="st warn">${oct(GH.alert)}</span>`, run: '<span class="st"><span class="dot"></span></span>', muted: '<span class="st"><span class="dot quiet"></span></span>' };

const isReady = (pr: PrDetail, h: HostState) => { const s = prStatus(pr); return s.label === 'Ready to merge' && s.who === 'you' && !mergeBlocker(pr, h.queue); };

/** A PR with no brief: what state it's in, and GitHub's merge conditions as one list. */
function statusCard(pr: PrDetail, h: HostState): string {
  const s = prStatus(pr);
  const mine = s.who === 'you' && pr.state === 'open';
  const ready = isReady(pr, h);
  const text = pr.state === 'merged' ? '' : ready ? 'Nothing is left to decide.' : mine ? 'No brief yet. Claude checks each review finding against the code and sorts out what needs you.' : '';
  return `<section class="card"><span class="lbl${mine ? ' need' : ''}">${mine ? 'Action needed' : 'No action needed'}</span><h2>${esc(s.label)}</h2>${text ? `<p>${text}</p>` : ''}
    ${pr.state === 'open' ? `<div class="conds">${mergeReadiness(pr, h.queue, h.user).map((it) => `<div class="cond">${TONE_ICON[it.tone]}<span>${esc(it.text)}</span></div>`).join('')}</div>` : ''}</section>`;
}

function about(pr: PrDetail, h: HostState): string {
  const c = pr.checks;
  const checks = c.failed ? `<span class="bad">${plural(c.failed, 'check')} failing</span>` : c.pending ? `<span class="warn">${plural(c.pending, 'check')} running</span>` : c.total ? `<span class="ok">${c.total} passed</span>` : '<span class="mu">None</span>';
  const review = mergeReadiness(pr, h.queue, h.user).find((it) => it.key === 'approval');
  const summary = h.brief?.summary || pr.body.trim().split('\n')[0] || '';
  const fact = (k: string, v: string) => `<div class="fact"><dt>${k}</dt><dd>${v}</dd></div>`;
  return `<aside class="about" aria-label="About this pull request"><h2>About this pull request</h2>${summary ? `<p>${esc(summary)}</p>` : ''}
    <dl>${fact('Author', `<span class="av">${esc((pr.mine ? 'y' : pr.author).charAt(0).toUpperCase())}</span>${pr.mine ? 'you' : esc(pr.author)}`)}
      ${fact('Branch', `<button type="button" class="chip copy" data-do="copy" title="${copied ? 'Copied' : 'Copy branch name'}" aria-label="${copied ? 'Copied' : 'Copy branch name'}">${esc(pr.headRef)}${copied ? I.check : I.copy}</button><span class="mu">into</span><span class="chip">${esc(pr.baseRef)}</span>${pr.mergeState === 'behind' ? '<span class="warn">behind</span>' : ''}`)}
      ${fact('Changes', `<b class="ok">+${pr.additions}</b><b class="bad">−${pr.deletions}</b><span class="mu">in ${plural(pr.files.length, 'file')}</span>`)}
      ${fact('Checks', checks)}
      ${review ? fact('Review', esc(review.text)) : ''}
      ${pr.linear ? fact('Issue', `<span class="chip">${esc(pr.linear.key)}</span>`) : ''}
      ${pr.milestone ? fact('Milestone', esc(pr.milestone.title)) : ''}</dl>
    <div class="fresh"><span role="status">${h.brief ? `Brief updated ${ago(h.brief.updatedAt)}` : h.updatedAt ? `Checked GitHub ${ago(h.updatedAt)}` : ''}</span><button type="button" class="lnk" data-do="refresh">${I.refresh}Refresh</button></div>
  </aside>`;
}

function brief(h: HostState): string {
  const pr = h.pr;
  if (!pr) return h.loading ? '<div class="empty"><span class="spin"></span>Loading</div>' : '<div class="empty">Choose a pull request from the list.</div>';
  return `<div class="pad"><header class="ph"><h1>${esc(pr.title)}</h1><span class="pmeta">${pr.mine ? '' : `<span>${esc(pr.author)}’s</span>`}<button type="button" class="lnk mono" data-ext="${esc(pr.url)}" title="Open on GitHub" aria-label="Open ${esc(pr.repo)}#${pr.number} on GitHub">${esc(pr.repo)}#${pr.number}${I.ext}</button></span></header>
    <div class="cols"><div class="main">${h.brief ? decisions(pr, h.brief, h) : statusCard(pr, h)}</div>${about(pr, h)}</div></div>`;
}

/* ---------- The bar along the bottom: the request and the one main button ---------- */

const VERB: Record<MergeMethod, string> = { squash: 'Squash and merge', merge: 'Merge pull request', rebase: 'Rebase and merge' };
const ITEM_ICON: Record<RequestItem['kind'], string> = { decision: I.check, open: I.ask, fix: I.fix, reply: I.reply, reopen: I.undo };

function bar(h: HostState): string {
  const pr = h.pr;
  if (!pr || pr.state !== 'open') return '';
  const wrap = (inner: string, list = '') => `<div class="bar">${list}<div class="barrow">${inner}</div></div>`;
  const b = h.brief;
  if (b) {
    const c = choicesNow(h);
    const items = requestItems(b, c);
    const needed = tally(b, c).needed;
    const ok = canSend(b, c);
    const note = ok ? 'Nothing is pushed or posted until you agree in Claude.' : 'Choose an option to send.';
    const list = view.bar ? `<div class="req">${items.map((it) => `<button type="button" class="ri" data-goto="${esc(it.id)}" title="Show on page"><span class="rk">${ITEM_ICON[it.kind]}</span><span class="rtx"><span class="rt1${it.kind === 'open' ? ' need' : ''}">${esc(it.title)}</span>${it.detail ? `<span class="rt2">${esc(it.detail)}</span>` : ''}</span><span class="rg">${I.goto}</span></button>`).join('')}<span class="reqnote">${note}</span></div>` : '';
    return wrap(`<button type="button" class="bt" data-do="bar" aria-expanded="${view.bar}"><span class="tw up${view.bar ? ' open' : ''}">${I.chev}</span><b>${h.sentAt ? 'Request sent' : 'Your request'}</b><span class="mu">${plural(items.length, 'item')}</span></button>
      ${needed && ok ? `<button type="button" class="warnb" data-do="needed" title="Show the decision">${oct(GH.alert)}${plural(needed, 'decision')} needed <span class="lnk">Show</span></button>` : ''}
      <span class="barnote">${note}</span>
      <button type="button" class="btn ${h.sentAt ? '' : 'primary'}" data-do="send"${ok ? '' : ' disabled'}>${h.sentAt ? 'Send again' : 'Send to Claude'}</button>`, list);
  }
  if (isReady(pr, h)) {
    const method = view.method && pr.mergeMethods.includes(view.method) ? view.method : pr.mergeMethods[0] ?? 'squash';
    return wrap(`<b>Ready to merge</b><span class="barnote">GitHub is checked again before merging.</span>
      ${pr.mergeMethods.length > 1 ? `<label class="btn pick" title="Choose a merge method">Method${I.down}<select id="method" aria-label="Merge method">${pr.mergeMethods.map((m) => `<option value="${m}"${m === method ? ' selected' : ''}>${VERB[m]}</option>`).join('')}</select></label>` : ''}
      <button type="button" class="btn primary" data-do="merge" data-method="${method}"${h.busy ? ' disabled' : ''}>${VERB[method]}</button>`);
  }
  if (prStatus(pr).who === 'you') {
    return wrap('<b>No brief yet</b><span class="barnote">Claude writes it; nothing is changed or posted.</span><button type="button" class="btn primary" data-do="prepare">Prepare brief</button>');
  }
  return '';
}

/* ---------- Render ---------- */

const SCROLLERS = ['.list', '.scroll', '.req'];

function render(): void {
  if (!host) return;
  const h = host;
  // Redrawing replaces everything: keep each scrolling area where it was, and the text box being typed in.
  const scrolls = SCROLLERS.map((sel) => app.querySelector<HTMLElement>(sel)?.scrollTop ?? 0);
  const active = document.activeElement instanceof HTMLTextAreaElement ? { id: document.activeElement.id, at: document.activeElement.selectionStart } : null;
  const err = h.error ? `<div class="err" role="alert">${esc(h.error)}<button type="button" class="btn" data-do="refresh">Try again</button></div>` : '';
  app.innerHTML = `<div class="rd">${listPane(h)}<main class="pane"><div class="scroll">${err}${brief(h)}</div>${bar(h)}</main></div>`;
  SCROLLERS.forEach((sel, i) => { const el = app.querySelector<HTMLElement>(sel); if (el && scrolls[i]) el.scrollTop = scrolls[i]!; });
  if (active?.id) {
    const el = document.getElementById(active.id) as HTMLTextAreaElement | null;
    if (el) { el.focus(); el.setSelectionRange(active.at, active.at); }
  }
}

/** Opens a row of the Decisions list and brings it into view. */
function goTo(id: string): void {
  if (!host?.pr) return;
  save({ open: { ...view.open, [prKey(host.pr)]: id } });
  const el = document.getElementById(`row-${id}`);
  el?.scrollIntoView({ block: 'nearest' });
  el?.classList.add('flash');
  window.setTimeout(() => document.getElementById(`row-${id}`)?.classList.remove('flash'), 1600);
}

/* ---------- Events ---------- */

window.addEventListener('message', (e: MessageEvent<ToWebview>) => {
  const msg = e.data;
  if (msg.type === 'state') {
    host = msg.state;
    // What was typed has reached the host once its notes say the same.
    for (const [k, v] of typing) { const [pr, id] = k.split('|'); if (host.pr && pr === prKey(host.pr) && host.choices.notes[id ?? ''] === v) typing.delete(k); }
    render();
    // One screen always shows a PR: with none open, open the first one that needs you (or the first there is).
    const first = sections(host).flatMap((s) => s.prs)[0];
    if (!host.pr && !host.loading && host.view === 'queue' && first) send({ type: 'openPr', key: prKey(first) });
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
  const id = t.dataset?.note;
  if (!id || !host?.pr) return;
  typing.set(`${prKey(host.pr)}|${id}`, t.value);
  // The row and the bar follow what's typed at once; the host hears a moment after typing stops.
  render();
  clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => send({ type: 'note', decision: id, text: t.value }), 300);
});

document.addEventListener('change', (e) => {
  const t = e.target as HTMLSelectElement;
  if (t.id === 'group') save({ group: t.value as Group });
  else if (t.id === 'method') save({ method: t.value as MergeMethod });
});

document.addEventListener('click', (e) => {
  const t = (e.target as HTMLElement).closest<HTMLElement>('[data-pr],[data-sec],[data-row],[data-pick],[data-over],[data-ev],[data-goto],[data-ext],[data-do]');
  if (!t || (t as HTMLButtonElement).disabled || !host) return;
  const d = t.dataset;
  const pr = host.pr;
  if (d.pr) { if (!pr || prKey(pr) !== d.pr) send({ type: 'openPr', key: d.pr }); }
  else if (d.sec) save({ closed: view.closed.includes(d.sec) ? view.closed.filter((k) => k !== d.sec) : [...view.closed, d.sec] });
  else if (d.row && pr && host.brief) save({ open: { ...view.open, [prKey(pr)]: openRow(pr, host.brief, choicesNow(host)) === d.row ? '' : d.row } });
  else if (d.pick && d.option && pr && host.brief) {
    // Keep the row open on "Something else" (there's an instruction to write); otherwise let it move on to the next decision.
    const open = { ...view.open };
    if (d.option === OTHER) open[prKey(pr)] = d.pick; else delete open[prKey(pr)];
    view = { ...view, open };
    vscode.setState(view);
    send({ type: 'pick', decision: d.pick, option: d.option });
  }
  else if (d.over) send({ type: 'overrule', id: d.over });
  else if (d.ev) save({ evidence: view.evidence.includes(d.ev) ? view.evidence.filter((k) => k !== d.ev) : [...view.evidence, d.ev] });
  else if (d.goto) goTo(d.goto);
  else if (d.ext) send({ type: 'openExternal', url: d.ext });
  else if (d.do === 'bar') save({ bar: !view.bar });
  else if (d.do === 'needed' && pr && host.brief) { const c = choicesNow(host); const next = host.brief.decisions.find((x) => !decided(x, c)); if (next) goTo(next.id); }
  else if (d.do === 'send') send({ type: 'sendRequest' });
  else if (d.do === 'prepare') send({ type: 'prepareBrief' });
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
