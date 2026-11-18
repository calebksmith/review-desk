// Messages and data shared by the extension host and the webview.

export type CheckConclusion = 'success' | 'failure' | 'neutral' | 'cancelled' | 'skipped' | 'timed_out' | 'action_required' | 'stale';

export interface ChecksTally { passed: number; failed: number; pending: number; total: number }

export interface PrSummary {
  /** owner/name. PR numbers only mean something within their repo. */
  repo: string;
  number: number;
  title: string;
  author: string;
  url: string;
  additions: number;
  deletions: number;
  updatedAt: string;
  headSha: string;
  /** When the newest commit was made. Missing on sample data and older loads. */
  headAt?: string | null;
  isDraft: boolean;
  state: 'open' | 'merged';
  labels: string[];
  /** The signed-in reviewer's latest review on this PR. */
  myReview: 'approved' | 'changes_requested' | 'commented' | null;
  /** The commit that review was on, so a later push means "re-review". */
  myReviewSha: string | null;
  headRef: string;
  /** Its branch is in a fork, so it can't be the base of another PR here, whatever it's called. */
  fromFork: boolean;
  /** The branch it merges into. Another open PR's branch when the PR is stacked on it. */
  baseRef: string;
  /** Opened by the signed-in reviewer, who can't approve it. */
  mine: boolean;
  /** GitHub's review decision. Null when the repo doesn't require reviews. */
  reviewDecision: 'approved' | 'changes_requested' | 'review_required' | null;
  /** Each reviewer's latest review, and who's been asked but hasn't reviewed yet. */
  reviewers: Reviewer[];
  /** The signed-in reviewer has been asked to review it. */
  reviewRequested: boolean;
  createdAt: string;
  /** When the signed-in reviewer was last asked to review it. */
  requestedAt: string | null;
  milestone: { title: string; dueOn: string | null } | null;
  /** PR numbers (same repo) its description says it depends on. */
  dependsOn: number[];
  /** The Linear issue it belongs to, when it says. */
  linear: { key: string; url: string | null } | null;
  /** Unresolved findings marked P0 and P1. */
  findingCounts: { p0: number; p1: number };
  checks: ChecksTally;
  /** False when the PR conflicts with its base. Null while GitHub is still working it out. */
  mergeable: boolean | null;
  /** GitHub's merge state: 'behind' means the base has moved on since the branch was cut. */
  mergeState: MergeState;
  unresolvedThreads: number;
}

export interface Reviewer { login: string; state: 'approved' | 'changes_requested' | 'commented' | 'requested' }

export type MergeState = 'clean' | 'behind' | 'blocked' | 'dirty' | 'unstable' | 'draft' | 'unknown';
export type MergeMethod = 'squash' | 'merge' | 'rebase';

export type ViewedState = 'viewed' | 'unviewed' | 'changed';

export type DiffLine =
  | { kind: 'add' | 'del' | 'ctx'; oldNo: number | null; newNo: number | null; text: string }
  | { kind: 'gap'; hidden: number | null };

export interface FileDiff {
  path: string;
  status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'changed' | 'unchanged';
  additions: number;
  deletions: number;
  viewed: ViewedState;
  /** Null when GitHub sends no patch (binary or too large). */
  lines: DiffLine[] | null;
}

export interface CheckRun {
  name: string;
  app: string;
  status: 'queued' | 'in_progress' | 'completed' | 'waiting' | 'requested' | 'pending';
  conclusion: CheckConclusion | null;
  url: string | null;
  summary: string | null;
  /** The step that failed, for a GitHub Actions job. */
  failedStep: string | null;
  /** The error lines from the failed step's log. */
  excerpt: string[] | null;
  /** Branch protection requires it to pass before merging. */
  required?: boolean;
  /** How long it ran. */
  seconds?: number | null;
}

export interface SinceLastLook {
  /** Since the reviewer last opened the PR, or since their last review (a re-review). */
  kind?: 'look' | 'review';
  fromSha: string;
  toSha: string;
  commits: number;
  files: FileDiff[];
}

/** One comment, with its body as GitHub renders it. The webview sanitizes the HTML before showing it. */
export interface Comment {
  author: string;
  createdAt: string;
  html: string;
  /** The comment as written (Markdown), for prompts. */
  text: string;
  url: string;
  /** Posted by someone else after the reviewer last opened the PR. */
  isNew: boolean;
}

