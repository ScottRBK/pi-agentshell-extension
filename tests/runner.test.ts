import assert from "node:assert/strict";
import {
    chmodSync,
    copyFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

delete process.env.PI_AGENT_SHELL_PYTHON;
delete process.env.PI_AGENT_SHELL_RUNTIME_DIR;
delete process.env.UV_PROJECT_ENVIRONMENT;

const {
    getAgentShellModels,
    getSupportedAgentTypes,
    closeAgentShellWorkers,
    isAgentShellRuntimeInstalled,
    runAgentShell,
    supportsAgentShellModelDiscovery,
} = await import("../runner.ts");

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PYTHON_DIR = join(ROOT, "python");
const FAKE_BIN = join(PYTHON_DIR, "tests", "fixtures", "bin");
const GENEROUS_LIMITS = {
    max_output_bytes: 1024 * 1024,
    max_protocol_bytes: 2 * 1024 * 1024,
    max_message_bytes: 1024 * 1024,
    max_stderr_bytes: 1024 * 1024,
};

async function waitForFile(path: string): Promise<void> {
    const deadline = Date.now() + 5_000;

    while (!existsSync(path)) {
        if (Date.now() >= deadline) {
            throw new Error(`timed out waiting for ${path}`);
        }

        await delay(10);
    }
}

test("opens an interactive worker without closing stdin and retains it until cleanup", {
    timeout: 10_000,
}, async () => {
    // Arrange
    const temporaryExtension = mkdtempSync(
        join(tmpdir(), "pi-agentshell-interactive-runner-"),
    );
    const temporaryBin = join(
        temporaryExtension,
        "python",
        ".venv",
        "bin",
    );
    const startedFile = join(temporaryExtension, "started");
    const requestFile = join(temporaryExtension, "request");
    const closedFile = join(temporaryExtension, "closed");
    const previousTmux = process.env.TMUX;
    const previousTmuxPane = process.env.TMUX_PANE;
    const previousStarted = process.env.FAKE_INTERACTIVE_STARTED_FILE;
    const previousRequest = process.env.FAKE_INTERACTIVE_REQUEST_FILE;
    const previousClosed = process.env.FAKE_INTERACTIVE_CLOSED_FILE;
    let temporaryRunner: typeof import("../runner.ts") | undefined;

    mkdirSync(temporaryBin, { recursive: true });
    copyFileSync(
        join(ROOT, "runner.ts"),
        join(temporaryExtension, "runner.ts"),
    );
    copyFileSync(
        join(ROOT, "limits.ts"),
        join(temporaryExtension, "limits.ts"),
    );
    const fakePython = join(temporaryBin, "python");
    writeFileSync(
        fakePython,
        "#!/bin/sh\n" +
            "IFS= read -r request || exit 1\n" +
            ": > \"$FAKE_INTERACTIVE_STARTED_FILE\"\n" +
            "printf '%s\\n' \"$request\" > \"$FAKE_INTERACTIVE_REQUEST_FILE\"\n" +
            "printf '%s\\n' '{\"kind\":\"event\",\"event\":{\"type\":\"text\"," +
                "\"content\":\"interactive response\"}}'\n" +
            "printf '%s\\n' '{\"kind\":\"event\",\"event\":{\"type\":\"result\"," +
                "\"content\":\"ok\"}}'\n" +
            "printf '%s\\n' '{\"kind\":\"complete\"}'\n" +
            "while IFS= read -r _line; do :; done\n" +
            ": > \"$FAKE_INTERACTIVE_CLOSED_FILE\"\n",
        "utf8",
    );
    chmodSync(fakePython, 0o755);
    process.env.TMUX = "tmux-test";
    process.env.TMUX_PANE = "%1";
    process.env.FAKE_INTERACTIVE_STARTED_FILE = startedFile;
    process.env.FAKE_INTERACTIVE_REQUEST_FILE = requestFile;
    process.env.FAKE_INTERACTIVE_CLOSED_FILE = closedFile;

    try {
        temporaryRunner = await import(
            pathToFileURL(join(temporaryExtension, "runner.ts")).href,
        );

        // Act
        const execution = temporaryRunner.runAgentShell({
            agent_type: "codex",
            cwd: PYTHON_DIR,
            prompt: "Use the native pane",
            interactive: true,
            stay_open: true,
            inactivity_timeout: 12.5,
            inactivity_enabled: false,
        });
        await waitForFile(startedFile);
        const result = await execution;

        // Assert
        assert.equal(result.output, "interactive response");
        assert.equal(result.details.status, "ok");
        assert.deepEqual(JSON.parse(readFileSync(requestFile, "utf8")), {
            agent_type: "codex",
            cwd: PYTHON_DIR,
            prompt: "Use the native pane",
            interactive: true,
            stay_open: true,
            inactivity_timeout: 12.5,
            inactivity_enabled: false,
        });
        assert.equal(existsSync(closedFile), false);

        await temporaryRunner.closeAgentShellWorkers();
        await waitForFile(closedFile);
    } finally {
        await temporaryRunner?.closeAgentShellWorkers();
        await closeAgentShellWorkers();
        if (previousTmux === undefined) {
            delete process.env.TMUX;
        } else {
            process.env.TMUX = previousTmux;
        }
        if (previousTmuxPane === undefined) {
            delete process.env.TMUX_PANE;
        } else {
            process.env.TMUX_PANE = previousTmuxPane;
        }
        if (previousStarted === undefined) {
            delete process.env.FAKE_INTERACTIVE_STARTED_FILE;
        } else {
            process.env.FAKE_INTERACTIVE_STARTED_FILE = previousStarted;
        }
        if (previousRequest === undefined) {
            delete process.env.FAKE_INTERACTIVE_REQUEST_FILE;
        } else {
            process.env.FAKE_INTERACTIVE_REQUEST_FILE = previousRequest;
        }
        if (previousClosed === undefined) {
            delete process.env.FAKE_INTERACTIVE_CLOSED_FILE;
        } else {
            process.env.FAKE_INTERACTIVE_CLOSED_FILE = previousClosed;
        }
        rmSync(temporaryExtension, { recursive: true, force: true });
    }
});

test("rejects interactive launches without both tmux environment variables", async () => {
    const previousTmux = process.env.TMUX;
    const previousTmuxPane = process.env.TMUX_PANE;
    process.env.TMUX = "";
    process.env.TMUX_PANE = "";

    try {
        await assert.rejects(
            runAgentShell({
                agent_type: "codex",
                cwd: PYTHON_DIR,
                prompt: "Requires a pane",
                interactive: true,
            }),
            {
                message:
                    "Interactive AgentShell runs require a valid tmux environment: " +
                    "both TMUX and TMUX_PANE must be non-empty.",
            },
        );
    } finally {
        if (previousTmux === undefined) {
            delete process.env.TMUX;
        } else {
            process.env.TMUX = previousTmux;
        }
        if (previousTmuxPane === undefined) {
            delete process.env.TMUX_PANE;
        } else {
            process.env.TMUX_PANE = previousTmuxPane;
        }
    }
});

test("keeps the AgentShell runtime available without model discovery", async () => {
    const temporaryExtension = mkdtempSync(
        join(tmpdir(), "pi-agentshell-model-runtime-"),
    );
    const temporaryBin = join(
        temporaryExtension,
        "python",
        ".venv",
        "bin",
    );

    try {
        mkdirSync(temporaryBin, { recursive: true });
        copyFileSync(
            join(ROOT, "runner.ts"),
            join(temporaryExtension, "runner.ts"),
        );
        copyFileSync(
            join(ROOT, "limits.ts"),
            join(temporaryExtension, "limits.ts"),
        );
        const temporaryPython = join(temporaryBin, "python");
        // Imports agent_shell, but predates model discovery: the runtime is
        // available and the capability is not.
        writeFileSync(
            temporaryPython,
            "#!/bin/sh\ncase \"$*\" in\n  *list_models*) exit 1 ;;\n  *) exit 0 ;;\nesac\n",
            "utf8",
        );
        chmodSync(temporaryPython, 0o755);

        const temporaryRunner = await import(
            pathToFileURL(join(temporaryExtension, "runner.ts")).href,
        );

        assert.equal(temporaryRunner.isAgentShellRuntimeInstalled(), true);
        assert.equal(temporaryRunner.supportsAgentShellModelDiscovery(), false);
    } finally {
        rmSync(temporaryExtension, { recursive: true, force: true });
    }
});

test("gets supported agent types from AgentShell", async () => {
    const agentTypes = await getSupportedAgentTypes();
    assert.ok(agentTypes.length > 0);
    assert.ok(agentTypes.includes("codex"));
    assert.ok(agentTypes.includes("grok"));
    assert.ok(agentTypes.includes("antigravity"));
    assert.ok(agentTypes.every((agentType) => agentType.trim().length > 0));
    assert.equal(new Set(agentTypes).size, agentTypes.length);
});

test("gets advertised models from AgentShell", async () => {
    const previousPath = process.env.PATH;
    process.env.PATH = FAKE_BIN;

    try {
        const models = await getAgentShellModels("codex", PYTHON_DIR);

        assert.deepEqual(models, ["gpt-5", "gpt-5-codex"]);
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }
    }
});

