"""Synchronous, dependency-free Tracelight recorder and replay SDK."""

import json
import os
from pathlib import Path
from time import perf_counter
from typing import Any, Callable, Dict, Iterable, Optional

__all__ = ["Context", "capture", "record", "replay", "save"]


def _copy(value):
    return json.loads(json.dumps(value, allow_nan=False))


def _elapsed(start):
    return round((perf_counter() - start) * 1000, 3)


class Context:
    def __init__(self, model=None, baseline=None):
        self.model = model
        self.steps = []
        self._fixtures = None if baseline is None else iter(
            s for s in baseline["steps"] if s["type"] in ("tool", "mcp")
        )
        self.error = None

    def generate(self, model: str, prompt: Any, execute: Callable[[str], Dict]) -> str:
        """Pass the selected model to a callback returning text and optional costUsd."""
        chosen = self.model or model
        step = {"type": "model", "model": chosen, "prompt": _copy(prompt)}
        start = perf_counter()
        result = execute(chosen)
        step.update(output=result["text"], latencyMs=_elapsed(start))
        for key in ("costUsd", "tokens"):
            if key in result:
                step[key] = _copy(result[key])
        self.steps.append(step)
        return result["text"]

    def tool(self, name: str, args: Any, execute: Callable[[], Any]) -> Any:
        return self._call("tool", name, args, execute)

    def mcp(self, name: str, args: Any, execute: Callable[[], Any]) -> Any:
        return self._call("mcp", name, args, execute)

    def _call(self, kind, name, args, execute):
        step = {"type": kind, "name": name, "args": _copy(args), "output": None, "latencyMs": 0}
        self.steps.append(step)
        if self._fixtures is not None:
            fixture = next(self._fixtures, None)
            if (not fixture or fixture["type"] != kind or fixture["name"] != name
                    or json.dumps(fixture["args"], sort_keys=True) != json.dumps(step["args"], sort_keys=True)):
                self.error = f"Tool {name} does not match the recorded call"
                raise ValueError(self.error)
            step.update(replayed=True, output=_copy(fixture["output"]))
            return _copy(step["output"])
        start = perf_counter()
        try:
            result = execute()
            step.update(output=_copy(result), latencyMs=_elapsed(start))
            return result
        except Exception:
            self.error = f"Cannot record unsuccessful tool call: {name}"
            raise


def _run(sample, run, model, baseline=None):
    ctx = Context(model, baseline)
    trace = {"id": sample["id"], "input": _copy(sample["input"]), "steps": ctx.steps}
    if not isinstance(trace["id"], str) or not trace["id"].strip():
        raise ValueError("Each case requires a nonempty string id")
    start = perf_counter()
    try:
        trace["output"] = run(_copy(trace["input"]), ctx)
        if not isinstance(trace["output"], str):
            raise TypeError("run must return a string")
        if ctx.error:
            raise ValueError(ctx.error)
        if model and not any(s["type"] == "model" for s in ctx.steps):
            raise ValueError("Model override requires ctx.generate()")
    except Exception as error:
        if baseline is None:
            raise
        trace.update(output="", error=str(error) or "App execution failed")
    trace["latencyMs"] = _elapsed(start)
    models = [s for s in ctx.steps if s["type"] == "model"]
    if models and all("costUsd" in step for step in models):
        trace["costUsd"] = sum(step["costUsd"] for step in models)
    return trace


def capture(sample: Dict, run: Callable, model: Optional[str] = None) -> Dict:
    """Capture one invocation. The runner receives (input, context)."""
    return _run(sample, run, model)


def _cases(samples):
    samples = list(samples)
    if not samples or len({s["id"].strip() for s in samples}) != len(samples):
        raise ValueError("Provide at least one case and use unique ids")
    return samples


def record(samples: Iterable[Dict], run: Callable, model: Optional[str] = None) -> Dict:
    return {"version": 1, "traces": [capture(s, run, model) for s in _cases(samples)]}


def replay(baseline: Dict, run: Callable, model: Optional[str] = None) -> Dict:
    if baseline["version"] != 1 or any("error" in s for s in baseline["traces"]):
        raise ValueError("Expected a successful Tracelight v1 snapshot")
    traces = [_run(s, run, model, s) for s in _cases(baseline["traces"])]
    return {"version": 1, "traces": traces}


def save(path, snapshot: Dict) -> None:
    """Write a new file without overwriting an existing baseline."""
    data = json.dumps(snapshot, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    with os.fdopen(os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600),
                   "w", encoding="utf-8") as file:
        file.write(data)
