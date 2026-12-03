import { describe, expect, it } from 'vitest';
import { askPrompt, checklist, linkedMark, linkedNote, linkedPrompt, linkedStatus, linkedWork, needsYouCount, ticketOf, ticketPrefixes } from '../src/desk';
import type { LinkedPr, PrSummary } from '../src/protocol';
import { SampleSource } from '../src/sample';

const base: PrSummary = {
  repo: 'acme/web', number: 7, title: 'Saved carts', author: 'me', url: 'https://github.com/acme/web/pull/7', additions: 0, deletions: 0, updatedAt: '2026-01-02T00:00:00Z', headSha: 'abc', isDraft: false, state: 'open',
  labels: [], myReview: null, myReviewSha: null, checks: { passed: 3, failed: 0, pending: 0, total: 3 }, mergeable: true, mergeState: 'clean', unresolvedThreads: 0,
  headRef: 'eng-412-saved-carts', fromFork: false, baseRef: 'main', mine: true, reviewDecision: 'review_required', reviewers: [], reviewRequested: false,
  createdAt: '2026-01-01T00:00:00Z', requestedAt: null, milestone: null, dependsOn: [], linear: { key: 'ENG-412', url: null }, findingCounts: { p0: 0, p1: 0 }, failing: [], codex: null,
};
const pr = (p: Partial<PrSummary> = {}): PrSummary => ({ ...base, ...p });
const theirs = (p: Partial<PrSummary> = {}): PrSummary => pr({ mine: false, author: 'priya', ...p });

describe('the checklist on your own pull request', () => {
  it('names the next step in order: conflicts, failing checks, requested changes, comments, a reviewer', () => {
    const all = { mergeable: false, checks: { passed: 1, failed: 2, pending: 0, total: 3 }, reviewDecision: 'changes_requested' as const, unresolvedThreads: 3 };
    expect(checklist(pr(all))).toMatchObject({ section: 'you', next: 'Resolve conflicts' });
    expect(checklist(pr({ ...all, mergeable: true })).next).toBe('Fix failing checks');
    expect(checklist(pr({ reviewDecision: 'changes_requested', unresolvedThreads: 3 })).next).toBe('Make the requested changes');
    expect(checklist(pr({ unresolvedThreads: 3 })).next).toBe('Reply to 3 comments');
    expect(checklist(pr({ unresolvedThreads: 1 })).next).toBe('Reply to 1 comment');
    expect(checklist(pr()).next).toBe('Assign a reviewer');
  });

  it('waits on a reviewer who was asked, and is ready once approved or when no review is required', () => {
    expect(checklist(pr({ reviewers: [{ login: 'priya', state: 'requested' }] }))).toMatchObject({ section: 'wait', next: 'Waiting on priya', reviewer: { text: 'priya was asked', mark: 'off' } });
    expect(checklist(pr({ reviewDecision: 'approved', reviewers: [{ login: 'priya', state: 'approved' }] }))).toMatchObject({ section: 'you', next: 'Ready to merge', reviewer: { text: 'priya approved', mark: 'ok' } });
    expect(checklist(pr({ reviewDecision: null }))).toMatchObject({ next: 'Ready to merge', reviewer: { text: 'Not required', mark: 'off' } });
    expect(checklist(pr({ reviewDecision: null, checks: { passed: 1, failed: 0, pending: 1, total: 2 } }))).toMatchObject({ section: 'wait', next: 'Waiting on checks' });
    expect(checklist(pr({ reviewDecision: null, mergeState: 'behind' })).next).toBe('Update from main');
  });

  it('lists a draft apart, with what is wrong with it', () => {
    expect(checklist(pr({ isDraft: true }))).toMatchObject({ section: 'draft', next: 'Draft', reviewer: { text: 'No reviewer', mark: 'off' } });
    expect(checklist(pr({ isDraft: true, mergeable: false })).next).toBe('Draft · conflicts');
    expect(checklist(pr({ isDraft: true, unresolvedThreads: 2 })).next).toBe('Draft · 2 open comments');
    expect(checklist(pr({ isDraft: true })).lines[0]!.text).toBe('Still a draft.');
  });

  it('leaves bots out of the reviewer column and puts the one who wants changes first', () => {
    const reviewers = [{ login: 'chatgpt-codex-connector', state: 'commented' as const }, { login: 'sam', state: 'approved' as const }, { login: 'priya', state: 'changes_requested' as const }];
    expect(checklist(pr({ reviewers })).reviewer).toEqual({ text: 'priya wants changes, 1 other', mark: 'warn' });
  });
});

