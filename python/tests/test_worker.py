import tempfile
import os
import importlib.metadata
import json
import subprocess
import sys
import unittest
import shutil
from agent_shell.models.agent import AgentType

from pathlib import Path

PYTHON_DIR = Path(__file__).resolve().parents[1]
WORKER = PYTHON_DIR / "worker.py"
FAKE_BIN = PYTHON_DIR / "tests" / "fixtures" / "bin"

class WorkerProtocolTest(unittest.TestCase):
    def test_uses_the_pinned_agent_shell_release(self) -> None:
       # 0.6.0 adds the Antigravity agent type.
       self.assertEqual(
           importlib.metadata.version("agent-shell-py"),
           "0.6.0",
       )

    def test_headless_forwards_local_session_resources(self) -> None:
        # Arrange: run the real worker/AgentShell, replacing only the native CLI.
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            binary = root / "bin"
            binary.mkdir()
            fake = binary / "pi"
            shutil.copy(PYTHON_DIR.parent / "tests/fixtures/roster-agent.py", fake)
            fake.chmod(0o755)
            skill = root / "skill.md"
            extension = root / "extension.ts"
            skill.write_text("# Local skill")
            extension.write_text("export default function () {}")
            # Act
            completed, messages = self.run_worker({
                "agent_type": "pi", "cwd": directory, "prompt": "Report arguments",
                "resources": {
                    "skills": [str(skill)], "extensions": [str(extension)],
                    "mcp_servers": [], "inherit_personal_resources": False,
                    "inherit_project_resources": False, "include_home_system_prompt": False,
                },
            }, extra_env={"PATH": str(binary), "HOME": directory,
                          "XDG_STATE_HOME": str(root / "state"),
                          "PI_CODING_AGENT_DIR": str(root / "native-home")})
            # Assert: actual native arguments, not assertions against library helpers.
            self.assertEqual(completed.returncode, 0, messages)
            report = json.loads(next(m["event"]["content"] for m in messages
                                     if m.get("event", {}).get("type") == "text"))
            args = report["args"]
            for flag in ("--no-extensions", "--no-skills", "--no-prompt-templates",
                         "--no-themes", "--offline", "--no-mcp", "--system-prompt"):
                self.assertIn(flag, args)
            self.assertEqual(args[args.index("--skill") + 1], str(skill))
            self.assertEqual(args[args.index("--extension") + 1], str(extension))
            self.assertEqual(args[args.index("--system-prompt") + 1], "")
            self.assertNotIn("--no-context-files", args)
            self.assertEqual(report["home"], str(root / "native-home"))

    def test_invalid_or_unsupported_resources_never_launch_a_native_agent(self) -> None:
        # Arrange
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            marker = root / "started"
            plugin = root / "plugin"
            plugin.mkdir()
            binary = root / "bin"
            binary.mkdir()
            fake = binary / "pi"
            shutil.copy(PYTHON_DIR.parent / "tests/fixtures/roster-agent.py", fake)
            fake.chmod(0o755)
            cases = [
                (None, "resources must be a JSON object"),
                ({"packages": None}, "resources.packages supports only []"),
                ({"mcp_servers": False}, "resources.mcp_servers supports only []"),
                ({"skills": "skill.md"}, "resources.skills must be an array of local paths"),
                ({"skills": [123]}, "resources.skills must be an array of local paths"),
                ({"skills": [" "]}, "resources.skills must be an array of local paths"),
                ({"skills": ["bad\u0000.md"]}, "resources.skills must be an array of local paths"),
                ({"skills": ["https://host/skill"]}, "requires provisioned local paths"),
                ({"plugins": ["~/plugin"]}, "requires provisioned local paths"),
                ({"extensions": ["NPM:local"]}, "requires provisioned local paths"),
                ({"inherit_personal_resources": None}, "must be a boolean"),
                ({"inherit_project_resources": 0}, "must be a boolean"),
                ({"include_instruction_files": None}, "must be a boolean"),
                ({"include_home_system_prompt": "false"}, "must be a boolean"),
                ({"packages": [{"source": "npm:never-install@1.0.0"}]},
                 "packages supports only []"),
                ({"mcp_servers": [{"name": "remote"}]}, "mcp_servers supports only []"),
                ({"skills": ["missing.md"]}, "does not exist"),
                ({"unknown": True}, "Unknown resources setting"),
                ({"inherit_personal_resources": False}, "only together"),
                ({"inherit_personal_resources": False, "inherit_project_resources": False},
                 "requires mcp_servers=[]"),
                ({"plugins": [str(plugin)]}, "not plugins"),
            ]
            for interactive in (False, True):
                for resources, expected in cases:
                    with self.subTest(interactive=interactive, resources=resources):
                        # Act
                        completed, messages = self.run_worker({
                            "agent_type": "pi", "cwd": directory, "prompt": "Never launch",
                            "interactive": interactive, "resources": resources,
                        }, extra_env={"PATH": str(binary), "HOME": directory,
                                      "XDG_STATE_HOME": str(root / "state"),
                                      "TMUX": "unused,0,0", "TMUX_PANE": "%0",
                                      "ROSTER_STARTED": str(marker)})
                        # Assert
                        self.assertEqual(completed.returncode, 1, messages)
                        self.assertEqual(messages[-1]["kind"], "fatal", messages)
                        self.assertIn(expected, messages[-1]["message"])
                        self.assertFalse(marker.exists())

    def test_default_resource_selections_preserve_headless_execution(self) -> None:
        # Arrange: default selections still run through the real worker and AgentShell.
        for resources in ({}, {"mcp_servers": None},
                          {"skills": [], "plugins": [], "extensions": [], "packages": []}):
            with self.subTest(resources=resources):
                # Act
                completed, messages = self.run_worker({
                    "agent_type": "codex", "cwd": str(PYTHON_DIR), "prompt": "Report defaults",
                    "resources": resources,
                })
                # Assert
                self.assertEqual(completed.returncode, 0, messages)
                self.assertEqual(messages[-1]["event"]["type"], "result")
                self.assertEqual(messages[-1]["event"]["content"], "ok")

    def test_lists_agent_types_from_agent_shell(self) -> None:
       completed, messages = self.run_worker({
           "operation": "list_agent_types",
       })

       self.assertEqual(
           completed.returncode,
           0,
           f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}",
       )
       self.assertEqual(
           messages,
           [
               {
                   "kind": "agent_types",
                   "agent_types": [
                       agent_type.value
                       for agent_type in AgentType
                   ],
               },
           ],
       )

    def test_lists_advertised_models_from_agent_shell(self) -> None:
       completed, messages = self.run_worker({
           "operation": "list_models",
           "agent_type": "codex",
           "cwd": str(PYTHON_DIR),
       })

       self.assertEqual(
           completed.returncode,
           0,
           f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}",
       )
       self.assertEqual(
           messages,
           [
               {
                   "kind": "models",
                   "models": ["gpt-5", "gpt-5-codex"],
               },
           ],
       )

    def test_lists_advertised_grok_models(self) -> None:
        completed, messages = self.run_worker({
            "operation": "list_models",
            "agent_type": "grok",
            "cwd": str(PYTHON_DIR),
        })

        self.assertEqual(
            completed.returncode,
            0,
            f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}",
        )
        self.assertEqual(
            messages,
            [
                {
                    "kind": "models",
                    "models": ["grok-4.5"],
                },
            ],
        )

    def test_fails_when_terminal_result_reports_error(self) -> None:
       request = {
           "agent_type": "claude_code",
           "cwd": str(PYTHON_DIR),
           "prompt": "Do something",
       }

       completed, messages = self.run_worker(request)

       self.assertEqual(
           completed.returncode,
           1,
           f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}",
       )
       self.assertEqual(
           [message["kind"] for message in messages],
           ["event"],
       )
       self.assertEqual(
           messages[0]["event"]["type"],
           "result",
       )
       self.assertEqual(
           messages[0]["event"]["content"],
           "error",
       )

    def test_forwards_agent_shell_warnings(self) -> None:
       request = {
           "agent_type": "codex",
           "cwd": str(PYTHON_DIR),
           "prompt": "Do something",
           "allowed_tools": ["Read"],
       }

       completed, messages = self.run_worker(request)

       self.assertEqual(
           completed.returncode,
           0,
           f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}",
       )
       self.assertEqual(
           messages[0],
           {
               "kind": "warning",
               "message": (
                   "Codex CLI has no per-call allowed_tools mechanism; ignoring"
               ),
           },
       )
       self.assertEqual(
           [message["kind"] for message in messages[1:]],
           ["event", "event", "event"],
       )

    def test_rejects_invalid_disallowed_tools(self) -> None:
       valid_request = {
           "agent_type": "codex",
           "cwd": str(PYTHON_DIR),
           "prompt": "Do something",
       }

       invalid_values = [
           (
               [],
               "disallowed_tools must be a non-empty list when provided",
           ),
           (
               "web_search",
               "disallowed_tools must be a non-empty list when provided",
           ),
           (
               ["web_search", " "],
               "disallowed_tools must contain only non-empty strings",
           ),
           (
               [123],
               "disallowed_tools must contain only non-empty strings",
           ),
       ]

       for value, expected_message in invalid_values:
           with self.subTest(value=value):
               request = {
                   **valid_request,
                   "disallowed_tools": value,
               }

               completed, messages = self.run_worker(request)

               self.assertEqual(
                   completed.returncode,
                   1,
                   f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}",
               )
               self.assertEqual(
                   messages,
                   [
                       {
                           "kind": "fatal",
                           "message": expected_message,
                       },
                   ],
               )

    def test_forwards_disallowed_tools_to_agent_shell(self) -> None:
       request = {
           "agent_type": "codex",
           "cwd": str(PYTHON_DIR),
           "prompt": "Do something",
           "disallowed_tools": ["web_search"],
       }

       with tempfile.TemporaryDirectory() as temp_directory:
           arguments_file = Path(temp_directory) / "arguments"

           completed, _messages = self.run_worker(
               request,
               extra_env={
                   "FAKE_CODEX_ARGS_FILE": str(arguments_file),
               },
           )

           arguments = arguments_file.read_text(
               encoding="utf-8",
           ).splitlines()

       self.assertEqual(
           completed.returncode,
           0,
           f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}",
       )
       self.assertIn(
           'web_search="disabled"',
           arguments,
       )

    def test_forwards_session_id_to_agent_shell(self) -> None:
       request = {
           "agent_type": "codex",
           "cwd": str(PYTHON_DIR),
           "prompt": "Continue the task",
           "session_id": "existing-session",
       }

       with tempfile.TemporaryDirectory() as temp_directory:
           arguments_file = Path(temp_directory) / "arguments"

           completed, _messages = self.run_worker(
               request,
               extra_env={
                   "FAKE_CODEX_ARGS_FILE": str(arguments_file),
               },
           )

           arguments = arguments_file.read_text(
               encoding="utf-8",
           ).splitlines()

       self.assertEqual(
           completed.returncode,
           0,
           f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}",
       )
       self.assertIn("resume", arguments)
       self.assertIn("existing-session", arguments)

    def test_rejects_invalid_optional_strings(self) -> None:
       valid_request = {
           "agent_type": "codex",
           "cwd": str(PYTHON_DIR),
           "prompt": "Do something",
       }

       for field in ("model", "effort", "session_id"):
           for value in (" ", 123):
               with self.subTest(field=field, value=value):
                   request = {
                       **valid_request,
                       field: value,
                   }

                   completed, messages = self.run_worker(request)

                   self.assertEqual(
                       completed.returncode,
                       1,
                       f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}",
                   )
                   self.assertEqual(
                       messages,
                       [
                           {
                               "kind": "fatal",
                               "message": (
                                   f"{field} must be a non-empty string when provided"
                               ),
                           },
                       ],
                   )

    def test_rejects_non_boolean_auto_approve(self) -> None:
       request = {
           "agent_type": "codex",
           "cwd": str(PYTHON_DIR),
           "prompt": "Do something",
           "auto_approve": "false",
       }

       completed, messages = self.run_worker(request)

       self.assertEqual(completed.returncode, 1)
       self.assertEqual(
           messages,
           [
               {
                   "kind": "fatal",
                   "message": "auto_approve must be a boolean",
               },
           ],
       )

    def test_enables_auto_approval_when_explicitly_requested(self) -> None:
        request = {
            "agent_type": "codex",
            "cwd": str(PYTHON_DIR),
            "prompt": "Return a test reponse",
            "auto_approve": True
        }

        with tempfile.TemporaryDirectory() as temp_directory:
            arguments_file = Path(temp_directory) / "arguements"

            completed, _messages = self.run_worker(
                request,
                extra_env={
                    "FAKE_CODEX_ARGS_FILE": str(arguments_file),
                },
            )

            arguments = arguments_file.read_text(encoding="utf-8").splitlines()

            self.assertEqual(
                completed.returncode,
                0,
                f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}"
            )
            self.assertIn('--dangerously-bypass-approvals-and-sandbox', arguments)


    def test_builds_safe_model_and_effort_to_agnet_shell(self) -> None:
        request = {
            "agent_type": "codex",
            "cwd": str(PYTHON_DIR),
            "prompt": "Return a test reponse",
            "model": "test-model",
            "effort": "high",
        }

        with tempfile.TemporaryDirectory() as temp_directory:
            arguments_file = Path(temp_directory) / "arguements"

            completed, _messages = self.run_worker(
                request,
                extra_env={
                    "FAKE_CODEX_ARGS_FILE": str(arguments_file),
                },
            )

            arguments = arguments_file.read_text(encoding="utf-8").splitlines()

            self.assertEqual(
                completed.returncode,
                0,
                f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}"
            )
            self.assertIn("--model", arguments)
            model_index =  arguments.index("--model")
            self.assertEqual(arguments[model_index + 1], "test-model")
            self.assertIn('model_reasoning_effort="high"', arguments)
            self.assertNotIn('--dangerously-bypass-approvals-and-sandbox', arguments)

    def test_fails_when_agent_shell_emits_an_error(self) -> None:
       request = {
           "agent_type": "codex",
           "cwd": str(PYTHON_DIR),
           "prompt": "Return a test response",
       }

       completed, messages = self.run_worker(
            request,
            extra_env= {"FAKE_CODEX_ERROR": "1"}
        )

       self.assertEqual(
           completed.returncode,
           1,
           f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}",
       )
       self.assertEqual(
           [message["kind"] for message in messages],
           ["event", "event", "event"],
       )
       self.assertEqual(
           [message["event"]["type"] for message in messages],
           ["session", "text", "error"],
       )
       self.assertEqual(
           messages[-1]["event"]["content"],
           "fake agent failed",
       )
    def test_fails_when_stream_has_no_terminal_result(self) -> None:
        request = {
            "agent_type": "codex",
            "cwd": str(PYTHON_DIR),
            "prompt": "Return a test response",
        }

        completed, messages = self.run_worker(
            request,
            extra_env={"FAKE_CODEX_NO_RESULT": "1"}
        )

        self.assertEqual(
            completed.returncode,
            1,
            f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}",
        )
        self.assertEqual(
            [message["kind"] for message in messages],
            ["event", "event", "fatal"]
        )
        self.assertEqual(
            [message["event"]["type"] for message in messages[:2]],
            ["session", "text"],
        )
        self.assertEqual(
            messages[-1],
            {
                "kind": "fatal",
                "message": "agent stream ended without a terminal result",
            }
        )

    def test_streams_events_from_agent_shell(self) -> None:
        request = {
            "agent_type": "codex",
            "cwd": str(PYTHON_DIR),
            "prompt": "Return a test response",
        }

        completed, messages = self.run_worker(request)

        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertEqual(
            [message["kind"] for message in messages],
            ["event", "event", "event"],
        )
        self.assertEqual(
            [message["event"]["type"] for message in messages[:3]],
            ["session", "text", "result"],
        )
        self.assertEqual(
            messages[1]["event"]["content"],
            "test response",
        )
        self.assertEqual(
            messages[2]["event"]["output_tokens"],
            7,
        )

    def test_rejects_an_unupported_agent_type(self) -> None:
        request = {
            "agent_type": "not-an-agent",
            "cwd": str(PYTHON_DIR),
            "prompt": "Do something",
        }


        completed, messages = self.run_worker(request=request)

        self.assertEqual(completed.returncode, 1)
        self.assertEqual(
            messages,
            [
                {
                    "kind": "fatal",
                    "message": "unsupported agent type: not-an-agent"
                }
            ])
    def test_rejects_blank_required_strings(self) -> None:
       valid_request = {
           "agent_type": "codex",
           "cwd": str(PYTHON_DIR),
           "prompt": "Do something",
       }

       for field in ("agent_type", "cwd", "prompt"):
           with self.subTest(field=field):
               request = {
                   **valid_request,
                   field: " ",
               }

               completed, messages = self.run_worker(request)

               self.assertEqual(
                   completed.returncode,
                   1,
                   f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}",
               )
               self.assertEqual(
                   messages,
                   [
                       {
                           "kind": "fatal",
                           "message": f"{field} must be a non-empty string",
                       },
                   ],
               )
    def test_rejects_a_non_object_request(self) -> None:
       completed, messages = self.run_worker([
           "this",
           "is",
           "not",
           "an",
           "object",
       ])

       self.assertEqual(completed.returncode, 1)
       self.assertEqual(
           messages,
           [
               {
                   "kind": "fatal",
                   "message": "request must be a JSON object",
               },
           ],
       )

    def run_worker(
        self,
        request: object,
        *,
        extra_env: dict[str, str] | None = None,
    ) -> tuple[subprocess.CompletedProcess[str], list[dict[str,object]]]:
        env = os.environ.copy()


        if extra_env:
            env.update(extra_env)

        fake_codex = FAKE_BIN / "codex"

        if not os.access(fake_codex, os.X_OK):
            raise AssertionError(f"fake Codex is not executable: {fake_codex}")

        env["PATH"] = (extra_env or {}).get("PATH", str(FAKE_BIN))


        completed = subprocess.run(
            [sys.executable, "-I", "-u", str(WORKER)],
            input=json.dumps(request),
            text=True,
            capture_output=True,
            check=False,
            timeout=5,
            env=env,
        )

        messages = [
            json.loads(line)
            for line in completed.stdout.splitlines()
            if line.strip()
        ]

        return completed, messages

if __name__ == "__main__":
    unittest.main()