export type ReviewVerdict = 'approved' | 'changes_requested' | 'commented' | 'dismissed';

/** What people said on a PR: comments, reviews, and threads on lines of code. */
export type ConversationItem =
  | { kind: 'comment'; comment: Comment }
  | { kind: 'review'; verdict: ReviewVerdict; comment: Comment }
  | { kind: 'thread'; id: string; path: string; line: number | null; resolved: boolean; outdated: boolean; comments: Comment[];
      /** P0–P3 from the first comment (Codex marks its findings this way); null when unmarked. */
      severity: number | null };

export interface PrDetail extends PrSummary {
  nodeId: string;
  /** The description as written (Markdown). */
  body: string;
  /** The description as GitHub renders it. */
  bodyHtml: string;
  /** Oldest first, as on GitHub. */
  conversation: ConversationItem[];
  /** Whether the reviewer has opened this PR before; set by the controller. */
  seenBefore?: boolean;
  /** Merge methods the repo allows, the default first. */
  mergeMethods: MergeMethod[];
  files: FileDiff[];
  checkRuns: CheckRun[];
  /** A review of yours started elsewhere (github.com) and not sent yet; its comments go with your next review. */
  pendingReview?: { comments: number } | null;
  /** Dependabot's compatibility score: the share of other repos where this update passed CI. */
  compatibility?: number | null;
  /** Changes pushed since the reviewer last opened this PR, when there are any. */
  sinceLastLook: SinceLastLook | null;
}

/** How a review ends: GitHub's three verdicts. */
export type ReviewEvent = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';

/**
 * A comment held back for the reviewer's review: a new comment on a line of the diff, or a reply to an
 * existing thread (which can also resolve it). Review Desk keeps these until the review is sent.
 */
export interface Draft {
  id: string;
  path: string;
  /** The line it's on: the new file's line for added or unchanged lines, the old file's for removed ones. */
  line: number | null;
  side: 'RIGHT' | 'LEFT';
  /** First line of a multi-line comment. */
  startLine?: number | null;
  /** A reply to this thread instead of a new comment. */
  replyTo?: string;
  /** Resolve that thread when the review is sent. */
  resolve?: boolean;
  body: string;
  /** Written by the reviewer, or suggested by their agent and not kept yet. */
  from: 'you' | 'agent';
  /**
   * Already in your pending review on GitHub: a send failed after this reply was added. It isn't posted again;
   * it's kept only because its thread is still to be resolved when the review goes through.
   */
  sent?: boolean;
  severity?: number | null;
}

/** A comment the reviewer can post in one click, like "@codex review". From the reviewDesk.commentActions setting. */
export interface CommentAction {
  label: string;
  comment: string;
  /** The account that answers it, such as chatgpt-codex-connector. Its latest reply shows beside the button. */
  reviewer?: string;
}

/* ---------- The brief: what the agents found on a PR, sorted, with the decisions left for the developer ---------- */

/** What a decision is about. The developer sees it as a plain label ("Confirmed defect", "Product question"). */
export type DecisionKind = 'defect' | 'dispute' | 'product' | 'design' | 'conflict';

/** One sentence of evidence and who it comes from ("Codex", "Claude", "The fix"). */
export interface BriefLine { who: string; text: string }

/** A change to one file, as a unified diff's hunks ("@@ -1,3 +1,4 @@" and the lines under it). */
export interface BriefChange { path: string; patch: string }

/** Whether the agent has acted on a handled finding: nothing yet, changed locally (not pushed), or pushed or posted. */
export type HandledStatus = 'ready' | 'applied' | 'done';

export interface BriefOption {
  id: string;
  title: string;
  /** What choosing it does, in one line. */
  detail: string;
  /** The code change this option makes, when the agent has it ready, so it can be read before it's chosen. */
  changes?: BriefChange[];
  /** The agents' pick. It stands unless the developer chooses otherwise. Left out on product and design questions. */
  recommended?: boolean;
  /** On a product or design question: the way the agent leans. Shown, never chosen for the developer. */
  lean?: boolean;
}

/** A finding only the developer can settle: the problem, why it matters, and the ways to resolve it. */
export interface BriefDecision {
  id: string;
  kind: DecisionKind;
  title: string;
  why: string;
  /** P0–P3, when the reviewer gave one. */
  severity: number | null;
  /** Who raised it and who checked it ("Found by Codex · Confirmed by Claude"). */
  source: string;
  options: BriefOption[];
  evidence: BriefLine[];
  /** Where in the code, as path:line. */
  ref: string | null;
  /** Who raised it again after it was settled; the item keeps its earlier outcome. */
  again?: string;
}

