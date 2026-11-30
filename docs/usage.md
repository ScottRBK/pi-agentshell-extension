# Usage

Ask Pi in plain language to give a task to another agent. Pi makes the tool calls. This page
describes the tools and commands, and what happens while a subagent runs. Settings are in
[configuration](configuration.md).

## Tools

| Tool | What it does |
| --- | --- |
| `subagent` | Starts a task, or resumes an earlier subagent session. |
| `subagent_status` | Shows a job's recent activity. |
| `subagent_cancel` | Cancels a job. |
| `subagent_list_models` | Lists the model names an agent accepts. |
| `subagent_roster` | Lists the roster entries, when the roster is on. |

## Commands

| Command | What it does |
| --- | --- |
| `/agentshell-jobs` | Lists active jobs with their status, full Job ID and last activity. |
| `/agentshell-inspect <job-id>` | Shows a job's recent activity. |
| `/agentshell-cancel <job-id>` | Cancels a job. |
| `/agentshell-silent` | Hides or shows successful subagent responses. |
| `/agentshell-roster` | Turns the roster on or off. |

## subagent parameters

| Parameter | Required | Description |
| --- | :---: | --- |
| `agent_type` | Conditional | Agent to run, such as `codex`. Not needed with `roster_entry`. |
| `roster_entry` | No | Name of a roster entry. Applies that entry's launch settings. |
| `task_name` | Yes | Display name, 1 to 40 characters. |
| `prompt` | Yes | The task for the subagent. |
| `cwd` | No | Working directory. The default is Pi's current directory. |
| `model` | No | Model name. See [models](#models). |
| `effort` | No | Reasoning effort. The values depend on the agent. |
| `resources` | No | Local resources. See [session rosters](session-rosters.md). |
| `roster_file` | No | Roster for a Pi child. Without it, the child uses its usual roster. |
| `resume_session_id` | No | Session ID from an earlier result. Omit or use `null` to start new. |
| `auto_approve` | No | Approve the agent's tool use automatically. The default is `false`. |
| `allowed_tools` | No | Tool allow list. Support and meaning depend on the agent. |
| `disallowed_tools` | No | Tool deny list. Support depends on the agent. |
| `interactive` | No | Run the agent in a tmux pane. The default is `false`. |
| `stay_open` | No | Keep the pane open after the result. The default is `false`. |
| `inactivity_timeout` | No | Seconds without activity before the run counts as finished (60). |
| `inactivity_enabled` | No | Allow a run to finish because of inactivity. |

`agent_type` is also optional when you resume a session the extension already knows. If an agent
cannot apply a control, AgentShell adds a warning to the completion message.

## Jobs

In TUI and RPC sessions, `subagent` returns a Job ID at once and the task runs in the background.
You and the parent agent can continue the conversation. When the job finishes, Pi gets its result
as a follow-up message. If the parent is idle, the message starts a turn. If the parent is busy, Pi
queues the message until the current work is done. The parent must not poll the job or run sleep
commands while it waits.

In JSON and print sessions, `subagent` waits for the task and returns its result or error,
including the session ID when there is one. There is no Job ID and no follow-up message.
Cancelling the tool call cancels its worker. This lets a headless Pi child finish its own
delegated tasks before its session exits.

### Watching a job

While jobs run, Pi shows a widget above the editor. Each row shows the task name, agent, model,
effort and a short Job ID. When AgentShell reports activity, a second line shows the last
activity: a short description of a known tool, or a shortened shell command. This is the latest
event that the agent reported. It does not prove that the action is still running.

The widget shows the three oldest jobs and counts the others as `+N more running`. A job that you
cancel stays in the widget until its worker stops. A finished job shows `delivering…` until Pi
starts to show its result. The widget closes when no jobs or results are left.

`subagent_status` lets the parent agent look at a job without polling it. It returns the recent
tool use, assistant text, warnings and errors. After the result is queued, the status is
`delivering` and the final text is not repeated. The parent can cancel a job with
`subagent_cancel`, so you do not have to type a command.

### Job IDs and session IDs

A Job ID identifies a background job in the current Pi session. It is not a session ID, and you
cannot resume with it. The session ID comes with a successful result.

The extension keeps only active jobs. After a job's result is delivered, the extension removes the
job, because the result is in Pi's conversation history. Live activity is held in memory only, and
the extension writes no transcript files. When the Pi session shuts down, it cancels the jobs that
are still running. Stopping a parent turn does not stop background jobs; use `/agentshell-cancel`.

## Tmux panes

Start Pi inside tmux, then ask for a pane:

> Ask Codex to review this project in a tmux pane, and keep the pane open when it finishes.

Pi should pass `interactive: true` and `stay_open: true`. The agent's own interface opens in a
pane to the right. Switch to it with your usual tmux keys to watch the agent, answer its
permission prompts, or type to it. Outside tmux, a pane request is an error.

Usually the pane closes when the result is delivered. With `stay_open`, Pi gets the first result
and the pane stays open, so you can keep talking to the agent or read its output after it exits.
Later turns in the pane do not send more results to Pi. Pi closes retained panes when its session
shuts down.

### When a pane run finishes

If the agent sends a reliable completion event, the extension uses it. If not, the extension waits
until the agent has been inactive for 60 seconds. Activity that the extension can see, including
text that you type, starts the wait again. Known permission and login prompts stop the pane from
closing.

Inactivity is a guess. A quiet agent can still be working, and the extension does not know every
prompt or busy indicator. Increase `inactivity_timeout` for tasks with long quiet periods. A result
that comes from inactivity carries a warning.

The extension returns the agent's structured answer when there is one. If not, it returns a capture
of the terminal, labelled as such. The capture can include interface text and can miss output that
scrolled away.

### Limits in a pane

The pane keeps the agent's own permission prompts. The extension rejects `auto_approve: true` and
`disallowed_tools`, and accepts `allowed_tools` only where the agent's adapter can apply it in a
pane. The AgentShell interactive API is experimental. Antigravity cannot run in a pane yet.

This extension pins AgentShell 0.6.0. Explicit session resources need AgentShell 0.5.0 or later,
with or without a pane.

### Codex in a pane

Codex's completion notification can carry a title that Codex makes in the background, not the
answer. The extension ignores those notifications. It returns the terminal text after the agent
has been inactive for `inactivity_timeout` seconds. With `inactivity_enabled: false`, these runs
wait until the process exits or you cancel them, and an exit alone does not count as an answer.
A new Codex run in a pane gives no session ID, so you cannot resume it. Watching, typing and
`stay_open` work as usual. Codex without a pane is not affected.

[Issue #6][codex-capture-issue] tracks this workaround, which is linked to
[Codex issue #43384][codex-notify-issue]. Structured Codex results will come back after a released
Codex fix has been tested against both the background title notifications and normal answers.

[codex-capture-issue]: https://github.com/ScottRBK/pi-agentshell-extension/issues/6
[codex-notify-issue]: https://github.com/openai/codex/issues/43384

## Models

`subagent_list_models` returns the model names that an agent's CLI accepts for your account and
workspace:

```text
subagent_list_models({
  agent_type: "codex",
  cwd: "/path/to/project"
})
```

`cwd` is optional and defaults to Pi's current directory. The result is a JSON array, which can be
empty. Pass a name unchanged as the `model` parameter of `subagent`. A model in the list can still
fail because of credentials, quota or provider problems. If your AgentShell runtime is too old for
model discovery, the other tools still work and Pi tells you how to update the runtime.

## Resuming a subagent

A successful result ends with the subagent's session ID:

```text
Reviewed the project and found two bugs.

Session ID: 0199f0c1-9a2b-7c3d-8e4f-5a6b7c8d9e0f
```

To continue that conversation, ask for it:

> Ask Codex to fix the bugs it found, resuming session 0199f0c1-9a2b-7c3d-8e4f-5a6b7c8d9e0f.

Pi passes the ID as `resume_session_id`. The ID must come from an earlier successful result. Do not
pass `new`, a Job ID or a new UUID. For a new task, omit `resume_session_id`, or pass `null` if the
tool interface needs every property.

A pane run does not always give a session ID. The agent may not report one before the run finishes
because of inactivity, and Codex in a pane gives none. Without a session ID, Pi cannot resume that
run.

### What a resume keeps

The agent's CLI owns the conversation. After a successful result, the extension also saves the
launch settings in the current branch of the Pi session. At startup and `/reload` it reads only
the current branch. Moving around the session tree adds the records from branches you visit, and
the extension keeps the ones it already has.

A session started from a roster entry keeps that entry's agent, model, effort, cwd, resources and
child roster. To resume it, Pi needs only `task_name`, `prompt` and `resume_session_id`. Leaving out
`roster_entry`, or moving to another branch, does not turn it into an ad-hoc session while that
Pi process runs.

An ad-hoc session can change its model and effort when you resume it. If it was started with
`resources`, its resources and cwd stay the same. Approval and tool settings apply only to the
call that sets them: `auto_approve` is `false` unless you pass it, and tool lists are not reused.
Pane settings come from the saved launch unless you pass them. The agent's own support checks
and the safety checks for retained panes still apply.

Do not resume a session that is still running. The extension does not stop two resumes of the same
ID at the same time. The saved records keep settings consistent. They do not recover live jobs or
a crashed session. See [resumption](session-rosters.md#resumption) for the exact limits.

## Silent mode

`/agentshell-silent` hides successful subagent responses in Pi. Run it again to show them. A silent
call shows `✓ Completed`. Warnings and errors stay visible.

The parent agent still gets the full responses and status details, and it can still quote them.
Silent mode also hides the text of ordinary `subagent_status` results, even when expanded. Status
diagnostics use the same window as the parent's activity text: the 20 most recent entries, each
with a length limit. Tool-call headings, the activity widget and `/agentshell-inspect` do not
change. In normal mode, a status result shows a 10-line preview; expand it to see the rest.

A job uses the mode that was set when it started, and a status call uses the mode that was set when
it ran. The choice is saved in the Pi session, so it stays after `/reload` and resume. To start new
sessions in silent mode, see [configuration](configuration.md#silent-mode).

## Rosters

A roster is a list of named agents that Pi can start as children, each with its own agent, model
and effort. Set it up as shown in [configuration](configuration.md#rosters).

`/agentshell-roster` turns the roster on or off. When it is on, `subagent_roster` lists the
entries, and Pi starts one by name:

```text
subagent({
  roster_entry: "reviewer",
  task_name: "Review changes",
  prompt: "Review the current diff for defects."
})
```

Calls with `agent_type` still work. The extension rejects an unknown entry, or settings that
conflict with the entry, before it starts a job or a worker.

## Antigravity

`agent_type: "antigravity"` runs Google's Antigravity CLI, `agy`. Sign in once by running `agy`
in a terminal. Subagent runs use that sign-in.

`subagent_list_models` returns model names without an effort suffix, such as `gemini-4-neon`. Pass
the effort separately. A model with no effort levels, such as an Orchestrator model, ignores the
effort and gives a warning, so you can also use it in a roster entry.

Without `auto_approve: true`, `agy` denies every tool that needs approval, such as shell commands.
This is true even when your own `agy` settings say `always-proceed`. A denial can end the turn
with no answer; the result is then an error that names the denied action.

To approve only some tools, pass `agy` permission rules in `allowed_tools`, for example
`["command(git status)", "command(npm test)"]`. These rules approve actions in advance. They do not
stop the agent from using tools that need no approval, such as reading and writing files in the
workspace.

`disallowed_tools` accepts `bash`, `edit`, `read` and `web_fetch`, or raw `agy` rules such as
`mcp(github/*)`. `web_search` cannot be blocked, and the completion message has a warning.

Antigravity cannot run in a tmux pane yet.
