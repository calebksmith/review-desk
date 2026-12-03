import { prKey, type LinkedGroup, type LinkedPr, type PrSummary } from './protocol';
import { isCodex } from './rounds';
import { bulkSkipReason, isDependabot, isReReview, plural } from './status';

// The desk: every pull request as the same short checklist, read straight from GitHub, and the one sentence that
// says what happens next. Nothing here is an opinion about the code; that conversation happens in a Claude chat,
// which the desk opens with these facts already written in.

/** How a fact reads at a glance: fine, blocking, waiting on you, or nothing to report. */
export type Mark = 'ok' | 'bad' | 'warn' | 'off';
export interface Cell { text: string; mark: Mark }
/** Where a pull request is listed: yours to act on, someone else's move, not ready yet, or a dependency update. */
export type Section = 'you' | 'wait' | 'draft' | 'deps';
/** One fact in full, with the detail that didn't fit the row. `action` offers the one-click step that goes with it. */
export interface Line { text: string; more: string; mark: Mark; action?: 'codex' }

export interface Checklist {
  section: Section;
  /** The next step, as an instruction when it's yours ("Resolve conflicts") and a state when it isn't ("Waiting on priya"). */
  next: string;
  checks: Cell;
  conflicts: Cell;
  codex: Cell;
  reviewer: Cell;
  comments: Cell;
  lines: Line[];
}

export const SECTIONS: { section: Section; label: string }[] = [
  { section: 'you', label: 'Needs you' },
  { section: 'wait', label: 'Waiting on others' },
  { section: 'draft', label: 'Drafts' },
  { section: 'deps', label: 'Dependency updates' },
];

const isBot = (login: string) => isCodex(login) || /\[bot\]$|copilot|^github-actions$|^dependabot$/i.test(login);
const conflicted = (p: PrSummary) => p.mergeable === false || p.mergeState === 'dirty';
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const ORDER = ['changes_requested', 'commented', 'requested', 'approved'] as const;

/** The reviewer who matters most right now (someone asking for changes before someone merely asked), and how many others. */
function lead(p: PrSummary): { login: string; state: (typeof ORDER)[number]; others: number } | null {
  const people = p.reviewers.filter((r) => !isBot(r.login)).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  return people[0] ? { login: people[0].login, state: people[0].state, others: people.length - 1 } : null;
}

