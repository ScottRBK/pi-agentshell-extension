#!/usr/bin/python3
"""Native Antigravity (agy) double: no credentials, network or model calls."""
import json
import os
from pathlib import Path
import sys

args = sys.argv[1:]
if args[:1] == ["models"]:
    print("child-model-low\tChild Model (Low)")
    sys.exit(0)
if os.environ.get("ROSTER_STARTED"):
    Path(os.environ["ROSTER_STARTED"]).write_text("started")
report = json.dumps({"args": args, "cwd": os.getcwd(),
                     "roster": os.environ.get("PI_AGENTSHELL_ROSTER_FILE")})
session_id = f"agy-{os.getpid()}"
print(json.dumps({"event": "init", "conversation_id": session_id, "init": {}}))
print(json.dumps({"event": "step_update", "step_update": {
    "conversation_id": session_id, "step_index": 1, "state": "DONE",
    "step_type": "agent_response", "text_delta": report}}))
print(json.dumps({"event": "result", "result": {
    "conversation_id": session_id, "status": "SUCCESS", "response": report,
    "duration_seconds": 0.1, "usage": {"output_tokens": 1}}}))