test("preserves an empty AgentShell model catalog", async () => {
    const previousPath = process.env.PATH;
    const previousNoModels = process.env.FAKE_CODEX_NO_MODELS;
    process.env.PATH = FAKE_BIN;
    process.env.FAKE_CODEX_NO_MODELS = "1";

    try {
        const models = await getAgentShellModels("codex", PYTHON_DIR);

        assert.deepEqual(models, []);
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }

        if (previousNoModels === undefined) {
            delete process.env.FAKE_CODEX_NO_MODELS;
        } else {
            process.env.FAKE_CODEX_NO_MODELS = previousNoModels;
        }
    }
});

test("limits model-list output returned to Pi", async () => {
    const previousPath = process.env.PATH;
    process.env.PATH = FAKE_BIN;

    try {
        await assert.rejects(
            getAgentShellModels(
                "codex",
                PYTHON_DIR,
                undefined,
                { ...GENEROUS_LIMITS, max_output_bytes: 5 },
            ),
            {
                message: [
                    "AgentShell model list output exceeded the 5 byte limit. " +
                        "The model list was not returned.",
                    "Increase max_output_bytes in your AgentShell extension " +
                        "configuration to override it.",
                ].join("\n"),
            },
        );
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }
    }
});

test("rejects a null model-list protocol message", async () => {
    const temporaryExtension = mkdtempSync(
        join(tmpdir(), "pi-agentshell-null-models-"),
    );
    const temporaryBin = join(
        temporaryExtension,
        "python",
        ".venv",
        "bin",
    );

    try {
        mkdirSync(temporaryBin, { recursive: true });
        copyFileSync(
            join(ROOT, "runner.ts"),
            join(temporaryExtension, "runner.ts"),
        );
        copyFileSync(
            join(ROOT, "limits.ts"),
            join(temporaryExtension, "limits.ts"),
        );
        const temporaryPython = join(temporaryBin, "python");
        writeFileSync(temporaryPython, "#!/bin/sh\nprintf 'null\\n'\n", "utf8");
        chmodSync(temporaryPython, 0o755);

        const temporaryRunner = await import(
            pathToFileURL(join(temporaryExtension, "runner.ts")).href,
        );

        await assert.rejects(
            temporaryRunner.getAgentShellModels("codex", PYTHON_DIR),
            { message: "AgentShell worker returned invalid models" },
        );
    } finally {
        rmSync(temporaryExtension, { recursive: true, force: true });
    }
});