/** `asked`: a Codex review was requested from the desk and hasn't arrived yet. */
export function checklist(p: PrSummary, asked = false): Checklist {
  const conflicts = conflicted(p);
  const r = lead(p);
  // "priya approved", and "priya wants changes, 1 other" when someone else has reviewed too.
  const said = (what: string) => (r ? `${r.login} ${what}${r.others ? `, ${plural(r.others, 'other')}` : ''}` : '');
  const n = p.unresolvedThreads;
  const failing = p.failing?.length ? p.failing : null;

  const checks: Cell = p.checks.failed ? { text: 'Failing', mark: 'bad' } : p.checks.pending ? { text: 'Running', mark: 'off' } : p.checks.total ? { text: 'Passing', mark: 'ok' } : { text: 'No checks', mark: 'off' };
  const conflictCell: Cell = conflicts ? { text: 'Conflicts', mark: 'bad' } : p.mergeable === null ? { text: 'Not known', mark: 'off' } : { text: 'No conflicts', mark: 'ok' };
  const codexStale = !!p.codex && !p.codex.current;
  const codex: Cell = asked && !p.codex?.current ? { text: 'Requested', mark: 'off' } : !p.codex ? { text: 'Not requested', mark: 'off' } : codexStale ? { text: 'Out of date', mark: 'warn' } : { text: 'Reviewed', mark: 'ok' };

  let reviewer: Cell;
  let reviewerLine: Line;
  if (!p.mine && isReReview(p)) {
    reviewer = { text: 'Asked you again', mark: 'warn' };
    reviewerLine = { text: 'Your review is asked for again.', more: p.myReviewSha && p.myReviewSha !== p.headSha ? 'Commits were pushed since you reviewed.' : '', mark: 'warn' };
  } else if (!p.mine && p.myReview === 'approved') {
    reviewer = { text: 'You approved', mark: 'ok' };
    reviewerLine = { text: 'You approved it.', more: p.reviewDecision === 'review_required' ? 'It needs another approval.' : '', mark: 'ok' };
  } else if (!p.mine && p.myReview) {
    reviewer = { text: p.myReview === 'changes_requested' ? 'You asked for changes' : 'You commented', mark: 'off' };
    reviewerLine = { text: p.myReview === 'changes_requested' ? 'You asked for changes.' : 'You left comments.', more: 'Nothing has been pushed since.', mark: 'off' };
  } else if (!p.mine && p.reviewRequested) {
    reviewer = { text: 'You were asked', mark: 'warn' };
    reviewerLine = { text: 'You were asked to review.', more: 'No review from you yet.', mark: 'warn' };
  } else if (r?.state === 'changes_requested') {
    reviewer = { text: said('wants changes'), mark: 'warn' };
    reviewerLine = { text: `${r.login} asked for changes.`, more: '', mark: 'warn' };
  } else if (r?.state === 'commented') {
    reviewer = { text: said('commented'), mark: 'warn' };
    reviewerLine = { text: `${r.login} left review comments.`, more: '', mark: 'warn' };
  } else if (r?.state === 'requested') {
    reviewer = { text: said('was asked'), mark: 'off' };
    reviewerLine = { text: `${r.login} was asked to review.`, more: 'No review yet.', mark: 'off' };
  } else if (r?.state === 'approved') {
    reviewer = { text: said('approved'), mark: 'ok' };
    reviewerLine = { text: `${r.login} approved it.`, more: p.reviewDecision === 'review_required' ? 'It needs another approval.' : '', mark: 'ok' };
  } else if (p.reviewDecision === null) {
    reviewer = { text: 'Not required', mark: 'off' };
    reviewerLine = { text: 'This repository does not require a review.', more: '', mark: 'off' };
  } else {
    reviewer = { text: 'No reviewer', mark: p.isDraft ? 'off' : 'warn' };
    reviewerLine = { text: 'No reviewer is assigned.', more: '', mark: p.isDraft ? 'off' : 'warn' };
  }

  const lines: Line[] = [];
  if (p.isDraft) lines.push({ text: 'Still a draft.', more: 'Reviewers are not notified until it is marked ready.', mark: 'off' });
  lines.push(p.checks.failed ? { text: `${plural(p.checks.failed, 'check')} ${p.checks.failed === 1 ? 'is' : 'are'} failing${failing ? ':' : '.'}`, more: failing ? `${failing.slice(0, 4).join(', ')}${failing.length > 4 ? ` and ${failing.length - 4} more` : ''}.` : '', mark: 'bad' }
    : p.checks.pending ? { text: 'Checks are still running.', more: '', mark: 'off' }
    : p.checks.total ? { text: 'Checks are passing.', more: '', mark: 'ok' }
    : { text: 'No checks have run.', more: '', mark: 'off' });
  lines.push(conflicts ? { text: `Conflicts with ${p.baseRef}.`, more: '', mark: 'bad' }
    : p.mergeable === null ? { text: 'Conflicts not known.', more: 'GitHub has not finished checking.', mark: 'off' }
    : { text: `No conflicts with ${p.baseRef}.`, more: p.mergeState === 'behind' ? `The branch is behind ${p.baseRef}.` : '', mark: 'ok' });
  lines.push(asked && !p.codex?.current ? { text: 'Codex review requested.', more: 'Its review shows here when it arrives.', mark: 'off' }
    : !p.codex ? { text: 'No Codex review.', more: '', mark: 'off', action: 'codex' }
    : codexStale ? { text: `Codex reviewed on ${day(p.codex.at)}.`, more: 'Commits were pushed after that.', mark: 'warn', action: 'codex' }
    : { text: `Codex reviewed on ${day(p.codex.at)}.`, more: 'Nothing has been pushed since.', mark: 'ok' });
  lines.push(reviewerLine);
  lines.push(n ? { text: `${plural(n, 'review comment')} ${n === 1 ? 'is' : 'are'} open.`, more: '', mark: 'warn' } : { text: 'No open review comments.', more: '', mark: 'ok' });

  return { ...next(p, conflicts, r), checks, conflicts: conflictCell, codex, reviewer, comments: n ? { text: `${n} open`, mark: 'warn' } : { text: 'None open', mark: 'off' }, lines };
}

