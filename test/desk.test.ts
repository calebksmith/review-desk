import { describe, expect, it } from 'vitest';
import { reviewPrompt } from '../src/agentReview';
import { EMPTY_CHOICES, parseBrief } from '../src/brief';
import { Controller, type Host } from '../src/controller';
import { GitHubSource } from '../src/github';
import { SUMMARY_MARK, type HostState, type PrDetail, type ToWebview } from '../src/protocol';
import { codexAsk, CODEX_ASK } from '../src/rounds';
import { SampleSource } from '../src/sample';
import { postedSummary, summaryState, summaryText } from '../src/summary';

const brief = () => parseBrief({
  headSha: 'abc1234def',
  decisions: [
    { id: 'd1', title: 'Retry has no limit', options: [{ id: 'cap', title: 'Cap it at 5' }, { id: 'leave', title: 'Leave it' }] },
    { id: 'd2', title: 'Empty state copy', options: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] },
  ],
  handled: [
    { id: 'h1', kind: 'fix', status: 'done', title: 'Token logged in the error path' },
    { id: 'h2', kind: 'reply', status: 'done', title: 'Race in the cache warmup', outcome: 'Not reproduced · reply posted' },
    { id: 'h3', kind: 'fix', status: 'ready', title: 'Missing await' },
  ],
}, { repo: 'acme/web', number: 1 })!;

describe('the summary for reviewers', () => {
  it('says what was fixed, ruled out, decided and left on purpose, and what is still open', () => {
    const text = summaryText(brief(), { ...EMPTY_CHOICES, picks: { d1: 'cap' } }, ['e2e'])!;
    expect(text.startsWith(SUMMARY_MARK)).toBe(true);
    expect(text).toContain('as of `abc1234`');
    expect(text).toContain('**Fixed (1)**\n- Token logged in the error path');
    expect(text).toContain('**Ruled out (1)**\n- Race in the cache warmup (not reproduced)');
    expect(text).toContain('**Decided (1)**\n- Retry has no limit: Cap it at 5');
    expect(text).toContain('**Left as it is, on purpose (1)**\n- e2e is failing, and that is expected');
    expect(text).toContain('**Still open (2)**\n- Empty state copy\n- 1 more with a fix or a reply on the way');
  });

  it('has nothing to post until something is settled', () => {
    const none = parseBrief({ decisions: [{ id: 'd1', title: 'T', options: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] }] }, { repo: 'acme/web', number: 1 })!;
    expect(summaryText(none, EMPTY_CHOICES)).toBeNull();
  });

  it('knows whether the one on the pull request is yours and still current', () => {
    const b = brief();
    const text = summaryText(b, EMPTY_CHOICES)!;
    const say = (author: string, body: string) => ({ kind: 'comment' as const, comment: { author, text: body, html: '', createdAt: '2026-01-01T00:00:00Z', url: 'https://github.com/acme/web/pull/1#issuecomment-9', isNew: false } });
    const pr = (conversation: unknown[]) => ({ conversation } as unknown as PrDetail);
    expect(summaryState(pr([]), b, EMPTY_CHOICES, [], 'me')).toMatchObject({ posted: null, current: false });
    expect(summaryState(pr([say('me', text)]), b, EMPTY_CHOICES, [], 'me')).toMatchObject({ current: true });
    expect(summaryState(pr([say('me', text)]), b, { ...EMPTY_CHOICES, picks: { d1: 'cap' } }, [], 'me')).toMatchObject({ current: false, posted: { url: 'https://github.com/acme/web/pull/1#issuecomment-9' } });
    // Someone else's summary is theirs to update, not yours.
    expect(postedSummary(pr([say('sam', text)]), 'me')).toBeNull();
  });
});

