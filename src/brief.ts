import { OTHER, type Brief, type BriefDecision, type BriefHandled, type BriefLine, type BriefOption, type Choices, type DecisionKind, type DeskRequest, type PrDetail } from './protocol';
import { plural } from './status';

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

export const EMPTY_CHOICES: Choices = { picks: {}, notes: {}, overruled: [] };

const KINDS: DecisionKind[] = ['defect', 'dispute', 'product', 'design', 'conflict'];
const text = (v: unknown, max = 600) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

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
      if (!p || !t || id === OTHER || ids.has(id)) continue;
      ids.add(id);
      options.push({ id, title: t, detail: text(p.detail, 300), ...(p.recommended === true ? { recommended: true } : {}) });
    }
    // A decision with nothing to choose between isn't one the developer can act on here.
    if (options.length < 2) continue;
    const kind = KINDS.includes(o.kind as DecisionKind) ? (o.kind as DecisionKind) : 'defect';
    // The agents can't judge product or design questions, so a recommendation there is dropped; elsewhere only one stands.
    let recommended = false;
    const clean = options.map((p) => { const keep = !!p.recommended && !recommended && kind !== 'product' && kind !== 'design'; recommended ||= keep; const { recommended: _r, ...rest } = p; return keep ? { ...rest, recommended: true } : rest; });
    const sev = typeof o.severity === 'number' && o.severity >= 0 && o.severity <= 3 ? Math.round(o.severity) : null;
    decisions.push({ id: fresh(o.id, `d${i + 1}`), kind, title, why: text(o.why), severity: sev, source: text(o.source, 120), options: clean, evidence: lines(o.evidence), ref: text(o.ref, 200) || null });
  }

  const handled: BriefHandled[] = [];
  for (const [i, h] of list(b.handled).entries()) {
    const o = obj(h);
    const title = text(o?.title, 200);
    if (!o || !title) continue;
    const kind = o.kind === 'fix' ? 'fix' : 'reply';
    handled.push({ id: fresh(o.id, `h${i + 1}`), kind, title, outcome: text(o.outcome, 80) || (kind === 'fix' ? 'Fix ready' : 'Ruled out · reply drafted'), evidence: lines(o.evidence) });
  }

  if (!decisions.length && !handled.length) return null;
  const when = text(b.updatedAt, 40);
  return { repo: at.repo, number: at.number, headSha: text(b.headSha, 64), updatedAt: Number.isNaN(Date.parse(when)) ? new Date(0).toISOString() : when, summary: text(b.summary, 300), decisions, handled };
}

/** A decision counts as made once an option is picked; "Something else" also needs the instruction written. */
export function decided(d: BriefDecision, c: Choices): boolean {
  const pick = c.picks[d.id];
  if (!pick) return false;
  return pick === OTHER ? !!c.notes[d.id]?.trim() : d.options.some((o) => o.id === pick);
}

/** What the developer chose on a decision, in words; null until they have. */
export function chosen(d: BriefDecision, c: Choices): string | null {
  if (!decided(d, c)) return null;
  const pick = c.picks[d.id]!;
  return pick === OTHER ? c.notes[d.id]!.trim() : d.options.find((o) => o.id === pick)!.title;
}

/** The numbers above the Decisions list: what the agents handled, what the developer decided or overruled, what's left. */
export function tally(b: Brief, c: Choices): { handled: number; byYou: number; needed: number } {
  const done = b.decisions.filter((d) => decided(d, c)).length;
  const overruled = b.handled.filter((h) => c.overruled.includes(h.id)).length;
  return { handled: b.handled.length - overruled, byYou: done + overruled, needed: b.decisions.length - done };
}

export interface RequestItem {
  /** The row it comes from, so the request list can point back at it. */
  id: string;
  kind: 'decision' | 'open' | 'fix' | 'reply' | 'reopen';
  title: string;
  detail: string;
}

/** Everything that would go to the agent, one line each: decisions made, decisions still open, fixes, replies, reopened findings. */
export function requestItems(b: Brief, c: Choices): RequestItem[] {
  const items: RequestItem[] = b.decisions.map((d) => {
    const pick = chosen(d, c);
    return pick ? { id: d.id, kind: 'decision', title: pick, detail: d.title } : { id: d.id, kind: 'open', title: 'Decision needed', detail: d.title };
  });
  const kept = b.handled.filter((h) => !c.overruled.includes(h.id));
  const fixes = kept.filter((h) => h.kind === 'fix');
  const replies = kept.filter((h) => h.kind === 'reply');
  const reopened = b.handled.filter((h) => h.kind === 'reply' && c.overruled.includes(h.id));
  if (fixes.length) items.push({ id: fixes[0]!.id, kind: 'fix', title: `Apply ${plural(fixes.length, 'ready fix', 'ready fixes')}`, detail: '' });
  if (replies.length) items.push({ id: replies[0]!.id, kind: 'reply', title: `Post ${plural(replies.length, 'reply', 'replies')}`, detail: '' });
  if (reopened.length) items.push({ id: reopened[0]!.id, kind: 'reopen', title: `Draft a fix for ${plural(reopened.length, 'reopened finding')}`, detail: '' });
  return items;
}

