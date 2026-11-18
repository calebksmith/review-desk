import { DISMISS, OTHER, SUMMARY_MARK, type Comment, type Brief, type BriefChange, type BriefDecision, type BriefHandled, type BriefLine, type BriefOption, type BriefOutlook, type Choices, type DecisionKind, type DeskRequest, type HandledStatus, type PrDetail } from './protocol';
import { failingChecks, isDependabot, isReReview, plural } from './status';

// The brief: one record per PR that the agent and Review Desk share. The agent writes brief.json (what it found,
// sorted); Review Desk writes request.json (what the developer decided). Each file has one writer, so neither
// overwrites the other, and a new chat can pick the PR up from the two files alone.

/** A PR's folder under .review-desk/, relative to the repo's root. Owner and repo are joined by "__", as for findings. */
export const briefDir = (repo: string, number: number) => `.review-desk/${repo.replace('/', '__')}-${number}`;
export const briefPath = (repo: string, number: number) => `${briefDir(repo, number)}/brief.json`;
export const requestPath = (repo: string, number: number) => `${briefDir(repo, number)}/request.json`;

/** The PR a brief file is about, from its folder's name; null for any other file. */
export function briefFor(filePath: string): { repo: string; number: number } | null {
  const parts = filePath.split(/[\\/]/);
  if (parts.pop() !== 'brief.json') return null;
  const m = /^([A-Za-z0-9-]+)__([\w.-]+)-(\d+)$/.exec(parts.pop() ?? '');
  return m ? { repo: `${m[1]}/${m[2]}`, number: Number(m[3]) } : null;
}

export const EMPTY_CHOICES: Choices = { picks: {}, notes: {}, overruled: [], asked: [] };

const KINDS: DecisionKind[] = ['defect', 'dispute', 'product', 'design', 'conflict'];
const text = (v: unknown, max = 600) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Code changes as the agent gave them: only ones that name a file and have at least one hunk. */
function changes(v: unknown): BriefChange[] | undefined {
  const out = list(v).flatMap((c) => {
    const o = obj(c);
    const path = text(o?.path, 300);
    const patch = typeof o?.patch === 'string' ? o.patch.slice(0, 20_000) : '';
    return o && path && /^@@ /m.test(patch) ? [{ path, patch }] : [];
  });
  return out.length ? out : undefined;
}

const STATUSES: HandledStatus[] = ['ready', 'applied', 'done'];

function lines(v: unknown): BriefLine[] {
  return list(v).flatMap((l) => { const o = obj(l); const t = text(o?.text); return o && t ? [{ who: text(o.who, 40), text: t }] : []; });
}

/**
 * A brief as an agent wrote it, checked before anything is shown. Whatever isn't a decision with options, or a
 * handled finding with a title, is dropped, and a file about another PR is refused, so a stray or half-written
 * file can't put nonsense (or another PR's decisions) on screen. Null when nothing usable is left.
 */
