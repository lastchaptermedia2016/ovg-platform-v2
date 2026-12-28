"""The callback flow through a real LiveKit session, with a scripted model.

The model is scripted to do what gpt-oss did in the console call: check the
number and save it in the same reply, with two sentences glued together.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from typing import Any

import pytest

pytest.importorskip("livekit.agents")

from livekit.agents import AgentSession, llm  # noqa: E402
from livekit.agents.llm import ChatChunk, ChoiceDelta, FunctionToolCall  # noqa: E402
from livekit.agents.types import DEFAULT_API_CONNECT_OPTIONS, APIConnectOptions  # noqa: E402

from agent import StoreAgent, count_caller_turns  # noqa: E402
from callbacks import CallbackDesk, CallbackRequest  # noqa: E402

Step = list[ChatChunk]


def _text(content: str) -> ChatChunk:
    return ChatChunk(id="r", delta=ChoiceDelta(role="assistant", content=content))


def _call(name: str, call_id: str, **arguments: object) -> ChatChunk:
    tool = FunctionToolCall(name=name, arguments=json.dumps(arguments), call_id=call_id)
    return ChatChunk(id="r", delta=ChoiceDelta(role="assistant", tool_calls=[tool]))


class _ScriptedStream(llm.LLMStream):
    def __init__(self, model: llm.LLM, step: Step, **kwargs: Any) -> None:
        super().__init__(model, **kwargs)
        self._step = step

    async def _run(self) -> None:
        for chunk in self._step:
            self._event_ch.send_nowait(chunk)


class _ScriptedLLM(llm.LLM):
    def __init__(self, steps: list[Step]) -> None:
        super().__init__()
        self._steps: Iterator[Step] = iter(steps)

    def chat(
        self,
        *,
        chat_ctx: llm.ChatContext,
        tools: list[llm.Tool] | None = None,
        conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS,
        **_: Any,
    ) -> llm.LLMStream:
        step = next(self._steps, [_text("Okay.")])
        return _ScriptedStream(self, step, chat_ctx=chat_ctx, tools=tools or [], conn_options=conn_options)


class _Store:
    def __init__(self) -> None:
        self.saved: list[CallbackRequest] = []

    def save(self, request: CallbackRequest) -> None:
        self.saved.append(request)


def _outputs(session: AgentSession, name: str) -> list[dict[str, object]]:
    calls = {i.call_id: i.name for i in session.history.items if i.type == "function_call"}
    return [
        json.loads(i.output)
        for i in session.history.items
        if i.type == "function_call_output" and calls.get(i.call_id) == name
    ]


def _assistant_text(session: AgentSession) -> list[str]:
    return [i.text_content or "" for i in session.history.items if i.type == "message" and i.role == "assistant"]


async def test_a_save_in_the_read_back_reply_is_refused_and_the_next_turn_can_save() -> None:
    number = "0821156535"
    about = "wants to buy the Bosch drill"
    model = _ScriptedLLM(
        [
            # Caller gives the number: the model checks it, then tries to save in the same reply.
            [_call("check_callback_number", "c1", phone_number=number, use_caller_id=False)],
            [
                _text("Zero eight two, one one five, six five three five, does that look right?"),
                _text("Great, I'll save that for you."),
                _call("save_callback", "c2", caller_name="John", phone_number=number, about=about),
            ],
            [_text("Is that number right?")],
            # Caller says yes: now the save goes through.
            [_call("save_callback", "c3", caller_name="John", phone_number=number, about=about)],
            [_text("Thanks John, the owner will call you back.")],
        ]
    )
    store = _Store()
    desk = CallbackDesk(store=store, call_id="t", caller_number=lambda: None)
    async with model, AgentSession(llm=model) as session:
        count_caller_turns(session, desk)
        await session.start(StoreAgent(desk))

        await session.run(user_input="Zero eight two one one five six five three five.")
        first = _outputs(session, "save_callback")
        assert len(first) == 1 and first[0]["saved"] is False
        assert store.saved == []

        await session.run(user_input="Yes, that's right.")
        assert _outputs(session, "save_callback")[-1] == {"saved": True}
        assert [r.number for r in store.saved] == ["+27821156535"]

    said = _assistant_text(session)
    assert any(s.endswith("does that look right? Great, I'll save that for you.") for s in said)
    assert not any("?G" in s for s in said)
