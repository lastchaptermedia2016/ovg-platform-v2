import io
import json

from latency_log import main, render_steps, render_table, summarise, summarise_text, write_record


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


# Cloud logs. On LiveKit Cloud the job's log records are JSON objects with the
# LATENCY record escaped inside "message", collected per session (Agent insights).


def _job_log_line(record: str) -> str:
    """One line as a LiveKit Cloud job writes it (JsonFormatter), with the job fields it adds."""
    return json.dumps(
        {
            "message": "LATENCY " + record,
            "level": "INFO",
            "name": "phone-latency",
            "job_id": "AJ_qVcd9k8qZj2r",
            "room": "call-_+27000000000_wxmUfFhAov89",
            "room_id": "RM_HvnRfTLLHbuP",
            "agent_name": "latency-spike",
            "pid": 21,
            "code.file.path": "/app/agent.py",
            "code.function.name": "_record",
            "code.line.number": 73,
            "timestamp": "2026-12-28T16:17:40.120000+00:00",
        }
    )


def _timed_turn(t, v2v, eot=0.5, stt=0.2, ttft=0.3, ttfb=0.4, voice="orpheus", call="cloud1"):
    return json.dumps(
        {
            "type": "turn",
            "call": call,
            "voice": voice,
            "t": t,
            "end_of_turn_delay": eot,
            "transcription_delay": stt,
            "llm_ttft": ttft,
            "tts_ttfb": ttfb,
            "voice_to_voice": v2v,
        }
    )


def test_reads_the_record_inside_a_livekit_json_log_line():
    lines = [
        _job_log_line(_timed_turn(1.0, 1.4)),
        _job_log_line(_call("orpheus", 60, 100, 50, 10, 500)),
    ]
    s = summarise(lines)["orpheus"]
    assert (s.turns, s.calls, s.median_v2v) == (1, 1, 1.4)


def test_skips_worker_lines_that_only_mention_the_agent_name():
    # Pierre's cloud.jsonl: "latency-spike" matched a search for LATENCY, but these hold no timings.
    worker = json.dumps(
        {
            "message": "received job request",
            "level": "INFO",
            "name": "livekit.agents",
            "agent_name": "latency-spike",
            "room": "call-_+27000000000_wxmUfFhAov89",
            "pid": 1,
            "timestamp": "2026-12-28T16:17:22.894175+00:00",
        }
    )
    assert summarise([worker]) == {}


def test_reads_records_from_a_pretty_printed_json_document():
    # `lk analytics session logs --json` and the Agent insights download (OTLP logs.json)
    # can span many lines; the record is a string somewhere inside.
    doc = {
        "resourceLogs": [
            {
                "scopeLogs": [
                    {
                        "logRecords": [
                            {"body": {"stringValue": "LATENCY " + _timed_turn(1.0, 1.2)}, "severityText": "INFO"},
                            {"body": {"stringValue": "agent started"}},
                            {"body": {"stringValue": "LATENCY " + _timed_turn(2.0, 1.6)}},
                        ]
                    }
                ]
            }
        ]
    }
    s = summarise_text(json.dumps(doc, indent=2))["orpheus"]
    assert s.turns == 2 and s.median_v2v == 1.4


def test_the_same_record_in_two_files_counts_once(tmp_path, capsys):
    a = tmp_path / "agent-logs.jsonl"
    b = tmp_path / "session.json"
    a.write_text(_job_log_line(_timed_turn(1.0, 1.4)) + "\n", encoding="utf-8")
    b.write_text("LATENCY " + _timed_turn(1.0, 1.4) + "\n" + "LATENCY " + _timed_turn(2.0, 2.0) + "\n", encoding="utf-8")
    assert main([str(a), str(b)]) == 0
    out = capsys.readouterr().out
    assert "| orpheus | 0 | 2 |" in out
    assert f"{a}: 1 record" in out and f"{b}: 2 records" in out


def test_says_when_a_file_holds_no_records(tmp_path, capsys):
    log = tmp_path / "cloud.jsonl"
    log.write_text('{"message": "registered worker", "agent_name": "latency-spike"}\n', encoding="utf-8")
    assert main([str(log)]) == 1
    out = capsys.readouterr().out
    assert f"{log}: 0 records" in out and "No LATENCY records" in out


def test_breaks_each_turn_down_by_step():
    lines = [
        _timed_turn(1.0, 1.0, eot=0.4, stt=0.1, ttft=0.2, ttfb=0.3),
        _timed_turn(2.0, 2.0, eot=0.6, stt=0.3, ttft=0.9, ttfb=0.5),
        _timed_turn(3.0, 1.5, eot=0.5, stt=0.2, ttft=0.4, ttfb=0.4),
    ]
    s = summarise(lines)["orpheus"]
    assert s.steps["end_of_turn_delay"] == (3, 0.5, 0.6)
    assert s.steps["transcription_delay"] == (3, 0.2, 0.3)
    assert s.steps["llm_ttft"] == (3, 0.4, 0.9)
    assert s.steps["tts_ttfb"] == (3, 0.4, 0.5)
    assert s.steps["voice_to_voice"] == (3, 1.5, 2.0)
    table = render_steps(summarise(lines))
    assert "| orpheus | LLM first token | 3 | 0.40 s | 0.90 s |" in table
    assert "| orpheus | End of turn | 3 | 0.50 s | 0.60 s |" in table


def test_a_step_missing_from_some_turns_counts_only_where_it_was_measured():
    lines = [_timed_turn(1.0, 1.0, eot=None), _timed_turn(2.0, 1.2, eot=0.7)]
    assert summarise(lines)["orpheus"].steps["end_of_turn_delay"] == (1, 0.7, 0.7)


def test_reads_a_record_formatted_by_livekits_own_json_formatter():
    # The formatter LiveKit Cloud uses for each job's log file (livekit.agents.cli.log).
    import logging

    from livekit.agents.cli.log import JsonFormatter

    record = logging.LogRecord("phone-latency", logging.INFO, "/app/agent.py", 73, "%s%s", ("LATENCY ", _timed_turn(1.0, 1.3)), None)
    record.room = "call-_+27000000000_x"
    line = JsonFormatter().format(record)
    assert '\\"voice_to_voice\\"' in line  # the record really is escaped inside "message"
    assert summarise([line])["orpheus"].median_v2v == 1.3


def test_reads_a_file_saved_by_powershell_redirection(tmp_path, capsys):
    # PowerShell's `>` writes UTF-16 with a byte order mark; cmd writes UTF-8.
    log = tmp_path / "cloud.json"
    log.write_text(_job_log_line(_timed_turn(1.0, 1.4)) + "\n", encoding="utf-16")
    bom8 = tmp_path / "cloud8.json"
    bom8.write_text(_job_log_line(_timed_turn(2.0, 1.6)) + "\n", encoding="utf-8-sig")
    assert main([str(log), str(bom8)]) == 0
    assert "| orpheus | 0 | 2 |" in capsys.readouterr().out