export function parseBrief(raw: unknown, at: { repo: string; number: number }): Brief | null {
  const b = obj(raw);
  if (!b) return null;
  if ((b.repo !== undefined && b.repo !== at.repo) || (b.number !== undefined && b.number !== at.number)) return null;
  const seen = new Set<string>();
  const fresh = (id: unknown, fallback: string) => { let k = text(id, 60) || fallback; while (seen.has(k)) k += '_'; seen.add(k); return k; };

  const decisions: BriefDecision[] = [];
  for (const [i, d] of list(b.decisions).entries()) {
    const o = obj(d);
    const title = text(o?.title, 200);
    if (!o || !title) continue;
    const ids = new Set<string>();
    const options: BriefOption[] = [];
    for (const [j, x] of list(o.options).entries()) {
      const p = obj(x);
      const t = text(p?.title, 200);
      const id = text(p?.id, 60) || `o${j + 1}`;
      if (!p || !t || id === OTHER || id === DISMISS || ids.has(id)) continue;
      ids.add(id);
      const diff = changes(p.changes);
      options.push({ id, title: t, detail: text(p.detail, 300), ...(diff ? { changes: diff } : {}), ...(p.recommended === true ? { recommended: true } : {}), ...(p.lean === true ? { lean: true } : {}) });
    }
    // A decision with nothing to choose between isn't one the developer can act on here.
    if (options.length < 2) continue;
    const kind = KINDS.includes(o.kind as DecisionKind) ? (o.kind as DecisionKind) : 'defect';
    // A product or design question is the developer's to answer: the agent may say which way it leans, and a
    // recommendation there is read as a lean. Elsewhere one recommendation stands, and it is chosen unless changed.
    const judged = kind !== 'product' && kind !== 'design';
    let marked = false;
    const clean = options.map((p) => {
      const { recommended: rec, lean, ...rest } = p;
      const keep = !marked && (judged ? !!rec : !!rec || !!lean);
      marked ||= keep;
      return keep ? { ...rest, ...(judged ? { recommended: true } : { lean: true }) } : rest;
    });
    const sev = typeof o.severity === 'number' && o.severity >= 0 && o.severity <= 3 ? Math.round(o.severity) : null;
    decisions.push({ id: fresh(o.id, `d${i + 1}`), kind, title, why: text(o.why), severity: sev, source: text(o.source, 120), options: clean, evidence: lines(o.evidence), ref: text(o.ref, 200) || null, ...(text(o.again, 60) ? { again: text(o.again, 60) } : {}) });
  }

  const handled: BriefHandled[] = [];
  for (const [i, h] of list(b.handled).entries()) {
    const o = obj(h);
    const title = text(o?.title, 200);
    if (!o || !title) continue;
    const kind = o.kind === 'fix' ? 'fix' : 'reply';
    const status = STATUSES.includes(o.status as HandledStatus) ? (o.status as HandledStatus) : 'ready';
    const diff = changes(o.changes);
    const reply = text(o.reply, 2000);
    handled.push({ id: fresh(o.id, `h${i + 1}`), kind, title, outcome: text(o.outcome, 80) || (kind === 'fix' ? 'Fix ready' : 'Ruled out · reply drafted'), evidence: lines(o.evidence), status, ...(diff ? { changes: diff } : {}), ...(reply ? { reply } : {}), ...(text(o.again, 60) ? { again: text(o.again, 60) } : {}), ...(text(o.caution, 200) ? { caution: text(o.caution, 200) } : {}) });
  }

  if (!decisions.length && !handled.length) return null;
  const when = text(b.updatedAt, 40);
  return { repo: at.repo, number: at.number, headSha: text(b.headSha, 64), updatedAt: Number.isNaN(Date.parse(when)) ? new Date(0).toISOString() : when, summary: text(b.summary, 300), verdict: text(b.verdict, 140).replace(/\.$/, ''), overview: text(b.overview, 400), decisions, handled };
}

/**
 * The option in force on a decision: the developer's pick, or else the agent's recommendation. A recommendation
 * stands until it's changed, so the developer only has to touch what they disagree with. Undefined on a question
 * the agent can't answer for them (no recommendation) until they pick.
 */
export const pickOf = (d: BriefDecision, c: Choices): string | undefined => c.picks[d.id] ?? d.options.find((o) => o.recommended)?.id;

/** The developer chose this themselves (as against leaving the recommendation in place). */
export const byYou = (d: BriefDecision, c: Choices): boolean => !!c.picks[d.id] && decided(d, c);

/** A decision is made once an option is in force; "Something else" also needs the instruction written. */
export function decided(d: BriefDecision, c: Choices): boolean {
  const pick = pickOf(d, c);
  if (!pick) return false;
  return pick === OTHER ? !!c.notes[d.id]?.trim() : pick === DISMISS || d.options.some((o) => o.id === pick);
}

/** What is in force on a decision, in words; null while it's still open. */
export function chosen(d: BriefDecision, c: Choices): string | null {
  if (!decided(d, c)) return null;
  const pick = pickOf(d, c)!;
  return pick === OTHER ? c.notes[d.id]!.trim() : pick === DISMISS ? NOT_A_PROBLEM : d.options.find((o) => o.id === pick)!.title;
}

/** A question only the developer can answer: the agent recommends nothing on it. */
export const isCall = (d: BriefDecision): boolean => !d.options.some((o) => o.recommended);

/** What "Not a problem" reads as once chosen. */
export const NOT_A_PROBLEM = 'Not a problem';

