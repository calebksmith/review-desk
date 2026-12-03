import { askPrompt, linkedPrompt, linkedWork } from './desk';
import { prKey, type CommentAction, type FromWebview, type HostState, type PrSummary, type ToWebview } from './protocol';
import { CODEX_ASK } from './rounds';
import type { DataSource, Store } from './source';
import { bulkMergeable, bulkSkipReason, plural } from './status';

/** Where a prompt went: a new Claude Code session, VS Code's chat, or the clipboard. */
export type AgentRoute = 'claudeCode' | 'chat' | 'clipboard';

export interface Host {
  post(msg: ToWebview): void;
  openExternal(url: string): void;
  confirm(question: string, action: string): Promise<boolean>;
  /** Hands a prompt to the developer's AI agent, filled in but not sent, and says where it went. */
  askAgent(prompt: string): Promise<AgentRoute>;
  /** Asks which repo to show, the same as the Choose what to review command. */
  switchRepository(): void;
  /** Which of these repositories are open in this window, so a chat started here can read their code. */
  openHere(repos: string[]): Promise<string[]>;
}

/** Linked work is looked up across whole accounts, which costs more than the list: no more often than this. */
export const LINKED_EVERY = 15 * 60_000;

/**
 * Owns the desk's state and answers the webview. It has no VS Code imports, so the same code runs in the
 * extension, in tests, and in the browser preview.
 */
export class Controller {
  private state: HostState;
  /** When the list last loaded from GitHub; 0 before the first load. */
  queueAt = 0;
  private linkedAt = 0;
  /** The comment that asks Codex for a review: the team's own wording when reviewDesk.commentActions has one. */
  private readonly codexAsk: string;

  constructor(private readonly source: DataSource, _store: Store, private readonly host: Host, private readonly label = '', actions: CommentAction[] = []) {
    this.codexAsk = actions.find((a) => /codex/i.test(`${a.label} ${a.comment}`))?.comment ?? CODEX_ASK;
    this.state = { scope: source.scope, user: '', sample: source.sample, queue: [], linked: [], linkedLoaded: false, loading: true, busy: null, bulk: null, notice: null, focus: null, here: [], asked: [], updatedAt: null, error: null };
  }

  get snapshot(): HostState { return this.state; }

