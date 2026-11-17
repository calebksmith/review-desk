import { prKey, type BriefOutlook, type PrSummary } from './protocol';
import { DEFAULT_BLOCKER_LABELS } from './signals';
import { parentOf } from './stacks';
import { isDependabot, plural, priority, priorityOrder, prStatus, type Bucket, type Tone } from './status';

// The sidebar's PR list: the same buckets as the queue's filters, in the order a reviewer works them.

export interface QueueGroup { bucket: Bucket | 'deps'; label: string; prs: PrSummary[] }

const GROUPS: { bucket: QueueGroup['bucket']; label: string }[] = [
  { bucket: 'needs', label: 'Needs you' },
  { bucket: 'mine', label: 'Your PRs' },
  { bucket: 'deps', label: 'Dependency updates' },
  { bucket: 'waiting', label: 'Waiting on others' },
  { bucket: 'approved', label: 'Approved' },
  { bucket: 'merged', label: 'Merged' },
];

/**
 * Where a PR is listed. Dependabot's open updates get a group of their own: there are often several, they are
 * settled together (merge the clean ones), and among "Needs you" they bury the PRs that need reading.
 */
export const groupOf = (p: PrSummary): QueueGroup['bucket'] => (p.state === 'open' && isDependabot(p) && !p.mine ? 'deps' : prStatus(p).bucket);

/** Non-empty groups, each in priority order: what you can act on first, blocking problems first within that. */
export function queueGroups(queue: PrSummary[], blockerLabels: readonly string[] = DEFAULT_BLOCKER_LABELS): QueueGroup[] {
  const order = priorityOrder({ queue, blockerLabels });
  return GROUPS.map((g) => ({ ...g, prs: queue.filter((p) => groupOf(p) === g.bucket).sort(order) })).filter((g) => g.prs.length);
}

/** The number on the sidebar icon: every open PR where it's the reviewer's turn. */
export function needsYou(queue: PrSummary[]): number {
  return queue.filter((p) => priority(p).section === 'you').length;
}

export interface RepoGroup { repo: string; yourTurn: number; groups: QueueGroup[] }

/**
 * With several repos in view, the sidebar groups by repo first, so switching between projects stays tidy:
 * repos with the most of your turn first, then by name. Repos with no PRs don't appear.
 */
export function repoGroups(queue: PrSummary[], blockerLabels: readonly string[] = DEFAULT_BLOCKER_LABELS): RepoGroup[] {
  const repos = [...new Set(queue.map((p) => p.repo))];
  return repos
    .map((repo) => { const prs = queue.filter((p) => p.repo === repo); return { repo, yourTurn: needsYou(prs), groups: queueGroups(prs, blockerLabels) }; })
    .filter((r) => r.groups.length)
    .sort((a, b) => b.yourTurn - a.yourTurn || a.repo.localeCompare(b.repo));
}

/** How the sidebar is arranged: by what to do next, or under each repo or milestone first. */
export type GroupBy = 'priority' | 'repo' | 'milestone';

export interface MilestoneGroup { title: string; dueOn: string | null; yourTurn: number; groups: QueueGroup[] }

/** PRs under their milestone, the soonest due first, then by name; PRs with no milestone come last. */
export function milestoneGroups(queue: PrSummary[], blockerLabels: readonly string[] = DEFAULT_BLOCKER_LABELS): MilestoneGroup[] {
  const titles = [...new Set(queue.flatMap((p) => (p.milestone ? [p.milestone.title] : [])))];
  const of = (title: string | null) => queue.filter((p) => (p.milestone?.title ?? null) === title);
  const named = titles.map((title) => { const prs = of(title); return { title, dueOn: prs[0]?.milestone?.dueOn ?? null, yourTurn: needsYou(prs), groups: queueGroups(prs, blockerLabels) }; })
    .sort((a, b) => (a.dueOn ? Date.parse(a.dueOn) : Infinity) - (b.dueOn ? Date.parse(b.dueOn) : Infinity) || a.title.localeCompare(b.title));
  const none = of(null);
  return [...named, ...(none.length ? [{ title: 'No milestone', dueOn: null, yourTurn: needsYou(none), groups: queueGroups(none, blockerLabels) }] : [])];
}

/** What the desk knows beyond GitHub: each analyzed PR's decisions, and which PRs are with the agent. */
export interface Desk { outlook: Record<string, BriefOutlook>; working: string[] }
export const NO_DESK: Desk = { outlook: {}, working: [] };

export interface PrRow { label: string; description: string; tooltip: string; tone: Tone; state: 'open' | 'draft' | 'merged' }

/**
 * A PR's one line in the sidebar: its number and title, then what's wrong or waiting, in a few words. This is the
 * only list of PRs, so the row has to answer "does this need me, and for what" without opening it.
 */
export function prRow(pr: PrSummary, queue: readonly PrSummary[] = [], desk: Desk = NO_DESK, showRepo = false): PrRow {
  const status = prStatus(pr);
  const key = prKey(pr);
  const o = desk.outlook[key];
  const parent = parentOf(pr, queue);
  const open = pr.state === 'open';
  // In order: it's with the agent; it has decisions waiting; its decisions are made; otherwise what GitHub says.
  const now: { text: string; tone: Tone } = open && desk.working.includes(key) ? { text: 'Claude is working on your request', tone: 'run' }
    : open && o?.needed ? { text: `${plural(o.needed, 'decision')} needed`, tone: 'warn' }
    : open && o?.total ? { text: 'Decisions made, ready to send', tone: 'ok' }
    : { text: status.quiet ? '' : status.label, tone: status.tone };
  const description = [showRepo ? pr.repo.split('/')[1] ?? pr.repo : '', parent ? `on #${parent.number}` : '', now.text].filter(Boolean).join(' · ');
  const tooltip = [`${pr.repo}#${pr.number} ${pr.title}`, [now.text || status.label, o?.needed && o.next ? `Next: ${o.next}` : '', `by ${pr.author}`, `+${pr.additions} −${pr.deletions}`].filter(Boolean).join(' · ')].join('\n');
  return { label: `#${pr.number} ${pr.title}`, description, tooltip, tone: now.tone, state: pr.state === 'merged' ? 'merged' : pr.isDraft ? 'draft' : 'open' };
}
