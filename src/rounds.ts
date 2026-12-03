// Codex as a reviewer: how it is asked, and how its account is recognized.

/** The comment that asks Codex for a review of the whole pull request. */
export const CODEX_ASK = '@codex review';
export const isCodex = (login: string) => /codex/i.test(login);
