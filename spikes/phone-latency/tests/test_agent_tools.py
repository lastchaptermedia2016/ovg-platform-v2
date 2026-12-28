import pytest

pytest.importorskip("livekit.agents")

from livekit.agents import llm  # noqa: E402
from livekit.agents.llm.tool_context import FunctionTool, ToolContext  # noqa: E402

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
