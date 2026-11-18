import { describe, expect, it } from 'vitest';
import { analysisPlan, askPrompt, briefFor, briefPath, briefPrompt, generalComments, buildRequest, byYou, canSend, chosen, decided, isCall, pickOf, EMPTY_CHOICES, isStale, outlook, parseBrief, requestItems, requestPath, requestPrompt, tally } from '../src/brief';
import { OTHER, type Brief, type Choices, type PrDetail } from '../src/protocol';
import { sampleBrief } from '../src/sample-briefs';
import { SampleSource } from '../src/sample';

const at = { repo: 'calebksmith/portfolio', number: 55 };
const brief = (): Brief => parseBrief(sampleBrief(at.repo, at.number), at)!;
const pick = (picks: Record<string, string>, more: Partial<Choices> = {}): Choices => ({ ...EMPTY_CHOICES, picks, ...more });

describe('brief files', () => {
  it('keeps a PR’s brief and request in one folder, named so the PR reads back', () => {
    expect(briefPath('my-org/web-app', 102)).toBe('.review-desk/my-org__web-app-102/brief.json');
    expect(requestPath('my-org/web-app', 102)).toBe('.review-desk/my-org__web-app-102/request.json');
    expect(briefFor('/repo/.review-desk/my-org__web-app-102/brief.json')).toEqual({ repo: 'my-org/web-app', number: 102 });
    expect(briefFor('/repo/.review-desk/my-org__web-app-102/request.json')).toBeNull();
    expect(briefFor('/repo/.review-desk/my-org__web-app-102.json')).toBeNull();
  });
});

describe('parseBrief', () => {
  it('reads the sample brief', () => {
    const b = brief();
    expect(b.decisions.map((d) => d.id)).toEqual(['token-in-log', 'report-time-zone']);
    expect(b.handled.map((h) => h.kind)).toEqual(['fix', 'reply']);
    expect(b.decisions[0]!.options.filter((o) => o.recommended)).toHaveLength(1);
  });

  it('refuses a brief written for another PR', () => {
    expect(parseBrief(sampleBrief(at.repo, at.number), { repo: at.repo, number: 52 })).toBeNull();
  });

  it('drops what isn’t a decision or a finding, and is null when nothing is left', () => {
    expect(parseBrief('nonsense', at)).toBeNull();
    expect(parseBrief({ decisions: [{ title: 'No options' }, { title: 'One option', options: [{ title: 'Only' }] }], handled: [{}, 3] }, at)).toBeNull();
    const b = parseBrief({ decisions: [{ title: 'Real', options: [{ title: 'A' }, { title: 'B' }, { nope: true }] }, 'junk'], handled: [{ title: 'Handled' }] }, at)!;
    expect(b.decisions).toHaveLength(1);
    expect(b.decisions[0]!.options.map((o) => o.id)).toEqual(['o1', 'o2']);
    expect(b.handled[0]).toMatchObject({ id: 'h1', kind: 'reply' });
  });

  it('keeps ids apart, and never lets an option take the id of “Something else”', () => {
    const b = parseBrief({ decisions: [
      { id: 'x', title: 'One', options: [{ id: 'a', title: 'A' }, { id: 'a', title: 'Again' }, { id: OTHER, title: 'Other' }, { id: 'b', title: 'B' }] },
      { id: 'x', title: 'Two', options: [{ title: 'A' }, { title: 'B' }] },
    ] }, at)!;
    expect(b.decisions.map((d) => d.id)).toEqual(['x', 'x_']);
    expect(b.decisions[0]!.options.map((o) => o.id)).toEqual(['a', 'b']);
  });

  it('recommends nothing on product and design questions, and one option at most elsewhere', () => {
    const opts = [{ title: 'A', recommended: true }, { title: 'B', recommended: true }];
    const b = parseBrief({ decisions: [{ kind: 'product', title: 'P', options: opts }, { kind: 'defect', title: 'D', options: opts }] }, at)!;
    expect(b.decisions[0]!.options.some((o) => o.recommended)).toBe(false);
    expect(b.decisions[1]!.options.map((o) => !!o.recommended)).toEqual([true, false]);
  });
});

