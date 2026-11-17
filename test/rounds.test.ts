import { describe, expect, it } from 'vitest';
import type { ConversationItem, PrDetail } from '../src/protocol';
import { codexRound } from '../src/rounds';

const say = (author: string, text: string, at: string) => ({ author, text, html: text, createdAt: at, url: '', isNew: false });
const comment = (author: string, text: string, at: string): ConversationItem => ({ kind: 'comment', comment: say(author, text, at) });
const review = (author: string, text: string, at: string): ConversationItem => ({ kind: 'review', verdict: 'commented', comment: say(author, text, at) });
const thread = (author: string, at: string, resolved = false): ConversationItem => ({ kind: 'thread', id: at, path: 'a.ts', line: 1, resolved, outdated: false, comments: [say(author, 'P1 a problem', at)], severity: 1 });
const pr = (conversation: ConversationItem[], headAt: string | null = null) => ({ conversation, headAt } as unknown as PrDetail);
const CODEX = 'chatgpt-codex-connector';

describe('Codex as a reviewer', () => {
  it('has not been asked on a new pull request', () => {
    expect(codexRound(pr([]))).toMatchObject({ done: 0, waiting: false, open: 0, stale: false });
  });

  it('is waiting once asked, until Codex answers', () => {
    const asked = [comment('me', '@codex review', '2026-01-01T10:00:00Z')];
    expect(codexRound(pr(asked))).toMatchObject({ done: 0, waiting: true });
    const answered = [...asked, review(CODEX, 'Found 1 issue.', '2026-01-01T10:05:00Z'), thread(CODEX, '2026-01-01T10:05:00Z')];
    expect(codexRound(pr(answered))).toMatchObject({ done: 1, waiting: false, open: 1, general: 1 });
  });

  it('counts a round per review, and only waits again when asked again', () => {
    const two = [
      comment('me', '@codex review', '2026-01-01T10:00:00Z'), review(CODEX, 'Found 1 issue.', '2026-01-01T10:05:00Z'), thread(CODEX, '2026-01-01T10:05:00Z', true),
      comment('me', '@codex review', '2026-01-02T10:00:00Z'),
    ];
    expect(codexRound(pr(two))).toMatchObject({ done: 1, waiting: true, open: 0 });
    expect(codexRound(pr([...two, review(CODEX, 'No issues.', '2026-01-02T10:04:00Z')]))).toMatchObject({ done: 2, waiting: false });
  });

  it('goes stale when commits land after its review, and never without a commit date', () => {
    const reviewed = [review(CODEX, 'No issues.', '2026-01-01T10:05:00Z')];
    expect(codexRound(pr(reviewed, '2026-01-01T09:00:00Z')).stale).toBe(false);
    expect(codexRound(pr(reviewed, '2026-01-01T11:00:00Z')).stale).toBe(true);
    expect(codexRound(pr(reviewed)).stale).toBe(false);
  });

  it('ignores other reviewers and findings that are not Codex’s', () => {
    expect(codexRound(pr([review('dana', 'Looks off.', '2026-01-01T10:00:00Z'), thread('dana', '2026-01-01T10:00:00Z')]))).toMatchObject({ done: 0, open: 0 });
  });
});
