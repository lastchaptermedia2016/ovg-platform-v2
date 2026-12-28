"""Write and read the spike's per-call log.

One JSON object per line. Only timings and counts are written: never what the
caller or agent said, and never a phone number.

Records come back in three shapes, and the reader takes all of them:
  - bare, one per line: the laptop file logs/<date>-<voice>.jsonl
  - inside a log line, after "LATENCY ": the console's text log
  - as a string inside JSON: LiveKit Cloud's job log lines, where the record is
    escaped inside "message", and `lk analytics session logs --json` or the
    Agent insights download, which can span many lines
The same record read from two files counts once.

Record types:
  {"type": "turn", "call": id, "voice": "orpheus"|"aura2", "t": unix,
   "end_of_turn_delay": s, "transcription_delay": s,
   "llm_ttft": s, "tts_ttfb": s, "voice_to_voice": s}
  {"type": "call", "call": id, "voice": ..., "seconds": s,
   "llm_input_tokens": n, "llm_cached_tokens": n, "llm_output_tokens": n,
   "tts_characters": n}
"""

from __future__ import annotations

import json
import math
import statistics
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable, Iterator, TextIO


LOG_MARKER = "LATENCY "


def to_line(record: dict[str, object]) -> str:
    return json.dumps(record, separators=(",", ":"))


def write_record(stream: TextIO, record: dict[str, object]) -> None:
    stream.write(to_line(record) + "\n")
    stream.flush()


_DECODER = json.JSONDecoder()
STEPS = (
    ("end_of_turn_delay", "End of turn"),
    ("transcription_delay", "Transcription"),
    ("llm_ttft", "LLM first token"),
    ("tts_ttfb", "TTS first audio"),
    ("voice_to_voice", "Voice to voice"),
)


def _is_record(value: object) -> bool:
    return isinstance(value, dict) and value.get("type") in ("turn", "call")


def _records_in_string(text: str) -> Iterator[dict[str, object]]:
    """Each `LATENCY {...}` record in a piece of text, whatever surrounds it."""
    start = 0
    while (i := text.find(LOG_MARKER + "{", start)) >= 0:
        start = i + len(LOG_MARKER)
        try:
            value, end = _DECODER.raw_decode(text, start)
        except json.JSONDecodeError:
            continue
        start = end
        if _is_record(value):
            yield value


def _records_in_json(value: object) -> Iterator[dict[str, object]]:
    """Each record in a parsed JSON value: the value itself, or a LATENCY string anywhere inside it."""
    if _is_record(value):
        yield value  # type: ignore[misc]
    elif isinstance(value, dict):
        for item in value.values():
            yield from _records_in_json(item)
    elif isinstance(value, list):
        for item in value:
            yield from _records_in_json(item)
    elif isinstance(value, str):
        yield from _records_in_string(value)


def records_in(text: str) -> list[dict[str, object]]:
    """The timing records in a log file's text, or in one of its lines."""
    try:
        return list(_records_in_json(json.loads(text)))
    except json.JSONDecodeError:
        pass
    out: list[dict[str, object]] = []
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            out.extend(_records_in_json(json.loads(line)))
        except json.JSONDecodeError:
            out.extend(_records_in_string(line))
    return out


def _p90(values: list[float]) -> float:
    ordered = sorted(values)
    # Nearest-rank percentile: simple and stable for 20-call samples.
    rank = max(1, math.ceil(0.9 * len(ordered)))
    return ordered[rank - 1]


@dataclass
class VoiceSummary:
    voice: str
    turns: int = 0
    calls: int = 0
    median_v2v: float | None = None
    p90_v2v: float | None = None
    median_llm_ttft: float | None = None
    median_tts_ttfb: float | None = None
    input_tokens_per_min: float | None = None
    cached_tokens_per_min: float | None = None
    output_tokens_per_min: float | None = None
    tts_chars_per_min: float | None = None
    passes_gate: bool | None = None
    # step -> (turns measured, median, max), in seconds
    steps: dict[str, tuple[int, float, float]] = field(default_factory=dict)


@dataclass
class _Acc:
    v2v: list[float] = field(default_factory=list)
    ttft: list[float] = field(default_factory=list)
    ttfb: list[float] = field(default_factory=list)
    calls: int = 0
    seconds: float = 0.0
    input_tokens: int = 0
    cached_tokens: int = 0
    output_tokens: int = 0
    tts_chars: int = 0
    steps: dict[str, list[float]] = field(default_factory=dict)


GATE_MEDIAN_S = 1.5
GATE_P90_S = 2.2