describe('what a review is asked to look at', () => {
  it('asks Codex for the whole pull request unless a focus is picked', () => {
    expect(codexAsk('all')).toBe(CODEX_ASK);
    expect(codexAsk('all', '@codex review please')).toBe('@codex review please');
    expect(codexAsk('security')).toBe('@codex review for security problems');
    expect(codexAsk('since')).toContain('Read the whole pull request for context');
  });

  it('has your own agent read the whole pull request, whatever it reports on', async () => {
    const pr = await new SampleSource('team').getPr('acme/storefront', 102, null);
    const whole = reviewPrompt(pr, null);
    expect(whole).toContain('Read the whole pull request first, every commit from');
    expect(whole).toContain('not only the latest commit. Review the whole pull request.');
    expect(reviewPrompt(pr, null, 'since')).toContain('Report on what changed since the last review');
    expect(reviewPrompt(pr, null, 'tests')).toContain('Report on the tests only');
    // The gate: a finding has to be shown, likely, and about this pull request.
    expect(whole).toContain('Report a finding only if all three hold');
  });

  it('tells your agent what was already settled, not only what is still open', async () => {
    const pr = await new SampleSource().getPr('calebksmith/portfolio', 55, null);
    const text = reviewPrompt(pr, null);
    expect(pr.conversation.some((it) => it.kind === 'thread' && it.resolved)).toBe(true);
    expect(text).toContain('Already settled (raise one again only if the code it is about has changed since):');
  });
});

function setup() {
  const sent: ToWebview[] = [];
  const store = new Map<string, unknown>();
  const prompts: string[] = [];
  const host: Host = { post: (m) => sent.push(m), openFile: () => {}, openExternal: () => {}, confirm: async () => true, askAgent: async (p) => { prompts.push(p); return 'clipboard'; }, choose: async () => undefined, switchRepository: () => {}, findingsFile: async () => null, readBrief: async () => null, writeRequest: async () => null, briefFile: async () => null };
  const source = new SampleSource();
  const c = new Controller(source, { get: <T>(k: string) => store.get(k) as T, set: (k, v) => { store.set(k, v); } }, host);
  const last = (): HostState => (sent.filter((m) => m.type === 'state').at(-1) as { state: HostState }).state;
  const toast = () => (sent.filter((m) => m.type === 'toast').at(-1) as { text: string } | undefined)?.text;
  return { c, store, last, prompts, toast, source };
}

describe('the desk', () => {
  it('remembers a failing check you called expected, per pull request, and takes it back', async () => {
    const { c, last, store } = setup();
    await c.handle({ type: 'openPr', key: 'calebksmith/portfolio#55' });
    await c.handle({ type: 'expectCheck', name: 'Tests' });
    expect(last().expected).toEqual(['Tests']);
    await c.handle({ type: 'openPr', key: 'calebksmith/portfolio#52' });
    expect(last().expected).toEqual([]);
    await c.handle({ type: 'openPr', key: 'calebksmith/portfolio#55' });
    expect(last().expected).toEqual(['Tests']);
    await c.handle({ type: 'expectCheck', name: 'Tests' });
    expect(store.get('expected:calebksmith/portfolio#55')).toEqual([]);
  });

  it('asks Claude only for what is ticked, and leaves an expected failure alone', async () => {
    const { c, prompts } = setup();
    await c.handle({ type: 'openPr', key: 'calebksmith/portfolio#55' });
    await c.handle({ type: 'prepareBrief' });
    expect(prompts.at(-1)).toContain('1 check is failing: Tests');
    await c.handle({ type: 'prepareBrief', skip: ['check:Tests'] });
    expect(prompts.at(-1)).not.toContain('is failing');
    await c.handle({ type: 'expectCheck', name: 'Tests' });
    await c.handle({ type: 'prepareBrief' });
    expect(prompts.at(-1)).toContain('Tests is failing and I’ve said that’s expected. Leave it alone.');
  });

  it('goes back to the list without dropping what is already loaded', async () => {
    const { c, last } = setup();
    await c.handle({ type: 'ready' });
    await c.handle({ type: 'openPr', key: 'calebksmith/portfolio#55' });
    await c.handle({ type: 'back' });
    expect(last()).toMatchObject({ view: 'queue', pr: null, loading: false, intro: false });
    expect(last().queue.length).toBeGreaterThan(0);
  });

  it('posts the summary once, then updates that same comment', async () => {
    const { c, last, toast, source } = setup();
    await c.handle({ type: 'ready' });
    await c.handle({ type: 'openPr', key: 'calebksmith/portfolio#55' });
    expect(last().brief).not.toBeNull();
    const first = last().brief!.decisions[0]!;
    await c.handle({ type: 'pick', decision: first.id, option: first.options[0]!.id });
    await c.handle({ type: 'postSummary' });
    expect(toast()).toBe('Posted the summary on #55.');
    const count = () => last().pr!.conversation.filter((it) => it.kind === 'comment' && it.comment.text.includes(SUMMARY_MARK)).length;
    expect(count()).toBe(1);
    await c.handle({ type: 'expectCheck', name: 'Tests' });
    await c.handle({ type: 'postSummary' });
    expect(toast()).toBe('Updated the summary on #55.');
    expect(count()).toBe(1);
    const posted = (await source.getPr('calebksmith/portfolio', 55, null)).conversation.flatMap((it) => (it.kind === 'comment' && it.comment.text.includes(SUMMARY_MARK) ? [it.comment.text] : []))[0]!;
    expect(posted).toContain('Tests is failing, and that is expected');
  });
});

