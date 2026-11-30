# Configuration

The extension works without configuration. This page lists the settings you can change.

## Settings file

Put your settings in `~/.pi/agent/extensions/agentshell.json`. If you use a custom Pi agent
directory, put the file at `extensions/agentshell.json` in that directory. Run `/reload` after you
change the file.

All keys are optional, so you only need the ones you want to change. Keys use snake_case,
including nested keys. This file sets every key to its built-in value:

```json
{
  "interactive": {
    "enabled": false,
    "stay_open": false,
    "inactivity_timeout": 60,
    "inactivity_enabled": true
  },
  "silent": false,
  "max_sub_agent_depth": 0,
  "max_output_bytes": 65536,
  "max_protocol_bytes": 2097152,
  "max_message_bytes": 262144,
  "max_stderr_bytes": 262144,
  "roster": {
    "enabled": false,
    "roles": []
  }
}
```

## Tmux pane defaults

The `interactive` keys are the defaults for the `subagent` parameters with the same names. A value
in the tool call overrides the file, and the file overrides the built-in value. The section can be
partial.

| Key | Default | Effect |
| --- | --- | --- |
| `enabled` | `false` | Run each subagent in a tmux pane. |
| `stay_open` | `false` | Keep the pane open after the result is delivered. |
| `inactivity_timeout` | `60` | Seconds without activity before the run counts as finished. |
| `inactivity_enabled` | `true` | Allow a run to finish because of inactivity. |

