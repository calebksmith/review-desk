import { describe, expect, it } from 'vitest';
import { Controller, type AgentRoute, type Host } from '../src/controller';
import { prKey, type HostState, type LinkedPr, type ToWebview } from '../src/protocol';
import { SampleSource } from '../src/sample';
import type { DataSource } from '../src/source';

function desk(source: DataSource = new SampleSource('team'), over: Partial<Host> = {}) {
  const posts: ToWebview[] = [];
  const prompts: string[] = [];
  const opened: string[] = [];
  const host: Host = {
    post: (m) => { posts.push(m); },
    openExternal: (url) => { opened.push(url); },
    confirm: async () => true,
    askAgent: async (prompt): Promise<AgentRoute> => { prompts.push(prompt); return 'claudeCode'; },
    switchRepository: () => {},
    openHere: async (repos) => repos.slice(0, 1),
    ...over,
  };
  const c = new Controller(source, { get: () => undefined, set: () => {} }, host, '', []);
  const toasts = () => posts.flatMap((m) => (m.type === 'toast' ? [m.text] : []));
  return { c, posts, prompts, opened, toasts, state: (): HostState => c.snapshot };
}

describe('the desk', () => {
  it('loads the list, the repositories open here, and linked work', async () => {
    const d = desk();
    await d.c.handle({ type: 'ready' });
    const st = d.state();
    expect(st.loading).toBe(false);
    expect(st.queue.length).toBeGreaterThan(0);
    expect(st.here).toHaveLength(1);
    expect(st.linkedLoaded).toBe(true);
    expect(st.linked.map((g) => g.id)).toEqual(['ENG-412', 'shared-lint-config', 'ENG-431']);
    expect(st.updatedAt).not.toBeNull();
  });

  it('shows the list even when the look across repositories fails', async () => {
    const source = new SampleSource('team');
    source.listLinked = async (): Promise<LinkedPr[]> => { throw new Error('search is down'); };
    const d = desk(source);
    await d.c.handle({ type: 'ready' });
    expect(d.state()).toMatchObject({ error: null, linked: [], linkedLoaded: true });
    expect(d.state().queue.length).toBeGreaterThan(0);
  });

  it('looks across repositories again only on Refresh, not on every background reload', async () => {
    const source = new SampleSource('team');
    let calls = 0;
    const inner = source.listLinked.bind(source);
    source.listLinked = async () => { calls++; return inner(); };
    const d = desk(source);
    await d.c.handle({ type: 'ready' });
    await d.c.autoRefresh();
    expect(calls).toBe(1);
    await d.c.handle({ type: 'refresh' });
    expect(calls).toBe(2);
  });

  it('opens a Claude chat with where the pull request stands, and says where it went', async () => {
    const d = desk();
    await d.c.handle({ type: 'ready' });
    const pr = d.state().queue.find((p) => p.state === 'open')!;
    await d.c.handle({ type: 'askClaude', key: prKey(pr) });
    expect(d.prompts[0]).toContain(`Look at pull request #${pr.number} in ${pr.repo}`);
    expect(d.toasts()).toEqual(['Opened in Claude Code. Read it, then press Enter to send.']);
    await d.c.handle({ type: 'askClaude', key: 'acme/none#1' });
    expect(d.prompts).toHaveLength(1);
  });

  it('opens a Claude chat about a whole piece of linked work', async () => {
    const d = desk(undefined, { askAgent: async (p) => { d.prompts.push(p); return 'clipboard'; } });
    await d.c.handle({ type: 'ready' });
    await d.c.handle({ type: 'askLinked', id: 'ENG-412' });
    expect(d.prompts[0]).toContain('belong to one piece of work (ENG-412)');
    expect(d.toasts()).toEqual(['Copied. Paste it into a Claude chat.']);
  });

  it('asks Codex for a review once, with the plain ask, and remembers it asked', async () => {
    const source = new SampleSource('team');
    const said: string[] = [];
    const post = source.comment.bind(source);
    source.comment = async (pr, body) => { said.push(body); await post(pr, body); };
    const d = desk(source);
    await d.c.handle({ type: 'ready' });
    const pr = d.state().queue.find((p) => p.state === 'open' && !p.codex)!;
    await d.c.handle({ type: 'requestCodex', key: prKey(pr) });
    await d.c.handle({ type: 'requestCodex', key: prKey(pr) });
    expect(said).toEqual(['@codex review']);
    expect(d.state().asked).toEqual([prKey(pr)]);
    expect(d.toasts()).toEqual([`Asked Codex to review #${pr.number}.`]);
    // Still out after a reload: the request stays marked until Codex's review is about the newest commit.
    await d.c.handle({ type: 'refresh' });
    expect(d.state().asked).toEqual([prKey(pr)]);
  });

  it('uses the team’s own wording for the Codex ask when it is set', async () => {
    const source = new SampleSource('team');
    const said: string[] = [];
    source.comment = async (_pr, body) => { said.push(body); };
    const c = new Controller(source, { get: () => undefined, set: () => {} }, { post: () => {}, openExternal: () => {}, confirm: async () => true, askAgent: async () => 'clipboard', switchRepository: () => {}, openHere: async () => [] }, '', [{ label: 'Ask Codex', comment: '@codex review please' }]);
    await c.handle({ type: 'ready' });
    await c.handle({ type: 'requestCodex', key: prKey(c.snapshot.queue.find((p) => p.state === 'open')!) });
    expect(said).toEqual(['@codex review please']);
  });

  it('marks the pull request picked in the sidebar, and clears it when the whole list is asked for', async () => {
    const d = desk();
    await d.c.handle({ type: 'openPr', key: 'acme/storefront#1' });
    expect(d.state().focus).toBe('acme/storefront#1');
    expect(d.state().queue.length).toBeGreaterThan(0);
    await d.c.handle({ type: 'back' });
    expect(d.state().focus).toBeNull();
  });

  it('opens web links only', async () => {
    const d = desk();
    await d.c.handle({ type: 'openExternal', url: 'https://github.com/acme/web/pull/1' });
    await d.c.handle({ type: 'openExternal', url: 'command:workbench.action.terminal.new' });
    expect(d.opened).toEqual(['https://github.com/acme/web/pull/1']);
  });

  it('reports a failed load in the panel instead of throwing', async () => {
    const source = new SampleSource();
    source.listPrs = async () => { throw Object.assign(new Error('Bad credentials'), { status: 401 }); };
    const d = desk(source);
    await d.c.handle({ type: 'ready' });
    expect(d.state()).toMatchObject({ loading: false, error: 'GitHub sign-in expired. Run “Review Desk: Use a different GitHub account”.' });
  });

  it('merges Dependabot’s passing updates after a confirmation, and says what it did', async () => {
    const d = desk(new SampleSource());
    await d.c.handle({ type: 'ready' });
    await d.c.handle({ type: 'mergeDependabot' });
    expect(d.state().busy).toBeNull();
    expect(d.state().notice).toMatch(/^Merged 1 Dependabot update: #60\./);
    const refused = desk(new SampleSource(), { confirm: async () => false });
    await refused.c.handle({ type: 'ready' });
    await refused.c.handle({ type: 'mergeDependabot' });
    expect(refused.state().notice).toBeNull();
  });
});
