import pytest

pytest.importorskip("livekit.agents")

from livekit.agents import llm  # noqa: E402
from livekit.agents.llm.tool_context import FunctionTool, ToolContext  # noqa: E402

from collections.abc import AsyncIterable  # noqa: E402

from livekit.agents import Agent, ModelSettings  # noqa: E402
from livekit.agents.types import FlushSentinel  # noqa: E402

from agent import INSTRUCTIONS, StoreAgent, asked_since_caller_spoke  # noqa: E402
from callbacks import CallbackDesk  # noqa: E402


class _NoStore:
    def save(self, request: object) -> None:
        raise AssertionError("not used")


def _schemas() -> dict[str, dict[str, object]]:
    agent = StoreAgent(CallbackDesk(store=_NoStore(), call_id="t", caller_number=lambda: None))
    return {
        name: llm.utils.build_legacy_openai_schema(tool, internally_tagged=True)
        for name, tool in ToolContext(agent.tools).function_tools.items()
        if isinstance(tool, FunctionTool)
    }


def test_the_agent_has_the_lookup_and_callback_tools() -> None:
    assert set(_schemas()) == {"lookup_product", "check_callback_number", "save_callback"}


def test_every_tool_argument_reaches_the_model_with_a_description() -> None:
    for name, schema in _schemas().items():
        params = schema["parameters"]
        assert isinstance(params, dict)
        for arg, spec in params["properties"].items():
            assert spec.get("description"), f"{name}.{arg} has no description"


def test_instructions_forbid_a_callback_promise_before_it_is_saved() -> None:
    assert "Only once save_callback answers saved true" in INSTRUCTIONS
    assert "never put two questions in one reply" in INSTRUCTIONS


def _chunk(content: str | None = None, tool: str | None = None) -> llm.ChatChunk:
    calls = [llm.FunctionToolCall(name=tool, arguments="{}", call_id="c1")] if tool else []
    return llm.ChatChunk(id="r1", delta=llm.ChoiceDelta(role="assistant", content=content, tool_calls=calls))