/** What stands on the page: handled as the agents recommend, changed by the developer, and still waiting on them. */
export function tally(b: Brief, c: Choices): { handled: number; byYou: number; needed: number } {
  const done = b.decisions.filter((d) => decided(d, c));
  const yours = done.filter((d) => byYou(d, c)).length;
  const changed = b.handled.filter((h) => over(h, c) || ownPick(h, c)).length;
  return { handled: b.handled.length - changed + done.length - yours, byYou: yours + changed, needed: b.decisions.length - done.length };
}

/** Only a finding the agent hasn't acted on can be overruled; once a change is made or a reply posted, it's past that. */
export const over = (h: BriefHandled, c: Choices) => h.status === 'ready' && c.overruled.includes(h.id) && !ownPick(h, c);

/**
 * The developer chose to give their own instruction for a handled finding. From that moment what was ready no
 * longer goes ahead, even before the instruction is written: choosing it is saying "not that".
 */
export const ownPick = (h: BriefHandled, c: Choices) => h.status === 'ready' && c.picks[h.id] === OTHER;
/** ...and has written it. */
export const instructed = (h: BriefHandled, c: Choices) => ownPick(h, c) && !!c.notes[h.id]?.trim();

/** What the list says about a PR from its brief: how many decisions are left for the developer, and the next one. */
export function outlook(b: Brief, c: Choices): BriefOutlook {
  const left = b.decisions.filter((d) => !decided(d, c));
  return { total: b.decisions.length, needed: left.length, next: left[0]?.title ?? null };
}

export interface RequestItem {
  /** The row it comes from, so the request list can point back at it. */
  id: string;
  kind: 'decision' | 'open' | 'fix' | 'reply' | 'reopen' | 'push';
  title: string;
  detail: string;
}

/** Everything that would go to the agent, one line each: decisions made, decisions still open, fixes, replies, reopened findings. */
export function requestItems(b: Brief, c: Choices): RequestItem[] {
  const items: RequestItem[] = b.decisions.map((d) => {
    const pick = chosen(d, c);
    return pick ? { id: d.id, kind: 'decision', title: pick, detail: d.title } : { id: d.id, kind: 'open', title: 'Decision needed', detail: d.title };
  });
  const kept = b.handled.filter((h) => h.status === 'ready' && !over(h, c) && !ownPick(h, c));
  for (const h of b.handled.filter((x) => ownPick(x, c))) items.push(instructed(h, c) ? { id: h.id, kind: 'decision', title: c.notes[h.id]!.trim(), detail: h.title } : { id: h.id, kind: 'open', title: 'Instruction needed', detail: h.title });
  const fixes = kept.filter((h) => h.kind === 'fix');
  const replies = kept.filter((h) => h.kind === 'reply');
  const reopened = b.handled.filter((h) => h.kind === 'reply' && over(h, c));
  const applied = b.handled.filter((h) => h.status === 'applied');
  if (fixes.length) items.push({ id: fixes[0]!.id, kind: 'fix', title: `Apply ${plural(fixes.length, 'ready fix', 'ready fixes')}`, detail: '' });
  if (replies.length) items.push({ id: replies[0]!.id, kind: 'reply', title: `Post ${plural(replies.length, 'reply', 'replies')}`, detail: '' });
  if (reopened.length) items.push({ id: reopened[0]!.id, kind: 'reopen', title: `Draft a fix for ${plural(reopened.length, 'reopened finding')}`, detail: '' });
  if (applied.length) items.push({ id: applied[0]!.id, kind: 'push', title: `Push ${plural(applied.length, 'change')} you’ve read`, detail: 'Made on your machine, not pushed yet' });
  return items;
}

/** There's something to send: a decision made, or anything the agents have ready. Open decisions alone aren't a request. */
export const canSend = (b: Brief, c: Choices) => requestItems(b, c).some((i) => i.kind !== 'open');

