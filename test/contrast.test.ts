import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain generated module, with no types of its own
import { themes } from '../scripts/themes.mjs';

// Every text color the webview uses must stay readable on every surface it sits on, in every built-in VS Code theme.
// The stylesheet's tokens are worked out here the way a browser would, from each theme's colors (scripts/themes.mjs).

interface Rgba { r: number; g: number; b: number; a: number }
type Theme = { kind: 'light' | 'dark' | 'hcDark' | 'hcLight'; colors: Record<string, string> };

const css = readFileSync(new URL('../webview/styles.css', import.meta.url), 'utf8');
const decls = (block: string): Record<string, string> => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1] ?? '', (m[2] ?? '').trim()]));
const base = decls(css.match(/\nbody \{([^}]*)\}/)?.[1] ?? '');
const darkOnly = decls(css.match(/\nbody\.vscode-dark[^{]*\{([^}]*)\}/)?.[1] ?? '');

function hex(v: string): Rgba {
  const n = (i: number) => parseInt(v.slice(i, i + 2), 16);
  return { r: n(1), g: n(3), b: n(5), a: v.length === 9 ? n(7) / 255 : 1 };
}

/** Splits "a, b(c, d), e" on its top-level commas. */
function parts(s: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  return [...out, cur.trim()];
}

function resolver(theme: Theme) {
  const vars = { ...base, ...(theme.kind === 'dark' || theme.kind === 'hcDark' ? darkOnly : {}) };
  const color = (value: string): Rgba => {
    const v = value.trim();
    if (v === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    if (v.startsWith('#')) return hex(v);
    const fn = v.match(/^([\w-]+)\((.*)\)$/s);
    const [name = '', inner = ''] = fn ? [fn[1], fn[2]] : [];
    const args = parts(inner);
    const first = args[0] ?? '';
    if (name === 'var') {
      const token = first.slice(2);
      if (token.startsWith('vscode-')) {
        const set = theme.colors[token.slice(7).replace('-', '.')];
        if (set) return hex(set);
      } else if (vars[token]) return color(vars[token]);
      if (args.length > 1) return color(args.slice(1).join(', '));
      throw new Error(`--${token} has no value in this theme and no fallback`);
    }
    if (name === 'rgba' || name === 'rgb') { const [r = 0, g = 0, b = 0, a = 1] = args.map(Number); return { r, g, b, a }; }
    if (name === 'color-mix') {
      // color-mix(in srgb, A p%, B): mixed with alpha multiplied in, as CSS does.
      const m = (args[1] ?? '').match(/^(.*?)\s+([\d.]+)%$/s);
      const p = Number(m?.[2]) / 100;
      const x = color(m?.[1] ?? ''), y = color(args[2] ?? '');
      const a = x.a * p + y.a * (1 - p);
      const ch = (k: 'r' | 'g' | 'b') => (a ? (x[k] * x.a * p + y[k] * y.a * (1 - p)) / a : 0);
      return { r: ch('r'), g: ch('g'), b: ch('b'), a };
    }
    throw new Error(`Can't read the color "${v}"`);
  };
  return (token: string) => color(`var(--${token})`);
}

function over(top: Rgba, under: Rgba): Rgba {
  const ch = (k: 'r' | 'g' | 'b') => top[k] * top.a + under[k] * (1 - top.a);
  return { r: ch('r'), g: ch('g'), b: ch('b'), a: 1 };
}
function luminance(c: Rgba): number {
  const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
function contrast(text: Rgba, surface: Rgba, page: Rgba): number {
  const bg = over(surface, page);
  const a = luminance(over(text, bg)), b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// Text token → the surfaces it's drawn on. `win` is the page; the others sit on top of it.
const OURS: [string, string[]][] = [
  ['fg', ['win', 'chrome', 'card', 'sel', 'tint']],
  ['strong', ['win', 'chrome', 'card', 'sel', 'tint']],
  ['chip-fg', ['chip']],
  ['amber-text', ['win', 'chrome', 'card']],
  ['ok-text', ['win', 'card']],
  ['bad-text', ['win', 'card']],
  ['muted', ['win', 'chrome', 'card']],
  ['link', ['win', 'card']],
  ['win', ['strong']],
];
// Pairs the theme itself chose (its button colors). We only use them together, as the theme means them.
const THEIRS: [string, string[]][] = [['btn-fg', ['btn']], ['btn2-fg', ['btn2']]];

describe('text contrast in every built-in VS Code theme', () => {
  for (const [name, theme] of Object.entries(themes as Record<string, Theme>)) {
    it(`${name}: our text colors reach 4.5:1 on their surfaces`, () => {
      const get = resolver(theme);
      const low = OURS.flatMap(([text, surfaces]) => surfaces.map((s) => ({ pair: `${text} on ${s}`, ratio: Math.round(contrast(get(text), get(s), get('win')) * 100) / 100 }))).filter((r) => r.ratio < 4.5);
      expect(low).toEqual([]);
    });
    it(`${name}: the theme's own button colors stay paired`, () => {
      const get = resolver(theme);
      // Not held to 4.5:1, since several themes' own buttons fall short of it. This catches a fallback of ours breaking the pair.
      for (const [text, surfaces] of THEIRS) for (const s of surfaces) expect(contrast(get(text), get(s), get('win'))).toBeGreaterThan(2.5);
    });
  }
});
