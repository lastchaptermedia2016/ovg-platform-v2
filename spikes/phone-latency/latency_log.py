"""Write and read the spike's per-call log.

One JSON object per line. Only timings and counts are written: never what the
caller or agent said, and never a phone number.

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
from typing import Iterable, TextIO


LOG_MARKER = "LATENCY "


def to_line(record: dict[str, object]) -> str:
    return json.dumps(record, separators=(",", ":"))


def write_record(stream: TextIO, record: dict[str, object]) -> None:
    stream.write(to_line(record) + "\n")
    stream.flush()


def _extract_json(line: str) -> str:
    """Accept a bare JSON line, or a worker log line carrying `LATENCY {...}`."""
    i = line.find(LOG_MARKER + "{")
    return line[i + len(LOG_MARKER) :] if i >= 0 else line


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
    accs: dict[str, _Acc] = {}
    for line in lines:
        line = _extract_json(line.strip())
        if not line:
            continue
        try:
            rec = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(rec, dict):
            continue
        voice = rec.get("voice")
        if not isinstance(voice, str) or not voice:
            continue
        acc = accs.setdefault(voice, _Acc())
        if rec.get("type") == "turn":
            for key, bucket in (("voice_to_voice", acc.v2v), ("llm_ttft", acc.ttft), ("tts_ttfb", acc.ttfb)):
                v = _num(rec.get(key))
                if v is not None:
                    bucket.append(v)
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


def main(argv: list[str] | None = None) -> int:
    import sys

    paths = (argv if argv is not None else sys.argv[1:]) or [str(p) for p in sorted(Path("logs").glob("*.jsonl"))]
    if not paths:
        print("No log files found. Pass paths, or run from the folder that holds logs/.")
        return 1
    lines: list[str] = []
    for p in paths:
        lines.extend(Path(p).read_text(encoding="utf-8").splitlines())
    print(render_table(summarise(lines)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