function next(p: PrSummary, conflicts: boolean, r: ReturnType<typeof lead>): Pick<Checklist, 'section' | 'next'> {
  const n = p.unresolvedThreads;
  if (isDependabot(p) && !p.mine) { const why = bulkSkipReason(p); return { section: 'deps', next: why ? cap(why) : 'Ready to merge' }; }
  if (p.isDraft) {
    const why = conflicts ? 'conflicts' : p.checks.failed ? 'failing checks' : n ? plural(n, 'open comment') : '';
    return { section: 'draft', next: why ? `Draft · ${why}` : 'Draft' };
  }
  if (!p.mine) {
    if (isReReview(p)) return { section: 'you', next: 'Review the new commits' };
    if (p.myReview === 'approved') return { section: 'wait', next: p.reviewDecision === 'review_required' ? 'Needs another approval' : `Waiting on ${p.author} to merge` };
    if (p.myReview) return { section: 'wait', next: `Waiting on ${p.author}` };
    if (p.reviewRequested) return { section: 'you', next: 'Review it' };
    if (r?.state === 'requested') return { section: 'wait', next: `Waiting on ${r.login}` };
    if (p.reviewDecision === 'approved') return { section: 'wait', next: `Waiting on ${p.author} to merge` };
    return { section: 'you', next: 'Review it' };
  }
  if (conflicts) return { section: 'you', next: 'Resolve conflicts' };
  if (p.checks.failed) return { section: 'you', next: 'Fix failing checks' };
  if (p.reviewDecision === 'changes_requested') return { section: 'you', next: 'Make the requested changes' };
  if (n) return { section: 'you', next: `Reply to ${plural(n, 'comment')}` };
  if (p.reviewDecision === 'review_required') {
    if (r?.state === 'requested') return { section: 'wait', next: `Waiting on ${r.login}` };
    if (r?.state === 'approved') return { section: 'wait', next: 'Needs another approval' };
    return { section: 'you', next: 'Assign a reviewer' };
  }
  if (p.checks.pending) return { section: 'wait', next: 'Waiting on checks' };
  if (p.mergeState === 'behind') return { section: 'you', next: `Update from ${p.baseRef}` };
  return { section: 'you', next: 'Ready to merge' };
}

/** How many open pull requests are the signed-in person's move. */
export const needsYouCount = (queue: readonly PrSummary[]): number => queue.filter((p) => p.state === 'open' && checklist(p).section === 'you').length;

/**
 * What a new Claude chat about this pull request starts with: where it stands on GitHub, so Claude doesn't spend the
 * first minute finding out, and one question. Filled in, never sent: the developer reads it and presses Enter.
 */
