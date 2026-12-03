import { Controller } from '../src/controller';
import { checklist, SECTIONS } from '../src/desk';
import { prKey, type FromWebview, type HostState } from '../src/protocol';
import { SampleSource } from '../src/sample';

// Stands in for VS Code in a plain browser: the real controller runs on sample data,
// so the preview page shows exactly what the extension would.

const store = new Map<string, unknown>();
const query = new URLSearchParams(location.search);
// ?tab=linked and ?group=repo start the panel there, for screenshots; otherwise it starts as the extension does.
let state: unknown = query.has('tab') || query.has('group') ? { tab: query.get('tab') === 'linked' ? 'linked' : 'prs', group: query.get('group') === 'repo' ? 'repo' : 'next', fold: {} } : undefined;
// ?sample=team shows a team: several developers, two repositories and required approvals.
const team = query.get('sample') === 'team';
const controller = new Controller(new SampleSource(team ? 'team' : 'solo'), { get: <T>(k: string) => store.get(k) as T | undefined, set: (k, v) => { store.set(k, v); } }, {
  post: (msg) => { window.postMessage(msg, '*'); if (msg.type === 'state') sidebar(msg.state); },
  openExternal: (url) => console.log('openExternal', url),
  confirm: async () => true,
  askAgent: async (prompt) => { console.log(prompt); return 'clipboard'; },
  switchRepository: () => console.log('switchRepository'),
  openHere: async (repos) => repos.slice(0, 1),
}, '', [{ label: 'Ask Codex to review', comment: '@codex review', reviewer: 'chatgpt-codex-connector' }]);

(window as unknown as { acquireVsCodeApi: () => unknown }).acquireVsCodeApi = () => ({
  postMessage: (msg: FromWebview) => { void controller.handle(msg); },
  getState: () => state,
  setState: (s: unknown) => { state = s; },
});

// In the preview only: try host-side things by hand, e.g. reviewDesk.handle({ type: 'refresh' }).
(window as unknown as { reviewDesk: Controller }).reviewDesk = controller;

/** A stand-in for VS Code's sidebar: picking a pull request there opens its row in the panel, as in the extension. */
// ?side=0 leaves the stand-in sidebar out, so the panel can be seen at its own width.
if (query.get('side') === '0') document.getElementById('side')?.remove();
const esc = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] ?? ch));
function sidebar(st: HostState): void {
  const el = document.getElementById('side');
  if (!el || st.loading) return;
  const open = st.queue.filter((p) => p.state === 'open').map((p) => ({ p, c: checklist(p) }));
  el.innerHTML = '<div class="sv-head"><span>Review Desk: pull requests</span></div>'
    + SECTIONS.map((s) => ({ ...s, rows: open.filter((r) => r.c.section === s.section) })).filter((s) => s.rows.length).map((s) => `<div class="sv-group">${esc(s.label)} <span>${s.rows.length}</span></div>`
      + s.rows.map(({ p, c }) => `<button type="button" class="sv-row${prKey(p) === st.focus ? ' on' : ''}" data-key="${esc(prKey(p))}"><i class="sv-dot ${p.isDraft ? 'draft' : c.section === 'you' ? 'warn' : 'open'}"></i><span class="sv-t">#${p.number} ${esc(p.title)}</span><span class="sv-d">${esc(c.next)}</span></button>`).join('')).join('')
    + '<p class="sv-note">Stand-in for the VS Code sidebar, in this preview only.</p>';
}
document.addEventListener('click', (e) => {
  const t = (e.target as HTMLElement).closest<HTMLElement>('#side [data-key]');
  if (t?.dataset.key) void controller.handle({ type: 'openPr', key: t.dataset.key });
});