/** The request as the agent reads it. Decisions not made yet are left out; they stay open on the desk. */
export function buildRequest(b: Brief, c: Choices, now: Date = new Date()): DeskRequest {
  return {
    repo: b.repo, number: b.number, headSha: b.headSha, sentAt: now.toISOString(),
    decisions: b.decisions.filter((d) => decided(d, c)).map((d) => {
      const pick = pickOf(d, c)!;
      // "dismiss" goes through as the choice: the request prompt says what it means.
      return pick === OTHER ? { id: d.id, title: d.title, choice: OTHER, instruction: c.notes[d.id]!.trim() } : { id: d.id, title: d.title, choice: pick };
    }),
    apply: b.handled.filter((h) => h.status === 'ready' && !over(h, c) && !ownPick(h, c)).map((h) => h.id),
    push: b.handled.filter((h) => h.status === 'applied').map((h) => h.id),
    skip: b.handled.filter((h) => h.kind === 'fix' && over(h, c)).map((h) => h.id),
    reopen: b.handled.filter((h) => h.kind === 'reply' && over(h, c)).map((h) => h.id),
    instruct: b.handled.filter((h) => instructed(h, c)).map((h) => ({ id: h.id, title: h.title, instruction: c.notes[h.id]!.trim() })),
  };
}

/** The brief no longer matches the PR: commits were pushed after it was written. */
export const isStale = (b: Brief, pr: { headSha: string }) => !!b.headSha && !!pr.headSha && !sameCommit(b.headSha, pr.headSha);
const sameCommit = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

const RULES = 'Work in a separate git worktree on the PR’s branch, and don’t push or post anything until I agree.';
const RULES_LOCAL = 'Work in a separate git worktree on the PR’s branch.';
const head = (pr: PrDetail) => [`PR: ${pr.repo}#${pr.number} "${pr.title}"${pr.url ? ` ${pr.url}` : ''}`, `Branch: ${pr.headRef} → ${pr.baseRef}`];

const openThreads = (pr: PrDetail) => pr.conversation.flatMap((it) => (it.kind === 'thread' && !it.resolved ? [it] : []));
const hasConflicts = (pr: PrDetail) => pr.mergeable === false || pr.mergeState === 'dirty';

/**
 * Reviews and comments that aren't on a line of code, from anyone but the PR's author. More and more reviewers,
 * people and review agents alike, leave their findings this way. GitHub has no "resolved" for these, so they are
 * all handed to the agent to read. Asking a bot for a review ("@codex review", with or without a focus) isn't a
 * comment on the code, and neither is Review Desk's own summary.
 */
export function generalComments(pr: PrDetail): Comment[] {
  return pr.conversation.flatMap((it) => (it.kind === 'thread' ? [] : [it.comment]))
    .filter((c) => c.text.trim() && c.author !== pr.author && !/^@\S+\s+(\w+$|review\b)/i.test(c.text.trim()) && !c.text.includes(SUMMARY_MARK));
}

/** "sam", "sam and priya", "sam, priya and lee", then "and 2 more". */
function people(names: string[]): string {
  const u = [...new Set(names.filter(Boolean))];
  if (u.length > 3) return `${u.slice(0, 3).join(', ')} and ${u.length - 3} more`;
  return u.length > 1 ? `${u.slice(0, -1).join(', ')} and ${u.at(-1)}` : u[0] ?? '';
}

/** One thing on a PR that analysis can take on. The page lists these with a checkbox each; the request follows the same list. */
export interface PlanItem {
  /** Stable within a PR: 'threads', 'comments', 'conflicts', 'rereview', 'update', or 'check:<name>'. */
  key: string;
  kind: 'update' | 'conflicts' | 'check' | 'rereview' | 'threads' | 'comments';
  title: string;
  detail: string;
}

/**
 * What's open on a PR that the agent can work on, in the order the work happens. The page shows exactly these
 * rows and briefPrompt asks for exactly these, so what the button says it will do is what gets asked. A failing
 * check the developer called expected isn't open.
 */