describe('the checklist cells', () => {
  it('reads checks, conflicts and comments straight from GitHub', () => {
    expect(checklist(pr())).toMatchObject({ checks: { text: 'Passing', mark: 'ok' }, conflicts: { text: 'No conflicts', mark: 'ok' }, comments: { text: 'None open', mark: 'off' } });
    expect(checklist(pr({ checks: { passed: 0, failed: 0, pending: 0, total: 0 }, mergeable: null, unresolvedThreads: 4 }))).toMatchObject({ checks: { text: 'No checks' }, conflicts: { text: 'Not known' }, comments: { text: '4 open', mark: 'warn' } });
    const failing = checklist(pr({ checks: { passed: 1, failed: 1, pending: 0, total: 2 }, failing: ['e2e'] }));
    expect(failing.checks).toEqual({ text: 'Failing', mark: 'bad' });
    expect(failing.lines.find((l) => l.mark === 'bad')).toMatchObject({ text: '1 check is failing:', more: 'e2e.' });
  });

  it('says whether Codex has reviewed the newest commit, and offers a review when it has not', () => {
    const none = checklist(pr());
    expect(none.codex).toEqual({ text: 'Not requested', mark: 'off' });
    expect(none.lines.find((l) => l.action === 'codex')!.text).toBe('No Codex review.');
    const stale = checklist(pr({ codex: { at: '2026-01-01T00:00:00Z', current: false } }));
    expect(stale.codex).toEqual({ text: 'Out of date', mark: 'warn' });
    expect(stale.lines.find((l) => l.action === 'codex')!.more).toBe('Commits were pushed after that.');
    const current = checklist(pr({ codex: { at: '2026-01-01T00:00:00Z', current: true } }));
    expect(current.codex).toEqual({ text: 'Reviewed', mark: 'ok' });
    expect(current.lines.some((l) => l.action === 'codex')).toBe(false);
    // Asked from the desk: no second request is offered while the first is out.
    const asked = checklist(pr({ codex: { at: '2026-01-01T00:00:00Z', current: false } }), true);
    expect(asked.codex.text).toBe('Requested');
    expect(asked.lines.some((l) => l.action === 'codex')).toBe(false);
  });
});

describe('the checklist on someone else’s pull request', () => {
  it('is yours when you were asked, or asked again, and theirs once you have answered', () => {
    expect(checklist(theirs({ reviewRequested: true }))).toMatchObject({ section: 'you', next: 'Review it', reviewer: { text: 'You were asked', mark: 'warn' } });
    expect(checklist(theirs({ myReview: 'changes_requested', myReviewSha: 'old' }))).toMatchObject({ section: 'you', next: 'Review the new commits' });
    expect(checklist(theirs({ myReview: 'approved', myReviewSha: 'abc', reviewDecision: 'approved' }))).toMatchObject({ section: 'wait', next: 'Waiting on priya to merge', reviewer: { text: 'You approved', mark: 'ok' } });
    expect(checklist(theirs({ myReview: 'approved', myReviewSha: 'abc' })).next).toBe('Needs another approval');
    expect(checklist(theirs({ myReview: 'changes_requested', myReviewSha: 'abc' }))).toMatchObject({ section: 'wait', next: 'Waiting on priya' });
    expect(checklist(theirs({ reviewers: [{ login: 'sam', state: 'requested' }] }))).toMatchObject({ section: 'wait', next: 'Waiting on sam' });
  });

  it('keeps Dependabot’s updates in their own section, saying why one can’t merge yet', () => {
    const bump = theirs({ author: 'dependabot[bot]', title: 'Bump eslint from 9 to 10' });
    expect(checklist(bump)).toMatchObject({ section: 'deps', next: 'Ready to merge' });
    expect(checklist({ ...bump, checks: { passed: 0, failed: 2, pending: 0, total: 2 } })).toMatchObject({ section: 'deps', next: '2 checks failing' });
  });
});

describe('what Claude is asked', () => {
  it('names the pull request, states where it stands, and ends with one question', () => {
    const text = askPrompt(pr({ checks: { passed: 1, failed: 1, pending: 0, total: 2 }, failing: ['e2e'], reviewers: [{ login: 'priya', state: 'requested' }], unresolvedThreads: 2, codex: { at: '2026-01-01T12:00:00Z', current: false } }));
    expect(text).toContain('Look at pull request #7 in acme/web (ENG-412).');
    expect(text).toContain('1 check is failing (e2e)');
    expect(text).toContain('there are no conflicts');
    expect(text).toContain('commits were pushed after that');
    expect(text).toContain('priya was asked to review and has not yet');
    expect(text).toContain('2 review comments are open');
    expect(text.endsWith('What do I need to do to get this merged, and in what order?')).toBe(true);
  });

  it('asks for a review when the pull request is someone else’s and waiting on you', () => {
    const text = askPrompt(theirs({ reviewRequested: true, isDraft: false }));
    expect(text).toContain('opened by priya');
    expect(text).toContain('I was asked to review it and have not yet');
    expect(text.endsWith('what should I say?')).toBe(true);
    expect(askPrompt(theirs({ myReview: 'approved', myReviewSha: 'abc' })).endsWith('Is anything still needed from me?')).toBe(true);
  });
});

