"""Reproducible load test (S07). Run from the repo root:

    npm run test:load                         # 20 users for 20 seconds
    npm run test:load -- --users 40 --seconds 60

Starts its own backend on a free port with a temporary database and upload folder and with every AI
provider switched off, so it never touches real data and never uses an API key. Students practise
and use the tutor (built-in wording); teachers search, upload and read insights, all at once.

Exits with 1 if any request gets a 5xx or no answer, or if the slowest 5% take longer than --p95.
"""

import argparse
import contextlib
import os
import random
import socket
import subprocess
import sys
import tempfile
import threading
import time
from collections import Counter, defaultdict
from pathlib import Path

import httpx

TEACHER, CLASS = "tch_demo_khan", "cls_demo_grade10"
TOPIC = "topic_simultaneous_linear_equations"
STUDENTS = ("stu_demo_ali", "stu_demo_sara", "stu_demo_hamza")
BACKEND_DIR = Path(__file__).resolve().parents[2]


class Recorder:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.times: dict[str, list[float]] = defaultdict(list)
        self.problems: Counter[str] = Counter()

    def add(self, name: str, ms: float, problem: str | None) -> None:
        with self.lock:
            self.times[name].append(ms)
            if problem:
                self.problems[f"{name}: {problem}"] += 1


class User:
    """One simulated person. Unexpected 4xx answers count as problems too."""

    def __init__(self, client: httpx.Client, recorder: Recorder, seed: int) -> None:
        self.client, self.recorder = client, recorder
        self.random = random.Random(seed)
        self.student = STUDENTS[seed % len(STUDENTS)]

    def call(self, name: str, method: str, path: str, ok: tuple[int, ...] = (200,), **kw):
        started = time.perf_counter()
        problem, response = None, None
        try:
            response = self.client.request(method, f"/api/v1{path}", **kw)
            if response.status_code not in ok:
                problem = f"HTTP {response.status_code}"
        except httpx.HTTPError as exc:
            problem = type(exc).__name__
        self.recorder.add(name, (time.perf_counter() - started) * 1000, problem)
        return response.json() if response is not None and problem is None else None

    def practise(self) -> None:
        question = self.random.choice(["q_sle_001", "q_sle_002"])
        attempt = self.call(
            "start practice",
            "POST",
            "/practice/attempts",
            (201,),
            json={"student_id": self.student, "question_id": question, "mode": "guided"},
        )
        if not attempt:
            return
        base = f"/practice/attempts/{attempt['attempt_id']}"
        for i, step in enumerate(["3x + 2y = 9", "x = 3"]):
            self.call(
                "check step",
                "POST",
                f"{base}/steps",
                json={"step_index": i, "expression": step},
            )
        self.call("ask hint", "POST", f"{base}/hints", json={})

    def tutor(self) -> None:
        session = self.call(
            "start lesson",
            "POST",
            "/instructor/sessions",
            (201,),
            json={"student_id": self.student, "context": {"topic_id": TOPIC}},
        )
        if not session:
            return
        for text in ("ok", "yes", "hint please"):
            self.call(
                "tutor message",
                "POST",
                f"/instructor/sessions/{session['session_id']}/messages",
                json={"student_id": self.student, "text": text, "input_mode": "text"},
            )

    def teach(self) -> None:
        self.call("recordings", "GET", "/teacher/recordings", params={"teacher_id": TEACHER})
        self.call(
            "library search",
            "GET",
            "/teacher/library/items",
            params={"teacher_id": TEACHER, "q": "elimination"},
        )
        self.call("insights", "GET", f"/classes/{CLASS}/topics/{TOPIC}/insights")
        self.call("evidence", "GET", f"/students/{self.student}/topics/{TOPIC}/evidence")
        if self.random.random() < 0.3:
            body = f"Elimination notes {self.random.random()}. Match the coefficients. " * 40
            document = self.call(
                "upload document",
                "POST",
                "/teacher/library/documents",
                (201,),
                data={"teacher_id": TEACHER, "title": "Load test notes"},
                files={"file": ("notes.txt", body.encode(), "text/plain")},
            )
            if document:
                self.call(
                    "edit document",
                    "PATCH",
                    f"/teacher/library/documents/{document['document_id']}",
                    json={"teacher_id": TEACHER, "title": "Renamed"},
                )

    def read(self) -> None:
        self.call("topic", "GET", f"/curriculum/topics/{TOPIC}")
        self.call("health", "GET", "/health")

    def run(self, until: float) -> None:
        actions = [self.practise, self.tutor, self.teach, self.read]
        while time.monotonic() < until:
            self.random.choices(actions, weights=[3, 2, 3, 2])[0]()


def percentile(values: list[float], share: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(len(ordered) * share))]


@contextlib.contextmanager
def isolated_backend():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        env = {
            **os.environ,
            "APP_ENV": "development",
            "DATABASE_URL": f"sqlite:///{Path(folder, 'load.db').as_posix()}",
            "FILE_STORAGE_DIR": str(Path(folder, "uploads")),
            "LOG_LEVEL": "WARNING",
            # Environment variables win over .env: no AI provider, no key.
            **dict.fromkeys(("LLM_PROVIDER", "LLM_API_KEY", "STT_PROVIDER", "STT_API_KEY"), ""),
        }
        command = [sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(port)]
        log = Path(folder, "backend.log").open("wb")
        process = subprocess.Popen(
            [*command, "--no-access-log"], cwd=BACKEND_DIR, env=env, stdout=log, stderr=log
        )
        try:
            url = f"http://127.0.0.1:{port}"
            for _ in range(120):
                with contextlib.suppress(httpx.HTTPError):
                    if httpx.get(f"{url}/api/v1/health", timeout=2).status_code == 200:
                        break
                time.sleep(0.25)
            else:
                raise SystemExit("The test backend did not start.")
            yield url
        finally:
            process.kill()
            process.wait(10)
            log.close()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--users", type=int, default=20)
    parser.add_argument("--seconds", type=int, default=20)
    parser.add_argument("--p95", type=float, default=3000, help="milliseconds")
    args = parser.parse_args()
    recorder = Recorder()
    with (
        isolated_backend() as url,
        httpx.Client(
            base_url=url, timeout=60, limits=httpx.Limits(max_connections=args.users)
        ) as client,
    ):
        until = time.monotonic() + args.seconds
        users = [
            threading.Thread(target=User(client, recorder, i).run, args=(until,))
            for i in range(args.users)
        ]
        for u in users:
            u.start()
        for u in users:
            u.join()

    everything = [ms for times in recorder.times.values() for ms in times]
    print(f"{args.users} users, {args.seconds} s: {len(everything)} requests", end="")
    print(f" ({len(everything) / args.seconds:.0f}/s)\n")
    print(f"{'request':<18}{'count':>7}{'median ms':>11}{'p95 ms':>9}{'max ms':>9}")
    for name, times in sorted(recorder.times.items()):
        row = (percentile(times, 0.5), percentile(times, 0.95), max(times))
        print(f"{name:<18}{len(times):>7}{row[0]:>11.0f}{row[1]:>9.0f}{row[2]:>9.0f}")
    p95 = percentile(everything, 0.95)
    print(f"\nAll requests: median {percentile(everything, 0.5):.0f} ms, p95 {p95:.0f} ms")
    for problem, count in recorder.problems.most_common():
        print(f"PROBLEM x{count}  {problem}")
    failed = bool(recorder.problems) or p95 > args.p95
    print("FAIL" if failed else "PASS")
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
