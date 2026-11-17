import type { Comment, PrDetail, ReviewScope } from './protocol';

// Codex as a reviewer, like any other: was it asked, has it answered, and is its answer about the code as it is now.
// A round is one review from Codex. A new round only starts when someone asks for it; after two, a person should look.

export const CODEX_ASK = '@codex review';
/** After this many rounds, the next step is a person, not another agent pass. */
export const AGENT_ROUNDS = 2;
export const isCodex = (login: string) => /codex/i.test(login);

export interface CodexRound {
  /** Reviews Codex has finished. */
  done: number;
  /** Asked, and not answered yet. */
  waiting: boolean;
  askedAt: string | null;
  reviewedAt: string | null;
  /** Its unresolved findings on lines of code. */
  open: number;
  /** Its reviews and comments that aren't on a line of code. GitHub can't mark these resolved. */
  general: number;
  /** Commits were pushed after its last review, so that review is about older code. */
  stale: boolean;
}

export function codexRound(pr: PrDetail): CodexRound {
  const top: Comment[] = pr.conversation.flatMap((it) => (it.kind === 'thread' ? [] : [it.comment]));
  const threads = pr.conversation.flatMap((it) => (it.kind === 'thread' && it.comments[0] && isCodex(it.comments[0].author) ? [it] : []));
  const asks = top.filter((c) => !isCodex(c.author) && /@codex\s+review/i.test(c.text)).map((c) => c.createdAt);
  const said = top.filter((c) => isCodex(c.author));
  const latest = (times: string[]) => times.reduce<string | null>((a, b) => (!a || Date.parse(b) > Date.parse(a) ? b : a), null);
  const askedAt = latest(asks);
  const reviewedAt = latest([...said.map((c) => c.createdAt), ...threads.map((t) => t.comments[0]!.createdAt)]);
  return {
    // Each review Codex posts is a round. Findings with no review beside them still mean it reviewed once.
    done: said.length || (threads.length ? 1 : 0),
    waiting: !!askedAt && (!reviewedAt || Date.parse(askedAt) > Date.parse(reviewedAt)),
    askedAt,
    reviewedAt,
    open: threads.filter((t) => !t.resolved).length,
    general: said.filter((c) => c.text.trim()).length,
    stale: !!reviewedAt && !!pr.headAt && Date.parse(pr.headAt) > Date.parse(reviewedAt),
  };
}

/**
 * What a review can be asked to look at. The whole pull request is the default, every round: a reviewer that only
 * reads the latest commit misses how the change fits together. A narrower scope is a focus the developer picks,
 * and even then the request says to read everything.
 */
export const SCOPES: { scope: ReviewScope; label: string }[] = [
  { scope: 'all', label: 'Whole pull request' },
  { scope: 'since', label: 'Changes since last review' },
  { scope: 'around', label: 'The change and what calls it' },
  { scope: 'security', label: 'Security' },
  { scope: 'tests', label: 'Tests' },
  { scope: 'ticket', label: 'Against the ticket' },
];

const FOCUS: Record<Exclude<ReviewScope, 'all'>, string> = {
  since: 'with attention on what changed since your last review and on whether your earlier findings were fixed. Read the whole pull request for context',
  around: 'including the code that calls what this pull request changes',
  security: 'for security problems',
  tests: 'for whether the tests really test the change',
  ticket: 'against the linked issue: does the change do what it asks',
};

/** The comment that asks Codex for a review. The whole pull request is the plain ask; a focus is added after it. */
export const codexAsk = (scope: ReviewScope, ask: string = CODEX_ASK): string => (scope === 'all' ? ask : `${ask} ${FOCUS[scope]}`);