test("aborts model discovery", { timeout: 10_000 }, async () => {
    const temporaryDirectory = mkdtempSync(
        join(tmpdir(), "pi-agentshell-model-cancel-"),
    );
    const startedFile = join(temporaryDirectory, "started");
    const previousPath = process.env.PATH;
    const previousStartedFile = process.env.FAKE_CODEX_STARTED_FILE;
    const previousDelay = process.env.FAKE_CODEX_DELAY_SECONDS;
    process.env.PATH = FAKE_BIN;
    process.env.FAKE_CODEX_STARTED_FILE = startedFile;
    process.env.FAKE_CODEX_DELAY_SECONDS = "2";

    try {
        const controller = new AbortController();
        const discovery = getAgentShellModels(
            "codex",
            PYTHON_DIR,
            controller.signal,
        );

        await waitForFile(startedFile);
        controller.abort();

        await assert.rejects(discovery, { message: "aborted" });
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }

        if (previousStartedFile === undefined) {
            delete process.env.FAKE_CODEX_STARTED_FILE;
        } else {
            process.env.FAKE_CODEX_STARTED_FILE = previousStartedFile;
        }

        if (previousDelay === undefined) {
            delete process.env.FAKE_CODEX_DELAY_SECONDS;
        } else {
            process.env.FAKE_CODEX_DELAY_SECONDS = previousDelay;
        }

        rmSync(temporaryDirectory, { recursive: true, force: true });
    }
});

test("runs the worker and returns its result", { timeout: 5_000 }, async () => {
    const previousPath = process.env.PATH;
    process.env.PATH = FAKE_BIN;

    try {
        const result = await runAgentShell({
            agent_type: "codex",
            cwd: PYTHON_DIR,
            prompt: "Return a test response",
        });

        assert.equal(result.output, "test response");
        assert.equal(result.details.status, "ok");
        assert.equal(result.details.sessionId, "test-session");
        assert.equal(result.details.outputTokens, 7);
        assert.deepEqual(result.details.warnings, []);
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }
    }
});

test("runs Grok through the AgentShell worker", { timeout: 5_000 }, async () => {
    const temporaryDirectory = mkdtempSync(
        join(tmpdir(), "pi-agentshell-grok-"),
    );
    const argumentsFile = join(temporaryDirectory, "arguments");
    const previousPath = process.env.PATH;
    const previousArgumentsFile = process.env.FAKE_GROK_ARGS_FILE;
    process.env.PATH = FAKE_BIN;
    process.env.FAKE_GROK_ARGS_FILE = argumentsFile;

    try {
        const result = await runAgentShell({
            agent_type: "grok",
            cwd: PYTHON_DIR,
            prompt: "Reply exactly GROK_OK",
            model: "grok-4.5",
            effort: "high",
            session_id: "existing-grok-session",
            auto_approve: true,
            allowed_tools: ["read_file"],
            disallowed_tools: ["web_search"],
        });
        const arguments_ = readFileSync(argumentsFile, "utf8")
            .split(/\r?\n/)
            .filter(Boolean);

        assert.equal(result.output, "GROK_OK");
        assert.equal(result.details.status, "ok");
        assert.equal(result.details.sessionId, "grok-session");
        assert.equal(result.details.outputTokens, 9);
        assert.ok(arguments_.includes("Reply exactly GROK_OK"));
        assert.ok(arguments_.includes("--always-approve"));
        assert.ok(arguments_.includes("grok-4.5"));
        assert.ok(arguments_.includes("high"));
        assert.ok(arguments_.includes("existing-grok-session"));
        assert.ok(arguments_.includes("read_file"));
        assert.ok(arguments_.includes("web_search"));
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }

        if (previousArgumentsFile === undefined) {
            delete process.env.FAKE_GROK_ARGS_FILE;
        } else {
            process.env.FAKE_GROK_ARGS_FILE = previousArgumentsFile;
        }

        rmSync(temporaryDirectory, { recursive: true, force: true });
    }
});