def _num(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if math.isnan(value) or value < 0:
        return None
    return float(value)


def summarise(lines: Iterable[str]) -> dict[str, VoiceSummary]:
    """Summarise log lines per voice. Bad or unknown lines are skipped."""
    return summarise_records(r for line in lines for r in records_in(line))


def summarise_text(text: str) -> dict[str, VoiceSummary]:
    """Summarise a whole log file's text per voice."""
    return summarise_records(records_in(text))


def _key(rec: dict[str, object]) -> str | None:
    """What makes a record the same record when two files both hold it.

    The agent stamps every turn with its time and every call record is one per
    call. Records without those (hand-made ones) are never merged.
    """
    if rec.get("type") == "call" or "t" in rec:
        return to_line(dict(sorted(rec.items())))
    return None


def summarise_records(records: Iterable[dict[str, object]]) -> dict[str, VoiceSummary]:
    """Summarise timing records per voice. Bad records and repeats are skipped."""
    accs: dict[str, _Acc] = {}
    seen: set[str] = set()
    for rec in records:
        key = _key(rec)
        if key is not None:
            if key in seen:
                continue
            seen.add(key)
        voice = rec.get("voice")
        if not isinstance(voice, str) or not voice:
            continue
        acc = accs.setdefault(voice, _Acc())
        if rec.get("type") == "turn":
            for key_, bucket in (("voice_to_voice", acc.v2v), ("llm_ttft", acc.ttft), ("tts_ttfb", acc.ttfb)):
                v = _num(rec.get(key_))
                if v is not None:
                    bucket.append(v)
            for step, _ in STEPS:
                v = _num(rec.get(step))
                if v is not None:
                    acc.steps.setdefault(step, []).append(v)
        elif rec.get("type") == "call":
            seconds = _num(rec.get("seconds"))
            if seconds is None or seconds == 0:
                continue
            acc.calls += 1
            acc.seconds += seconds
            acc.input_tokens += int(_num(rec.get("llm_input_tokens")) or 0)
            acc.cached_tokens += int(_num(rec.get("llm_cached_tokens")) or 0)
            acc.output_tokens += int(_num(rec.get("llm_output_tokens")) or 0)
            acc.tts_chars += int(_num(rec.get("tts_characters")) or 0)

    out: dict[str, VoiceSummary] = {}
    for voice, acc in sorted(accs.items()):
        s = VoiceSummary(voice=voice, turns=len(acc.v2v), calls=acc.calls)
        if acc.v2v:
            s.median_v2v = statistics.median(acc.v2v)
            s.p90_v2v = _p90(acc.v2v)
            s.passes_gate = s.median_v2v < GATE_MEDIAN_S and s.p90_v2v < GATE_P90_S
        if acc.ttft:
            s.median_llm_ttft = statistics.median(acc.ttft)
        if acc.ttfb:
            s.median_tts_ttfb = statistics.median(acc.ttfb)
        if acc.seconds > 0:
            minutes = acc.seconds / 60
            s.input_tokens_per_min = acc.input_tokens / minutes
            s.cached_tokens_per_min = acc.cached_tokens / minutes
            s.output_tokens_per_min = acc.output_tokens / minutes
            s.tts_chars_per_min = acc.tts_chars / minutes
        s.steps = {
            step: (len(values), statistics.median(values), max(values))
            for step, _ in STEPS
            if (values := acc.steps.get(step))
        }
        out[voice] = s
    return out


def _fmt(v: float | None, unit: str = "", digits: int = 2) -> str:
    return "n/a" if v is None else f"{v:.{digits}f}{unit}"


def render_table(summaries: dict[str, VoiceSummary]) -> str:
    rows = [
        "| Voice | Calls | Turns | Median v2v | p90 v2v | Gate | LLM in/min | cached/min | out/min | TTS chars/min |",
        "|---|---|---|---|---|---|---|---|---|---|",
    ]
    for s in summaries.values():
        gate = "n/a" if s.passes_gate is None else ("pass" if s.passes_gate else "fail")
        rows.append(
            f"| {s.voice} | {s.calls} | {s.turns} | {_fmt(s.median_v2v, ' s')} | {_fmt(s.p90_v2v, ' s')} | {gate} | "
            f"{_fmt(s.input_tokens_per_min, digits=0)} | {_fmt(s.cached_tokens_per_min, digits=0)} | "
            f"{_fmt(s.output_tokens_per_min, digits=0)} | {_fmt(s.tts_chars_per_min, digits=0)} |"
        )
    return "\n".join(rows)


def render_steps(summaries: dict[str, VoiceSummary]) -> str:
    """Median and slowest time of each step of a turn, to show which step is slow."""
    rows = ["| Voice | Step | Turns | Median | Max |", "|---|---|---|---|---|"]
    for s in summaries.values():
        for step, label in STEPS:
            if step in s.steps:
                n, median, worst = s.steps[step]
                rows.append(f"| {s.voice} | {label} | {n} | {_fmt(median, ' s')} | {_fmt(worst, ' s')} |")
    return "\n".join(rows)


def read_log(path: Path) -> str:
    """A log file's text. PowerShell's `>` saves UTF-16 with a byte order mark; cmd saves UTF-8."""
    raw = path.read_bytes()
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        return raw.decode("utf-16")
    return raw.decode("utf-8-sig")


def main(argv: list[str] | None = None) -> int:
    import sys

    paths = (argv if argv is not None else sys.argv[1:]) or [str(p) for p in sorted(Path("logs").glob("*.jsonl"))]
    if not paths:
        print("No log files found. Pass paths, or run from the folder that holds logs/.")
        return 1
    records: list[dict[str, object]] = []
    for p in paths:
        found = records_in(read_log(Path(p)))
        print(f"{p}: {len(found)} record{'' if len(found) == 1 else 's'}")
        records.extend(found)
    summaries = summarise_records(records)
    if not summaries:
        print("No LATENCY records in these files.")
        return 1
    print()
    print(render_table(summaries))
    print()
    print(render_steps(summaries))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