export function analysisPlan(pr: PrDetail, expected: readonly string[] = []): PlanItem[] {
  const threads = openThreads(pr);
  const general = generalComments(pr);
  const failing = pr.checkRuns.filter((r) => failingChecks(pr).includes(r.name) && !expected.includes(r.name));
  const sev = (n: number) => threads.filter((t) => t.severity === n).length;
  const rest = threads.length - sev(0) - sev(1);
  const marks = [sev(0) ? `${sev(0)} P0` : '', sev(1) ? `${sev(1)} P1` : '', rest && rest < threads.length ? `${rest} other` : ''].filter(Boolean);
  return [
    ...(isDependabot(pr) ? [{ key: 'update', kind: 'update' as const, title: 'What this update changes', detail: 'Between the two versions, and whether it touches this codebase' }] : []),
    ...(hasConflicts(pr) ? [{ key: 'conflicts', kind: 'conflicts' as const, title: `Conflicts with ${pr.baseRef}`, detail: '' }] : []),
    ...failing.map((r) => ({ key: `check:${r.name}`, kind: 'check' as const, title: `${r.name} is failing`, detail: `${r.required ? 'Required to merge' : 'Not required to merge'}${r.failedStep ? ` · failed at “${r.failedStep}”` : ''}` })),
    ...(isReReview(pr) ? [{ key: 'rereview', kind: 'rereview' as const, title: 'Changed since you requested changes', detail: 'Whether what you asked for was done' }] : []),
    ...(threads.length ? [{ key: 'threads', kind: 'threads' as const, title: plural(threads.length, 'unresolved thread'), detail: [...marks, `from ${people(threads.map((t) => t.comments[0]?.author ?? ''))}`].join(' · ') }] : []),
    ...(general.length ? [{ key: 'comments', kind: 'comments' as const, title: `${plural(general.length, 'comment')} not on a line of code`, detail: `From ${people(general.map((c) => c.author))}` }] : []),
  ];
}

export interface AnalysisOptions {
  /** Plan keys the developer unticked: left out of the request. */
  skip?: readonly string[];
  /** Failing checks the developer said are expected. */
  expected?: readonly string[];
}

/**
 * Asks the agent to write a PR's brief: check each finding against the code and sort it. The rules do two jobs.
 * The gate keeps a finding from reaching the developer unless it can be shown, is likely, and belongs to this PR,
 * so agents reviewing agents can't go round forever. The guards keep a real finding from being lost: nothing is
 * dropped, a finding is ruled out only with the code that rules it out, and what was settled before stays settled.
 */
