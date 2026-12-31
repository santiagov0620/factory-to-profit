"""Answers questions with the claude command, on a machine that has Python, git and claude and nothing else.

The exam runs elsewhere and writes questions/N.json on the branch `relay`. This program pulls, asks, and pushes answers/N.json.
It stops when it finds a file called done, after two quiet hours, or after five failures in a row.

  python3 relay.py FOLDER_OF_THE_CLONE
"""
import json, os, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor

root = sys.argv[1]
git = lambda *a: subprocess.run(["git", "-C", root, *a], capture_output=True, text=True, timeout=120)


def ask(q):
    command = ["claude", "-p", "--model", q["model"], "--effort", "medium", "--tools", "", "--strict-mcp-config", "--setting-sources", "",
               "--no-session-persistence", "--system-prompt", q["system"], "--output-format", "json", "--json-schema", json.dumps(q["schema"])]
    why = ""
    for attempt in range(3):
        try:
            with tempfile.TemporaryDirectory() as empty:
                out = subprocess.run(command, input=q["input"], capture_output=True, text=True, timeout=240, cwd=empty).stdout
            a = json.loads(out)
            if not a.get("is_error") and "structured_output" in a:
                if "@" in json.dumps(a["structured_output"]):
                    return q["key"], None, "the answer has an at sign"
                return q["key"], a["structured_output"], None
            why = str(a.get("result"))[:200]
        except (subprocess.TimeoutExpired, json.JSONDecodeError) as e:
            why = type(e).__name__
        time.sleep(15 * (attempt + 1))
    return q["key"], None, why


quiet, bad = time.time(), 0
while time.time() - quiet < 7200 and bad < 5:
    git("pull", "-q", "--rebase")
    if os.path.exists(f"{root}/done"):
        print("done"); break
    os.makedirs(f"{root}/answers", exist_ok=True)
    todo = sorted(f for f in os.listdir(f"{root}/questions") if not os.path.exists(f"{root}/answers/{f}")) if os.path.isdir(f"{root}/questions") else []
    if not todo:
        time.sleep(8); continue
    for name in todo:
        questions = json.load(open(f"{root}/questions/{name}", encoding="utf-8"))
        with ThreadPoolExecutor(6) as pool:
            results = list(pool.map(ask, questions))
        failed = {k: why for k, a, why in results if a is None}
        bad = bad + 1 if len(failed) == len(results) else 0
        json.dump({"answers": {k: a for k, a, _ in results if a is not None}, "failed": failed}, open(f"{root}/answers/{name}", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        git("add", "answers"); git("commit", "-qm", f"answers {name}")
        for _ in range(4):
            if git("push", "-q").returncode == 0: break
            git("pull", "-q", "--rebase"); time.sleep(3)
        print(f"{name}: {len(results) - len(failed)} answered, {len(failed)} failed {failed or ''}", flush=True)
    quiet = time.time()