describe('choices', () => {
  it('lets a recommendation stand until you change it, and leaves a question open until you answer', () => {
    const b = brief();
    const [d, q] = [b.decisions[0]!, b.decisions[1]!];
    // The agents recommend an option on the defect: it's in force without a click, and it isn't "your" choice.
    expect(decided(d, EMPTY_CHOICES)).toBe(true);
    expect(chosen(d, EMPTY_CHOICES)).toBe('Redact the path in the error handler too');
    expect(byYou(d, EMPTY_CHOICES)).toBe(false);
    expect(isCall(d)).toBe(false);
    expect(chosen(d, pick({ [d.id]: 'leave' }))).toBe('Leave it and remove the new test');
    expect(byYou(d, pick({ [d.id]: 'leave' }))).toBe(true);
    expect(decided(d, pick({ [d.id]: 'gone' }))).toBe(false);
    // A product question is yours: the agent's lean is shown, never chosen for you.
    expect(isCall(q)).toBe(true);
    expect(q.options.find((o) => o.lean)?.id).toBe('local');
    expect(pickOf(q, EMPTY_CHOICES)).toBeUndefined();
    expect(decided(q, EMPTY_CHOICES)).toBe(false);
  });

  it('reads a recommendation on a product question as a lean, and keeps one mark per decision', () => {
    const b = parseBrief({ decisions: [
      { id: 'p', kind: 'product', title: 'P', options: [{ id: 'a', title: 'A', recommended: true }, { id: 'b', title: 'B', lean: true }] },
      { id: 'd', kind: 'defect', title: 'D', options: [{ id: 'a', title: 'A', lean: true }, { id: 'b', title: 'B', recommended: true }, { id: 'c', title: 'C', recommended: true }] },
    ] }, { repo: 'acme/web', number: 1 })!;
    expect(b.decisions[0]!.options).toEqual([{ id: 'a', title: 'A', detail: '', lean: true }, { id: 'b', title: 'B', detail: '' }]);
    expect(b.decisions[1]!.options).toEqual([{ id: 'a', title: 'A', detail: '' }, { id: 'b', title: 'B', detail: '', recommended: true }, { id: 'c', title: 'C', detail: '' }]);
  });

  it('needs the instruction written before “Something else” counts', () => {
    const d = brief().decisions[0]!;
    expect(decided(d, pick({ [d.id]: OTHER }))).toBe(false);
    expect(decided(d, pick({ [d.id]: OTHER }, { notes: { [d.id]: '   ' } }))).toBe(false);
    expect(chosen(d, pick({ [d.id]: OTHER }, { notes: { [d.id]: ' Cap it at 3 tries ' } }))).toBe('Cap it at 3 tries');
  });

  it('tallies what was handled, what you decided or overruled, and what is left', () => {
    const b = brief();
    // Untouched: two findings handled, one decision standing as recommended, one question waiting.
    expect(tally(b, EMPTY_CHOICES)).toEqual({ handled: 3, byYou: 0, needed: 1 });
    expect(tally(b, pick({ 'token-in-log': 'leave' }, { overruled: ['no-company'] }))).toEqual({ handled: 1, byYou: 2, needed: 1 });
    // Your own instruction on a handled finding is your change too.
    expect(tally(b, pick({ 'key-collision': OTHER }, { notes: { 'key-collision': 'Drop the promise' } }))).toEqual({ handled: 2, byYou: 1, needed: 1 });
  });
});

