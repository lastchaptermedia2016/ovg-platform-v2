import io
import json

from latency_log import main, render_table, summarise, write_record


def _turn(voice, v2v, ttft=0.3, ttfb=0.4):
    return json.dumps({"type": "turn", "call": "c1", "voice": voice, "voice_to_voice": v2v, "llm_ttft": ttft, "tts_ttfb": ttfb})


def _call(voice, seconds, inp, cached, out, chars):
    return json.dumps(
        {
            "type": "call",
            "call": "c1",
            "voice": voice,
            "seconds": seconds,
            "llm_input_tokens": inp,
            "llm_cached_tokens": cached,
            "llm_output_tokens": out,
            "tts_characters": chars,
        }
    )


def test_median_and_p90_per_voice():
    lines = [_turn("orpheus", v) for v in [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 3.0]]
    lines += [_turn("aura2", v) for v in [0.8, 0.9, 1.0]]
    s = summarise(lines)
    assert s["orpheus"].turns == 10
    assert s["orpheus"].median_v2v == 1.45
    assert s["orpheus"].p90_v2v == 1.8
    assert s["orpheus"].passes_gate is True
    assert s["aura2"].median_v2v == 0.9


def test_gate_fails_on_slow_p90():
    s = summarise([_turn("orpheus", v) for v in [1.0, 1.0, 1.0, 2.5, 2.5]])
    assert s["orpheus"].passes_gate is False


def test_per_minute_rates_use_total_call_time():
    lines = [_call("orpheus", 60, 14000, 8400, 1300, 500), _call("orpheus", 120, 28000, 16800, 2600, 1000)]
    s = summarise(lines)["orpheus"]
    assert s.calls == 2
    assert s.input_tokens_per_min == 14000
    assert s.cached_tokens_per_min == 8400
    assert s.output_tokens_per_min == 1300
    assert s.tts_chars_per_min == 500


def test_skips_bad_lines_and_bad_values():
    lines = [
        "",
        "not json",
        "[1, 2]",
        json.dumps({"type": "turn", "voice_to_voice": 1.0}),
        json.dumps({"type": "turn", "voice": "orpheus", "voice_to_voice": "fast"}),
        json.dumps({"type": "turn", "voice": "orpheus", "voice_to_voice": -1}),
        json.dumps({"type": "turn", "voice": "orpheus", "voice_to_voice": None}),
        json.dumps({"type": "call", "voice": "orpheus", "seconds": 0}),
        _turn("orpheus", 1.2),
    ]
    s = summarise(lines)["orpheus"]
    assert s.turns == 1
    assert s.calls == 0
    assert s.tts_chars_per_min is None


def test_round_trip_through_writer_and_table(tmp_path):
    buf = io.StringIO()
    write_record(buf, json.loads(_turn("orpheus", 1.2)))
    write_record(buf, json.loads(_call("orpheus", 60, 100, 50, 10, 500)))
    table = render_table(summarise(buf.getvalue().splitlines()))
    assert "| orpheus | 1 | 1 | 1.20 s | 1.20 s | pass | 100 | 50 | 10 | 500 |" in table

    log = tmp_path / "run.jsonl"
    log.write_text(buf.getvalue(), encoding="utf-8")
    assert main([str(log)]) == 0


def test_main_with_no_logs(tmp_path, monkeypatch, capsys):
    monkeypatch.chdir(tmp_path)
    assert main([]) == 1
    assert "No log files" in capsys.readouterr().out


def test_reads_lines_from_worker_logs():
    lines = [
        "2026-12-28 10:00:00 INFO phone-latency LATENCY " + _turn("orpheus", 1.1),
        "2026-12-28 10:00:01 INFO livekit.agents something else",
        "LATENCY " + _call("orpheus", 60, 100, 50, 10, 500),
    ]
    s = summarise(lines)["orpheus"]
    assert s.turns == 1
    assert s.calls == 1