test("runs Antigravity through the AgentShell worker", { timeout: 10_000 }, async () => {
    const temporaryDirectory = mkdtempSync(
        join(tmpdir(), "pi-agentshell-antigravity-"),
    );
    const argumentsFile = join(temporaryDirectory, "arguments");
    const previousPath = process.env.PATH;
    const previousArgumentsFile = process.env.FAKE_AGY_ARGS_FILE;
    process.env.PATH = FAKE_BIN;
    process.env.FAKE_AGY_ARGS_FILE = argumentsFile;

    try {
        const result = await runAgentShell({
            agent_type: "antigravity",
            cwd: PYTHON_DIR,
            prompt: "Reply exactly AGY_OK",
            model: "gemini-4-neon",
            effort: "high",
            session_id: "existing-agy-session",
            auto_approve: true,
            allowed_tools: ["command(git status)"],
            disallowed_tools: ["bash", "web_search"],
        });
        const arguments_ = readFileSync(argumentsFile, "utf8")
            .split(/\r?\n/)
            .filter(Boolean);
        const flag = (name: string) => arguments_[arguments_.indexOf(name) + 1];

        assert.equal(result.output, "AGY_OK");
        assert.equal(result.details.status, "ok");
        assert.equal(result.details.sessionId, "agy-session");
        assert.equal(result.details.outputTokens, 9);
        // agy cannot block web search; the caller must hear that, not lose it.
        assert.equal(result.details.warnings.length, 1);
        assert.match(result.details.warnings[0], /cannot deny \['web_search'\]/);
        assert.equal(flag("-p"), "Reply exactly AGY_OK");
        assert.ok(arguments_.includes("--dangerously-skip-permissions"));
        assert.equal(flag("--model"), "gemini-4-neon");
        assert.equal(flag("--effort"), "high");
        assert.equal(flag("--conversation"), "existing-agy-session");
        assert.deepEqual(JSON.parse(flag("--settings")), {
            permissions: { allow: ["command(git status)"], deny: ["command(*)"] },
        });
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }

        if (previousArgumentsFile === undefined) {
            delete process.env.FAKE_AGY_ARGS_FILE;
        } else {
            process.env.FAKE_AGY_ARGS_FILE = previousArgumentsFile;
        }

        rmSync(temporaryDirectory, { recursive: true, force: true });
    }
});

test("reports an Antigravity run that agy auto-denied", { timeout: 10_000 }, async () => {
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "pi-agentshell-agy-deny-"));
    const argumentsFile = join(temporaryDirectory, "arguments");
    const previous = {
        PATH: process.env.PATH,
        FAKE_AGY_ARGS_FILE: process.env.FAKE_AGY_ARGS_FILE,
        FAKE_AGY_SOFT_DENY: process.env.FAKE_AGY_SOFT_DENY,
    };
    process.env.PATH = FAKE_BIN;
    process.env.FAKE_AGY_ARGS_FILE = argumentsFile;
    process.env.FAKE_AGY_SOFT_DENY = "1";

    try {
        await assert.rejects(
            runAgentShell({
                agent_type: "antigravity",
                cwd: PYTHON_DIR,
                prompt: "Run echo AGY",
            }),
            /auto-denied command \(Bash\)/,
        );
        const arguments_ = readFileSync(argumentsFile, "utf8").split(/\r?\n/);
        assert.ok(!arguments_.includes("--dangerously-skip-permissions"));
        // The review mode is pinned so a user's always-proceed setting cannot approve tools.
        const settings = JSON.parse(arguments_[arguments_.indexOf("--settings") + 1]);
        assert.equal(settings.toolPermission, "request-review");
    } finally {
        for (const [name, value] of Object.entries(previous)) {
            if (value === undefined) {
                delete process.env[name];
            } else {
                process.env[name] = value;
            }
        }
        rmSync(temporaryDirectory, { recursive: true, force: true });
    }
});

test("gets Antigravity models without their effort suffix", async () => {
    const previousPath = process.env.PATH;
    process.env.PATH = FAKE_BIN;

    try {
        // The fake catalog lists only gemini-4-neon-high; effort is chosen separately.
        const models = await getAgentShellModels("antigravity", PYTHON_DIR);

        assert.deepEqual(models, ["gemini-4-neon"]);
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }
    }
});