describe('the request', () => {
  it('lists every decision, made or not, then what the agents have ready', () => {
    const b = brief();
    expect(requestItems(b, EMPTY_CHOICES).map((i) => i.kind)).toEqual(['decision', 'open', 'fix', 'reply']);
    const items = requestItems(b, pick({ 'token-in-log': 'redact' }, { overruled: ['no-company', 'key-collision'] }));
    expect(items.map((i) => i.kind)).toEqual(['decision', 'open', 'reopen']);
    expect(items[0]!.title).toBe('Redact the path in the error handler too');
  });

  it('can be sent with decisions still open, but not with nothing in it', () => {
    const b = brief();
    expect(canSend(b, EMPTY_CHOICES)).toBe(true);
    // A question nobody has answered is all there is: nothing to send yet.
    const only: Brief = { ...b, decisions: [b.decisions[1]!], handled: [] };
    expect(canSend(only, EMPTY_CHOICES)).toBe(false);
    expect(canSend(only, pick({ 'report-time-zone': 'yes' }))).toBe(true);
  });

  it('carries the choices, the instruction, and what to apply, skip and reopen', () => {
    const b = brief();
    const req = buildRequest(b, pick({ 'token-in-log': OTHER, 'report-time-zone': 'ask' }, { notes: { 'token-in-log': 'Log only the route name' }, overruled: ['key-collision'] }), new Date('2026-11-13T10:00:00Z'));
    expect(req.sentAt).toBe('2026-11-13T10:00:00.000Z');
    expect(req.decisions).toEqual([
      { id: 'token-in-log', title: b.decisions[0]!.title, choice: OTHER, instruction: 'Log only the route name' },
      { id: 'report-time-zone', title: b.decisions[1]!.title, choice: 'ask' },
    ]);
    expect(req).toMatchObject({ apply: ['no-company'], skip: [], reopen: ['key-collision'] });
  });

  it('sends the recommendations that stand, and leaves out questions that aren’t answered', () => {
    const b = brief();
    expect(buildRequest(b, EMPTY_CHOICES).decisions).toEqual([{ id: 'token-in-log', title: b.decisions[0]!.title, choice: 'redact' }]);
  });

  it('carries your own instruction for a handled finding in place of what was ready', () => {
    const b = brief();
    const c = pick({ 'key-collision': OTHER }, { notes: { 'key-collision': 'Reword it without the promise' } });
    const req = buildRequest(b, c);
    expect(req.apply).toEqual(['no-company']);
    expect(req.instruct).toEqual([{ id: 'key-collision', title: b.handled[1]!.title, instruction: 'Reword it without the promise' }]);
    expect(requestItems(b, c).map((i) => i.title)).toContain('Reword it without the promise');
    // Chosen but not written yet: what was ready no longer goes ahead, and nothing is sent for it yet.
    const blank = buildRequest(b, pick({ 'key-collision': OTHER }));
    expect(blank).toMatchObject({ apply: ['no-company'], instruct: [] });
    expect(requestItems(b, pick({ 'key-collision': OTHER })).map((i) => i.title)).toContain('Instruction needed');
  });

  it('keeps a caution, a verdict and an overview from the analysis', () => {
    const b = brief();
    expect(b.verdict).toBe('1 blocker: the access token is still logged');
    expect(b.overview).toContain('Codex left 3 findings');
    expect(b.handled[1]!.caution).toBe('The reply promises a follow-up test');
  });
});

