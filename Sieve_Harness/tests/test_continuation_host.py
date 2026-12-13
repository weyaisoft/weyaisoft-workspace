import json
import os
from pathlib import Path
import queue
import shutil
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import unittest


ROOT = Path(__file__).resolve().parents[1]


class ContinuationHostTests(unittest.TestCase):
    def test_installed_codex_continues_then_stops(self):
        executable = shutil.which("codex")
        self.assertIsNotNone(executable, "Installed Codex is required for this explicit host acceptance")
        requests = []
        continuation = (
            "Next step: Perform the remaining synthetic check.\n"
            '<!-- sieve-continuation: {"schema_version":1,"disposition":"continue",'
            '"next_step":"Perform the remaining synthetic check.","reason":"The synthetic task remains unfinished."} -->'
        )
        messages = [
            "A premature final response.",
            continuation,
            continuation,
            "The synthetic check is complete.\n"
            '<!-- sieve-continuation: {"schema_version":1,"disposition":"complete",'
            '"next_step":null,"reason":"The synthetic task is finished."} -->',
        ]

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                body = self.rfile.read(int(self.headers["Content-Length"]))
                requests.append(json.loads(body))
                index = len(requests) - 1
                if index >= len(messages):
                    self.send_error(500, "Unexpected extra synthetic request")
                    return
                item = {"type": "message", "id": f"msg_{index}", "role": "assistant", "status": "completed",
                        "content": [{"type": "output_text", "text": messages[index], "annotations": []}]}
                response = {"id": f"resp_{index}", "object": "response", "status": "completed", "output": [item],
                            "usage": {"input_tokens": 1, "output_tokens": 1, "total_tokens": 2}}
                events = [{"type": "response.output_item.done", "output_index": 0, "item": item},
                          {"type": "response.completed", "response": response}]
                data = "".join("event: " + event["type"] + "\ndata: " + json.dumps(event) + "\n\n" for event in events).encode()
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        with tempfile.TemporaryDirectory(prefix="sieve-continuation-host-") as directory:
            home = Path(directory) / "home"
            home.mkdir()
            checkout = Path(directory) / "checkout"
            project = checkout / "Sieve_Harness"
            for relative in (".codex/config.toml", "scripts/continuation_guard.py", "sieve_harness/contracts.py",
                             "sieve_harness/__init__.py", "pyproject.toml", "templates/schemas/continuation.schema.json"):
                target = project / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(ROOT / relative, target)
            subprocess.run(["git", "init", "-b", "main", str(checkout)], check=True, capture_output=True)
            server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            config = (
                'model = "fixture"\nmodel_provider = "fixture"\n'
                '[model_providers.fixture]\nname = "Synthetic lifecycle fixture"\n'
                f'base_url = "http://127.0.0.1:{server.server_port}/v1"\n'
                'wire_api = "responses"\nrequires_openai_auth = false\n'
                '[features]\nhooks = true\n'
                f'[projects.{json.dumps(str(checkout))}]\ntrust_level = "trusted"\n'
            )
            (home / "config.toml").write_text(config)
            environment = {key: value for key, value in os.environ.items()
                           if not key.startswith("CODEX_")
                           and not any(word in key.upper() for word in ("TOKEN", "SECRET", "API_KEY"))}
            environment["CODEX_HOME"] = str(home)
            environment["OTEL_SDK_DISABLED"] = "true"
            process = None
            transcript = []
            try:
                process = subprocess.Popen(
                    [executable, "--no-daemon", "app-server", "--stdio"],
                    cwd=project, env=environment, text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL)
                incoming = queue.Queue()
                reader = threading.Thread(target=lambda: [incoming.put(line) for line in process.stdout], daemon=True)
                reader.start()

                def send(method, params=None, identity=None):
                    packet = {"method": method}
                    if params is not None:
                        packet["params"] = params
                    if identity is not None:
                        packet["id"] = identity
                    process.stdin.write(json.dumps(packet) + "\n")
                    process.stdin.flush()

                def receive(identity):
                    while True:
                        packet = json.loads(incoming.get(timeout=30))
                        transcript.append(packet)
                        self.assertNotIn("error", packet, packet)
                        if packet.get("id") == identity:
                            return packet["result"]

                send("initialize", {"clientInfo": {"name": "continuation-fixture", "version": "1"},
                                    "capabilities": {"experimentalApi": True}}, 1)
                receive(1)
                send("initialized")
                send("hooks/list", {"cwds": [str(project)]}, 2)
                hooks = receive(2)["data"][0]
                self.assertEqual(3, len(hooks["hooks"]), hooks)
                send("config/batchWrite", {"edits": [
                    {"keyPath": "hooks.state." + json.dumps(hook["key"]) + ".trusted_hash",
                     "value": hook["currentHash"], "mergeStrategy": "replace"}
                    for hook in hooks["hooks"]], "filePath": str(home / "config.toml")}, 6)
                receive(6)
                send("thread/start", {"cwd": str(project), "model": "fixture", "modelProvider": "fixture",
                                      "approvalPolicy": "never", "sandbox": "read-only"}, 3)
                started = receive(3)
                send("hooks/list", {"threadId": started["thread"]["id"]}, 5)
                active = receive(5)["data"][0]["hooks"]
                self.assertEqual(3, len(active))
                self.assertEqual({"trusted"}, {hook["trustStatus"] for hook in active})
                send("turn/start", {"threadId": started["thread"]["id"], "input": [
                    {"type": "text", "text": "Synthetic stop-hook acceptance. Do not use tools."}]}, 4)
                receive(4)
                while True:
                    packet = json.loads(incoming.get(timeout=30))
                    transcript.append(packet)
                    self.assertNotIn("error", packet, packet)
                    if packet.get("method") == "turn/completed":
                        break
            finally:
                if process is not None:
                    process.terminate()
                    process.wait(timeout=5)
                    for stream in (process.stdin, process.stdout):
                        stream.close()
                server.shutdown()
                server.server_close()
                thread.join()
            self.assertEqual(4, len(requests), json.dumps(transcript))
            first = json.dumps(requests[0])
            self.assertIn("Before ending, assess the current authorized task", first)
            self.assertIn("A valid continuation declaration is required.", json.dumps(requests[1]))
            for request in requests[2:]:
                self.assertIn("Continue the authorized work now: Perform the remaining synthetic check.", json.dumps(request))
            self.assertIn("The synthetic check is complete.", json.dumps(transcript))
            self.assertNotIn("Perform the remaining synthetic check. Reason:", first)
            completed = [packet["params"]["run"] for packet in transcript if packet.get("method") == "hook/completed"]
            self.assertEqual(4, sum(run["eventName"] == "stop" for run in completed))
            self.assertFalse(any(run["status"] == "failed" for run in completed), completed)
            self.assertTrue({"sessionStart", "userPromptSubmit", "stop"}.issubset({run["eventName"] for run in completed}))


if __name__ == "__main__":
    unittest.main()
