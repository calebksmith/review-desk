import { describe, expect, it } from 'vitest';
import { SampleSource } from '../src/sample';
import { milestoneGroups, needsYou, prRow, queueGroups, repoGroups } from '../src/sidebar';

describe('sidebar', () => {
  it('groups PRs in working order, failing first, and leaves out empty groups', async () => {
    const queue = await new SampleSource().listPrs();
    const groups = queueGroups(queue);
    // The sample has one draft of your own (#62), so "Your PRs" shows; empty groups such as "Approved" don't.
    expect(groups.map((g) => g.label)).toEqual(['Needs you', 'Your PRs', 'Dependency updates', 'Merged']);
    const needs = groups[0]!.prs.map((p) => p.number);
    expect(needs[0]).toBe(55);
    expect(needs).toHaveLength(3);
    // Dependabot's updates have a group of their own, so they don't bury the PRs that need reading.
    expect(groups[2]!.prs.map((p) => p.number).sort()).toEqual([60, 61]);
  });

  it('counts what needs the reviewer for the badge', async () => {
    const queue = await new SampleSource().listPrs();
    expect(needsYou(queue)).toBe(5);
    // Approving everything leaves the two failing PRs, plus two ready to merge, which alone is your move: 4.
    expect(needsYou(queue.map((p) => ({ ...p, myReview: 'approved' as const })))).toBe(4);
  });
});

describe('sidebar with a team', () => {
  it('groups your PRs apart and counts what needs you', async () => {
    const queue = await new SampleSource('team').listPrs();
    expect(queueGroups(queue).map((g) => g.label)).toEqual(['Needs you', 'Your PRs', 'Dependency updates', 'Waiting on others', 'Approved', 'Merged']);
    expect(queueGroups(queue).find((g) => g.bucket === 'mine')!.prs.map((p) => `${p.repo}#${p.number}`).sort()).toEqual([
      'acme/payments-api#108', 'acme/payments-api#109', 'acme/storefront#122', 'acme/storefront#123', 'acme/storefront#124',
    ]);
    // Review requests and unassigned PRs (storefront 102, 103, 112, 121, 125, 126, 127; payments 102), the re-review
    // of 110 (priya pushed after your changes request), plus your 123 (ready) and 124 (changes requested).
    expect(needsYou(queue)).toBe(11);
    // Both repos have a #102; they're two PRs.
    expect(queue.filter((p) => p.number === 102).map((p) => p.repo).sort()).toEqual(['acme/payments-api', 'acme/storefront']);
  });
});

describe('sidebar across repos', () => {
  it('groups by repo, most of your turn first, each with its own status groups', async () => {
    const queue = await new SampleSource('team').listPrs();
    const repos = repoGroups(queue);
    expect(repos.map((r) => [r.repo, r.yourTurn])).toEqual([['acme/storefront', 10], ['acme/payments-api', 1]]);
    expect(repos[1]!.groups.map((g) => g.label)).toEqual(['Needs you', 'Your PRs']);
    expect(repos[1]!.groups.flatMap((g) => g.prs).every((p) => p.repo === 'acme/payments-api')).toBe(true);
    expect(repoGroups([])).toEqual([]);
  });

  it('says on each row what is wrong or waiting, since the sidebar is the only list', async () => {
    const queue = await new SampleSource().listPrs();
    const by = (n: number) => queue.find((p) => p.number === n)!;
    expect(prRow(by(61), queue)).toMatchObject({ label: '#61 Bump eslint from 9.39.5 to 10.12.0', description: '2 checks failing', tone: 'bad', state: 'open' });
    // The usual state for its group goes unsaid; a draft and a merged PR get their own icon.
    expect(prRow(by(60), queue).description).toBe('');
    expect(prRow(by(62), queue).state).toBe('draft');
    expect(prRow(by(48), queue).state).toBe('merged');
    // What the desk knows comes before what GitHub says: decisions waiting, decided, or with the agent.
    const key = 'calebksmith/portfolio#61';
    expect(prRow(by(61), queue, { outlook: { [key]: { total: 2, needed: 1, next: 'Pick a fix' } }, working: [] })).toMatchObject({ description: '1 decision needed', tone: 'warn' });
    expect(prRow(by(61), queue, { outlook: { [key]: { total: 2, needed: 1, next: 'Pick a fix' } }, working: [] }).tooltip).toContain('Next: Pick a fix');
    expect(prRow(by(61), queue, { outlook: { [key]: { total: 2, needed: 0, next: null } }, working: [] }).description).toBe('Decisions made, ready to send');
    expect(prRow(by(61), queue, { outlook: {}, working: [key] }).description).toBe('Claude is working on your request');
    expect(prRow(by(61), queue, undefined, true).description).toBe('portfolio · 2 checks failing');
  });

  it('groups by milestone, soonest due first, with the rest under "No milestone"', async () => {
    const queue = await new SampleSource().listPrs();
    const [a, b, ...rest] = queue;
    const dated = [
      { ...a!, milestone: { title: 'Later', dueOn: '2027-02-01T00:00:00Z' } },
      { ...b!, milestone: { title: 'Sooner', dueOn: '2027-01-01T00:00:00Z' } },
      ...rest,
    ];
    const groups = milestoneGroups(dated);
    expect(groups.map((g) => g.title)).toEqual(['Sooner', 'Later', 'No milestone']);
    expect(groups.reduce((n, g) => n + g.groups.reduce((m, x) => m + x.prs.length, 0), 0)).toBe(queue.length);
  });
});
