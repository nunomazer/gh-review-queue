# gh-review-queue

A [GitHub CLI](https://cli.github.com/) extension that shows the open pull requests of a GitHub organization as a review queue in your browser: who still has to review, what was already reviewed, and which pull requests are ready to merge. It refreshes on its own and can notify you when someone requests your review.

It runs on your machine. All GitHub calls go through `gh`, with your own login; the extension never reads or stores a token.

## Requirements

- [GitHub CLI](https://cli.github.com/) 2.x, authenticated (`gh auth login`) with the default `repo` and `read:org` scopes.
- Node.js 18 or newer.
- On Windows, `gh` runs interpreted extensions through `sh`, which comes with Git for Windows. This path has not been tested yet.

## Install

```sh
gh extension install nunomazer/gh-review-queue
```

Upgrade with `gh extension upgrade review-queue`. A running `gh review-queue` process, the page or a terminal panel, keeps the version it started with: restart it after an upgrade.

## Use

```sh
gh review-queue --org acme
```

| Option | Default | Meaning |
|---|---|---|
| `--org <org>` | required | Organization whose open pull requests are listed |
| `--port <n>` | `7357` | Local port for the page |
| `--no-open` | off | Do not open the browser |
| `--help` | | Print usage |

The page lives at `http://localhost:<port>` while the command runs. Stop it with Ctrl+C.

To see the queue in the terminal instead of the browser:

```sh
gh review-queue --org acme --terminal --myqueue --notify
```

See [Terminal panel](#terminal-panel).

## Terminal panel

`--terminal` shows the same queue in the terminal, as a full-screen panel. It needs an interactive terminal. Below 50×8 characters it shows only the notice `Terminal too small (50×8 minimum).`

| Option | Default | Meaning |
|---|---|---|
| `--terminal` | off | Show the panel instead of the page |
| `--myqueue` | off | Only pull requests that wait for your review |
| `--reviewer <login\|team:slug>` | all | Only pull requests with this pending reviewer |
| `--author <login>` | all | Only pull requests by this author |
| `--repo <name>` | all | Only this repository |
| `--state <list>` | all | Only pull requests in these states: a comma-separated list of `awaiting`, `no-reviewer`, `changes`, `blocked`, `ready` |
| `--unreviewed` | off | Only pull requests with no approval and no change request; comments do not count. A pull request also shows when your review was requested again after you already reviewed it |
| `--sort oldest\|newest\|repo` | `oldest` | Sort order |
| `--list` | off | One list instead of groups by repository; the header shows how many pull requests are listed |
| `--interval <min>` | `5` | Refresh interval: 1, 2, 5, 10, 15 or 30 minutes |
| `--notify` | off | Desktop notification when a pull request shown in the panel enters your review queue |

`--state` values: `awaiting` = Awaiting review, `no-reviewer` = No reviewer, `changes` = Changes requested, `blocked` = Approved, blocked, `ready` = Ready to merge.

Use only one of `--myqueue` and `--reviewer`. `--port` and `--no-open` do not apply.

A state hidden by `--state`, or a pull request hidden by `--unreviewed` (a re-requested review is not hidden), neither marks a pull request as new nor triggers `--notify`. To keep from missing review requests, run a `--myqueue --notify` panel without `--state` and `--unreviewed`.

| Key | Action |
|---|---|
| `↑` `↓` or `k` `j` | Select a pull request |
| `PgUp` `PgDn`, `Home` `End` | Move by page, or to the first or last |
| `Enter` or double click | Open the pull request in the browser |
| Left click | Select a pull request |
| Mouse wheel | Scroll |
| `r` | Refresh now |
| `q` or Ctrl+C | Quit and restore the terminal |

Notes:

- Each panel is its own process and refreshes on its own. Two panels cost twice the GraphQL points per interval (see [Limits](#limits)).
- Mouse capture is on. To select text, hold a modifier (Shift in most terminals). In tmux, mouse events only arrive with `set -g mouse on`; the keyboard always works.
- A single click only selects, so the click that focuses the panel opens nothing.
- `new` marks pull requests that entered your review queue after the panel started, as on the page: a pending review request to you. Review requests to a team are not counted as yours. Only pull requests the panel shows are marked and counted in the header. The marks live in memory only. The first refresh that completes sets the baseline, so nothing is new at start. Opening a pull request clears its mark.
- `--notify` sends, at the end of each refresh, one desktop notification per pull request shown in the panel that entered your review queue since the previous refresh. It uses `notify-send` on Linux and `osascript` on macOS. On other systems, or when the command is missing, the terminal bell rings instead. Only the panel started with `--notify` notifies, and the refresh that sets the baseline never does.
- Set `NO_COLOR` to turn colors off.
- At startup only an authentication error or an unknown organization stops the command. A network error shows a notice, and the panel tries again at the next interval.

## What the page shows

Open, non-draft pull requests of every non-archived repository in the organization. The extension lists the repositories that have open pull requests and loads them one by one, four at a time, in name order. A strip under the header says what is being loaded (`Loading repositories…`, `Loading repo-a (3 of 18)…`, `Checking mergeability of repo-a…`), and each repository appears as soon as it is loaded.

For each pull request: reviewers still pending, who approved, who requested changes, CI of the last commit, age since it was opened, and a state.

| State | Meaning |
|---|---|
| Changes requested | A reviewer's latest review requests changes (or GitHub's review decision says so) |
| Ready to merge | Approval reached and nothing blocks the merge |
| Approved, blocked | Approval reached, but something blocks the merge (see below) |
| Awaiting review | Approval not reached and at least one reviewer is pending |
| No reviewer | Approval not reached and nobody is pending |

Approval follows GitHub when the base branch has a required-review rule. Without a rule, one approval from a person (not a bot, not the author) with no pending change request counts; those pull requests carry a `no repo rule` tag.

| Block reason | Meaning |
|---|---|
| CI failing | Checks failed or errored |
| CI running | Checks are pending or expected |
| Merge conflict | The branch conflicts with its base |
| Open conversations | The pull request has at least one unresolved review conversation (outdated conversations count; general comments do not). It applies even when the repository does not require resolving conversations, so GitHub's merge button may still be enabled. Only the first 100 conversations of a pull request are read |
| Blocked by GitHub | Branch protection or rulesets block the merge, including a repository that requires resolving conversations |
| Mergeability pending | GitHub has not finished computing mergeability |

Filters: reviewer (including teams), author, repository and state (one checkbox for each of the five states, all shown by default). The `Only unreviewed` checkbox shows only pull requests with no approval and no change request; comments do not count. A pull request also shows when your review was requested again after you already reviewed it. `My queue` selects your own login. Sort by oldest, newest or repository. `View` shows the pull requests grouped by repository or as one list; in the list each card carries its repository name. The refresh interval (1 to 30 minutes, default 5), the view and the filters are remembered by your browser.

## Refreshing

- The process keeps the last refresh in memory. Opening or reloading the page shows it at once and starts a new refresh in the background.
- Automatic refreshes (the timer of each open tab, and opening the page) reuse the last refresh when it finished less than 60 seconds ago, so several tabs do not multiply the cost. `Refresh` always asks GitHub.
- If one repository fails to load, the others still refresh; that repository keeps its previous data and is named in a notice.
- If the GitHub GraphQL rate limit is reached, the page says so and when the next refresh will happen. The process stops calling GitHub until the limit resets (5 minutes for GitHub's secondary limit).

## Notifications

Click `Enable notifications` once. While the page is open (in any tab, even in the background), you get a system notification when a pull request enters your review queue. Pull requests that are new to you are also highlighted and counted in the tab title until you open them or press `Mark as seen`. Review requests to a team are not counted as yours.

## Limits

- Cost and time grow with the number of repositories that have open pull requests: about 1 GraphQL point and a few seconds per repository, four in parallel. An organization with 18 such repositories and 90 open pull requests costs about 25 points and 15–25 seconds per refresh.
- GitHub allows 5,000 GraphQL points per hour per user, shared with everything else you do through the GraphQL API. With a 5-minute interval the example above uses about 300 points per hour; with a 1-minute interval and many repositories, a large share of the quota.

## Development

```sh
npm test
node src/cli.js --org acme --no-open
gh extension install .   # run the local checkout as `gh review-queue`
```

A checkout installed with `gh extension install .` is not updated by `gh extension upgrade`; run `git pull` in the checkout instead.

## License

[MIT](LICENSE)