export function briefPrompt(pr: PrDetail, file: string | null, opts: AnalysisOptions = {}): string {
  const expected = opts.expected ?? [];
  const plan = analysisPlan(pr, expected).filter((it) => !(opts.skip ?? []).includes(it.key));
  const has = (kind: PlanItem['kind']) => plan.some((it) => it.kind === kind);
  const threads = has('threads') ? openThreads(pr) : [];
  const general = has('comments') ? generalComments(pr) : [];
  const failing = pr.checkRuns.filter((r) => plan.some((it) => it.key === `check:${r.name}`));
  const left = pr.checkRuns.filter((r) => expected.includes(r.name) && failingChecks(pr).includes(r.name)).map((r) => r.name);
  const who = people(general.map((c) => c.author));
  return [
    'Analyze this pull request for Review Desk. Don’t change any code yet.',
    ...head(pr),
    `Read the whole pull request, every commit from ${pr.baseRef} to the head of ${pr.headRef}, not only the latest commit.`,
    '',
    ...(file ? [`If ${file} already exists, read it first: it is the record of what was settled before. Keep every item whose "status" is "applied" or "done" as it is, with its id. If a reviewer raises a settled one again, don’t reopen it unless the code it points at has changed since: keep it settled and set its "again" to who raised it again.`] : []),
    ...(has('update') ? ['This is a Dependabot update. Read the release notes between the two versions and say whether anything in them touches how this codebase uses the package. Raise one decision with these options: merge it, fix what it breaks, or close it.'] : []),
    ...(general.length ? [`${plural(general.length, 'review comment')} from ${who} ${general.length === 1 ? 'isn’t' : 'aren’t'} attached to a line of code. Read ${general.length === 1 ? 'it' : 'each one'} on GitHub. Treat every problem ${general.length === 1 ? 'it raises' : 'one raises'} as a finding, the same as a thread on a line. Ignore greetings, status messages and bot notices.`] : []),
    threads.length ? `It has ${plural(threads.length, 'unresolved review thread')} on lines of code on GitHub. Each is a finding.`
      : general.length ? '' : 'There are no review findings to check. Review what changed yourself, and hold what you find to the same rules.',
    'Findings that describe the same problem are one item, however many reviewers or rounds raised it. Name everyone who raised it in "source" and "evidence".',
    '',
    'A finding reaches me only if it passes all three of these. Check each before sorting it:',
    '1. You can show it: the input or the sequence of steps that makes it happen, with file and line. Running it and tracing the code both count. A guess does not.',
    '2. It is likely in real use, not a far-fetched case.',
    '3. It is caused by what this pull request changes. A real problem in code this pull request doesn’t touch is out of scope here.',
    'Then sort it:',
    '- A decision for me: it passes, and it’s serious, the fix involves a real choice, or you and the reviewer disagree. Give 2 to 4 options and mark one "recommended": that one goes ahead unless I change it. A product or design question is mine to answer, so recommend nothing there; mark the option you lean towards with "lean" instead, and say why in its "detail".',
    '- Handled, kind "fix": it passes, with one obvious fix you have ready.',
    '- Handled, kind "reply": it doesn’t pass. Start its "outcome" with which way: "Ruled out" (name the code that makes it impossible, with file and line), "Not reproduced" (say what you tried), "Unlikely in practice" (say why), or "Outside this pull request" (say where it belongs). Draft the reply for its thread.',
    'Never drop a finding: I can reopen anything you handled. A P0 finding you can’t settle either way comes to me as a decision.',
    'Also raise, as a "product" decision, anything the linked issue or the description leaves unspecified that changes how the product behaves.',
    ...(failing.length ? [
      `${plural(failing.length, 'check')} ${failing.length === 1 ? 'is' : 'are'} failing: ${failing.map((r) => `${r.name}${r.required ? ' (required to merge)' : ''}${r.failedStep ? `, at "${r.failedStep}"` : ''}${r.url ? ` ${r.url}` : ''}`).join('; ')}.`,
      'Find why each one fails. If one obvious fix is ready, list it as handled. Otherwise raise it as a "defect" decision that says in plain words what failed, with an option to leave it failing for when the failure is expected.',
    ] : []),
    ...(left.length ? [`${left.join(' and ')} ${left.length === 1 ? 'is' : 'are'} failing and I’ve said that’s expected. Leave ${left.length === 1 ? 'it' : 'them'} alone.`] : []),
    ...(has('conflicts') ? [`The branch conflicts with ${pr.baseRef}. Work out which files conflict and why. Where the two sides only touch nearby lines, list the resolution as a handled fix. Where they made different choices, raise a "conflict" decision with each side as an option.`] : []),
    ...(has('rereview') ? ['I requested changes on this pull request before, and it has changed since. For each thing I asked for, say whether it was done, and raise what wasn’t as a decision.'] : []),
    '',
    file ? `Write the brief as JSON to ${file}:` : 'Reply with the brief as JSON:',
    `{ "repo": "${pr.repo}", "number": ${pr.number}, "headSha": "${pr.headSha}", "updatedAt": "<now, ISO 8601>", "summary": "What the PR does, in one sentence",`,
    '  "verdict": "A few words I read first: is anything blocking? For example: No blockers", "overview": "One or two sentences: what the reviewers said, and what you found",',
    '  "decisions": [{ "id": "d1", "kind": "defect | dispute | product | design | conflict", "title": "The problem in plain language", "why": "Why it matters", "severity": 1, "source": "Found by Codex · Confirmed by Claude", "ref": "src/a.ts:12",',
    '    "options": [{ "id": "o1", "title": "What to do", "detail": "What it costs or changes", "recommended": true, "changes": [{ "path": "src/a.ts", "patch": "@@ -10,3 +10,3 @@\\n context\\n-old\\n+new" }] }],',
    '    "evidence": [{ "who": "Codex", "text": "What it found" }, { "who": "Claude", "text": "How to make it happen, and what you checked, with file and line" }] }],',
    '  "handled": [{ "id": "h1", "kind": "fix | reply", "status": "ready", "title": "The finding", "outcome": "Fix ready · 4 lines", "evidence": [{ "who": "Codex", "text": "What it found" }], "changes": [{ "path": "src/a.ts", "patch": "@@ ..." }], "reply": "The exact words to post on the thread", "caution": "Only when I should know something before this goes out" }] }',
    'I approve from what the brief shows, so show it: give every ready fix, and every option you already have a change for, its "changes" as unified diff hunks, and give every "reply" finding the exact words you would post.',
    'A reply goes out under my name, so it must be true as written. Don’t say something is done unless it is. If a reply promises something (a follow-up ticket, a later change) or depends on something not done yet, say so in that item’s "caution".',
    'Write plainly, for someone who won’t read the code. Keep every id stable if you update the brief later.',
    ...(file ? ['When the file is written, tell me in two or three plain sentences what you found, and that the details and the choices are in Review Desk. Don’t list ids, and don’t offer to act on them in chat: I decide in Review Desk.'] : []),
  ].filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n');
}

