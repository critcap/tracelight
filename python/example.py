"""Run from the repository root with python3 python/example.py."""
from pathlib import Path
from tempfile import mkdtemp

from tracelight import record, replay, save


def answer(order_id, ctx):
    eta = ctx.tool("lookup_order", {"id": order_id}, lambda: "Friday")
    return ctx.generate("local", {"eta": eta}, lambda model: {
        "text": f"Expect delivery on {eta}.",
        "costUsd": 0.001,
    })


baseline = record([{"id": "delivery", "input": "A-42"}], answer)
candidate = replay(baseline, answer, model="updated")
output = Path(".tracelight")
output.mkdir(exist_ok=True)
folder = Path(mkdtemp(prefix="python-", dir=output))
save(folder / "baseline.json", baseline)
save(folder / "candidate.json", candidate)
print(f"node dist/cli.js diff --baseline {folder}/baseline.json --candidate {folder}/candidate.json")
