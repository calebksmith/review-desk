# Review Desk

A VS Code panel that shows every pull request that involves you, across repositories, as one checklist. For each it says what is open and what happens next, and it starts a Claude chat from those facts.

## 2.0

Review Desk used to have a page for each pull request: an analysis, decisions and a request to send. Developers did that work in a Claude chat instead, so 2.0 drops the page. What is left is the part a chat can't do: one view of everything, read straight from GitHub.

- **Pull requests.** Every open pull request that involves you, grouped by next step (Needs you, Waiting on others, Drafts, Dependency updates) or by repository. Each row has the same five facts: Checks, Conflicts, Codex review, Reviewer and Comments, then the next step ("Resolve conflicts", "Assign a reviewer", "Waiting on priya"). In a narrow panel the row keeps the title and the next step.
- **An open row.** Click a row to see the same facts as sentences, and the exact message a Claude chat would start with. **Ask Claude about #12** opens that chat with the message written in and not sent. **Request a Codex review** sits on the Codex line when there is no review of the newest commit; it comments `@codex review`.
- **Linked work.** Pull requests in different repositories that share a ticket number (the key their titles start with, such as `ENG-412`), or failing that a branch name, are shown as one piece of work: what merged, what is still open, and what is notable about it. **Ask Claude about ENG-412** starts a chat with every pull request in the group listed.
- **Dependency updates.** Dependabot's updates have their own group, folded, with one button to approve and merge the ones that pass.
- **The sidebar** lists the same pull requests with the same next step. Picking one opens its row in the panel.

Review Desk decides nothing about the code. It doesn't know which failing checks are expected, and it can only see a review that is on GitHub.

## Try it

```sh
npm install
npm run build
```

Then press F5 in VS Code to open an Extension Development Host and click the Review Desk icon in the left rail, or run **Review Desk: Open pull requests** from the Command Palette.

By default Review Desk shows **everything that involves you** across GitHub: pull requests you opened, were asked to review, reviewed, commented on or were mentioned in. Add repos to `reviewDesk.repositories` to see every open pull request in them too, or pick one repository with **Choose what to review**.

**Review Desk: Open with sample data** works without GitHub, and **Open with team sample data** shows a team with two repositories and linked work. To see the UI in a browser instead, run `npm run preview` and open `.preview/index.html`. Add `?theme=dark` (or `?theme=<a built-in theme's name>`), `?sample=team`, `?tab=linked`, `?group=repo`, or `?side=0` to leave out the stand-in sidebar.

To install it as a normal extension, run `npm run package` and install the `.vsix` with **Extensions: Install from VSIX…**.

## Staying current

The list reloads on its own every 5 minutes while VS Code has focus and Review Desk is on screen, and when you come back after more than a minute. Linked work looks across whole accounts, so it reloads at most every 15 minutes, or when you press **Refresh**. Nothing reloads when GitHub's hourly allowance is low.

## Settings

| Setting | What it does |
| --- | --- |
| `reviewDesk.repository` | Show only this `owner/name`. Empty means everything that involves you. **Choose what to review** updates it when it's set |
| `reviewDesk.repositories` | Repos to always show in full in the everything view |
| `reviewDesk.label` | Only show pull requests with this label |
| `reviewDesk.commentActions` | If one of these names Codex, its `comment` is what **Request a Codex review** posts instead of `@codex review` |
| `reviewDesk.agent` | Where **Ask Claude** sends its message: `auto` (default), `claudeCode`, `chat` or `clipboard` |
| `reviewDesk.blockerLabels` | Labels that put a pull request first in the sidebar's order |

## How it's built

The extension host talks to GitHub; the webview only renders. `src/controller.ts` holds the state with no VS Code imports, so the same code runs in the extension, the tests and the browser preview.

| Path | What it is |
| --- | --- |
| `src/extension.ts` | Commands, GitHub sign-in, the sidebar and the panel |
| `src/desk.ts` | The checklist, the next step, the messages for Claude, and how linked work is found |
| `src/controller.ts` | The desk's state and the messages the webview sends |
| `src/github.ts` | GitHub REST and GraphQL calls |
| `src/status.ts`, `src/sidebar.ts` | How the sidebar names, groups and orders pull requests |
| `src/repos.ts`, `src/scope.ts` | What the list covers: one repo, or everything involving you plus repos in full |
| `src/protocol.ts` | Types shared by the host and the webview |
| `src/sample.ts`, `src/sample-team.ts` | Sample pull requests for demos and tests: solo, and a team |
| `webview/` | The panel's UI, styled from the VS Code theme |

`src/github.ts` still has the calls the old pull request page used (reviews, line comments, merging one pull request). Only the bulk merge uses them now.

`npm test` runs the unit tests; `npm run typecheck` checks both halves.

## Version history

Each version is tagged, with notes on its [release page](https://github.com/calebksmith/review-desk/releases).

| Version | What changed |
| --- | --- |
| [v2.0](https://github.com/calebksmith/review-desk/releases/tag/v2.0) | One checklist for every pull request, and linked work across repos. The per-PR page is gone. |
| [v1.0-briefing](https://github.com/calebksmith/review-desk/releases/tag/v1.0-briefing) | The 1.0 Briefing page (version 10), kept for reference. 2.0 removed it. |
| [v1.0](https://github.com/calebksmith/review-desk/releases/tag/v1.0) | A one-screen desk built on a brief and a request for each pull request, a Home page and a "still open" page. |
| [v0.1](https://github.com/calebksmith/review-desk/releases/tag/v0.1) | The first versions: a review panel with a three-tab page for each pull request, team views, and findings resolved with your agent. |
