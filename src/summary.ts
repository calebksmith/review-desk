import { chosen, decided } from './brief';
import { SUMMARY_MARK, type Brief, type Choices, type PrDetail } from './protocol';

// The summary: one comment on the PR, kept up to date, that says what has been settled and why. GitHub's
// "resolved" doesn't say whether a finding was fixed, ruled out or left on purpose, and comments that aren't on a
// line can't be resolved at all. This puts the reasons where every reviewer, person or agent, can read them, so
// a later round has no excuse to raise them again. It is only ever posted when the developer presses the button.

const first = (t: string) => t.split(' · ')[0]!.trim();

/** The comment's Markdown, or null while nothing is settled yet. */
export function summaryText(b: Brief, c: Choices, expected: readonly string[] = []): string | null {
  const fixed = b.handled.filter((h) => h.kind === 'fix' && h.status === 'done').map((h) => `- ${h.title}`);
  const ruled = b.handled.filter((h) => h.kind === 'reply' && h.status === 'done').map((h) => `- ${h.title} (${first(h.outcome).toLowerCase()})`);
  const made = b.decisions.filter((d) => decided(d, c)).map((d) => `- ${d.title}: ${chosen(d, c)}`);
  const left = expected.map((name) => `- ${name} is failing, and that is expected`);
  if (!fixed.length && !ruled.length && !made.length && !left.length) return null;
  const open = b.decisions.filter((d) => !decided(d, c)).map((d) => `- ${d.title}`);
  const coming = b.handled.filter((h) => h.status !== 'done').length;
  const part = (title: string, lines: string[]) => (lines.length ? ['', `**${title} (${lines.length})**`, ...lines] : []);
  return [
    SUMMARY_MARK,
    '### Review summary',
    '',
    `What has been settled on this pull request so far${b.headSha ? `, as of \`${b.headSha.slice(0, 7)}\`` : ''}. Raise one of these again only if the code it is about has changed.`,
    ...part('Fixed', fixed),
    ...part('Ruled out', ruled),
    ...part('Decided', made),
    ...part('Left as it is, on purpose', left),
    ...part('Still open', [...open, ...(coming ? [`- ${coming} more with a fix or a reply on the way`] : [])]),
  ].join('\n');
}

/** The summary already on the PR, if the signed-in developer posted one. */
export function postedSummary(pr: PrDetail, me: string): { url: string; text: string; at: string } | null {
  const mine = pr.conversation.flatMap((it) => (it.kind === 'comment' && it.comment.text.includes(SUMMARY_MARK) && (!me || it.comment.author === me) ? [it.comment] : []));
  const last = mine.at(-1);
  return last ? { url: last.url, text: last.text, at: last.createdAt } : null;
}

const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

/** Where the summary stands: nothing to say, not posted, posted and current, or posted and out of date. */
export function summaryState(pr: PrDetail, b: Brief, c: Choices, expected: readonly string[], me: string): { text: string; posted: { url: string; at: string } | null; current: boolean } | null {
  const text = summaryText(b, c, expected);
  if (!text) return null;
  const posted = postedSummary(pr, me);
  return { text, posted: posted ? { url: posted.url, at: posted.at } : null, current: !!posted && same(posted.text, text) };
}