test("stops and reports truncated output at the output limit", {
    timeout: 5_000,
}, async () => {
    const previousPath = process.env.PATH;
    const previousResponse = process.env.FAKE_CODEX_RESPONSE;

    process.env.PATH = FAKE_BIN;
    process.env.FAKE_CODEX_RESPONSE = "ab🙂cd";

    try {
        await assert.rejects(
            runAgentShell(
                {
                    agent_type: "codex",
                    cwd: PYTHON_DIR,
                    prompt: "Return too much output",
                },
                undefined,
                undefined,
                {
                    ...GENEROUS_LIMITS,
                    max_output_bytes: 5,
                },
            ),
            {
                message: [
                    "AgentShell output exceeded the 5 byte limit. " +
                        "The agent was stopped.",
                    "Increase max_output_bytes in your AgentShell extension " +
                        "configuration to override it.",
                    "",
                    "Partial output (truncated):",
                    "ab",
                ].join("\n"),
            },
        );
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }

        if (previousResponse === undefined) {
            delete process.env.FAKE_CODEX_RESPONSE;
        } else {
            process.env.FAKE_CODEX_RESPONSE = previousResponse;
        }
    }
});

test("stops when worker protocol exceeds the total limit", {
    timeout: 5_000,
}, async () => {
    const previousPath = process.env.PATH;
    process.env.PATH = FAKE_BIN;

    try {
        await assert.rejects(
            runAgentShell(
                {
                    agent_type: "codex",
                    cwd: PYTHON_DIR,
                    prompt: "Exceed the protocol limit",
                },
                undefined,
                undefined,
                {
                    ...GENEROUS_LIMITS,
                    max_protocol_bytes: 200,
                    max_message_bytes: 150,
                },
            ),
            {
                message: [
                    "AgentShell protocol exceeded the 200 byte limit. " +
                        "The agent was stopped.",
                    "Increase max_protocol_bytes in your AgentShell extension " +
                        "configuration to override it.",
                ].join("\n"),
            },
        );
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }
    }
});

test("stops when one worker message exceeds its limit", {
    timeout: 5_000,
}, async () => {
    const previousPath = process.env.PATH;
    process.env.PATH = FAKE_BIN;

    try {
        await assert.rejects(
            runAgentShell(
                {
                    agent_type: "codex",
                    cwd: PYTHON_DIR,
                    prompt: "Exceed the message limit",
                },
                undefined,
                undefined,
                {
                    ...GENEROUS_LIMITS,
                    max_message_bytes: 100,
                },
            ),
            {
                message: [
                    "AgentShell protocol message exceeded the 100 byte limit. " +
                        "The agent was stopped.",
                    "Increase max_message_bytes in your AgentShell extension " +
                        "configuration to override it.",
                ].join("\n"),
            },
        );
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }
    }
});

test("stops when worker stderr exceeds its limit", {
    timeout: 5_000,
}, async () => {
    const temporaryExtension = mkdtempSync(
        join(tmpdir(), "pi-agentshell-stderr-"),
    );
    const temporaryBin = join(
        temporaryExtension,
        "python",
        ".venv",
        "bin",
    );

    try {
        mkdirSync(temporaryBin, { recursive: true });
        copyFileSync(
            join(ROOT, "runner.ts"),
            join(temporaryExtension, "runner.ts"),
        );
        copyFileSync(
            join(ROOT, "limits.ts"),
            join(temporaryExtension, "limits.ts"),
        );

        const temporaryPython = join(temporaryBin, "python");
        writeFileSync(
            temporaryPython,
            "#!/bin/sh\nprintf 'abcdef' >&2\n",
            "utf8",
        );
        chmodSync(temporaryPython, 0o755);

        const temporaryRunner = await import(
            pathToFileURL(join(temporaryExtension, "runner.ts")).href
        );

        await assert.rejects(
            temporaryRunner.runAgentShell(
                {
                    agent_type: "codex",
                    cwd: PYTHON_DIR,
                    prompt: "Exceed the stderr limit",
                },
                undefined,
                undefined,
                {
                    ...GENEROUS_LIMITS,
                    max_stderr_bytes: 5,
                },
            ),
            {
                message: [
                    "AgentShell stderr exceeded the 5 byte limit. " +
                        "The agent was stopped.",
                    "Increase max_stderr_bytes in your AgentShell extension " +
                        "configuration to override it.",
                ].join("\n"),
            },
        );
    } finally {
        rmSync(temporaryExtension, { recursive: true, force: true });
    }
});