export function askPrompt(p: PrSummary): string {
  const c = checklist(p);
  const r = lead(p);
  const n = p.unresolvedThreads;
  const facts = [
    p.checks.failed ? `${plural(p.checks.failed, 'check')} ${p.checks.failed === 1 ? 'is' : 'are'} failing${p.failing?.length ? ` (${p.failing.slice(0, 4).join(', ')})` : ''}` : p.checks.pending ? 'checks are still running' : p.checks.total ? 'checks are passing' : 'no checks have run',
    conflicted(p) ? `the branch conflicts with ${p.baseRef}` : p.mergeable === null ? 'GitHub has not reported on conflicts yet' : 'there are no conflicts',
    !p.codex ? 'Codex has not reviewed it' : p.codex.current ? `Codex reviewed on ${day(p.codex.at)} and nothing was pushed since` : `Codex reviewed on ${day(p.codex.at)} and commits were pushed after that`,
    !p.mine && p.myReview === 'approved' ? 'I approved it'
      : !p.mine && p.reviewRequested && !p.myReview ? 'I was asked to review it and have not yet'
      : r?.state === 'changes_requested' ? `${r.login} asked for changes`
      : r?.state === 'commented' ? `${r.login} left review comments`
      : r?.state === 'requested' ? `${r.login} was asked to review and has not yet`
      : r?.state === 'approved' ? `${r.login} approved it`
      : p.reviewDecision === null ? 'the repository does not require a review' : 'no reviewer is assigned',
    n ? `${plural(n, 'review comment')} ${n === 1 ? 'is' : 'are'} open` : 'no review comments are open',
  ];
  const what = `pull request #${p.number} in ${p.repo}${p.linear ? ` (${p.linear.key})` : ''}${p.isDraft ? ', which is still a draft' : ''}${p.mine ? '' : `, opened by ${p.author}`}`;
  const ask = c.section === 'you' && !p.mine ? 'Review it for me: what does it change, is anything wrong, and what should I say?'
    : p.mine ? 'What do I need to do to get this merged, and in what order?'
    : 'Is anything still needed from me?';
  return `Look at ${what}. On GitHub right now: ${facts.join('; ')}. ${ask}`;
}

/* ---------- Linked work ---------- */

const live = (p: LinkedPr) => p.state === 'open' || p.state === 'draft';
const TITLE_KEY = /^\W*([A-Z][A-Z0-9]{1,9})-(\d{1,6})\b/;
const BRANCH_KEY = /(?:^|[/_-])([A-Za-z]{2,10}?)-?(\d{2,6})(?=[-_/]|$)/;
const SHARED_BRANCH = /^(main|master|develop|dev|staging|production|release.*|patch-\d+)$/i;
const automated = (p: LinkedPr) => /dependabot|renovate|github-actions/i.test(p.author);

/** Ticket prefixes that at least two titles start with ("GOAT"), so a branch like "goat684-filters" can be trusted. */
export function ticketPrefixes(prs: readonly Pick<LinkedPr, 'title'>[]): Set<string> {
  const seen = new Map<string, number>();
  for (const p of prs) { const m = TITLE_KEY.exec(p.title); if (m) seen.set(m[1]!, (seen.get(m[1]!) ?? 0) + 1); }
  return new Set([...seen].filter(([, count]) => count >= 2).map(([prefix]) => prefix));
}

/**
 * The ticket a pull request belongs to: the key its title starts with ("[ENG-398] …", "ENG-398 | …"), or the one in
 * its branch name when the prefix is one the titles use. A branch alone isn't trusted: "node-22-upgrade" isn't a ticket.
 */
export function ticketOf(p: Pick<LinkedPr, 'title' | 'headRef'>, known: ReadonlySet<string>): string | null {
  const t = TITLE_KEY.exec(p.title);
  if (t && known.has(t[1]!)) return `${t[1]}-${t[2]}`;
  const b = BRANCH_KEY.exec(p.headRef);
  return b && known.has(b[1]!.toUpperCase()) ? `${b[1]!.toUpperCase()}-${b[2]}` : null;
}

/**
 * Work that spans repositories: pull requests that share a ticket number, or failing that a branch name, in at
 * least two repositories, with at least one still open. The person's own come first, then the widest.
 */
