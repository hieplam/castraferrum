// States of the new preview (UI uplift, epic #63). Every id has exactly one row in design/ds/STATES.md
// (scripts/design-states.mjs checks both ways).
// Fields: id, screen, title; vp = [width, height] (default 1440 by 900); fixed = an overlay is open (shoot the viewport
// only); lang = UI language (default en); base = the state a phone-<id> state draws; requires = the test ids the state
// must show, as 'id' or 'id*count' (only visible elements count). A phone state inherits lang, fixed and requires from
// its base, and takes phoneRequires instead of requires when its base has them (a control that moves to another page on
// the phone); the frame adds 'topbar' from 640px and, below it, 'tabbar' on the tab roots (pushed pages such as the loop
// page and the active period page show a navigation bar instead). frame: false = a screen outside the app frame (the
// sign-in screen): no top bar and no tab bar.
window.PV_SCREENS = [
  ['frame', 'Frame and system', 'every route', []],
  ['loops', 'Loops page', '/', ['d-loops-light.png', 'm-loops-light.png', 'm-loops-dark.png', 'm-stop-light.png', 'm-stop-dark.png']],
  ['loop', 'Loop page', '/loops/:id, /loops/:id/runs, /loops/:id/settings', ['d-loop-light.png', 'd-loop-dark.png', 'm-loop-light.png', 'm-loop-dark.png', 'm-help-light.png', 'm-help-dark.png', 'm-stop-light.png', 'm-stop-dark.png']],
  ['period', 'Active period page', '/executions/:id', []],
  ['run', 'Run page', '/runs/:id', ['m-run-light.png', 'm-run-dark.png']],
  ['form', 'Editor', '/loops/new, /loops/:id/edit', ['m-form-light.png']],
  ['repos', 'Repos page', '/repos', ['m-repos-light.png', 'm-folder-light.png']],
  ['settings', 'Settings page', '/settings', ['m-settings-light.png']],
  ['gate', 'Gate page', '/repos/:id/gate', []],
  ['goals', 'Goals page', '/loops/:id/goals', []],
  ['goal-cards', 'Scoreboard and goal cards', '/scoreboard, /repos/:id/goal-cards', []],
  ['signin', 'Sign-in', '/signin; the signed-in user in the top bar (Settings on the phone)', []],
];
(function () {
  const PUSHED = ['loop', 'period', 'run', 'form'];
  const LOOP = ['loop-header', 'now-card', 'loop-figures', 'fig-active', 'fig-runs', 'fig-next', 'fig-typical'];
  const RUNNING = LOOP.concat('live-log', 'recent-runs', 'run-row*4', 'runs-help');
  const PERIOD = ['exec-header', 'back-to-loop', 'period-figures', 'copy-all', 'exec-runs', 'period-status'];
  const RUN = ['run-header', 'run-facts', 'run-session', 'run-transcript', 'run-log'];
  const TX = ['run-transcript', 'run-transcript-scroll', 'tx-entry*11'];
  const FORM = ['f-name', 'f-repo', 'f-prompt', 'sched-kind', 'sched-out', 'sched-next', 'f-model', 'f-effort', 'f-timeout', 'form-submit'];
  const ERRORS = FORM.concat('form-errors', 'error-f-name', 'error-f-repo', 'error-f-prompt', 'error-f-timeout');
  const REPOS = ['repo-table', 'repo-row*4', 'repo-gone*1', 'repo-loop-count*4', 'repo-menu*4', 'repo-add'];
  const PICKER = ['folder-picker', 'repo-path', 'folder-list', 'folder-row*7', 'folder-target', 'repo-name', 'repo-submit'];
  const MAC = PICKER.map((x) => (x === 'folder-row*7' ? 'folder-row*5' : x));
  const SETTINGS = ['settings-theme-auto', 'settings-lang-en', 'settings-lang-vi', 'settings-server', 'settings-db', 'settings-address', 'settings-version'];
  const TERMINAL = SETTINGS.concat('settings-terminal-app', 'settings-terminal-command', 'settings-terminal-host', 'settings-terminal-save');
  const OPEN = RUN.concat('run-summary', 'run-resume', 'run-resume-cmd', 'run-open-terminal', 'run-resume-copy');
  const OVERVIEW = ['summary', 'stat-active-loops', 'stat-running-runs', 'stat-runs-today', 'stat-errors-24h', 'loop-row*7', 'list-search'];
  const PROBE = ['loop-header', 'now-card', 'loop-figures', 'fig-active', 'fig-runs', 'fig-goals', 'fig-typical', 'probe-line', 'recent-runs', 'run-row*4'];
  const GATE = ['gate-switch', 'gate-queue', 'gate-record'];
  const SIGNIN = ['signin-form', 'signin-username', 'signin-password', 'signin-submit'];
  const CARD = ['goal-card', 'card-status', 'card-door', 'card-accept', 'card-refuse', 'card-rows', 'card-history'];
  const desktop = [
    { id: 'frame-loading', screen: 'frame', title: 'First load: skeleton cells on the Loops page, figures -', requires: ['list-loading', 'summary'] },
    { id: 'frame-disconnected', screen: 'frame', title: 'Lost connection: red banner with the attempt and the retry time, figures frozen', requires: ['banner-disconnected', 'summary', 'loop-row*7'] },
    { id: 'frame-reconnected', screen: 'frame', title: 'Info banner: reconnected, data refreshed', requires: ['banner-reconnected', 'loop-row*7'] },
    { id: 'frame-db-down', screen: 'frame', title: 'Server up, database not answering: warning banner, the connection shows "Database not answering", the last loops list stays', requires: ['banner-db-down', 'conn', 'loop-row*7'] },
    { id: 'not-found', screen: 'frame', title: 'Unknown URL: empty state with a link to Loops' },
    { id: 'loops-empty', screen: 'loops', title: 'First launch: Create your first loop, the three how-it-works steps, New loop', requires: ['home-empty', 'list-create'] },
    { id: 'loops-error', screen: 'loops', title: 'The list failed to load, with Retry', requires: ['list-error'] },
    { id: 'loops-overview', screen: 'loops', title: 'The seven sample loops, every kind of row', requires: OVERVIEW },
    { id: 'loops-filter-archived', screen: 'loops', title: 'Archived filter', requires: ['tab-archived', 'loop-row*1'] },
    { id: 'loops-search-empty', screen: 'loops', title: 'The search finds nothing, with Clear search', requires: ['list-search', 'list-no-match'] },
    { id: 'loops-repo-filter', screen: 'loops', title: 'The repo filter open (a menu on the desktop, a sheet on the phone)', fixed: true, requires: ['repo-filter', 'repo-filter-all', 'loop-row*7'] },
    { id: 'loops-row-menu', screen: 'loops', title: 'The ⋯ menu of a running row: Open, Edit, Duplicate, Archive locked with "Stop it first"', fixed: true, requires: ['row-menu*7', 'menu-open', 'menu-edit', 'menu-duplicate', 'menu-archive'] },
    { id: 'loops-row-menu-last', screen: 'loops', title: 'The ⋯ menu of the last row, a stopped loop: it hangs below the table and is not cut (a window 1000 px high)', vp: [1440, 1000], fixed: true, requires: ['row-menu*7', 'menu-open', 'menu-edit', 'menu-duplicate', 'menu-archive'] },
    { id: 'loops-stop-confirm', screen: 'loops', title: 'Stop confirmation of a running loop (a dialog on the desktop, a sheet on the phone)', fixed: true, requires: ['stop-dialog', 'stop-cancel', 'stop-confirm'] },
    { id: 'loops-action-error', screen: 'loops', title: 'An action refused (LOOP_ALREADY_ACTIVE): error toast', fixed: true, requires: ['loop-row*7'] },
    { id: 'loops-many', screen: 'loops', title: '12 loops, 10 runs at once, a long name cut with an ellipsis', requires: ['summary', 'loop-row*12'] },
    { id: 'vi-loops-overview', screen: 'loops', title: 'loops-overview in Vietnamese', lang: 'vi', requires: OVERVIEW },
    { id: 'loop-running', screen: 'loop', title: 'A run working, live output', requires: RUNNING },
    { id: 'loop-idle', screen: 'loop', title: "Waiting for the next run, the last run's output", requires: LOOP.concat('last-run-log', 'recent-runs', 'run-row*4') },
    { id: 'loop-last-failed', screen: 'loop', title: 'The last run failed, the loop keeps running', requires: LOOP.concat('last-run-log', 'last-run-repo-missing', 'open-repos', 'recent-runs', 'run-row*4', 'period-row*1') },
    { id: 'loop-stopped', screen: 'loop', title: 'Stopped by the user, the last run cancelled', requires: LOOP.concat('last-run-log', 'loop-start', 'run-row*4') },
    { id: 'loop-server-down', screen: 'loop', title: 'Stopped by a server shutdown', requires: LOOP.concat('last-run-log', 'loop-start', 'run-row*4', 'period-row*1') },
    { id: 'loop-never-run', screen: 'loop', title: 'Just created', requires: LOOP.concat('loop-start') },
    { id: 'loop-archived', screen: 'loop', title: 'Archived: Restore, no Start', requires: LOOP.concat('loop-restore', 'run-row*2', 'period-row*1') },
    { id: 'loop-stop-confirm', screen: 'loop', title: 'Stop confirmation from the loop page', fixed: true, requires: ['loop-header', 'stop-dialog', 'stop-cancel', 'stop-confirm'] },
    { id: 'loop-stopping', screen: 'loop', title: 'Stopping', requires: LOOP.concat('live-log', 'run-row*4') },
    { id: 'loop-disconnected', screen: 'loop', title: 'Connection lost while following the live output', requires: ['banner-disconnected'].concat(RUNNING) },
    { id: 'loop-not-found', screen: 'loop', title: 'LOOP_NOT_FOUND' },
    { id: 'loop-loading', screen: 'loop', title: 'Skeleton' },
    { id: 'loop-help', screen: 'loop', title: 'The ? of Recent runs open (a popover on the desktop, a sheet on the phone)', fixed: true, requires: ['runs-help', 'help-sheet', 'recent-runs'] },
    { id: 'loop-menu', screen: 'loop', title: 'The ⋯ of the loop page open: Duplicate, Archive locked while running', fixed: true, requires: ['loop-menu', 'menu-duplicate', 'menu-archive'] },
    { id: 'loop-runs', screen: 'loop', title: 'All runs: the longest active period, every run grouped by active period, paged (10 per page)', requires: ['runs-table', 'run-row*10', 'runs-pager', 'period-longest', 'exec-row*1', 'runs-prev', 'runs-next'] },
    { id: 'loop-settings', screen: 'loop', title: 'Settings and prompt: repo with path, schedule, agent, runs at the same time, time limit, the full prompt, Edit settings', requires: ['config-repo', 'config-executor', 'config-timeout', 'loop-prompt', 'loop-edit'] },
    { id: 'loop-settings-resume-command', screen: 'loop', title: 'loop-settings of a loop with its own resume command', requires: ['config-repo', 'config-executor', 'config-timeout', 'config-resume-command', 'loop-prompt'] },
    { id: 'probe-waiting', screen: 'loop', title: 'A probe loop waits for a person (action wait): Waiting for you, the reason, the last probe line', requires: PROBE.concat('loop-stop') },
    { id: 'probe-held', screen: 'loop', title: 'A probe loop on a hold (action hold, usage limit): Held, the hold, the last probe line, a held run in Recent runs', requires: PROBE.concat('loop-stop', 'banner-hold', 'hold-list') },
    { id: 'probe-blocked', screen: 'loop', title: 'A probe loop with blockers (action blocked): Blocked, the blocking issues, the last probe line', requires: PROBE.concat('loop-stop', 'blocker-list', 'blocker-row*2') },
    { id: 'probe-complete', screen: 'loop', title: 'The goal passed (action done): Goal met, the active period closed with Goal met, Start', requires: PROBE.concat('loop-start', 'period-status') },
    { id: 'period-running', screen: 'period', title: 'Still active', requires: PERIOD.concat('run-row*10') },
    { id: 'period-stopped', screen: 'period', title: 'Ended because the user pressed Stop', requires: PERIOD.concat('run-row*4') },
    { id: 'period-server-down', screen: 'period', title: 'Ended because the server shut down, an interrupted run', requires: PERIOD.concat('run-row*4') },
    { id: 'period-copied', screen: 'period', title: 'Toast after copying every session id', fixed: true, requires: PERIOD.concat('run-row*10') },
    { id: 'period-not-found', screen: 'period', title: 'EXECUTION_NOT_FOUND' },
    { id: 'run-running', screen: 'run', title: 'Running, live log', requires: ['run-header', 'run-facts', 'run-session', 'run-log', 'run-transcript'] },
    { id: 'run-succeeded', screen: 'run', title: 'Succeeded: summary, cost, session, resume command; the prompt used differs from the current prompt', requires: RUN.concat('run-summary', 'run-resume', 'run-resume-copy', 'run-prompt') },
    { id: 'run-failed', screen: 'run', title: 'Failed with a process-level error', requires: RUN.concat('run-banner', 'run-summary', 'run-resume') },
    { id: 'run-timed-out', screen: 'run', title: 'Timed out', requires: RUN.concat('run-banner', 'run-resume') },
    { id: 'run-cancelled', screen: 'run', title: 'Cancelled by Stop', requires: RUN.concat('run-banner', 'run-resume') },
    { id: 'run-interrupted', screen: 'run', title: 'Interrupted by a server shutdown', requires: RUN.concat('run-banner', 'run-resume') },
    { id: 'run-skipped', screen: 'run', title: 'Skipped: the reason, no session, no log', requires: ['run-header', 'skip-reason', 'run-transcript-note'] },
    { id: 'run-repo-missing', screen: 'run', title: 'The repo folder is gone: the hint and Open Repos', requires: ['run-header', 'run-repo-missing', 'open-repos', 'run-log', 'run-transcript-note'] },
    { id: 'run-resume-copied', screen: 'run', title: 'Toast after Copy command', fixed: true, requires: RUN.concat('run-resume') },
    { id: 'run-open-terminal', screen: 'run', title: 'An ended run: the resume command with Open in terminal and Copy command', requires: OPEN },
    { id: 'run-open-terminal-opened', screen: 'run', title: 'Toast after Open in terminal: the app and the computer it opened on', fixed: true, requires: OPEN },
    { id: 'run-open-terminal-loading', screen: 'run', title: 'The command of Settings is not read yet: a skeleton in its place, Copy command disabled', requires: OPEN.filter((x) => x !== 'run-resume-cmd').concat('run-resume-loading') },
    { id: 'run-open-terminal-unread', screen: 'run', title: 'The command of Settings cannot be read: the standard command, and a warning that says so', requires: OPEN.concat('run-resume-unread') },
    { id: 'run-open-terminal-failed', screen: 'run', title: 'Error toast when the terminal did not start: the reason and the fix', fixed: true, requires: OPEN },
    { id: 'run-held', screen: 'run', title: 'A run held by the usage limit: Held, the same session resumes after the reset, no resume command', requires: ['run-header', 'run-facts', 'run-session', 'run-banner', 'run-transcript', 'run-log'] },
    { id: 'run-not-found', screen: 'run', title: 'RUN_NOT_FOUND' },
    { id: 'run-loading', screen: 'run', title: 'Skeleton' },
    { id: 'run-transcript-running', screen: 'run', title: 'The transcript following a live session', requires: TX },
    { id: 'run-transcript-waiting', screen: 'run', title: 'Waiting for the session file', requires: ['run-header', 'run-transcript-note', 'run-log'] },
    { id: 'run-transcript-paused', screen: 'run', title: 'Connection lost while following', requires: ['banner-disconnected'].concat(TX) },
    { id: 'run-transcript-missing', screen: 'run', title: 'The session file is gone', requires: ['run-header', 'run-transcript-note', 'run-log'] },
    { id: 'run-transcript-no-session', screen: 'run', title: 'A run without a session (no transcript)', requires: ['run-header', 'run-transcript-note'] },
    { id: 'vi-run-transcript', screen: 'run', title: 'The transcript in Vietnamese', lang: 'vi', requires: ['run-transcript', 'run-transcript-scroll', 'tx-entry*5'] },
    { id: 'form-new', screen: 'form', title: 'Defaults: no repo, every 30 minutes, Asia/Ho_Chi_Minh, opus, medium, no time limit', requires: FORM.concat('sched-minutes', 'sched-tz', 'f-max-concurrent', 'form-cancel') },
    { id: 'form-sched-minutes-uneven', screen: 'form', title: 'Every 7 minutes: the uneven-gap warning', requires: FORM.concat('sched-minutes', 'sched-warn-unevenMinuteStep') },
    { id: 'form-sched-hours', screen: 'form', title: 'Every 2 hours at minute 05', requires: FORM.concat('sched-hours', 'sched-at-minute') },
    { id: 'form-sched-daily', screen: 'form', title: 'Every day at 02:30', requires: FORM.concat('sched-time', 'sched-desc', 'sched-next-when*5') },
    { id: 'form-sched-weekly', screen: 'form', title: 'Mon, Wed, Fri at 08:30', requires: FORM.concat('sched-days', 'sched-day-1', 'sched-day-3', 'sched-day-5', 'sched-time') },
    { id: 'form-sched-monthly-warn', screen: 'form', title: 'Day 31: the warning', requires: FORM.concat('sched-day', 'sched-time', 'sched-warn-missingMonthDay') },
    { id: 'form-sched-advanced', screen: 'form', title: 'A cron with no built-in kind, with its description', requires: FORM.concat('sched-cron', 'sched-desc') },
    { id: 'form-sched-advanced-error', screen: 'form', title: 'An invalid cron: the error, Save locked', requires: FORM.filter((x) => x !== 'sched-next').concat('sched-cron', 'sched-cron-error') },
    { id: 'form-errors', screen: 'form', title: 'After Save: an error at each field and a summary', requires: ERRORS },
    { id: 'form-saving', screen: 'form', title: 'Saving', requires: FORM },
    { id: 'form-edit-running', screen: 'form', title: 'Editing a running loop: applies from the next run', requires: FORM.concat('form-edit-running') },
    { id: 'form-conflict', screen: 'form', title: 'VERSION_CONFLICT: Reload or Overwrite', requires: FORM.concat('form-conflict', 'conflict-reload', 'conflict-overwrite') },
    { id: 'form-duplicate', screen: 'form', title: 'The copy, stopped, its editor open', requires: FORM },
    { id: 'form-loading', screen: 'form', title: 'Loading the loop', requires: ['form-loading'] },
    { id: 'form-repo-required', screen: 'form', title: 'No repo chosen', requires: FORM.concat('error-f-repo') },
    { id: 'form-no-repos', screen: 'form', title: 'No repo registered: Register a repo', requires: ['f-name', 'f-repo', 'repo-go-register', 'form-submit'] },
    { id: 'form-repo-pick', screen: 'form', title: 'The repo picker open (menu on desktop, sheet on phone), a repo whose folder is gone', fixed: true, requires: ['f-repo', 'repo-opt-name*4', 'repo-manage'] },
    { id: 'form-edit-claude', screen: 'form', title: 'Haiku, low, 600 seconds', requires: FORM.concat('hint-f-timeout') },
    { id: 'form-exec-mock', screen: 'form', title: 'Test mode: the Mock executor', requires: FORM.filter((x) => x !== 'f-model' && x !== 'f-effort').concat('f-executor', 'f-duration', 'f-fail') },
    { id: 'editor-resume-command-unread', screen: 'form', title: 'The command of Settings cannot be read: no placeholder, a warning under the Resume command', requires: FORM.concat('loop-resume-command', 'resume-command-unread') },
    { id: 'editor-resume-command', screen: 'form', title: 'The Agent group with the optional Resume command, empty, the default of Settings as its placeholder', requires: FORM.concat('loop-resume-command') },
    { id: 'vi-form-errors', screen: 'form', title: 'form-errors in Vietnamese', lang: 'vi', requires: ERRORS },
    { id: 'repos-list', screen: 'repos', title: 'The four sample repos, one whose folder is gone', requires: REPOS },
    { id: 'repos-empty', screen: 'repos', title: 'No repo yet', requires: ['repo-empty', 'repo-add'] },
    { id: 'repos-loading', screen: 'repos', title: 'Skeleton, Repos with no count in the top bar', requires: ['repo-loading'] },
    { id: 'repos-add', screen: 'repos', title: 'The folder picker open (a full-height sheet on the phone, a wide dialog on the desktop), a git folder selected, the name filled in', fixed: true, requires: PICKER },
    { id: 'repos-add-notfound', screen: 'repos', title: 'A typed path that does not exist: the error under the path, the list keeps the open folder', fixed: true, requires: PICKER.concat('error-repo-path') },
    { id: 'repos-add-mac', screen: 'repos', title: 'macOS places (Home, Desktop, Documents, Downloads), a registered folder tagged', fixed: true, requires: MAC },
    { id: 'repos-add-denied', screen: 'repos', title: 'macOS refuses to read a folder: where to grant access, Retry', fixed: true, requires: PICKER.filter((x) => x !== 'folder-row*7').concat('folder-unreadable', 'folder-retry') },
    { id: 'repos-err-dup-path', screen: 'repos', title: 'The path is already registered', fixed: true, requires: PICKER.concat('error-repo-path') },
    { id: 'repos-err-dup-name', screen: 'repos', title: 'The name is taken', fixed: true, requires: PICKER.concat('error-repo-name') },
    { id: 'repos-err-missing', screen: 'repos', title: 'The folder does not exist', fixed: true, requires: PICKER.concat('error-repo-path') },
    { id: 'repos-delete-confirm', screen: 'repos', title: 'Delete an unused repo (a dialog on the desktop, a sheet on the phone)', fixed: true, requires: ['repo-row*4', 'repo-delete-dialog', 'repo-delete-cancel', 'repo-delete-confirm'] },
    { id: 'repos-delete-blocked', screen: 'repos', title: 'Delete refused: the loops that use it', requires: REPOS.concat('repo-in-use') },
    { id: 'vi-repos-list', screen: 'repos', title: 'repos-list in Vietnamese', lang: 'vi', requires: REPOS },
    { id: 'vi-repos-add', screen: 'repos', title: 'repos-add in Vietnamese', lang: 'vi', fixed: true, requires: PICKER },
    { id: 'settings', screen: 'settings', title: 'Everything connected', requires: SETTINGS },
    { id: 'settings-db-down', screen: 'settings', title: 'The database not answering', requires: SETTINGS.concat('banner-db-down') },
    { id: 'settings-terminal', screen: 'settings', title: 'The Terminal group: the app, the command with its line for a sample session id, the computer it opens on, Save', requires: TERMINAL.concat('settings-terminal-preview') },
    { id: 'settings-terminal-custom', screen: 'settings', title: 'The app is Custom: the Launcher field', requires: TERMINAL.concat('settings-terminal-preview', 'settings-terminal-launcher') },
    { id: 'settings-terminal-err', screen: 'settings', title: 'A command without {sessionId}: the error under the field, Save disabled', requires: TERMINAL.concat('error-settings-terminal-command') },
    { id: 'settings-terminal-loading', screen: 'settings', title: 'The Terminal group while its values are read: placeholder cells under its caption', requires: SETTINGS.concat('settings-terminal-loading') },
    { id: 'settings-terminal-failed', screen: 'settings', title: 'The values of the Terminal group cannot be read: one cell with Retry', requires: SETTINGS.concat('settings-terminal-failed', 'settings-terminal-retry') },
    { id: 'gate-queue', screen: 'gate', title: 'The merge gate of a repo, on: the switch, every job state (Running, Queued, Needs ratification with Ratify, Merged, Failed)', requires: GATE.concat('gate-job*5', 'gate-ratify') },
    { id: 'gate-failed', screen: 'gate', title: 'The record of a failed job: Failed, the failed step, each step, the output of the failed step, Queue again', requires: ['gate-job-status', 'gate-failed-step', 'gate-steps', 'gate-step*8', 'gate-output', 'gate-requeue'] },
    { id: 'goal-rows', screen: 'goals', title: 'The goal figure, the goal rows that pass and fail, the standing goals, the loops that stopped on a budget or a bad probe', requires: ['goal-figures', 'goal-rows', 'goal-row*8', 'standing-goals', 'standing-row*2', 'goal-loops', 'goal-loop-row*2'] },
    { id: 'scoreboard', screen: 'goal-cards', title: 'The process scoreboard: four figures, one number per week, each cause around the date its check merged, no chart', requires: ['score-figures', 'score-weeks', 'score-week*5', 'score-causes', 'score-cause*3'] },
    { id: 'card-two-way', screen: 'goal-cards', title: 'A proposed goal card with a two-way door: starts by itself after the refusal window, Accept, Refuse, the earlier cards', requires: CARD },
    { id: 'card-one-way', screen: 'goal-cards', title: 'A proposed goal card with a one-way door: never starts alone, Accept, Refuse', requires: CARD },
    { id: 'signin', screen: 'signin', title: 'The sign-in screen: the brand, Sign in, username, password, the Sign in button', frame: false, requires: SIGNIN },
    { id: 'signin-error', screen: 'signin', title: 'Wrong username or password (INVALID_CREDENTIALS): the error above the fields, the password cleared', frame: false, requires: SIGNIN.concat('signin-error') },
    { id: 'signin-locked', screen: 'signin', title: 'Too many attempts (TOO_MANY_ATTEMPTS): the wait in minutes, Sign in disabled', frame: false, requires: SIGNIN.concat('signin-error') },
    { id: 'signin-topbar', screen: 'signin', title: 'Signed in: the Loops list with the user and Sign out in the top bar (on the phone, the Account group of Settings)', requires: ['topbar-user', 'topbar-signout', 'loop-row*7'], phoneRequires: ['settings-account', 'settings-signout'] },
    { id: 'vi-signin', screen: 'signin', title: 'signin in Vietnamese', lang: 'vi', frame: false, requires: SIGNIN },
  ];
  const PHONE = ['frame-loading', 'frame-disconnected', 'not-found', 'loops-empty', 'loops-overview', 'loops-repo-filter', 'loops-stop-confirm', 'vi-loops-overview',
    'loop-running', 'loop-last-failed', 'loop-never-run', 'loop-stop-confirm', 'loop-help', 'loop-menu', 'loop-runs', 'loop-settings', 'period-running',
    'run-running', 'run-succeeded', 'run-transcript-running', 'form-new', 'form-sched-daily', 'form-sched-weekly', 'form-errors', 'form-repo-pick',
    'repos-list', 'repos-add', 'repos-delete-confirm', 'settings', 'settings-terminal', 'settings-terminal-loading', 'settings-terminal-failed', 'run-open-terminal', 'run-open-terminal-loading', 'run-open-terminal-unread',
    'probe-waiting', 'probe-held', 'probe-blocked', 'probe-complete', 'run-held', 'gate-queue', 'gate-failed', 'goal-rows', 'scoreboard', 'card-two-way', 'card-one-way',
    'signin', 'signin-error', 'signin-locked', 'signin-topbar', 'vi-signin'];
  const byId = Object.fromEntries(desktop.map((s) => [s.id, s]));
  const phone = PHONE.map((id) => {
    const b = byId[id];
    return { id: 'phone-' + id, screen: b.screen, title: b.title + ' (phone)', vp: [390, 844], fixed: b.fixed, lang: b.lang, frame: b.frame, base: id, requires: b.phoneRequires || b.requires };
  });
  // vi-settings is a phone-only state (spec 5.8): Settings in Vietnamese, drawn by its base settings.
  phone.push({ id: 'phone-vi-settings', screen: 'settings', title: 'Settings in Vietnamese (phone)', vp: [390, 844], lang: 'vi', base: 'settings', requires: SETTINGS });
  // States of a phone only, in both languages and also on the narrowest phone (320 px, `narrow-`): what does not fit moves to its own line, nothing is cut.
  const EXECUTORS = FORM.concat('f-executor', 'f-executor-claude', 'f-executor-mock', 'f-executor-command');
  for (const [prefix, size, width] of [['phone-', 'phone', 390], ['narrow-', '320 px', 320]]) {
    for (const [l, lang, language] of [['', undefined, ''], ['vi-', 'vi', ' in Vietnamese']]) {
      phone.push({ id: prefix + l + 'form-executors', screen: 'form', title: `Three executors, dates with their year, no time limit${language} (${size})`, vp: [width, 844], lang, base: 'form-executors', requires: EXECUTORS });
      if (l === '') phone.push({ id: prefix + 'form-long-path', screen: 'form', title: `The repo has a long folder path: the note under Details breaks it (${size})`, vp: [width, 844], base: 'form-long-path', requires: FORM });
      if (width === 320) phone.push({ id: prefix + l + 'settings-terminal', screen: 'settings', title: `Settings with a long terminal app${language} (${size})`, vp: [width, 844], lang, base: 'settings-terminal-long', requires: TERMINAL.concat('settings-terminal-preview') });
    }
  }
  window.PV_STATES = desktop.concat(phone).map((s) => {
    const frame = s.frame === false ? [] : (s.vp ? s.vp[0] : 1440) >= 640 ? ['topbar'] : PUSHED.includes(s.screen) ? [] : ['tabbar'];
    return Object.assign({}, s, { requires: (s.requires || []).concat(frame) });
  });
})();