test("reports agent failures with partial output", { timeout: 5_000 }, async () => {
    const previousPath = process.env.PATH;
    const previousError = process.env.FAKE_CODEX_ERROR;

    process.env.PATH = FAKE_BIN;
    process.env.FAKE_CODEX_ERROR = "1";

    try {
        await assert.rejects(
            runAgentShell({
                agent_type: "codex",
                cwd: PYTHON_DIR,
                prompt: "Fail after returning partial output",
            }),
            {
                message: [
                    "fake agent failed",
                    "",
                    "Partial output:",
                    "test response",
                ].join("\n"),
            },
        );
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }

        if (previousError === undefined) {
            delete process.env.FAKE_CODEX_ERROR;
        } else {
            process.env.FAKE_CODEX_ERROR = previousError;
        }
    }
});

test("reports all agent errors in their original order", {
    timeout: 5_000,
}, async () => {
    const previousPath = process.env.PATH;
    const previousMultipleErrors = process.env.FAKE_CODEX_MULTIPLE_ERRORS;

    process.env.PATH = FAKE_BIN;
    process.env.FAKE_CODEX_MULTIPLE_ERRORS = "1";

    try {
        await assert.rejects(
            runAgentShell({
                agent_type: "codex",
                cwd: PYTHON_DIR,
                prompt: "Use an unsupported model",
            }),
            {
                message: [
                    "fake agent failed",
                    "",
                    "Additional diagnostics:",
                    "Reading additional input from stdin...",
                    "",
                    "Partial output:",
                    "test response",
                ].join("\n"),
            },
        );
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }

        if (previousMultipleErrors === undefined) {
            delete process.env.FAKE_CODEX_MULTIPLE_ERRORS;
        } else {
            process.env.FAKE_CODEX_MULTIPLE_ERRORS = previousMultipleErrors;
        }
    }
});

test("reports worker fatal messages with partial output", {
    timeout: 5_000,
}, async () => {
    const previousPath = process.env.PATH;
    const previousNoResult = process.env.FAKE_CODEX_NO_RESULT;

    process.env.PATH = FAKE_BIN;
    process.env.FAKE_CODEX_NO_RESULT = "1";

    try {
        await assert.rejects(
            runAgentShell({
                agent_type: "codex",
                cwd: PYTHON_DIR,
                prompt: "End without a terminal result",
            }),
            {
                message: [
                    "agent stream ended without a terminal result",
                    "",
                    "Partial output:",
                    "test response",
                ].join("\n"),
            },
        );
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }

        if (previousNoResult === undefined) {
            delete process.env.FAKE_CODEX_NO_RESULT;
        } else {
            process.env.FAKE_CODEX_NO_RESULT = previousNoResult;
        }
    }
});

test("reports unsuccessful terminal results", { timeout: 5_000 }, async () => {
    const previousPath = process.env.PATH;
    process.env.PATH = FAKE_BIN;

    try {
        await assert.rejects(
            runAgentShell({
                agent_type: "claude_code",
                cwd: PYTHON_DIR,
                prompt: "Report an unsuccessful result",
            }),
            {
                message: "claude_code reported an unsuccessful result",
            },
        );
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }
    }
});

test("accepts a Pi run that recovers from a failed attempt", {
    timeout: 5_000,
}, async () => {
    const previousPath = process.env.PATH;
    const previousRecoveredError = process.env.FAKE_PI_RECOVERED_ERROR;

    process.env.PATH = FAKE_BIN;
    process.env.FAKE_PI_RECOVERED_ERROR = "1";

    try {
        const result = await runAgentShell({
            agent_type: "pi",
            cwd: PYTHON_DIR,
            prompt: "Recover from a transient transport error",
        });

        assert.equal(result.output, "recovered pi response");
        assert.deepEqual(result.details, {
            status: "ok",
            sessionId: "pi-recovered-session",
            outputTokens: 5,
            warnings: [],
        });
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }

        if (previousRecoveredError === undefined) {
            delete process.env.FAKE_PI_RECOVERED_ERROR;
        } else {
            process.env.FAKE_PI_RECOVERED_ERROR = previousRecoveredError;
        }
    }
});

test("rejects a real process error after an ok Pi result", {
    timeout: 5_000,
}, async () => {
    const previousPath = process.env.PATH;
    const previousProcessError =
        process.env.FAKE_PI_PROCESS_ERROR_AFTER_SUCCESS;

    process.env.PATH = FAKE_BIN;
    process.env.FAKE_PI_PROCESS_ERROR_AFTER_SUCCESS = "1";

    try {
        await assert.rejects(
            runAgentShell({
                agent_type: "pi",
                cwd: PYTHON_DIR,
                prompt: "Report a process error after an ok result",
            }),
            {
                message: [
                    "pi process failed",
                    "",
                    "Partial output:",
                    "apparently complete",
                ].join("\n"),
            },
        );
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }

        if (previousProcessError === undefined) {
            delete process.env.FAKE_PI_PROCESS_ERROR_AFTER_SUCCESS;
        } else {
            process.env.FAKE_PI_PROCESS_ERROR_AFTER_SUCCESS =
                previousProcessError;
        }
    }
});