/**
 * Hands the developer's request to the agent. The prompt stays short on purpose: the record is in the two files,
 * so the same words work in a new chat, a resumed one, or any agent that can read files.
 */
export function requestPrompt(pr: PrDetail, req: DeskRequest, files: { brief: string; request: string } | null): string {
  const n = req.decisions.length;
  const todo = [
    n ? `${plural(n, 'decision')} I made` : '',
    req.apply.length ? `${plural(req.apply.length, 'item')} you had ready to apply` : '',
    req.reopen.length ? `${plural(req.reopen.length, 'finding')} I reopened` : '',
    req.push.length ? `${plural(req.push.length, 'change')} I’ve read and want pushed` : '',
    req.instruct.length ? `${plural(req.instruct.length, 'finding')} I gave my own instruction for` : '',
  ].filter(Boolean).join(', ');
  return [
    `Carry out my Review Desk request for ${pr.repo}#${pr.number}: ${todo || 'nothing new'}.`,
    ...head(pr),
    '',
    ...(files
      ? [`The brief is in ${files.brief} and my request is in ${files.request}. Read both first; they are the record for this PR.`]
      : ['My request, as JSON (the ids are the ones in the brief you wrote):', JSON.stringify(req)]),
    'Do what the request says for each decision, make the changes listed under "apply" on your machine, leave "skip" alone, and draft a fix for each finding under "reopen".',
    ...(req.instruct.length ? ['For each finding under "instruct", do what my instruction says in place of the fix or reply you had ready, and bring the result back in the brief for me to read.'] : []),
    ...(req.decisions.some((d) => d.choice === DISMISS) ? ['A decision whose choice is "dismiss" is one I judged not a real problem. Change no code for it. Draft a short reply for its thread that says so, and list it under "handled" as a "reply" with status "ready" and an outcome that starts "Not a problem".'] : []),
    'Push only the changes listed under "push", and post only the replies under "apply": I have read those. Anything else you change stays on your machine until I’ve seen it in the brief.',
    RULES_LOCAL,
    files
      ? `When you’re done, update ${files.brief}: move what’s settled out of "decisions" into "handled" with its "changes", set each handled item’s "status" ("applied" once changed on your machine, "done" once pushed or posted), and set "updatedAt". Review Desk shows it from there.`
      : 'When you’re done, reply with the updated brief as JSON, with each handled item’s "status" ("applied" once changed on your machine, "done" once pushed or posted).',
  ].join('\n');
}

/**
 * Takes one decision to the PR's chat. The question is the developer's to type; the prompt carries what the
 * decision is and where the record is, and asks that nothing be recorded without their say-so.
 */
export function askPrompt(pr: PrDetail, d: BriefDecision, briefFile: string | null): string {
  return [
    `I have a question about a decision on ${pr.repo}#${pr.number} before I make it. Don’t change anything yet.`,
    ...head(pr),
    '',
    `The decision: ${d.title}`,
    ...(d.why ? [d.why] : []),
    ...d.options.map((o) => `- ${o.title}${o.detail ? ` (${o.detail})` : ''}`),
    ...(d.ref ? [`Where: ${d.ref}`] : []),
    briefFile ? `The full brief is in ${briefFile}.` : '',
    '',
    briefFile
      ? `If we settle it here, ask me before recording it. With my yes, update the decision in ${briefFile} and set "updatedAt"; Review Desk shows it from there.`
      : 'If we settle it here, say which option we chose so I can record it in Review Desk.',
    '',
    'My question: ',
  ].filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n');
}
