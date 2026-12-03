import { describe, expect, it } from 'vitest';
import { codexReview, failingNames, toLinked } from '../src/github';

const commits = (committedDate: string) => ({ nodes: [{ commit: { committedDate, statusCheckRollup: null } }] });

describe('Codex’s review, from the list query', () => {
  it('is current when its review names the newest commit', () => {
    const p = { headRefOid: 'new', commits: commits('2026-01-02T00:00:00Z'), latestReviews: { nodes: [{ author: { login: 'chatgpt-codex-connector' }, state: 'COMMENTED', submittedAt: '2026-01-02T01:00:00Z', commit: { oid: 'new' } }] } };
    expect(codexReview(p)).toEqual({ at: '2026-01-02T01:00:00Z', current: true });
    expect(codexReview({ ...p, headRefOid: 'newer' })).toEqual({ at: '2026-01-02T01:00:00Z', current: false });
  });

  it('reads a "no issues" comment too, and compares it with when the newest commit was made', () => {
    const p = { headRefOid: 'new', commits: commits('2026-01-02T00:00:00Z'), latestReviews: { nodes: [] }, recentComments: { nodes: [{ author: { login: 'priya' }, createdAt: '2026-01-03T00:00:00Z' }, { author: { login: 'chatgpt-codex-connector' }, createdAt: '2026-01-01T00:00:00Z' }] } };
    expect(codexReview(p)).toEqual({ at: '2026-01-01T00:00:00Z', current: false });
    expect(codexReview({ ...p, commits: commits('2025-12-31T00:00:00Z') })!.current).toBe(true);
    expect(codexReview({ ...p, recentComments: { nodes: [] } })).toBeNull();
  });
});

describe('failing checks by name', () => {
  it('names each failed check once, whichever way it was reported', () => {
    expect(failingNames([
      { __typename: 'CheckRun', name: 'e2e', status: 'COMPLETED', conclusion: 'FAILURE' },
      { __typename: 'CheckRun', name: 'e2e', status: 'COMPLETED', conclusion: 'TIMED_OUT' },
      { __typename: 'CheckRun', name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { __typename: 'CheckRun', name: 'build', status: 'IN_PROGRESS', conclusion: null },
      { __typename: 'StatusContext', context: 'deploy/preview', state: 'ERROR' },
    ])).toEqual(['e2e', 'deploy/preview']);
  });
});

describe('a linked pull request', () => {
  const raw = { number: 2, title: 'ENG-1 | t', url: 'u', state: 'OPEN' as const, isDraft: true, headRefName: 'eng-1', updatedAt: '2026-01-01T00:00:00Z', mergeable: 'CONFLICTING' as const, author: null, repository: { nameWithOwner: 'acme/api' }, commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] } };
  it('keeps its state, conflicts and checks', () => {
    expect(toLinked(raw)).toMatchObject({ repo: 'acme/api', state: 'draft', conflicts: true, checks: 'failing', author: 'ghost' });
    expect(toLinked({ ...raw, state: 'MERGED', mergeable: 'UNKNOWN', commits: { nodes: [] } })).toMatchObject({ state: 'merged', conflicts: null, checks: 'none' });
    expect(toLinked({ ...raw, state: 'CLOSED', isDraft: false })).toMatchObject({ state: 'closed' });
  });
});