describe('prompts', () => {
  const pr = async (): Promise<PrDetail> => new SampleSource().getPr(at.repo, at.number, null);

  it('points the agent at the two files instead of pasting the request', async () => {
    const req = buildRequest(brief(), pick({ 'token-in-log': 'redact' }));
    const text = requestPrompt(await pr(), req, { brief: '/repo/.review-desk/x/brief.json', request: '/repo/.review-desk/x/request.json' });
    expect(text).toContain('/repo/.review-desk/x/request.json');
    expect(text).not.toContain('"choice"');
    expect(text).toContain('Push only the changes listed under "push"');
  });

  it('opens a question with the decision and asks that nothing is recorded without a yes', async () => {
    const d = brief().decisions[0]!;
    const text = askPrompt(await pr(), d, '/repo/.review-desk/x/brief.json');
    expect(text).toContain(d.title);
    expect(text).toContain('ask me before recording it');
    expect(text.endsWith('My question: ')).toBe(true);
  });

  it('pastes the request when the repo isn’t open here', async () => {
    const req = buildRequest(brief(), pick({ 'token-in-log': 'redact' }));
    expect(requestPrompt(await pr(), req, null)).toContain('"choice":"redact"');
  });

  it('asks for a brief with the rules that guard against dismissing a real finding', async () => {
    const text = briefPrompt(await pr(), '/repo/.review-desk/x/brief.json');
    expect(text).toContain('/repo/.review-desk/x/brief.json');
    expect(text).toContain('with file and line');
    expect(text).toContain('"headSha": "9d07f3e"');
  });

  it('names each failing check in the brief request, and asks whether the failure is expected', async () => {
    const base = await pr();
    const failed = { name: 'Cypress', app: 'GitHub Actions', status: 'completed' as const, conclusion: 'failure' as const, url: 'https://github.com/x/runs/1', summary: null, failedStep: 'Run e2e', excerpt: null, required: true };
    const text = briefPrompt({ ...base, checkRuns: [failed] }, null);
    expect(text).toContain('1 check is failing: Cypress (required to merge), at "Run e2e" https://github.com/x/runs/1.');
    expect(text).toContain('an option to leave it failing');
    expect(briefPrompt({ ...base, checkRuns: [] }, null)).not.toContain('failing');
  });

  it('counts reviews and comments that are not on a line of code as findings to read', async () => {
    const base = await pr();
    const say = (author: string, text: string) => ({ author, text, html: text, createdAt: '', url: '', isNew: false });
    const conversation = [
      { kind: 'review' as const, verdict: 'commented' as const, comment: say('chatgpt-codex-connector', 'The retry has no upper bound.') },
      { kind: 'comment' as const, comment: say('dana', 'This breaks the export page for admins.') },
      { kind: 'review' as const, verdict: 'approved' as const, comment: say('sam', '  ') },
      { kind: 'comment' as const, comment: say(base.author, 'Pushed a fix.') },
      { kind: 'comment' as const, comment: say('dana', '@codex review') },
    ];
    const withTalk = { ...base, checkRuns: [], conversation };
    // An empty approval, the author's own note and a bare command aren't findings.
    expect(generalComments(withTalk).map((c) => c.author)).toEqual(['chatgpt-codex-connector', 'dana']);
    expect(analysisPlan(withTalk)).toEqual([{ key: 'comments', kind: 'comments', title: '2 comments not on a line of code', detail: 'From chatgpt-codex-connector and dana' }]);
    expect(briefPrompt(withTalk, null)).not.toContain('no review findings');
    expect(briefPrompt(withTalk, null)).toContain('2 review comments from chatgpt-codex-connector and dana aren’t attached to a line of code.');
    // Asking a bot for a review with a focus, and Review Desk's own summary, aren't findings either.
    const more = [...conversation, { kind: 'comment' as const, comment: say('dana', '@codex review for security problems') }, { kind: 'comment' as const, comment: say('dana', '<!-- review-desk:summary -->\n### Review summary') }];
    expect(generalComments({ ...base, conversation: more })).toHaveLength(2);
  });

  it('asks whether a Dependabot update is needed, with merge, fix or close as the options', async () => {
    const bump = { ...(await pr()), author: 'dependabot', conversation: [] };
    expect(analysisPlan(bump)[0]).toMatchObject({ key: 'update', title: 'What this update changes' });
    expect(briefPrompt(bump, null)).toContain('merge it, fix what it breaks, or close it');
  });

  it('lists what is open as rows, and asks for exactly the rows that are ticked', async () => {
    const base = await pr();
    const failed = { name: 'Cypress', app: 'GitHub Actions', status: 'completed' as const, conclusion: 'failure' as const, url: null, summary: null, failedStep: null, excerpt: null };
    const stuck = { ...base, checkRuns: [failed], mergeable: false, conversation: [] };
    expect(analysisPlan(stuck).map((it) => [it.key, it.title])).toEqual([['conflicts', `Conflicts with ${base.baseRef}`], ['check:Cypress', 'Cypress is failing']]);
    const text = briefPrompt(stuck, null);
    expect(text).toContain(`The branch conflicts with ${base.baseRef}.`);
    expect(text).toContain('1 check is failing: Cypress.');
    expect(text).toContain('There are no review findings to check.');
    expect(briefPrompt({ ...base, mergeable: true, mergeState: 'clean' }, null)).not.toContain('conflicts with');
    // Unticked: left out of the request. Called expected: named as something to leave alone, and no longer a row.
    const skipped = briefPrompt(stuck, null, { skip: ['conflicts'] });
    expect(skipped).not.toContain('The branch conflicts with');
    expect(skipped).toContain('1 check is failing: Cypress.');
    expect(analysisPlan(stuck, ['Cypress']).map((it) => it.key)).toEqual(['conflicts']);
    const known = briefPrompt(stuck, null, { expected: ['Cypress'] });
    expect(known).not.toContain('Find why each one fails');
    expect(known).toContain('Cypress is failing and I’ve said that’s expected. Leave it alone.');
  });

  it('counts threads by how serious they are and who raised them', async () => {
    const base = await pr();
    const say = (author: string) => ({ author, text: 'x', html: 'x', createdAt: '', url: '', isNew: false });
    const thread = (author: string, severity: number | null, resolved = false) => ({ kind: 'thread' as const, id: `${author}${severity}`, path: 'a.ts', line: 1, resolved, outdated: false, severity, comments: [say(author)] });
    const busy = { ...base, checkRuns: [], conversation: [thread('codex', 0), thread('codex', 1), thread('sam', null), thread('sam', 1, true)] };
    expect(analysisPlan(busy)).toEqual([{ key: 'threads', kind: 'threads', title: '3 unresolved threads', detail: '1 P0 · 1 P1 · 1 other · from codex and sam' }]);
  });

  it('holds every finding to a gate, merges repeats, and keeps what was settled', async () => {
    const base = await pr();
    const text = briefPrompt(base, '.review-desk/x/brief.json');
    // The gate: shown, likely, and caused by this pull request.
    expect(text).toContain('You can show it');
    expect(text).toContain('likely in real use');
    expect(text).toContain('caused by what this pull request changes');
    // What fails the gate is kept, labelled, and can be reopened.
    expect(text).toContain('"Not reproduced"');
    expect(text).toContain('"Outside this pull request"');
    expect(text).toContain('Never drop a finding');
    // The same problem from two reviewers or two rounds is one item, and settled items stay settled.
    expect(text).toContain('Findings that describe the same problem are one item');
    expect(text).toContain('If .review-desk/x/brief.json already exists, read it first');
    expect(text).toContain('set its "again"');
    // The whole pull request, not the latest commit.
    expect(text).toContain(`every commit from ${base.baseRef} to the head`);
  });

  it('lets you call a decision not a problem, and keeps a finding that was raised again marked', () => {
    const b = parseBrief({ decisions: [{ id: 'd1', title: 'Retry has no limit', again: 'Codex', options: [{ id: 'a', title: 'Cap it' }, { id: 'b', title: 'Leave it' }] }], handled: [{ id: 'h1', title: 'Old one', again: 'Codex' }] }, { repo: 'acme/web', number: 1 })!;
    expect(b.decisions[0]!.again).toBe('Codex');
    expect(b.handled[0]!.again).toBe('Codex');
    const c = { ...EMPTY_CHOICES, picks: { d1: 'dismiss' } };
    expect(decided(b.decisions[0]!, c)).toBe(true);
    expect(chosen(b.decisions[0]!, c)).toBe('Not a problem');
    const req = buildRequest(b, c);
    expect(req.decisions).toEqual([{ id: 'd1', title: 'Retry has no limit', choice: 'dismiss' }]);
    expect(requestPrompt({ repo: 'acme/web', number: 1, title: 't', url: '', headRef: 'h', baseRef: 'main' } as never, req, null)).toContain('judged not a real problem');
  });
});