describe('loading a long review from GitHub', () => {
  it('reads every page of review threads, so the counts are GitHub’s', async () => {
    const thread = (i: number) => ({ id: `T${i}`, isResolved: i % 2 === 0, isOutdated: false, path: 'a.ts', line: i, originalLine: i, comments: { nodes: [{ author: { login: 'codex' }, createdAt: '2026-01-01T00:00:00Z', body: `P1 finding ${i}`, bodyHTML: '', url: '' }] } });
    const page = (from: number, to: number, more: boolean) => ({ pageInfo: { hasNextPage: more, endCursor: more ? `c${to}` : null }, nodes: Array.from({ length: to - from }, (_, k) => thread(from + k)) });
    const src = new GitHubSource('token', { kind: 'repo', repo: 'acme/web' });
    Object.assign(src as object, { login: 'me' });
    const cursors: unknown[] = [];
    const raw = {
      number: 1, title: 't', url: '', additions: 0, deletions: 0, updatedAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z', isDraft: false, state: 'OPEN', headRefOid: 'abc', headRefName: 'h', baseRefName: 'main',
      isCrossRepository: false, author: { login: 'a' }, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: null, body: '', bodyHTML: '', id: 'PR_1', milestone: null,
      labels: { nodes: [] }, latestReviews: { nodes: [] }, reviewRequests: { nodes: [] }, reviewThreads: { nodes: [] }, recentThreads: { nodes: [] }, timelineItems: { nodes: [] }, commits: { nodes: [] }, repository: { nameWithOwner: 'acme/web' },
      files: { nodes: [] }, comments: { nodes: [] }, reviews: { nodes: [] }, pending: { nodes: [] }, threads: page(0, 100, true),
    };
    (src as unknown as { octokit: unknown }).octokit = {
      graphql: async (q: string, v: { after?: string }) => {
        if (q.includes('isRequired')) return { repository: { pullRequest: { commits: { nodes: [] } } } };
        if (v.after) { cursors.push(v.after); return { repository: { pullRequest: { threads: v.after === 'c100' ? page(100, 200, true) : page(200, 230, false) } } }; }
        return { repository: { squashMergeAllowed: true, mergeCommitAllowed: false, rebaseMergeAllowed: false, pullRequest: raw } };
      },
      paginate: async () => [],
      pulls: { listFiles: {} }, checks: { listForRef: {} },
      repos: { getCombinedStatusForRef: async () => ({ data: { statuses: [] } }) },
    };
    const pr = await src.getPr('acme/web', 1, null);
    expect(cursors).toEqual(['c100', 'c200']);
    expect(pr.conversation.filter((it) => it.kind === 'thread')).toHaveLength(230);
    expect(pr.unresolvedThreads).toBe(115);
  });
});