/** A finding the agents settled: a fix that's ready, or one ruled out with a drafted reply. The developer can overrule it. */
export interface BriefHandled {
  id: string;
  kind: 'fix' | 'reply';
  title: string;
  /** "Fix ready · 4 lines", "Ruled out · reply drafted". */
  outcome: string;
  evidence: BriefLine[];
  status: HandledStatus;
  /** The fix itself, so it can be read before it's approved. */
  changes?: BriefChange[];
  /** The exact words that will be posted on the finding's thread, under the developer's name. */
  reply?: string;
  /** Who raised it again after it was settled; the item keeps its earlier outcome. */
  again?: string;
  /** Something the developer should know before this goes out: the reply promises a ticket, or says something not done yet. */
  caution?: string;
}

/** The record an agent writes for one PR. Review Desk reads it and never edits it. */
export interface Brief {
  repo: string;
  number: number;
  /** The commit it was written for; a different head means the brief is out of date. */
  headSha: string;
  updatedAt: string;
  /** What the PR does, in one sentence. */
  summary: string;
  /** The first thing to know, in a few words: is anything blocking ("No blockers", "1 blocker: the migration loses data"). */
  verdict: string;
  /** One or two sentences on what the reviewers said and what the agent found. */
  overview: string;
  decisions: BriefDecision[];
  handled: BriefHandled[];
}

/** Picking "Something else" on a decision: the developer's own instruction goes with it. */
export const OTHER = 'other';
/** Picking "Not a problem" on a decision: the developer judges the finding not valid, whatever the agents said. */
export const DISMISS = 'dismiss';

/** Hidden first line of the summary Review Desk keeps on a PR, so it can find its own comment and update it. */
export const SUMMARY_MARK = '<!-- review-desk:summary -->';

/**
 * What a review looks at. The whole pull request is always read; a narrower scope only says what to report on.
 * 'all' everything; 'since' what changed after the last review; 'around' the change and the code that calls it;
 * the rest are a single concern.
 */
export type ReviewScope = 'all' | 'since' | 'around' | 'security' | 'tests' | 'ticket';

/** What the developer has chosen on a brief and not sent yet. Kept per PR until the request goes out. */
export interface Choices {
  /** Decision id → option id, or OTHER. */
  picks: Record<string, string>;
  /** Decision id → the instruction typed for OTHER. */
  notes: Record<string, string>;
  /** Handled findings the developer overruled: a fix to skip, or a ruled-out finding to reopen. */
  overruled: string[];
  /** Decisions the developer has taken to chat. Asking changes nothing else: the decision stays open, or keeps its pick. */
  asked: string[];
}

/** What the list says about a PR that has a brief: how many decisions are left, and the next one. */
export interface BriefOutlook { total: number; needed: number; next: string | null }

/** What Review Desk writes for the agent when the developer sends their request. The agent reads it and never edits it. */
export interface DeskRequest {
  repo: string;
  number: number;
  headSha: string;
  sentAt: string;
  decisions: { id: string; title: string; choice: string; instruction?: string }[];
  /** Ids of ready fixes to apply and drafted replies to post. */
  apply: string[];
  /** Ids of changes already made locally that the developer has now read and wants pushed. */
  push: string[];
  /** Ids of ready fixes to leave alone. */
  skip: string[];
  /** Ids of ruled-out findings the developer wants fixed after all. */
  reopen: string[];
  /** Handled findings the developer gave their own instruction for, in place of the fix or reply that was ready. */
  instruct: { id: string; title: string; instruction: string }[];
}

/** A PR's identity across repos: "owner/name#123". */
export const prKey = (p: { repo: string; number: number }): string => `${p.repo}#${p.number}`;

export function parseKey(key: string): { repo: string; number: number } | null {
  const m = /^(.+)#(\d+)$/.exec(key);
  return m ? { repo: m[1]!, number: Number(m[2]) } : null;
}