/** There's something to send: a decision made, or anything the agents have ready. Open decisions alone aren't a request. */
export const canSend = (b: Brief, c: Choices) => requestItems(b, c).some((i) => i.kind !== 'open');

/** The request as the agent reads it. Decisions not made yet are left out; they stay open on the desk. */
export function buildRequest(b: Brief, c: Choices, now: Date = new Date()): DeskRequest {
  const over = (h: BriefHandled) => c.overruled.includes(h.id);
  return {
    repo: b.repo, number: b.number, headSha: b.headSha, sentAt: now.toISOString(),
    decisions: b.decisions.filter((d) => decided(d, c)).map((d) => {
      const pick = c.picks[d.id]!;
      return pick === OTHER ? { id: d.id, title: d.title, choice: OTHER, instruction: c.notes[d.id]!.trim() } : { id: d.id, title: d.title, choice: pick };
    }),
    apply: b.handled.filter((h) => !over(h)).map((h) => h.id),
    skip: b.handled.filter((h) => h.kind === 'fix' && over(h)).map((h) => h.id),
    reopen: b.handled.filter((h) => h.kind === 'reply' && over(h)).map((h) => h.id),
  };
}

/** The brief no longer matches the PR: commits were pushed after it was written. */
export const isStale = (b: Brief, pr: { headSha: string }) => !!b.headSha && !!pr.headSha && !sameCommit(b.headSha, pr.headSha);
const sameCommit = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

const RULES = 'Work in a separate git worktree on the PR’s branch, and don’t push or post anything until I agree.';
const head = (pr: PrDetail) => [`PR: ${pr.repo}#${pr.number} "${pr.title}"${pr.url ? ` ${pr.url}` : ''}`, `Branch: ${pr.headRef} → ${pr.baseRef}`];

/**
 * Asks the agent to write a PR's brief: check each of the reviewer's findings against the code and sort them.
 * The rules are the product's guards against dismissing a real finding: evidence with file and line, and
 * anything it can't settle goes to the developer.
 */
export function briefPrompt(pr: PrDetail, file: string | null): string {
  const findings = pr.conversation.filter((it) => it.kind === 'thread' && !it.resolved);
  return [
    'Prepare the Review Desk brief for this pull request. Don’t change any code yet.',
    ...head(pr),
    '',
    findings.length ? `It has ${plural(findings.length, 'unresolved review finding')} on GitHub. Check each one against the code and sort it:` : 'It has no unresolved review findings on GitHub. Review what changed, then sort anything you find:',
    '- A decision for me: it’s confirmed and serious, the fix involves a real choice, you and the reviewer disagree, or you can’t settle it. Give 2 to 4 options and mark one recommended. For a product or design question, recommend nothing.',
    '- Handled, kind "fix": confirmed, with one obvious fix you have ready.',
    '- Handled, kind "reply": disproved, or a preference and not a defect. Rule a finding out only by naming the code that makes it impossible, with file and line, and draft the reply for its thread.',
    'Also raise, as a "product" decision, anything the linked issue or the description leaves unspecified that changes how the product behaves.',
    '',
    file ? `Write the brief as JSON to ${file}:` : 'Reply with the brief as JSON:',
    `{ "repo": "${pr.repo}", "number": ${pr.number}, "headSha": "${pr.headSha}", "updatedAt": "<now, ISO 8601>", "summary": "What the PR does, in one sentence",`,
    '  "decisions": [{ "id": "d1", "kind": "defect | dispute | product | design | conflict", "title": "The problem in plain language", "why": "Why it matters", "severity": 1, "source": "Found by Codex · Confirmed by Claude", "ref": "src/a.ts:12",',
    '    "options": [{ "id": "o1", "title": "What to do", "detail": "What it costs or changes", "recommended": true }],',
    '    "evidence": [{ "who": "Codex", "text": "What it found" }, { "who": "Claude", "text": "What you checked, with file and line" }] }],',
    '  "handled": [{ "id": "h1", "kind": "fix | reply", "title": "The finding", "outcome": "Fix ready · 4 lines", "evidence": [{ "who": "The fix", "text": "What it changes" }] }] }',
    'Write plainly, for someone who won’t read the code. Keep every id stable if you update the brief later.',
  ].join('\n');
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
  ].filter(Boolean).join(', ');
  return [
    `Carry out my Review Desk request for ${pr.repo}#${pr.number}: ${todo || 'nothing new'}.`,
    ...head(pr),
    '',
    ...(files
      ? [`The brief is in ${files.brief} and my request is in ${files.request}. Read both first; they are the record for this PR.`]
      : ['My request, as JSON (the ids are the ones in the brief you wrote):', JSON.stringify(req)]),
    'Do what the request says for each decision, apply the fixes and replies listed under "apply", leave "skip" alone, and draft a fix for each finding under "reopen".',
    RULES,
    files ? `When you’re done, update ${files.brief}: move what’s settled out of "decisions", say what you did under "handled", and set "updatedAt". Review Desk shows it from there.` : 'When you’re done, reply with the updated brief as JSON.',
  ].join('\n');
}