  async handle(msg: FromWebview): Promise<void> {
    try {
      switch (msg.type) {
        case 'ready': this.push(); await this.loadQueue(); break;
        case 'refresh': this.source.invalidate?.(); this.linkedAt = 0; await this.loadQueue(); break;
        case 'openPr': this.set({ focus: msg.key }); if (!this.queueAt) await this.loadQueue(); break;
        case 'back': this.set({ focus: null }); await this.loadQueue(this.state.queue.length > 0); break;
        // Web links only: other schemes reach other extensions.
        case 'openExternal': if (/^https?:\/\//i.test(msg.url)) this.host.openExternal(msg.url); break;
        case 'switchRepository': this.host.switchRepository(); break;
        case 'mergeDependabot': await this.mergeDependabot(); break;
        case 'dismissNotice': this.set({ notice: null }); break;
        case 'askClaude': await this.askClaude(msg.key); break;
        case 'askLinked': await this.askLinked(msg.id); break;
        case 'requestCodex': await this.requestCodex(msg.key); break;
      }
    } catch (err) {
      this.set({ loading: false, busy: null, bulk: null, error: message(err) });
    }
  }

  /** Called by the host's timer: reloads the list without the loading state, and keeps quiet if that fails. */
  async autoRefresh(): Promise<void> {
    if (this.state.busy || this.state.loading) return;
    try { await this.loadQueue(true); } catch { /* the next tick tries again */ }
  }

  private async loadQueue(quiet = false): Promise<void> {
    if (!quiet) this.set({ loading: true, error: null });
    const [user, prs] = await Promise.all([this.source.viewer(), this.source.listPrs()]);
    const queue = this.label ? prs.filter((p) => p.labels.includes(this.label)) : prs;
    this.queueAt = Date.now();
    // A request made from here has been answered once Codex's review is about the newest commit.
    const asked = this.state.asked.filter((key) => { const p = queue.find((q) => prKey(q) === key); return !!p && p.state === 'open' && !p.codex?.current; });
    const here = await this.host.openHere([...new Set(queue.map((p) => p.repo))]);
    this.set({ user, queue, asked, here, loading: false, error: quiet ? this.state.error : null, updatedAt: new Date(this.queueAt).toISOString() });
    await this.loadLinked(queue, user);
  }

  /** After the list is on screen. A failure here leaves the list as it is: linked work just isn't shown. */
  private async loadLinked(queue: PrSummary[], user: string): Promise<void> {
    if (!this.source.listLinked) { if (!this.state.linkedLoaded) this.set({ linkedLoaded: true }); return; }
    if (this.linkedAt && Date.now() - this.linkedAt < LINKED_EVERY) return;
    // The accounts with the most open pull requests in view.
    const count = new Map<string, number>();
    for (const p of queue) if (p.state === 'open') { const owner = p.repo.split('/')[0]!; count.set(owner, (count.get(owner) ?? 0) + 1); }
    const owners = [...count].sort((a, b) => b[1] - a[1]).map(([owner]) => owner).slice(0, 3);
    try {
      const prs = owners.length ? await this.source.listLinked(owners) : [];
      this.linkedAt = Date.now();
      this.set({ linked: linkedWork(prs, user), linkedLoaded: true });
    } catch {
      this.set({ linkedLoaded: true });
    }
  }

  private find(key: string): PrSummary | undefined {
    return this.state.queue.find((p) => prKey(p) === key);
  }

  private async askClaude(key: string): Promise<void> {
    const pr = this.find(key);
    if (!pr) return;
    this.toast(await this.host.askAgent(askPrompt(pr)));
  }

  private async askLinked(id: string): Promise<void> {
    const group = this.state.linked.find((g) => g.id === id);
    if (group) this.toast(await this.host.askAgent(linkedPrompt(group)));
  }

  private toast(route: AgentRoute): void {
    this.host.post({ type: 'toast', text: route === 'claudeCode' ? 'Opened in Claude Code. Read it, then press Enter to send.' : route === 'chat' ? 'Opened in chat. Read it, then press Enter to send.' : 'Copied. Paste it into a Claude chat.' });
  }

  private async requestCodex(key: string): Promise<void> {
    const pr = this.find(key);
    if (!pr || this.state.busy || this.state.asked.includes(key)) return;
    this.set({ busy: 'comment', error: null });
    await this.source.comment(pr, this.codexAsk);
    this.set({ busy: null, asked: [...this.state.asked, key] });
    this.host.post({ type: 'toast', text: `Asked Codex to review #${pr.number}.` });
  }

  private async mergeDependabot(): Promise<void> {
    if (this.state.busy) return;
    // From the sidebar the panel may have just opened, before its list loaded.
    if (!this.state.queue.length) await this.loadQueue();
    const picks = bulkMergeable(this.state.queue);
    if (!picks.length) return;
    const list = picks.map((p) => `${this.ref(p)} ${p.title}`).join('\n');
    if (!(await this.host.confirm(`Approve and merge ${plural(picks.length, 'Dependabot update')}, one at a time?\n\n${list}\n\nAny that conflict or fail by their turn are skipped.`, `Approve and merge ${picks.length}`))) return;

    const merged: string[] = [];
    const skipped: string[] = [];
    this.set({ busy: 'bulk', bulk: { done: 0, total: picks.length }, notice: null, error: null });
    this.source.invalidate?.();
    for (const [i, p] of picks.entries()) {
      this.set({ bulk: { done: i, total: picks.length } });
      try {
        const pr = await this.source.getPr(p.repo, p.number, null);
        const why = bulkSkipReason(pr);
        if (why) { skipped.push(`${this.ref(p)} (${why})`); continue; }
        if (pr.myReview !== 'approved') await this.source.approve(pr);
        await this.source.merge(pr, pr.mergeMethods[0]!);
        merged.push(this.ref(p));
      } catch (err) {
        skipped.push(`${this.ref(p)} (${message(err).replace(/\.$/, '')})`);
      }
    }
    const done = merged.length ? `Merged ${plural(merged.length, 'Dependabot update')}: ${merged.join(', ')}.` : 'Merged nothing.';
    this.set({ busy: null, bulk: null, notice: skipped.length ? `${done} Skipped ${skipped.join('; ')}.` : done });
    await this.loadQueue();
  }

  /** "#12" in a one-repo list; "name#12" when the list covers several. */
  private ref(pr: Pick<PrSummary, 'repo' | 'number'>): string {
    const several = new Set(this.state.queue.map((p) => p.repo)).size > 1;
    return several ? `${pr.repo.split('/')[1] ?? pr.repo}#${pr.number}` : `#${pr.number}`;
  }

  private set(patch: Partial<HostState>): void {
    this.state = { ...this.state, ...patch };
    this.push();
  }

  private push(): void { this.host.post({ type: 'state', state: this.state }); }
}

function message(err: unknown): string {
  if (err && typeof err === 'object' && 'status' in err && (err as { status: number }).status === 401) return 'GitHub sign-in expired. Run “Review Desk: Use a different GitHub account”.';
  if (err && typeof err === 'object' && 'status' in err && (err as { status: number }).status === 405) return (err as { message?: string }).message ?? 'GitHub refused the merge.';
  // Octokit appends the docs link to GitHub's message; the message alone reads better.
  return (err instanceof Error ? err.message : String(err)).replace(/ - https:\/\/docs\.github\.com\S*$/, '');
}