test("reports terminal failure reasons with partial output", {
    timeout: 5_000,
}, async () => {
    const previousPath = process.env.PATH;
    process.env.PATH = FAKE_BIN;

    try {
        await assert.rejects(
            runAgentShell({
                agent_type: "pi",
                cwd: PYTHON_DIR,
                prompt: "Report a failed Pi result",
            }),
            {
                message: [
                    "model unavailable",
                    "",
                    "Partial output:",
                    "partial pi response",
                ].join("\n"),
            },
        );
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }
    }
});

test("streams output before the worker exits", { timeout: 5_000 }, async () => {
    const previousPath = process.env.PATH;
    const previousResultDelay = process.env.FAKE_CODEX_RESULT_DELAY_SECONDS;

    process.env.PATH = FAKE_BIN;
    process.env.FAKE_CODEX_RESULT_DELAY_SECONDS = "1";

    const updates: unknown[] = [];
    let resolveFirstUpdate: (() => void) | undefined;

    const firstUpdate = new Promise<void>((resolve) => {
        resolveFirstUpdate = resolve;
    });

    try {
        const execution = runAgentShell(
            {
                agent_type: "codex",
                cwd: PYTHON_DIR,
                prompt: "Return a streamed test response",
            },
            undefined,
            (update: unknown) => {
                updates.push(update);
                resolveFirstUpdate?.();
            },
        );

        const firstOutcome = await Promise.race([
            firstUpdate.then(() => "update"),
            execution.then(() => "result"),
        ]);

        assert.equal(firstOutcome, "update");
        assert.deepEqual(updates, [
            {
                output: "test response",
                activity: {
                    type: "text",
                    content: "test response",
                },
                details: {
                    status: "running",
                    sessionId: "test-session",
                    outputTokens: 0,
                    warnings: [],
                },
            },
        ]);

        const result = await execution;
        assert.equal(result.output, "test response");
        assert.equal(result.details.status, "ok");
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }

        if (previousResultDelay === undefined) {
            delete process.env.FAKE_CODEX_RESULT_DELAY_SECONDS;
        } else {
            process.env.FAKE_CODEX_RESULT_DELAY_SECONDS = previousResultDelay;
        }
    }
});

test("streams tool activity before assistant text", { timeout: 5_000 }, async () => {
    // Arrange
    const previousPath = process.env.PATH;
    const previousToolCommand = process.env.FAKE_CODEX_TOOL_COMMAND;
    const previousToolDelay = process.env.FAKE_CODEX_AFTER_TOOL_DELAY_SECONDS;
    process.env.PATH = FAKE_BIN;
    process.env.FAKE_CODEX_TOOL_COMMAND = "npm test";
    process.env.FAKE_CODEX_AFTER_TOOL_DELAY_SECONDS = "1";
    const updates: unknown[] = [];
    const firstUpdate = Promise.withResolvers<void>();

    try {
        // Act
        const execution = runAgentShell(
            {
                agent_type: "codex",
                cwd: PYTHON_DIR,
                prompt: "Run the tests before responding",
            },
            undefined,
            (update: unknown) => {
                updates.push(update);
                firstUpdate.resolve();
            },
        );
        const firstOutcome = await Promise.race([
            firstUpdate.promise.then(() => "update"),
            execution.then(() => "result"),
        ]);

        // Assert
        assert.equal(firstOutcome, "update");
        assert.deepEqual(updates, [
            {
                output: "",
                activity: {
                    type: "tool_use",
                    content: "npm test",
                },
                details: {
                    status: "running",
                    sessionId: "test-session",
                    outputTokens: 0,
                    warnings: [],
                },
            },
        ]);
        await execution;
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }

        if (previousToolCommand === undefined) {
            delete process.env.FAKE_CODEX_TOOL_COMMAND;
        } else {
            process.env.FAKE_CODEX_TOOL_COMMAND = previousToolCommand;
        }

        if (previousToolDelay === undefined) {
            delete process.env.FAKE_CODEX_AFTER_TOOL_DELAY_SECONDS;
        } else {
            process.env.FAKE_CODEX_AFTER_TOOL_DELAY_SECONDS = previousToolDelay;
        }
    }
});

test("streams warnings as live activity", { timeout: 5_000 }, async () => {
    // Arrange
    const previousPath = process.env.PATH;
    process.env.PATH = FAKE_BIN;
    const updates: unknown[] = [];
    const warning =
        "Codex CLI has no per-call allowed_tools mechanism; ignoring";

    try {
        // Act
        await runAgentShell(
            {
                agent_type: "codex",
                cwd: PYTHON_DIR,
                prompt: "Return a response with a warning",
                allowed_tools: ["Read"],
            },
            undefined,
            (update: unknown) => updates.push(update),
        );

        // Assert
        assert.deepEqual(updates[0], {
            output: "",
            activity: { type: "warning", content: warning },
            details: {
                status: "running",
                sessionId: undefined,
                outputTokens: 0,
                warnings: [warning],
            },
        });
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }
    }
});

