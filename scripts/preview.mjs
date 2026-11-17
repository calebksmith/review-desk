import * as esbuild from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { themes } from './themes.mjs';

// Builds .preview/index.html: the webview on sample data, in any built-in VS Code theme (scripts/themes.mjs).
// Open it in a browser to see the UI without VS Code: ?theme=dark, or ?theme=<a theme's name>, such as
// ?theme=Visual Studio Light. With no theme it shows Default Light Modern.

const vars = (o) => Object.entries(o).map(([k, v]) => `--vscode-${k.replace('.', '-')}:${v}`).join(';');
const BODY = { light: 'vscode-light', dark: 'vscode-dark', hcDark: 'vscode-high-contrast', hcLight: 'vscode-high-contrast vscode-high-contrast-light' };
const table = Object.fromEntries(Object.entries(themes).map(([name, t]) => [name, { vars: vars(t.colors), body: BODY[t.kind] }]));

const host = await esbuild.build({ entryPoints: ['webview/preview-host.ts'], bundle: true, write: false, format: 'iife', platform: 'browser' });
const app = await readFile('dist/webview.js', 'utf8');
const css = await readFile('dist/webview.css', 'utf8');
await mkdir('.preview', { recursive: true });
// The same rules as the extension's CSP (no inline styles or scripts beyond these tagged ones), so anything the
// webview would refuse inside VS Code, like a style="" attribute, is refused here too.
// The stand-in sidebar (webview/preview-host.ts): one-line rows like VS Code's own tree, drawn from the theme's colors.
const side = `body{display:flex}#app{flex:1 1 0;min-width:0}
#side{flex:0 0 280px;min-width:0;overflow-y:auto;background:var(--vscode-sideBar-background);border-right:1px solid var(--line);padding:8px 0;font-size:13px}
.sv-head{display:flex;gap:8px;align-items:center;padding:2px 12px 8px;font-size:11px;color:var(--muted)}.sv-head span{flex:1 1 0}.sv-head button{width:20px;height:20px;border:1px solid var(--line-2);border-radius:50%;text-align:center;font-size:11px}
.sv-group{padding:6px 12px 2px;font-size:12px;font-weight:600;color:var(--strong)}.sv-group span{font-weight:400;color:var(--muted)}
.sv-row{width:100%;display:flex;gap:6px;align-items:center;padding:3px 12px 3px 22px;white-space:nowrap}.sv-row:hover{background:var(--hover)}.sv-row.on{background:var(--sel)}
.sv-dot{flex:0 0 8px;height:8px;border-radius:50%;background:var(--muted)}.sv-dot.bad{background:var(--bad)}.sv-dot.warn{background:var(--amber)}.sv-dot.ok{background:var(--ok)}.sv-dot.run{background:var(--link)}.sv-dot.merged{background:var(--merged)}.sv-dot.draft{background:transparent;border:1px solid var(--muted)}
.sv-t{flex:0 1 auto;min-width:60px;overflow:hidden;text-overflow:ellipsis;color:var(--fg)}.sv-d{flex:1 1 0;min-width:0;overflow:hidden;text-overflow:ellipsis;font-size:12px;color:var(--muted)}.sv-d.bad{color:var(--bad-text)}.sv-d.warn{color:var(--amber-text)}.sv-d.ok{color:var(--ok-text)}
.sv-note{margin:14px 12px 0;font-size:11px;color:var(--muted)}`;
const nonce = 'preview';
const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src https: data:;`;
await writeFile('.preview/index.html', `<!doctype html><html><head><meta charset="utf-8"><title>Review Desk preview</title>
<meta http-equiv="Content-Security-Policy" content="${csp}">
<style nonce="${nonce}">:root{--vscode-font-family:-apple-system,"Segoe UI",system-ui,sans-serif;--vscode-editor-font-family:Menlo,Consolas,monospace}${css}${side}</style></head><body><nav id="side" aria-label="Pull requests"></nav><div id="app"></div><div id="toast" class="toast" role="status"></div>
<script nonce="${nonce}">(() => {
  // VS Code sets the theme's colors on the root element and its kind on the body; this does the same.
  const table = ${JSON.stringify(table)};
  const want = new URLSearchParams(location.search).get('theme') ?? '';
  const name = table[want] ? want : want === 'dark' ? 'Default Dark Modern' : 'Default Light Modern';
  document.documentElement.setAttribute('data-theme', name);
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(':root{' + table[name].vars + '}');
  document.adoptedStyleSheets = [sheet];
  document.body.className = table[name].body;
})()</script>
<script nonce="${nonce}">${host.outputFiles[0].text}</script><script nonce="${nonce}">${app}</script></body></html>`);
console.log('Wrote .preview/index.html');