With `inactivity_enabled: false`, an agent that sends no reliable completion event stays active
until it exits or you cancel it. Antigravity cannot run in a pane, so with `enabled: true` an
Antigravity call must pass `interactive: false`. See [tmux panes](usage.md#tmux-panes).

## Silent mode

`"silent": true` starts new sessions in [silent mode](usage.md#silent-mode). A choice made with
`/agentshell-silent` is saved in the session and overrides this value, so an existing session can
need `/agentshell-silent` once.

## Output limits

The extension stops a subagent when it goes over one of these limits:

| Key | Default | What it limits |
| --- | ---: | --- |
| `max_output_bytes` | 64 KiB | Text returned to Pi, and each job's live activity tail. |
| `max_protocol_bytes` | 2 MiB | All data sent by the AgentShell worker. |
| `max_message_bytes` | 256 KiB | One message sent by the AgentShell worker. |
| `max_stderr_bytes` | 256 KiB | Diagnostic output from the AgentShell worker. |

Values are positive whole numbers of bytes. `max_output_bytes` and `max_message_bytes` cannot be
larger than `max_protocol_bytes`.

When the text output goes over its limit, the failure message contains the start of the text, cut
on a UTF-8 character boundary. A model list larger than `max_output_bytes` is not returned.

## Nested delegation

By default your root Pi session can use the extension, but the agents it starts cannot.
`max_sub_agent_depth` allows more levels:

| Value | Sessions that can use the extension |
| --- | --- |
| `0` (default) | The root only. Its children have the extension disabled. |
| `1` | The root and its children. Grandchildren have it disabled. |
| `2` | The root, children and grandchildren. The next generation has it disabled. |

The value must be a whole number from 0 to 9007199254740991, the largest safe JavaScript integer.
At the root, any other value is a configuration error, including `null`, booleans, strings and
fractions. No environment variable overrides this setting.

The root reads the limit when the extension loads, and its children inherit it. A child's own
settings file cannot change it. Each task started through this extension goes one level deeper,
for every agent type and also in tmux panes. To use a new value, run `/reload` in the root. Agents
that are already running keep the old limit.

At the limit, the extension disables itself before any other startup work. It also disables itself
in a child with missing or malformed depth data. The limit applies only to delegation through this
extension. It does not limit an agent's own tools, or CLIs that you start yourself, and those do
not count as a level.

## Rosters

A roster lists the agents that this Pi session can start as children. It does not configure the
session itself.

```json
{
  "roster": {
    "enabled": true,
    "roles": [
      {
        "name": "reviewer",
        "description": "Review code for defects",
        "agent_type": "codex",
        "model": "your-model-selector",
        "effort": "high"
      }
    ]
  }
}
```

Each entry needs the five fields above. Names must be unique, and they are case sensitive. The
optional fields are `cwd`, `resources` and `roster_file`. They set the child's working directory,
its resources, and the roster for its own children. Only Pi children can use `roster_file`; other
agents can still use the resources they support.

`/agentshell-roster` turns the roster on or off and saves `enabled` in this file. See
[rosters](usage.md#rosters) for how Pi uses the entries.

Run `/reload` after you change a roster or an agent file that it refers to. Until you do, the
extension refuses to start a changed child from the old copy. Sessions that were started before
the change keep their original settings and reject a resume that conflicts with them.

### A roster for one Pi process

`PI_AGENTSHELL_ROSTER_FILE` selects a different roster for one Pi process. It does not change the
Pi home directory, the sign-in, or your other settings:

```bash
PI_AGENTSHELL_ROSTER_FILE=/workspace/agents/lead/roster.json pi
```

The file can contain only the `roster` key, in the shape above. It can also be an `agent.json`
with exactly two keys, `agent` and `roster`. In that form each agent file holds its own launch
settings, and the roster refers to other agent files:

```json
{
  "agent": {
    "name": "lead",
    "description": "Coordinate work",
    "agent_type": "pi",
    "model": "provider/model-selector",
    "effort": "high"
  },
  "roster": {
    "enabled": true,
    "roles": [{ "agent_file": "../reviewer/agent.json" }]
  }
}
```

To use it, set `PI_AGENTSHELL_ROSTER_FILE=/workspace/agents/lead/agent.json`. These rules apply:

- The `name` in the referenced file is the child's `roster_entry`. The child's model and resources
  are not copied into the parent.
- `agent_file` paths resolve from the file that contains them. A child's `cwd` and `resources`
  resolve from the child's own file. A child without `cwd` uses the caller's working directory.
- Pi children get their own agent file as their roster. Agent files for other agents must have a
  disabled, empty roster.

The environment variable and the tool's `roster_file` parameter select only a roster. They do not
apply an agent file's own model, effort, cwd or resources to a Pi session that is already running,
or to an ad-hoc launch. A launcher that starts the root agent must set those itself.

A selected file also has these limits:

- It cannot change output limits, tmux pane defaults, silent mode or depth.
- A missing or invalid file is an error. The extension does not fall back to your own roster.
- The extension checks all paths and entries, even when the roster is disabled.
- `/agentshell-roster` changes only the roster in this process's memory and writes no file.
  `/reload` restores the `enabled` value from the file.

### Skills for Codex, Claude Code and Antigravity

When a Codex, Claude Code or Antigravity child comes from an agent file, the extension does not
send its selected skills to the agent's CLI. It adds a block to the end of the prompt with the
absolute path of each skill file and tells the agent to read them before it starts. The extension
does not read or copy the skill files, and it cannot make the model read them. A directory selects
the `SKILL.md` files below it, again on every launch and resume.

[Session rosters](session-rosters.md) gives the full rules for resources, paths, skill discovery,
resumes and external launchers.

## Environment variables

| Variable | Default | Effect |
| --- | --- | --- |
| `PI_AGENT_SHELL_PYTHON` | unset | A Python interpreter that can import `agent_shell`. |
| `PI_AGENT_SHELL_RUNTIME_DIR` | `<extension>/python/.venv` | Where `uv sync` builds the runtime. |
| `PI_AGENTSHELL_ROSTER_FILE` | unset | [Roster for one Pi process](#a-roster-for-one-pi-process). |

### Runtime location

By default the extension installs AgentShell into `.venv` beside its own code. A normal install
needs neither of the first two variables. Use them when the extension directory is read-only, for
example in the Nix store.

With `PI_AGENT_SHELL_PYTHON`, the extension skips setup and writes nothing beside its own files.
If that interpreter cannot import `agent_shell`, the extension tells you and does not offer to
install anything.

`PI_AGENT_SHELL_RUNTIME_DIR` moves the virtual environment. A relative path resolves from
`<extension>/python`. The extension gives the path to the uv setup process as
`UV_PROJECT_ENVIRONMENT`. It does not set that variable in Pi's own process.

### Nix

The `agent-shell` flake builds a Python environment that can import `agent_shell` without
`PYTHONPATH`:

```nix
{
  home.sessionVariables = {
    PI_AGENT_SHELL_PYTHON = "${agent-shell.packages.${system}.env}/bin/python";
  };
}
```

With that set, the extension needs neither `uv` nor network access at startup.
