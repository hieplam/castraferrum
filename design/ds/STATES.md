# Castraferrum - state list of the new preview

Each table row below is one state of the new preview (`design/ds/preview/`, UI uplift, epic #63). The states are those
of spec section 5 ([docs/specs/2026-10-21-ui-uplift.md](../../docs/specs/2026-10-21-ui-uplift.md)); a phone state is a
separate id `phone-<id>` that draws its base state at 390 by 844, and `narrow-<id>` draws at 320 by 844, the narrowest phone. Open a state live at
`preview/app.html?state=<id>&theme=light|dark`, or every state of a screen side by side at
[`preview/index.html`](preview/index.html).

- **Check (no shots yet):** `bun run design:shots --design design/ds --dry` draws every state in both themes and
  prints `drawn <k> states x 2 themes, 0 problems`. A problem is a JavaScript error, a missing i18n key, a required test
  id that is missing or has the wrong count, a class that `components.css` does not define, or an inline `style` with a
  colour literal or a `px`, `rem` or `em` length.
- **State list:** `bun run design:states --design design/ds --no-shots` checks that this file and
  `preview/states.js` list the same ids. Shots are taken after the owner approves the preview (task U11); from then on
  `bun run design:states --design design/ds` also checks them.
- **Add a state:** a row here, an entry in `preview/states.js` (with its `requires`), and a draw function in
  `preview/preview.js`.
- The sample world is the one of the first preview (`preview/data.js` was copied from it): now is Sunday
  2026-10-18 14:00:42; the server crashed on 2026-10-17 at 09:31:05.
- Board: the image of [`design/reference/`](../reference/README.md) that shows the state. A state without a board
  follows spec sections 4 and 4.6; the owner approves it at U10.

## Frame and system (`frame`)

| id | State | Board |
|---|---|---|
| `frame-loading` | First load: skeleton cells on the Loops page, figures `-` | - |
| `phone-frame-loading` | `frame-loading` on the phone | - |
| `frame-disconnected` | Lost connection: red banner with the attempt and the retry time, figures frozen | - |
| `phone-frame-disconnected` | `frame-disconnected` on the phone | - |
| `frame-reconnected` | Info banner: reconnected, data refreshed | - |
| `frame-db-down` | Server up, database not answering: warning banner, the connection shows "Database not answering", the last loops list stays | - |
| `not-found` | Unknown URL: empty state with a link to Loops | - |
| `phone-not-found` | `not-found` on the phone | - |

## Loops page (`loops`, route `/`)

| id | State | Board |
|---|---|---|
| `loops-empty` | First launch: "Create your first loop", the three how-it-works steps, New loop | - |
| `phone-loops-empty` | `loops-empty` on the phone | - |
| `loops-error` | The list failed to load, with Retry | - |
| `loops-overview` | The seven sample loops, every kind of row | `d-loops-light` |
| `phone-loops-overview` | `loops-overview` on the phone | `m-loops-light`, `m-loops-dark` |
| `loops-filter-archived` | Archived filter | - |
| `loops-search-empty` | The search finds nothing, with Clear search | - |
| `loops-repo-filter` | The repo filter open (a menu on the desktop) | - |
| `phone-loops-repo-filter` | `loops-repo-filter` on the phone (a sheet) | - |
| `loops-row-menu` | The `⋯` menu of a running row: Open, Edit, Duplicate, Archive locked with "Stop it first" | - |
| `loops-row-menu-last` | The `⋯` menu of the last row, a stopped loop: it hangs below the table and is not cut, Archive can be chosen (a window 1000 px high) | - |
| `loops-stop-confirm` | Stop confirmation of a running loop (a dialog on the desktop) | - |
| `phone-loops-stop-confirm` | `loops-stop-confirm` on the phone (a sheet) | `m-stop-light`, `m-stop-dark` |
| `loops-action-error` | An action refused (`LOOP_ALREADY_ACTIVE`): error toast | - |
| `loops-many` | 12 loops, 10 runs at once, a long name cut with an ellipsis | - |
| `vi-loops-overview` | `loops-overview` in Vietnamese | - |
| `phone-vi-loops-overview` | `vi-loops-overview` on the phone | - |

## Loop page (`loop`, routes `/loops/:id`, `/loops/:id/runs`, `/loops/:id/settings`)

| id | State | Board |
|---|---|---|
| `loop-running` | A run working, live output | `d-loop-light`, `d-loop-dark` |
| `phone-loop-running` | `loop-running` on the phone | `m-loop-light`, `m-loop-dark` |
| `loop-idle` | Waiting for the next run, the last run's output | - |
| `loop-last-failed` | The last run failed, the loop keeps running; the repo folder is gone: the hint and Open Repos | - |
| `phone-loop-last-failed` | `loop-last-failed` on the phone | - |
| `loop-stopped` | Stopped by the user, the last run cancelled | - |
| `loop-server-down` | Stopped by a server shutdown | - |
| `loop-never-run` | Just created | - |
| `phone-loop-never-run` | `loop-never-run` on the phone | - |
| `loop-archived` | Archived: Restore, no Start | - |
| `loop-stop-confirm` | Stop confirmation from the loop page (a dialog on the desktop) | - |
| `phone-loop-stop-confirm` | `loop-stop-confirm` on the phone (a sheet) | `m-stop-light`, `m-stop-dark` |
| `loop-stopping` | Stopping | - |
| `loop-disconnected` | Connection lost while following the live output | - |
| `loop-not-found` | `LOOP_NOT_FOUND` | - |
| `loop-loading` | Skeleton | - |
| `loop-help` | The `?` of Recent runs open (a popover on the desktop) | `d-loop-dark` |
| `phone-loop-help` | `loop-help` on the phone (a sheet) | `m-help-light`, `m-help-dark` |
| `loop-menu` | The `⋯` of the loop page open: Duplicate, Archive locked while running | - |
| `phone-loop-menu` | `loop-menu` on the phone (a sheet) | - |
| `loop-runs` | All runs: the longest active period, every run grouped by active period, paged (10 per page) | - |
| `phone-loop-runs` | `loop-runs` on the phone | - |
| `loop-settings` | Settings and prompt: repo with path, schedule, agent, runs at the same time, time limit, the full prompt, Edit settings | - |
| `phone-loop-settings` | `loop-settings` on the phone | - |
| `loop-settings-resume-command` | `loop-settings` of a loop with its own resume command: the row Resume command, shown only when it is set | - |
| `probe-waiting` | A probe loop waits for a person (action `wait`): Waiting for you, the reason, the last probe line | - |
| `phone-probe-waiting` | `probe-waiting` on the phone | - |
| `probe-held` | A probe loop on a hold (action `hold`, usage limit): Held, the hold, the last probe line, a held run in Recent runs | - |
| `phone-probe-held` | `probe-held` on the phone | - |
| `probe-blocked` | A probe loop with blockers (action `blocked`): Blocked, the blocking issues, the last probe line | - |
| `phone-probe-blocked` | `probe-blocked` on the phone | - |
| `probe-complete` | The goal passed (action `done`): Goal met, the active period closed with Goal met, Start | - |
| `phone-probe-complete` | `probe-complete` on the phone | - |

## Active period page (`period`, route `/executions/:id`)

| id | State | Board |
|---|---|---|
| `period-running` | Still active | - |
| `phone-period-running` | `period-running` on the phone | - |
| `period-stopped` | Ended because the user pressed Stop | - |
| `period-server-down` | Ended because the server shut down, an interrupted run | - |
| `period-copied` | Toast after copying every session id | - |
| `period-not-found` | `EXECUTION_NOT_FOUND` | - |

## Run page (`run`, route `/runs/:id`)

| id | State | Board |
|---|---|---|
| `run-running` | Running, live log | - |
| `phone-run-running` | `run-running` on the phone | - |
| `run-succeeded` | Succeeded: summary, cost, session, resume command; the prompt used differs from the current prompt | - |
| `phone-run-succeeded` | `run-succeeded` on the phone | `m-run-light`, `m-run-dark` |
| `run-failed` | Failed with a process-level error | - |
| `run-timed-out` | Timed out | - |
| `run-cancelled` | Cancelled by Stop | - |
| `run-interrupted` | Interrupted by a server shutdown | - |
| `run-skipped` | Skipped: the reason, no session, no log | - |
| `run-repo-missing` | The repo folder is gone: the hint and Open Repos | - |
| `run-resume-copied` | Toast after Copy command | - |
| `run-not-found` | `RUN_NOT_FOUND` | - |
| `run-loading` | Skeleton | - |
| `run-transcript-running` | The transcript following a live session | - |
| `phone-run-transcript-running` | `run-transcript-running` on the phone | - |
| `run-transcript-waiting` | Waiting for the session file | - |
| `run-transcript-paused` | Connection lost while following | - |
| `run-transcript-missing` | The session file is gone | - |
| `run-transcript-no-session` | A run without a session (no transcript) | - |
| `vi-run-transcript` | The transcript in Vietnamese | - |
| `run-held` | A run held by the usage limit: Held, the same session resumes after the reset, no resume command | - |
| `phone-run-held` | `run-held` on the phone | - |
| `run-open-terminal` | An ended run: the resume command with Open in terminal and Copy command | - |
| `phone-run-open-terminal` | `run-open-terminal` on the phone: the two buttons one under the other, full width | - |
| `run-open-terminal-opened` | Toast after Open in terminal: the app and the computer it opened on | - |
| `run-open-terminal-loading` | The command of Settings is not read yet: a skeleton in its place, Copy command disabled | - |
| `phone-run-open-terminal-loading` | `run-open-terminal-loading` on the phone | - |
| `run-open-terminal-unread` | The command of Settings cannot be read: the standard command, and a warning that says so | - |
| `phone-run-open-terminal-unread` | `run-open-terminal-unread` on the phone | - |
| `run-open-terminal-failed` | Error toast when the terminal did not start (`notFound`): the reason and the fix. The design-system page shows the toast of every reason | - |

## Editor (`form`, routes `/loops/new`, `/loops/:id/edit`)

| id | State | Board |
|---|---|---|
| `form-new` | Defaults: no repo, every 30 minutes, Asia/Ho_Chi_Minh, opus, medium, no time limit | - |
| `phone-form-new` | `form-new` on the phone | - |
| `form-sched-minutes-uneven` | Every 7 minutes: the uneven-gap warning | - |
| `form-sched-hours` | Every 2 hours at minute 05 | - |
| `form-sched-daily` | Every day at 02:30 | - |
| `phone-form-sched-daily` | `form-sched-daily` on the phone | `m-form-light` |
| `form-sched-weekly` | Mon, Wed, Fri at 08:30 | - |
| `phone-form-sched-weekly` | `form-sched-weekly` on the phone | - |
| `form-sched-monthly-warn` | Day 31: the warning | - |
| `form-sched-advanced` | A cron with no built-in kind, with its description | - |
| `form-sched-advanced-error` | An invalid cron: the error, Save locked | - |
| `form-errors` | After Save: an error at each field and a summary | - |
| `phone-form-errors` | `form-errors` on the phone | - |
| `form-saving` | Saving | - |
| `form-edit-running` | Editing a running loop: applies from the next run | - |
| `form-conflict` | `VERSION_CONFLICT`: Reload or Overwrite | - |
| `form-duplicate` | The copy, stopped, its editor open | - |
| `form-loading` | Loading the loop | - |
| `form-repo-required` | No repo chosen | - |
| `form-no-repos` | No repo registered: Register a repo | - |
| `form-repo-pick` | The repo picker open (menu on desktop, sheet on phone), a repo whose folder is gone | - |
| `phone-form-repo-pick` | `form-repo-pick` on the phone | - |
| `form-edit-claude` | Haiku, low, 600 seconds | - |
| `form-exec-mock` | Test mode: the Mock executor | - |
| `editor-resume-command` | The Agent group with the optional Resume command: empty, the default of Settings as its placeholder | - |
| `editor-resume-command-unread` | The command of Settings cannot be read: no placeholder, a warning under the field | - |
| `phone-form-executors` | Test mode with three executors, Claude chosen; next runs with their year; no time limit (phone only) | - |
| `phone-vi-form-executors` | `phone-form-executors` in Vietnamese: the empty time limit and the time to each run move to their own line | - |
| `narrow-form-executors` | `phone-form-executors` on the narrowest phone (320 px): the third executor on a second line | - |
| `narrow-vi-form-executors` | `narrow-form-executors` in Vietnamese | - |
| `phone-form-long-path` | The repo has a long folder path with no space: the note under Details breaks it, the page does not scroll sideways (phone only) | - |
| `narrow-form-long-path` | `phone-form-long-path` on the narrowest phone (320 px) | - |
| `vi-form-errors` | `form-errors` in Vietnamese | - |

## Repos page (`repos`, route `/repos`)

| id | State | Board |
|---|---|---|
| `repos-list` | The four sample repos, one whose folder is gone | - |
| `phone-repos-list` | `repos-list` on the phone | `m-repos-light` |
| `repos-empty` | No repo yet | - |
| `repos-loading` | Skeleton, Repos with no count in the top bar | - |
| `repos-add` | The folder picker open (a full-height sheet on the phone, a wide dialog on the desktop), a git folder selected, the name filled in | - |
| `phone-repos-add` | `repos-add` on the phone | `m-folder-light` |
| `repos-add-notfound` | A typed path that does not exist: the error under the path, the list keeps the open folder | - |
| `repos-add-mac` | macOS places (Home, Desktop, Documents, Downloads), a registered folder tagged | - |
| `repos-add-denied` | macOS refuses to read a folder: where to grant access, Retry | - |
| `repos-err-dup-path` | The path is already registered | - |
| `repos-err-dup-name` | The name is taken | - |
| `repos-err-missing` | The folder does not exist | - |
| `repos-delete-confirm` | Delete an unused repo (a dialog on the desktop, a sheet on the phone) | - |
| `phone-repos-delete-confirm` | `repos-delete-confirm` on the phone | - |
| `repos-delete-blocked` | Delete refused: the loops that use it | - |
| `vi-repos-list` | `repos-list` in Vietnamese | - |
| `vi-repos-add` | `repos-add` in Vietnamese | - |

## Settings page (`settings`, route `/settings`)

| id | State | Board |
|---|---|---|
| `settings` | Everything connected | - |
| `phone-settings` | `settings` on the phone | `m-settings-light` |
| `settings-db-down` | The database not answering | - |
| `phone-vi-settings` | Settings in Vietnamese (phone only) | - |
| `settings-terminal` | The Terminal group between Appearance and Connection: the app, the command with its line for a sample session id, the computer it opens on, Save | - |
| `phone-settings-terminal` | `settings-terminal` on the phone | - |
| `settings-terminal-custom` | The app is Custom: the Launcher field with `{cwd}` and `{command}` | - |
| `settings-terminal-err` | A command without `{sessionId}`: the error under the field in place of the sample line, Save disabled | - |
| `settings-terminal-loading` | The Terminal group while its values are read: placeholder cells under its caption | - |
| `phone-settings-terminal-loading` | `settings-terminal-loading` on the phone | - |
| `settings-terminal-failed` | The values of the group cannot be read: one cell with Retry | - |
| `phone-settings-terminal-failed` | `settings-terminal-failed` on the phone | - |
| `narrow-settings-terminal` | Settings on the narrowest phone (320 px) with a long terminal app: the app moves under its label, every segment holds its label | - |
| `narrow-vi-settings-terminal` | `narrow-settings-terminal` in Vietnamese | - |

## Gate page (`gate`, route `/repos/:id/gate`)

| id | State | Board |
|---|---|---|
| `gate-queue` | The merge gate of a repo, on: the switch, every job state (Running, Queued, Needs ratification with Ratify, Merged, Failed) | - |
| `phone-gate-queue` | `gate-queue` on the phone | - |
| `gate-failed` | The record of a failed job: Failed, the failed step, each step, the output of the failed step, Queue again | - |
| `phone-gate-failed` | `gate-failed` on the phone | - |

## Goals page (`goals`, route `/loops/:id/goals`)

| id | State | Board |
|---|---|---|
| `goal-rows` | The goal figure, the goal rows that pass and fail, the standing goals, the loops that stopped on a budget or a bad probe | - |
| `phone-goal-rows` | `goal-rows` on the phone | - |

## Scoreboard and goal cards (`goal-cards`, routes `/scoreboard`, `/repos/:id/goal-cards`)

| id | State | Board |
|---|---|---|
| `scoreboard` | The process scoreboard: four figures, one number per week, each cause around the date its check merged, no chart | - |
| `phone-scoreboard` | `scoreboard` on the phone | - |
| `card-two-way` | A proposed goal card with a two-way door: starts by itself after the refusal window, Accept, Refuse, the earlier cards | - |
| `phone-card-two-way` | `card-two-way` on the phone | - |
| `card-one-way` | A proposed goal card with a one-way door: never starts alone, Accept, Refuse | - |
| `phone-card-one-way` | `card-one-way` on the phone | - |

## Sign-in (`signin`, route `/signin`; the top bar; Settings on the phone)

Remote access (spec [docs/specs/2026-10-21-remote-access.md](../../docs/specs/2026-10-21-remote-access.md), D13, G4).
The sign-in screen is drawn outside the app frame (`.signin`): no top bar, no tab bar. The sample user is `owner`; the
too-many-attempts wait is 12 minutes (the server's `Retry-After`, rounded up to whole minutes). The top bar is hidden on
the phone, so there the signed-in user and Sign out are the Account group of Settings.

| id | State | Board |
|---|---|---|
| `signin` | The sign-in screen: the brand, Sign in, username, password, the Sign in button, the note on where the credentials come from | - |
| `phone-signin` | `signin` on the phone | - |
| `signin-error` | Wrong username or password (`INVALID_CREDENTIALS`): the error at the top of the card, the username kept, the password cleared | - |
| `phone-signin-error` | `signin-error` on the phone | - |
| `signin-locked` | Too many attempts (`TOO_MANY_ATTEMPTS`): the wait in minutes, Sign in disabled | - |
| `phone-signin-locked` | `signin-locked` on the phone | - |
| `signin-topbar` | Signed in: the Loops list, the top bar shows "Signed in as owner" and Sign out | - |
| `phone-signin-topbar` | `signin-topbar` on the phone: Settings, its Account group with the user and Sign out | - |
| `vi-signin` | `signin` in Vietnamese | - |
| `phone-vi-signin` | `vi-signin` on the phone | - |