export function linkedWork(prs: readonly LinkedPr[], me: string, max = 20): LinkedGroup[] {
  const all = prs.filter((p) => !automated(p));
  const known = ticketPrefixes(all);
  const worth = (g: LinkedPr[]) => new Set(g.map((p) => p.repo)).size >= 2 && g.some(live);
  const collect = (key: (p: LinkedPr) => string | null, from: readonly LinkedPr[]) => {
    const by = new Map<string, LinkedPr[]>();
    for (const p of from) { const k = key(p); if (k) by.set(k, [...(by.get(k) ?? []), p]); }
    return [...by].filter(([, g]) => worth(g));
  };
  const tickets = collect((p) => ticketOf(p, known), all);
  const taken = new Set(tickets.flatMap(([, g]) => g.map(prKey)));
  const branches = collect((p) => (SHARED_BRANCH.test(p.headRef) ? null : p.headRef), all.filter((p) => !taken.has(prKey(p))));
  const rank = (p: LinkedPr) => (live(p) ? 0 : p.state === 'merged' ? 1 : 2);
  const group = (by: LinkedGroup['by']) => ([id, g]: [string, LinkedPr[]]): LinkedGroup => ({
    id, by,
    prs: [...g].sort((a, b) => rank(a) - rank(b) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    repos: new Set(g.map((p) => p.repo)).size,
    mine: g.some((p) => live(p) && p.author === me),
  });
  const newest = (g: LinkedGroup) => Math.max(...g.prs.map((p) => Date.parse(p.updatedAt)));
  return [...tickets.map(group('ticket')), ...branches.map(group('branch'))]
    .sort((a, b) => Number(b.mine) - Number(a.mine) || b.repos - a.repos || newest(b) - newest(a))
    .slice(0, max);
}

const shortRef = (p: LinkedPr) => `${p.repo.split('/')[1] ?? p.repo}#${p.number}`;

/** What's notable about one linked pull request, for its row: "Draft · conflicts", "Open · failing checks", "Merged". */
export function linkedNote(p: LinkedPr): string {
  if (p.state === 'merged') return 'Merged';
  if (p.state === 'closed') return 'Closed, not merged';
  const flags = [p.conflicts ? 'conflicts' : '', p.checks === 'failing' ? 'failing checks' : p.checks === 'running' ? 'checks running' : ''].filter(Boolean);
  return [p.state === 'draft' ? 'Draft' : 'Open', ...flags].join(' · ');
}

/** The mark beside a linked pull request's note, the same marks the list uses: red for what blocks it, a ring when there's nothing to act on. */
export function linkedMark(p: LinkedPr): Mark {
  if (p.state === 'merged' || p.state === 'closed') return 'off';
  if (p.conflicts || p.checks === 'failing') return 'bad';
  return p.state === 'draft' || p.checks === 'running' ? 'off' : 'ok';
}

/** Where a piece of linked work stands, in a sentence or two: what merged, what's still open and why it's notable. */
export function linkedStatus(g: LinkedGroup): string {
  const open = g.prs.filter(live);
  const merged = g.prs.filter((p) => p.state === 'merged').length;
  const closed = g.prs.filter((p) => p.state === 'closed').length;
  const describe = (p: LinkedPr) => { const flags = [p.state === 'draft' ? 'draft' : '', p.conflicts ? 'conflicts' : '', p.checks === 'failing' ? 'failing checks' : ''].filter(Boolean); return `${shortRef(p)}${flags.length ? ` (${flags.join(', ')})` : ''}`; };
  const listed = open.slice(0, 3).map(describe).join(', ') + (open.length > 3 ? ` and ${open.length - 3} more` : '');
  return [
    merged ? `${merged} merged.` : '',
    `Still open: ${listed}.`,
    closed ? `${closed} closed without merging.` : '',
  ].filter(Boolean).join(' ');
}

/** What a Claude chat about a whole piece of linked work starts with: every pull request in it and where each stands. */
export function linkedPrompt(g: LinkedGroup): string {
  const what = g.by === 'ticket' ? g.id : `the branch "${g.id}"`;
  return [
    `These ${g.prs.length} pull requests in ${g.repos} repositories belong to one piece of work (${what}):`,
    ...g.prs.map((p) => `- ${p.repo}#${p.number} "${p.title}" by ${p.author}: ${linkedNote(p).toLowerCase()}`),
    '',
    'Read the open ones with gh. Tell me what is still needed to finish this work, which pull requests depend on each other, and the order to merge and deploy them.',
  ].join('\n');
}