test("streams agent errors as live activity", { timeout: 5_000 }, async () => {
    // Arrange
    const previousPath = process.env.PATH;
    const previousError = process.env.FAKE_CODEX_ERROR;
    process.env.PATH = FAKE_BIN;
    process.env.FAKE_CODEX_ERROR = "1";
    const updates: Array<{ activity?: { type?: string; content?: string } }> = [];

    try {
        // Act
        await assert.rejects(
            runAgentShell(
                {
                    agent_type: "codex",
                    cwd: PYTHON_DIR,
                    prompt: "Fail after partial output",
                },
                undefined,
                (update) => updates.push(update),
            ),
            /fake agent failed/,
        );

        // Assert
        assert.deepEqual(updates.map(({ activity }) => activity), [
            { type: "text", content: "test response" },
            { type: "error", content: "fake agent failed" },
        ]);
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }

        if (previousError === undefined) {
            delete process.env.FAKE_CODEX_ERROR;
        } else {
            process.env.FAKE_CODEX_ERROR = previousError;
        }
    }
});

test("aborts a running AgentShell worker", { timeout: 10_000 }, async () => {
    const temporaryDirectory = mkdtempSync(
        join(tmpdir(), "pi-agentshell-cancel-"),
    );
    const startedFile = join(temporaryDirectory, "started");
    const previousPath = process.env.PATH;
    const previousStartedFile = process.env.FAKE_CODEX_STARTED_FILE;
    const previousDelay = process.env.FAKE_CODEX_DELAY_SECONDS;

    process.env.PATH = FAKE_BIN;
    process.env.FAKE_CODEX_STARTED_FILE = startedFile;
    process.env.FAKE_CODEX_DELAY_SECONDS = "2";

    try {
        const controller = new AbortController();
        const execution = runAgentShell(
            {
                agent_type: "codex",
                cwd: PYTHON_DIR,
                prompt: "Wait for cancellation",
            },
            controller.signal,
        );

        await waitForFile(startedFile);
        controller.abort();

        await assert.rejects(execution, {
            message: "aborted",
        });
    } finally {
        if (previousPath === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = previousPath;
        }

        if (previousStartedFile === undefined) {
            delete process.env.FAKE_CODEX_STARTED_FILE;
        } else {
            process.env.FAKE_CODEX_STARTED_FILE = previousStartedFile;
        }

        if (previousDelay === undefined) {
            delete process.env.FAKE_CODEX_DELAY_SECONDS;
        } else {
            process.env.FAKE_CODEX_DELAY_SECONDS = previousDelay;
        }

        rmSync(temporaryDirectory, { recursive: true, force: true });
    }
});

test("bounds cancellation when a worker ignores interrupt signals", {
    timeout: 10_000,
}, async () => {
    const temporaryExtension = mkdtempSync(
        join(tmpdir(), "pi-agentshell-unresponsive-runner-"),
    );
    const temporaryBin = join(
        temporaryExtension,
        "python",
        ".venv",
        "bin",
    );
    const startedFile = join(temporaryExtension, "started");
    const previousStarted = process.env.FAKE_UNRESPONSIVE_STARTED_FILE;
    let temporaryRunner: typeof import("../runner.ts") | undefined;

    try {
        mkdirSync(temporaryBin, { recursive: true });
        copyFileSync(
            join(ROOT, "runner.ts"),
            join(temporaryExtension, "runner.ts"),
        );
        copyFileSync(
            join(ROOT, "limits.ts"),
            join(temporaryExtension, "limits.ts"),
        );
        const fakePython = join(temporaryBin, "python");
        writeFileSync(
            fakePython,
            "#!/bin/sh\n" +
                "IFS= read -r request || [ -n \"$request\" ] || exit 1\n" +
                ": > \"$FAKE_UNRESPONSIVE_STARTED_FILE\"\n" +
                "trap '' INT\n" +
                "while :; do :; done\n",
            "utf8",
        );
        chmodSync(fakePython, 0o755);
        process.env.FAKE_UNRESPONSIVE_STARTED_FILE = startedFile;

        temporaryRunner = await import(
            pathToFileURL(join(temporaryExtension, "runner.ts")).href,
        );

        const controller = new AbortController();
        const execution = temporaryRunner.runAgentShell({
            agent_type: "codex",
            cwd: PYTHON_DIR,
            prompt: "Ignore cancellation",
        }, controller.signal);
        await waitForFile(startedFile);

        const abortedAt = Date.now();
        controller.abort();

        await assert.rejects(execution, { message: "aborted" });
        assert.ok(
            Date.now() - abortedAt < 5_000,
            "an unresponsive worker must be forcefully terminated",
        );
    } finally {
        await temporaryRunner?.closeAgentShellWorkers();
        if (previousStarted === undefined) {
            delete process.env.FAKE_UNRESPONSIVE_STARTED_FILE;
        } else {
            process.env.FAKE_UNRESPONSIVE_STARTED_FILE = previousStarted;
        }
        rmSync(temporaryExtension, { recursive: true, force: true });
    }
});
