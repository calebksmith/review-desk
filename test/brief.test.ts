import { describe, expect, it } from 'vitest';
import { briefFor, briefPath, briefPrompt, buildRequest, canSend, chosen, decided, EMPTY_CHOICES, isStale, parseBrief, requestItems, requestPath, requestPrompt, tally } from '../src/brief';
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
  it('counts a decision as made once an option is picked', () => {
    const b = brief();
    const d = b.decisions[0]!;
    expect(decided(d, EMPTY_CHOICES)).toBe(false);
    expect(chosen(d, pick({ [d.id]: 'redact' }))).toBe('Redact the path in the error handler too');
    expect(decided(d, pick({ [d.id]: 'gone' }))).toBe(false);
  });

  it('needs the instruction written before “Something else” counts', () => {
    const d = brief().decisions[0]!;
    expect(decided(d, pick({ [d.id]: OTHER }))).toBe(false);
    expect(decided(d, pick({ [d.id]: OTHER }, { notes: { [d.id]: '   ' } }))).toBe(false);
    expect(chosen(d, pick({ [d.id]: OTHER }, { notes: { [d.id]: ' Cap it at 3 tries ' } }))).toBe('Cap it at 3 tries');
  });

  it('tallies what was handled, what you decided or overruled, and what is left', () => {
    const b = brief();
    expect(tally(b, EMPTY_CHOICES)).toEqual({ handled: 2, byYou: 0, needed: 2 });
    expect(tally(b, pick({ 'token-in-log': 'redact' }, { overruled: ['no-company'] }))).toEqual({ handled: 1, byYou: 2, needed: 1 });
  });
});

describe('the request', () => {
  it('lists every decision, made or not, then what the agents have ready', () => {
    const b = brief();
    expect(requestItems(b, EMPTY_CHOICES).map((i) => i.kind)).toEqual(['open', 'open', 'fix', 'reply']);
    const items = requestItems(b, pick({ 'token-in-log': 'redact' }, { overruled: ['no-company', 'key-collision'] }));
    expect(items.map((i) => i.kind)).toEqual(['decision', 'open', 'reopen']);
    expect(items[0]!.title).toBe('Redact the path in the error handler too');
  });

  it('can be sent with decisions still open, but not with nothing in it', () => {
    const b = brief();
    expect(canSend(b, EMPTY_CHOICES)).toBe(true);
    const only: Brief = { ...b, handled: [] };
    expect(canSend(only, EMPTY_CHOICES)).toBe(false);
    expect(canSend(only, pick({ 'token-in-log': 'leave' }))).toBe(true);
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

  it('leaves out decisions that aren’t made', () => {
    expect(buildRequest(brief(), EMPTY_CHOICES).decisions).toEqual([]);
  });
});

describe('prompts', () => {
  const pr = async (): Promise<PrDetail> => new SampleSource().getPr(at.repo, at.number, null);

  it('points the agent at the two files instead of pasting the request', async () => {
    const req = buildRequest(brief(), pick({ 'token-in-log': 'redact' }));
    const text = requestPrompt(await pr(), req, { brief: '/repo/.review-desk/x/brief.json', request: '/repo/.review-desk/x/request.json' });
    expect(text).toContain('/repo/.review-desk/x/request.json');
    expect(text).not.toContain('"choice"');
    expect(text).toContain('don’t push or post anything until I agree');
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
});

describe('isStale', () => {
  it('is true once the PR’s head moved past the brief’s commit', () => {
    const b = brief();
    expect(isStale(b, { headSha: '9d07f3e' })).toBe(false);
    expect(isStale(b, { headSha: '9d07f3e0aa11' })).toBe(false);
    expect(isStale(b, { headSha: 'abc1234' })).toBe(true);
  });
});