async def test_the_model_text_reaches_speech_and_history_with_its_sentences_apart(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def fake_llm_node(
        agent: Agent, chat_ctx: llm.ChatContext, tools: list[llm.Tool], model_settings: ModelSettings
    ) -> AsyncIterable[llm.ChatChunk | str | FlushSentinel]:
        for chunk in (_chunk("It's in "), _chunk("stock."), _chunk(tool="save_callback"), _chunk("Would you like it?")):
            yield chunk

    monkeypatch.setattr(Agent.default, "llm_node", fake_llm_node)
    agent = StoreAgent(CallbackDesk(store=_NoStore(), call_id="t", caller_number=lambda: None))
    text = ""
    calls: list[str] = []
    async for chunk in agent.llm_node(llm.ChatContext(), [], ModelSettings()):
        assert isinstance(chunk, llm.ChatChunk) and chunk.delta is not None
        text += chunk.delta.content or ""
        calls += [c.name for c in chunk.delta.tool_calls]
    assert text == "It's in stock. Would you like it?"
    assert calls == ["save_callback"]


async def _spoken(agent: StoreAgent, chat_ctx: llm.ChatContext, steps: list[llm.ChatChunk]) -> tuple[str, list[str]]:
    async def fake_llm_node(
        agent: Agent, chat_ctx: llm.ChatContext, tools: list[llm.Tool], model_settings: ModelSettings
    ) -> AsyncIterable[llm.ChatChunk | str | FlushSentinel]:
        for chunk in steps:
            yield chunk

    text, calls = "", []
    original = Agent.default.llm_node
    Agent.default.llm_node = fake_llm_node  # type: ignore[method-assign,assignment]
    try:
        async for chunk in agent.llm_node(chat_ctx, [], ModelSettings()):
            assert isinstance(chunk, llm.ChatChunk) and chunk.delta is not None
            text += chunk.delta.content or ""
            calls += [c.name for c in chunk.delta.tool_calls]
    finally:
        Agent.default.llm_node = original  # type: ignore[method-assign]
    return text, calls


def _agent() -> StoreAgent:
    return StoreAgent(CallbackDesk(store=_NoStore(), call_id="t", caller_number=lambda: None))


async def test_a_reply_stops_after_its_question_but_keeps_its_tool_calls() -> None:
    steps = [_chunk("Zero two six. Is that correct?"), _chunk(" Yes."), _chunk(tool="save_callback")]
    assert await _spoken(_agent(), llm.ChatContext(), steps) == ("Zero two six. Is that correct?", ["save_callback"])


async def test_after_the_question_the_next_step_of_the_reply_says_nothing() -> None:
    ctx = llm.ChatContext()
    ctx.add_message(role="user", content="Zero two six.")
    ctx.add_message(role="assistant", content="Zero two six. Is that correct?")
    assert asked_since_caller_spoke(ctx) is True
    assert await _spoken(_agent(), ctx, [_chunk("Please wait for confirmation.")]) == ("", [])


def test_a_question_before_the_caller_last_spoke_does_not_count() -> None:
    ctx = llm.ChatContext()
    ctx.add_message(role="assistant", content="Is that correct?")
    ctx.add_message(role="user", content="Yes.")
    assert asked_since_caller_spoke(ctx) is False


async def test_a_no_to_the_read_back_tells_the_model_not_to_read_it_again() -> None:
    desk = CallbackDesk(store=_NoStore(), call_id="t", caller_number=lambda: None)
    desk.note_caller_turn("Zero eight two one two three four five six seven.")
    desk.check_number("082 123 4567", use_caller_id=False)
    agent = StoreAgent(desk)
    ctx = llm.ChatContext()
    await agent.on_user_turn_completed(ctx, llm.ChatMessage(role="user", content=["No."]))
    notes = [i.text_content or "" for i in ctx.items if i.type == "message" and i.role == "system"]
    assert len(notes) == 1 and "don't read it again" in notes[0].lower()

    other = llm.ChatContext()
    await agent.on_user_turn_completed(other, llm.ChatMessage(role="user", content=["Yes."]))
    assert other.items == []


def test_instructions_say_to_wait_for_the_callers_answer_before_saving() -> None:
    assert "and stop there. Don't call save_callback in that same reply." in INSTRUCTIONS
    assert "never answer it yourself" in INSTRUCTIONS


def test_latency_records_reach_the_log_when_the_worker_keeps_only_warnings(monkeypatch) -> None:
    # A deployed worker sets the root level from LIVEKIT_LOG_LEVEL (info by default).
    # The timing records are the point of the spike, so they mustn't depend on it.
    import io
    import logging

    import agent

    seen: list[str] = []

    class _Keep(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            seen.append(record.getMessage())

    root = logging.getLogger()
    handler = _Keep()
    monkeypatch.setattr(root, "level", logging.WARNING)
    root.addHandler(handler)
    try:
        agent._record(io.StringIO(), {"type": "turn", "call": "c", "voice": "orpheus", "voice_to_voice": 1.2})
    finally:
        root.removeHandler(handler)
    assert seen == ['LATENCY {"type":"turn","call":"c","voice":"orpheus","voice_to_voice":1.2}']


def test_a_latency_record_is_logged_even_if_the_file_write_fails() -> None:
    import io
    import logging

    import agent

    seen: list[str] = []

    class _Keep(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            seen.append(record.getMessage())

    closed = io.StringIO()
    closed.close()
    handler = _Keep()
    logging.getLogger().addHandler(handler)
    try:
        agent._record(closed, {"type": "call", "call": "c", "voice": "orpheus", "seconds": 60})
    finally:
        logging.getLogger().removeHandler(handler)
    assert seen and seen[0].startswith("LATENCY ")