export interface HostState {
  /** What the queue covers, for the header: a repo, or "Everything involving you". */
  scope: string;
  user: string;
  sample: boolean;
  view: 'queue' | 'pr';
  queue: PrSummary[];
  pr: PrDetail | null;
  loading: boolean;
  busy: 'approve' | 'merge' | 'update' | 'bulk' | 'comment' | 'review' | 'resolve' | null;
  /** Progress while merging Dependabot updates in one go. */
  bulk: { done: number; total: number } | null;
  /** What the last bulk merge did, until the reviewer dismisses it. */
  notice: string | null;
  actions: CommentAction[];
  /** Labels that mark a PR as blocking a release (reviewDesk.blockerLabels). */
  blockerLabels: string[];
  /** The open PR's held-back comments, sent with the review. */
  drafts: Draft[];
  /** The open PR's brief, when an agent has written one. */
  brief: Brief | null;
  /** What the developer has chosen on that brief so far. */
  choices: Choices;
  /** When the open PR's request was last sent to the agent; null once the brief has been updated since. */
  sentAt: string | null;
  /** PRs (by key) whose request is with the agent: they wait on it, not on the developer. */
  working: string[];
  /** What the list shows for each PR that has a brief, by key. */
  outlook: Record<string, BriefOutlook>;
  /** Failing checks on the open PR that the developer has said are expected, by name. */
  expected: string[];
  /** Show how Review Desk works in place of a PR: on first use, and when asked from the sidebar. */
  intro: boolean;
  /** When what's on screen (the queue, or the open PR) last loaded from GitHub. */
  updatedAt: string | null;
  error: string | null;
}

export type ToWebview =
  | { type: 'state'; state: HostState }
  | { type: 'toast'; text: string }
  /** A comment or review that failed to send, handed back so the panel can put the text back in its box. */
  | { type: 'unsent'; msg: Extract<FromWebview, { type: 'comment' | 'submitReview' | 'commentNow' }> };

export type FromWebview =
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'openPr'; key: string }
  | { type: 'back' }
  | { type: 'setViewed'; path: string; viewed: boolean }
  | { type: 'approve' }
  | { type: 'merge'; method: MergeMethod }
  | { type: 'updateBranch' }
  /** Take your own draft out of draft, so reviewers are asked. */
  | { type: 'markReady' }
  /** Approve, then merge if nothing else stands in the way: the one step for a clean Dependabot update. */
  | { type: 'approveMerge'; method: MergeMethod }
  | { type: 'openFile'; path: string; line: number | null }
  | { type: 'openExternal'; url: string }
  | { type: 'mergeDependabot' }
  | { type: 'fixWithAgent'; check: string }
  | { type: 'fixThread'; id: string }
  | { type: 'fixConflicts' }
  | { type: 'comment'; body: string }
  | { type: 'closeDependabot' }
  | { type: 'switchRepository' }
  | { type: 'submitReview'; event: ReviewEvent; body: string }
  | { type: 'addDraft'; draft: Omit<Draft, 'id' | 'from'> }
  | { type: 'editDraft'; id: string; body: string }
  | { type: 'keepDraft'; id: string }
  | { type: 'deleteDraft'; id: string }
  | { type: 'commentNow'; draft: Omit<Draft, 'id' | 'from'> }
  | { type: 'resolveThread'; id: string }
  /** Your own agent reviews the PR; its findings come back as private drafts. */
  | { type: 'reviewWithAgent'; scope?: ReviewScope }
  /** Say a failing check is expected (or take that back): it stops counting as open and is left out of the analysis. */
  | { type: 'expectCheck'; name: string }
  /** Post, or update, the summary of what was settled as one comment on the PR. */
  | { type: 'postSummary' }
  | { type: 'dismissNotice' }
  /** Choose an option on a decision (OTHER for the developer's own instruction); the same option again clears it. */
  | { type: 'pick'; decision: string; option: string }
  | { type: 'note'; decision: string; text: string }
  /** Overrule a handled finding (skip a fix, reopen a ruled-out finding), or take that back. */
  | { type: 'overrule'; id: string }
  /** Say what happens to a handled finding: what was ready ('keep'), the opposite ('over'), or your own instruction ('other'). */
  | { type: 'settle'; id: string; how: 'keep' | 'over' | 'other' }
  | { type: 'sendRequest' }
  /** Take a decision to the PR's chat. The decision itself is left as it is. */
  | { type: 'ask'; decision: string }
  /** Have the agent analyze the PR. `skip` names the open items (by plan key) to leave out. */
  | { type: 'prepareBrief'; skip?: string[] }
  /** Leave the how-it-works page; `open` goes straight to the first PR that needs you. */
  | { type: 'introDone'; open: boolean }
  | { type: 'showIntro' };
