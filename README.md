# Pi AgentShell Extension

A [Pi](https://github.com/earendil-works/pi) extension that lets Pi give tasks to other coding
agents, such as Codex, Claude Code or another Pi, and get their answers back. It runs each agent's
own CLI through [AgentShell](https://github.com/ScottRBK/agent-shell).

![AgentShell demo](docs/assets/demo.gif)

## Architecture

![Architecture diagram](docs/assets/architecture.png)

Pi calls the extension's `subagent` tool. A TypeScript runner starts a Python worker, and the
worker runs the agent's CLI through AgentShell. In TUI and RPC sessions the task runs in the
background, and its result comes back as a message in the conversation. JSON and print sessions
wait for the task and return the result from the tool call.

## Supported agents

| Agent | `agent_type` | CLI | Tmux pane |
| --- | --- | --- | :---: |
| Claude Code | `claude_code` | `claude` | ✓ |
| OpenCode | `opencode` | `opencode` | ✓ |
| Copilot CLI | `copilot_cli` | `copilot` | ✓ |
| Codex | `codex` | `codex` | ✓ |
| Pi | `pi` | `pi` | ✓ |
| Cursor | `cursor` | `cursor-agent` | ✓ |
| Grok | `grok` | `grok` | ✓ |
| Antigravity | `antigravity` | `agy` | — |

Install each CLI that you want to use, put it on your `PATH`, and sign in to it. Tool controls
differ between agents. See the notes on [Codex in a tmux pane](docs/usage.md#codex-in-a-pane) and
[Antigravity](docs/usage.md#antigravity).

## Requirements

- Linux, macOS or WSL2
- Pi
- [uv](https://docs.astral.sh/uv/getting-started/), which can also supply Python 3.12 or newer
- tmux, only if you want to run agents in tmux panes

## Installation

```bash
pi install npm:@scottrbk/pi-agentshell-extension
```

To install the latest source from GitHub:

```bash
pi install git:github.com/ScottRBK/pi-agentshell-extension
```

The first time Pi starts with the extension, it checks for `uv`. It then asks before it runs
`uv sync --locked --no-build` to install AgentShell, and registers its tools when that is done.
To use your own Python environment instead, for example on Nix, see
[runtime location](docs/configuration.md#runtime-location).

To remove the extension:

```bash
pi remove npm:@scottrbk/pi-agentshell-extension
```

## Example

Ask Pi in plain language:

> Ask Codex to review this project and identify any bugs.

Pi calls the `subagent` tool:

```text
subagent({
  agent_type: "codex",
  task_name: "Review project",
  prompt: "Review this project and identify any bugs."
})
```

You can keep working while Codex runs. A widget above the editor shows the job and its last
activity. When Codex finishes, its answer arrives in the conversation with a session ID:

```text
Reviewed the project and found two bugs.

Session ID: 0199f0c1-9a2b-7c3d-8e4f-5a6b7c8d9e0f
```

To continue the same Codex conversation, give Pi that ID:

> Ask Codex to fix the bugs it found, resuming session 0199f0c1-9a2b-7c3d-8e4f-5a6b7c8d9e0f.

To watch the agent work and type to it, start Pi inside tmux and ask for a pane:

> Ask Codex to review this project in a tmux pane, and keep the pane open when it finishes.

## Documentation

- [Usage](docs/usage.md): tools, commands, background jobs, tmux panes, models, resuming, silent
  mode and agent notes.
- [Configuration](docs/configuration.md): the settings file, rosters, output limits, nested
  delegation and environment variables.
- [Session rosters](docs/session-rosters.md): the full rules for rosters, agent files and
  resources.

## Safety

- Subagents run with your user's permissions.
- Approval bypass is off by default. A call must pass `auto_approve: true` to turn it on.
- Agents that Pi starts cannot use this extension, unless you allow it with
  [`max_sub_agent_depth`](docs/configuration.md#nested-delegation).
- When a Pi session shuts down, it cancels its active jobs. Stopping a parent turn does not stop
  background jobs; use `/agentshell-cancel`.

## Development

Install Pi, uv and tmux, then run:

```bash
uv sync --project python --locked --no-build
env -u PI_AGENT_SHELL_CHILD -u PI_AGENT_SHELL_DEPTH -u PI_AGENT_SHELL_MAX_DEPTH \
  -u PI_AGENTSHELL_ROSTER_FILE npm test
npm run test:python
```

`npm test` and CI skip the `install:` tests, including the real `pi install` test. The normal
suite packs the extension, loads the unpacked archive through Pi's local package loader, and
checks the registered tools without installing anything or calling a model. It reuses the
installed locked Python environment, so it does not test the dependency download.

The interactive tests use their own tmux sockets and fake agent CLIs. They type into real panes
and check result delivery and cleanup without model requests. Never run test cleanup against your
normal tmux server.

## License

[MIT](LICENSE)
