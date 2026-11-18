// Sample briefs for the sample PRs, in the shape an agent writes them (see briefPrompt). Content is made up.

const BRIEFS: Record<string, unknown> = {
  'calebksmith/portfolio#55': {
    repo: 'calebksmith/portfolio', number: 55, headSha: '9d07f3e', updatedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
    summary: 'Shows which company opened each access link, by day, in the weekly report.',
    verdict: '1 blocker: the access token is still logged',
    overview: 'Codex left 3 findings. Two are real and have a fix ready, and one is ruled out. Claude also found a question the pull request doesn’t answer.',
    decisions: [
      {
        id: 'token-in-log', kind: 'defect', severity: 1, source: 'Found by Codex · Confirmed by Claude', ref: 'src/lib/track.ts:61',
        title: 'The error handler still logs the access token',
        why: 'Anyone who can read the logs could open a customer’s access link.',
        options: [
          { id: 'redact', title: 'Redact the path in the error handler too', detail: 'One line. It also makes the failing Tests check pass.', recommended: true,
            changes: [{ path: 'src/lib/track.ts', patch: ['@@ -60,3 +60,3 @@ export const handlers = {', '   onError(err, req) {', '-    log.error(`error ${req.path} 500 company=${co}`)', '+    log.error(`error ${redact(req.path)} 500 company=${co}`)', '   }'].join('\n') }] },
          { id: 'no-path', title: 'Stop logging the path in the error handler', detail: 'Nothing sensitive is logged, but errors are harder to trace.' },
          { id: 'leave', title: 'Leave it and remove the new test', detail: 'No code change. The token stays in the logs.' },
        ],
        evidence: [
          { who: 'Codex', text: 'found that the error handler logs the request path, which still holds the token.' },
          { who: 'Claude', text: 'confirmed it in src/lib/track.ts line 61. The new test fails for the same reason.' },
        ],
      },
      {
        id: 'report-time-zone', kind: 'product', severity: null, source: 'Raised by Claude · Not specified in the pull request', ref: 'scripts/report.mjs:14',
        title: 'Should the weekly report use Pacific time for every customer?',
        why: 'The report groups opens by day in Pacific time. Nothing says which time zone a customer elsewhere should see. Nothing is broken; it is a choice about how the product behaves.',
        options: [
          { id: 'yes', title: 'Yes, Pacific time for everyone', detail: 'Recorded on the pull request as confirmed by you.' },
          { id: 'local', title: 'Each customer’s own time zone', detail: 'About 20 lines. The report needs each customer’s time zone, which the account already stores.', lean: true },
          { id: 'ask', title: 'Ask the product owner', detail: 'Claude posts the question on the pull request. The merge waits for an answer.' },
        ],
        evidence: [{ who: 'Claude', text: 'found the time zone set in scripts/report.mjs line 14 while checking Codex’s findings. Codex did not raise it; it is not a defect.' }],
      },
    ],
    handled: [
      {
        id: 'no-company', kind: 'fix', title: 'Opens with no company are left out of the count', outcome: 'Fix ready · 1 line',
        changes: [{ path: 'src/lib/analytics.ts', patch: ['@@ -17,3 +17,3 @@ import { groupBy } from "./util"', ' export function countByCompany(opens: Open[]) {', '-  return groupBy(opens, (o) => `${o.day}|${o.company}`)', "+  return groupBy(opens, (o) => `${o.day}|${o.company || 'Unknown'}`)", ' }'].join('\n') }],
        evidence: [
          { who: 'Codex', text: 'found that the count skips an open when its link has no company.' },
          { who: 'Claude', text: 'confirmed it in src/lib/analytics.ts line 18.' },
          { who: 'The fix', text: 'counts those opens under “Unknown”.' },
        ],
      },
      {
        id: 'key-collision', kind: 'reply', title: '“Two companies can share one row in the report”', outcome: 'Ruled out · reply drafted',
        evidence: [
          { who: 'Codex', text: 'said the day and the company are joined into one key that could collide.' },
          { who: 'Claude', text: 'showed it cannot happen. The key joins them with “|”, which a company name cannot contain, in src/lib/analytics.ts line 19.' },
        ],
        reply: 'The key uses “|” as the separator, and company names can’t contain it, so two companies can’t share a row. I’ll add a test for it in a follow-up.',
        caution: 'The reply promises a follow-up test',
      },
    ],
  },
  'calebksmith/portfolio#52': {
    repo: 'calebksmith/portfolio', number: 52, headSha: '0b8e4f1', updatedAt: new Date(Date.now() - 60 * 60_000).toISOString(),
    summary: 'Shows each case study’s medal, an icon and a name, on its card.',
    verdict: 'No blockers',
    overview: 'You asked one question on the card layout, and Codex left one finding that is ruled out.',
    decisions: [
      {
        id: 'medal-name-place', kind: 'design', severity: null, source: 'Raised by you · Needs someone to look', ref: 'src/components/WorkCard.tsx:44',
        title: 'Should the medal name sit under the summary?',
        why: 'Beside a long title it wraps on small screens. An agent can’t tell which looks right; the preview link on GitHub shows both widths.',
        options: [
          { id: 'under', title: 'Move it under the summary', detail: 'About 2 lines. Claude makes the change and the preview updates.' },
          { id: 'keep', title: 'Keep it beside the title', detail: 'No change. Claude replies on your comment and resolves it.' },
        ],
        evidence: [{ who: 'You', text: 'asked on src/components/WorkCard.tsx line 44 whether the name should move.' }],
      },
    ],
    handled: [
      {
        id: 'unused-icon', kind: 'reply', title: '“The trophy icon is imported but never used”', outcome: 'Ruled out · reply drafted',
        evidence: [
          { who: 'Codex', text: 'said the new trophy icon has no use.' },
          { who: 'Claude', text: 'showed it is used. The Movement medal names it in src/content/medals.ts line 2.' },
        ],
        reply: 'The Movement medal uses it, in medals.ts line 2.',
      },
    ],
  },
};

/** The sample brief for a PR, as raw JSON an agent might have written; null when the sample has none. */
export const sampleBrief = (repo: string, number: number): unknown => structuredClone(BRIEFS[`${repo}#${number}`] ?? null);