describe('the sample data', () => {
  it('gives every open pull request a section and a next step', async () => {
    for (const kind of ['solo', 'team'] as const) {
      const queue = await new SampleSource(kind).listPrs();
      for (const p of queue.filter((q) => q.state === 'open')) expect(checklist(p).next, `${p.repo}#${p.number}`).not.toBe('');
      expect(needsYouCount(queue)).toBeGreaterThan(0);
    }
  });
});

const lp = (repo: string, number: number, title: string, state: LinkedPr['state'], headRef: string, extra: Partial<LinkedPr> = {}): LinkedPr =>
  ({ repo: `acme/${repo}`, number, title, author: 'me', url: '', state, headRef, updatedAt: `2026-01-${String(10 + number % 10).padStart(2, '0')}T00:00:00Z`, conflicts: false, checks: 'passing', ...extra });

describe('linked work', () => {
  const prs = [
    lp('web', 1, '[ENG-412] Saved carts in the storefront', 'open', 'me/eng-412-saved-carts'),
    lp('api', 2, 'ENG-412 | Saved carts endpoint', 'merged', 'eng-412-api'),
    lp('schema', 3, 'Carts table', 'merged', 'eng412-carts-table'),
    lp('web', 4, 'ENG-398: Node 22', 'merged', 'eng-398-node'),
    lp('api', 5, 'ENG-398: Node 22', 'merged', 'eng-398-node'),
    lp('web', 6, 'Share one lint config', 'open', 'shared-lint', { author: 'sam' }),
    lp('api', 7, 'Share one lint config', 'draft', 'shared-lint', { author: 'sam', conflicts: true }),
    lp('web', 8, 'Bump eslint', 'open', 'dependabot/eslint', { author: 'dependabot' }),
    lp('api', 9, 'Bump eslint', 'open', 'dependabot/eslint', { author: 'dependabot' }),
    lp('web', 10, 'Upgrade node-22-types', 'open', 'node-22-types'),
  ];

  it('reads a ticket from the title, or from the branch when the prefix is one the titles use', () => {
    const known = ticketPrefixes(prs);
    expect([...known]).toEqual(['ENG']);
    expect(ticketOf(prs[0]!, known)).toBe('ENG-412');
    expect(ticketOf(prs[2]!, known)).toBe('ENG-412');
    // "node-22" looks like a ticket, and isn't one.
    expect(ticketOf(prs[9]!, known)).toBeNull();
  });

  it('groups by ticket, then by branch name, and only shows work with something still open in two repositories', () => {
    const groups = linkedWork(prs, 'me');
    expect(groups.map((g) => [g.id, g.by, g.repos, g.mine])).toEqual([['ENG-412', 'ticket', 3, true], ['shared-lint', 'branch', 2, false]]);
    // ENG-398 is all merged, and Dependabot's matching branches aren't a piece of work.
    expect(groups[0]!.prs.map((p) => p.state)).toEqual(['open', 'merged', 'merged']);
  });

  it('says where a piece of work stands', () => {
    const [carts, lint] = linkedWork(prs, 'me');
    expect(linkedStatus(carts!)).toBe('2 merged. Still open: web#1.');
    // Newest first.
    expect(linkedStatus(lint!)).toBe('Still open: api#7 (draft, conflicts), web#6.');
    expect(linkedNote(lint!.prs.find((p) => p.number === 7)!)).toBe('Draft · conflicts');
    expect(linkedNote(lp('web', 1, 't', 'closed', 'b'))).toBe('Closed, not merged');
    expect(linkedNote(lp('web', 1, 't', 'open', 'b', { checks: 'failing' }))).toBe('Open · failing checks');
    // The same marks as the list: red for what blocks it, a ring for nothing to act on, a dot when it's open and fine.
    expect([lp('web', 1, 't', 'open', 'b', { checks: 'failing' }), lp('web', 1, 't', 'draft', 'b', { conflicts: true }), lp('web', 1, 't', 'merged', 'b'), lp('web', 1, 't', 'draft', 'b'), lp('web', 1, 't', 'open', 'b')].map(linkedMark)).toEqual(['bad', 'bad', 'off', 'off', 'ok']);
  });

  it('hands Claude every pull request in the group', () => {
    const text = linkedPrompt(linkedWork(prs, 'me')[0]!);
    expect(text).toContain('These 3 pull requests in 3 repositories belong to one piece of work (ENG-412):');
    expect(text).toContain('- acme/api#2 "ENG-412 | Saved carts endpoint" by me: merged');
    expect(text).toContain('the order to merge and deploy them');
  });
});
