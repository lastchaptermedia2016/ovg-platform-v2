import pytest

pytest.importorskip("livekit.agents")

from livekit.agents import llm  # noqa: E402
from livekit.agents.llm.tool_context import FunctionTool, ToolContext  # noqa: E402

from collections.abc import AsyncIterable  # noqa: E402

from livekit.agents import Agent, ModelSettings  # noqa: E402
from livekit.agents.types import FlushSentinel  # noqa: E402

from agent import INSTRUCTIONS, StoreAgent  # noqa: E402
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
        for chunk in (_chunk("does that look "), _chunk("right?"), _chunk(tool="save_callback"), _chunk("Great, saved.")):
            yield chunk

    monkeypatch.setattr(Agent.default, "llm_node", fake_llm_node)
    agent = StoreAgent(CallbackDesk(store=_NoStore(), call_id="t", caller_number=lambda: None))
    text = ""
    calls: list[str] = []
    async for chunk in agent.llm_node(llm.ChatContext(), [], ModelSettings()):
        assert isinstance(chunk, llm.ChatChunk) and chunk.delta is not None
        text += chunk.delta.content or ""
        calls += [c.name for c in chunk.delta.tool_calls]
    assert text == "does that look right? Great, saved."
    assert calls == ["save_callback"]


def test_instructions_say_to_wait_for_the_callers_answer_before_saving() -> None:
    assert "wait for their answer" in INSTRUCTIONS
