import { Controller } from '../src/controller';
import { prKey, type FromWebview, type HostState } from '../src/protocol';
import { SampleSource } from '../src/sample';
import { prRow, queueGroups } from '../src/sidebar';

// Stands in for VS Code in a plain browser: the real controller runs on sample data,
// so the preview page shows exactly what the extension would.

const store = new Map<string, unknown>();
// #55 was last opened 30 minutes ago, so its newer comments show as new.
store.set('lastSeenAt:calebksmith/portfolio#55', new Date(Date.now() - 30 * 60_000).toISOString());
let state: unknown;
// ?sample=team shows a team: several developers, stacked PRs and required approvals.
const team = new URLSearchParams(location.search).get('sample') === 'team';
const controller = new Controller(new SampleSource(team ? 'team' : 'solo'), { get: <T>(k: string) => store.get(k) as T | undefined, set: (k, v) => { store.set(k, v); } }, {
  post: (msg) => { window.postMessage(msg, '*'); if (msg.type === 'state') sidebar(msg.state); },
  openFile: (path, line) => console.log('openFile', path, line),
  openExternal: (url) => console.log('openExternal', url),
  confirm: async () => true,
  askAgent: async (prompt) => { console.log(prompt); return 'clipboard'; },
  choose: async (title, options) => { console.log(title, options); return options[0]; },
  switchRepository: () => console.log('switchRepository'),
  findingsFile: async () => null,
  readBrief: async () => null,
  writeRequest: async (repo, number, request) => { console.log('writeRequest', repo, number, request); return null; },
  briefFile: async () => null,
}, '', [{ label: 'Ask Codex to review', comment: '@codex review', reviewer: 'chatgpt-codex-connector' }]);

(window as unknown as { acquireVsCodeApi: () => unknown }).acquireVsCodeApi = () => ({
  postMessage: (msg: FromWebview) => { void controller.handle(msg); },
  getState: () => state,
  setState: (s: unknown) => { state = s; },
});

// In the preview only: try host-side things by hand, e.g. reviewDesk.importFindings({ repo, number }, [...]).
(window as unknown as { reviewDesk: Controller }).reviewDesk = controller;

/**
 * A stand-in for VS Code's sidebar, which is the only list of PRs: the same groups and the same row text
 * (queueGroups, prRow) the real tree shows, so the preview can move between PRs the way the extension does.
 */
const esc = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] ?? ch));
function sidebar(st: HostState): void {
  const el = document.getElementById('side');
  if (!el || st.loading) return;
  const desk = { outlook: st.outlook, working: st.working };
  const on = st.pr ? prKey(st.pr) : '';
  const multi = new Set(st.queue.map((p) => p.repo)).size > 1;
  el.innerHTML = `<div class="sv-head"><span>Review Desk: pull requests</span><button type="button" data-how title="How Review Desk works">?</button></div>`
    + queueGroups(st.queue, st.blockerLabels).map((g) => `<div class="sv-group">${esc(g.label)} <span>${g.prs.length}</span></div>`
      + g.prs.map((p) => { const r = prRow(p, st.queue, desk, multi); return `<button type="button" class="sv-row${prKey(p) === on ? ' on' : ''}" data-key="${esc(prKey(p))}" title="${esc(r.tooltip)}"><i class="sv-dot ${r.state === 'open' ? r.tone : r.state}"></i><span class="sv-t">${esc(r.label)}</span><span class="sv-d ${r.tone}">${esc(r.description)}</span></button>`; }).join('')).join('')
    + '<p class="sv-note">Stand-in for the VS Code sidebar, in this preview only.</p>';
}
document.addEventListener('click', (e) => {
  const t = (e.target as HTMLElement).closest<HTMLElement>('#side [data-key], #side [data-how]');
  if (!t) return;
  void controller.handle(t.dataset.key ? { type: 'openPr', key: t.dataset.key } : { type: 'showIntro' });
});