describe('what you approve is shown first', () => {
  it('keeps a fix’s change, an option’s change and a reply’s exact words', () => {
    const b = brief();
    expect(b.handled[0]!.changes?.[0]?.path).toBe('src/lib/analytics.ts');
    expect(b.decisions[0]!.options[0]!.changes?.[0]?.patch).toContain('redact(req.path)');
    expect(b.handled[1]!.reply).toContain('company names can’t contain it');
  });

  it('drops a change that names no file or has no hunk', () => {
    const b = parseBrief({ handled: [{ title: 'Fix', kind: 'fix', changes: [{ path: 'a.ts', patch: 'no hunk here' }, { patch: '@@ -1 +1 @@\n-a\n+b' }, { path: 'b.ts', patch: '@@ -1 +1 @@\n-a\n+b' }] }] }, at)!;
    expect(b.handled[0]!.changes).toEqual([{ path: 'b.ts', patch: '@@ -1 +1 @@\n-a\n+b' }]);
  });

  it('asks to push only changes already made and read, and never applies them twice', () => {
    const b = parseBrief({ handled: [{ id: 'a', kind: 'fix', title: 'Made', status: 'applied' }, { id: 'b', kind: 'fix', title: 'Ready' }, { id: 'c', kind: 'reply', title: 'Posted', status: 'done' }] }, at)!;
    expect(requestItems(b, EMPTY_CHOICES).map((i) => i.kind)).toEqual(['fix', 'push']);
    expect(buildRequest(b, EMPTY_CHOICES)).toMatchObject({ apply: ['b'], push: ['a'], skip: [], reopen: [] });
    // Once a change is made it can't be skipped from here.
    expect(buildRequest(b, pick({}, { overruled: ['a', 'b'] }))).toMatchObject({ apply: [], push: ['a'], skip: ['b'] });
  });
});

describe('outlook', () => {
  it('says how many decisions are left and which is next', () => {
    const b = brief();
    expect(outlook(b, EMPTY_CHOICES)).toEqual({ total: 2, needed: 1, next: b.decisions[1]!.title });
    expect(outlook(b, pick({ 'token-in-log': OTHER }))).toEqual({ total: 2, needed: 2, next: b.decisions[0]!.title });
    expect(outlook(b, pick({ 'token-in-log': 'redact', 'report-time-zone': 'yes' }))).toEqual({ total: 2, needed: 0, next: null });
  });
});

describe('isStale', () => {
  it('is true once the PR’s head moved past the brief’s commit', () => {
    const b = brief();
    expect(isStale(b, { headSha: '9d07f3e' })).toBe(false);
    expect(isStale(b, { headSha: '9d07f3e0aa11' })).toBe(false);
    expect(isStale(b, { headSha: 'abc1234' })).toBe(true);
  });
});
