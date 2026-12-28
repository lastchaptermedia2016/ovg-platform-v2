"""The callback flow through a real LiveKit session, with a scripted model.

The model is scripted to do what gpt-oss did in the console calls: save in the
same reply as the read-back, answer its own question, ask twice, try to save
a number the caller said was wrong, and make up a digit.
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


def _session_parts(steps: list[Step]) -> tuple[_ScriptedLLM, _Store, CallbackDesk]:
    store = _Store()
    return _ScriptedLLM(steps), store, CallbackDesk(store=store, call_id="t", caller_number=lambda: None)


async def test_the_console_call_ends_on_the_question_acts_on_a_no_and_saves_after_a_yes() -> None:
    about = "wants to buy the Bosch drill"
    model, store, desk = _session_parts(
        [
            # Caller gives a number: the model checks it, reads it back, answers for the caller and saves.
            [_call("check_callback_number", "c1", phone_number="082 115 6535", use_caller_id=False)],
            [
                _text("Zero eight two, one one five, six five three five. Is that correct?"),
                _text("Yes."),
                _call("save_callback", "c2", caller_name="John", phone_number="0821156535", about=about),
            ],
            [_text("Great, I'll save that for you.")],
            # Caller: "No." The model tries to save the wrong number anyway.
            [_call("save_callback", "c3", caller_name="John", phone_number="0821156535", about=about)],
            [_text("Sorry about that. What's the right number?")],
            # Caller gives the right number.
            [_call("check_callback_number", "c4", phone_number="082 521 6715", use_caller_id=False)],
            [_text("Zero eight two, five two one, six seven one five. Is that correct? Is that the correct number?")],
            # Caller: "Correct."
            [_call("save_callback", "c5", caller_name="John", phone_number="0825216715", about=about)],
            [_text("Thanks John, the owner will call you back.")],
        ]
    )
    async with model, AgentSession(llm=model) as session:
        count_caller_turns(session, desk)
        await session.start(StoreAgent(desk))

        await session.run(user_input="Zero eight two one one five six five three five.")
        assert [o["saved"] for o in _outputs(session, "save_callback")] == [False]
        assert _assistant_text(session)[-1] == "Zero eight two, one one five, six five three five. Is that correct?"

        await session.run(user_input="No.")
        refused = _outputs(session, "save_callback")[-1]
        assert refused["saved"] is False and "wrong" in str(refused["problem"])

        await session.run(user_input="Zero eight two five two one six seven one five.")
        assert _assistant_text(session)[-1] == "Zero eight two, five two one, six seven one five. Is that correct?"

        await session.run(user_input="Correct.")
        assert _outputs(session, "save_callback")[-1] == {"saved": True}

    assert [r.number for r in store.saved] == ["+27825216715"]
    said = " ".join(_assistant_text(session))
    assert "Yes." not in said and "Great, I'll save" not in said


async def test_a_number_with_digits_the_caller_never_said_is_refused() -> None:
    model, store, desk = _session_parts(
        [
            [_call("check_callback_number", "c1", phone_number="026 2675 431", use_caller_id=False)],
            [_text("Could you say the whole number again?")],
        ]
    )
    async with model, AgentSession(llm=model) as session:
        count_caller_turns(session, desk)
        await session.start(StoreAgent(desk))
        await session.run(user_input="Oh, I two six six seven five four three one.")
    checked = _outputs(session, "check_callback_number")
    assert checked[0]["ok"] is False and "0 2 6 6 7 5 4 3 1" in str(checked[0]["problem"])
    assert store.saved == []
