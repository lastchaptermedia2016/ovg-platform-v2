"""Phase 1 latency spike: a throwaway phone agent for a pretend hardware store.

Run:  python agent.py dev        (VOICE=orpheus, the default)
      VOICE=aura2 python agent.py dev

Not imported by the Next.js app. See README.md.
"""

from __future__ import annotations

import json
import logging
import os
import time
import uuid
from collections.abc import AsyncIterable
from pathlib import Path
from typing import TextIO

from dotenv import load_dotenv
from livekit import rtc
from livekit.agents import (
    Agent,
    AgentServer,
    AgentSession,
    ConversationItemAddedEvent,
    JobContext,
    JobProcess,
    ModelSettings,
    RunContext,
    TurnHandlingOptions,
    cli,
    function_tool,
    inference,
    llm,
    tts,
)
from livekit.agents.llm import ChatMessage
from livekit.agents.types import FlushSentinel
from livekit.plugins import groq, silero

from callbacks import CallbackDesk, JsonlCallbackStore, classify_answer, mask_number, sip_caller_number
from catalog import load_products
from keyterms import build_keyterms
from latency_log import LOG_MARKER, to_line, write_record
from lookup import lookup, to_tool_json
from spoken_text import OneQuestion, SpokenTextJoiner
from tts_tokenizer import TtsSentenceTokenizer
from turn_settings import endpointing_from_env

load_dotenv()

HERE = Path(__file__).parent
LOG_DIR = HERE / "logs"
# Names and phone numbers: personal data, kept out of git and out of the logs.
CALLBACKS = JsonlCallbackStore(HERE / "callbacks" / "requests.jsonl")
# The catalog shape phase 2 returns, so a live store can replace this file.
PRODUCTS = load_products(HERE / "products.json")
# Brand and product names the speech-to-text should expect to hear.
KEYTERMS = build_keyterms(PRODUCTS)
ENDPOINTING = endpointing_from_env(os.environ)
VOICE = os.environ.get("VOICE", "orpheus").strip().lower()
if VOICE not in ("orpheus", "aura2"):
    raise SystemExit("VOICE must be orpheus or aura2")

logger = logging.getLogger("phone-latency")
# The timing records are what this spike exists for, so they don't depend on
# the worker's level (LIVEKIT_LOG_LEVEL, info by default on LiveKit Cloud).
logger.setLevel(logging.INFO)


def _record(stream: TextIO, record: dict[str, object]) -> None:
    """Keep one timing record: as a log line, and in the local file.

    On LiveKit Cloud the log line is the copy that counts. Cloud collects each
    job's log records per session (Agent insights), and `lk analytics session
    logs` gets them back. The file stays in the container, so it's only read on
    laptop runs, and a failed write there mustn't cost the log line.
    """
    logger.info("%s%s", LOG_MARKER, to_line(record))
    try:
        write_record(stream, record)
    except (OSError, ValueError) as err:
        logger.warning("couldn't write the local latency file: %s", type(err).__name__)

INSTRUCTIONS = """You are the phone assistant for Oak Street Hardware, a hardware store.
You are an AI assistant and you say so if asked.
Keep every reply to one or two short sentences, the way a person talks on the phone.
Use lookup_product for any question about a product, price or stock. Never guess a price or a stock level.
lookup_product answers with an outcome:
- in_stock: say the product's full name, its price and that it's in stock. If matched_every_word is false, \
the caller asked for something slightly different, so name what you found and ask if that's the one they mean.
- out_of_stock: the store carries it but has none right now. Say so, with the product's full name.
- no_match: nothing matched what you heard, usually because the line misheard the name. \
Never say it's out of stock and never say the store doesn't carry it. \
If closest lists a product, ask if they mean that one, by its full name. \
Otherwise ask them to say the name again or spell the brand.
Say prices in rand, for example "eighteen ninety-nine rand".
Ask one question at a time and end your reply on it: never put two questions in one reply, \
never say anything after your question, and never answer it yourself. Don't use dashes or brackets.
You can't take payment or place orders. When the caller wants to buy, or asks to be called back, take a callback:
1. Ask for their name.
2. Find the number to call. First call check_callback_number with use_caller_id true. If it gives a read_back, \
read it to them and ask if that's the best number to reach them on. If it fails, or they want another number, ask for it.
3. Call check_callback_number with the digits exactly as the caller said them. Never add or guess a digit. \
If it fails, ask them to say the whole number again. If it works, read read_back to them exactly, ask if it's right \
and stop there. Don't call save_callback in that same reply.
4. When they say it's right, call save_callback. If they say it's wrong, don't read that number again: \
ask them for the right number and go back to step 3.
Only once save_callback answers saved true, say the owner will call them back. Never promise a call before that."""


class StoreAgent(Agent):
    def __init__(self, desk: CallbackDesk) -> None:
        super().__init__(instructions=INSTRUCTIONS)
        self._desk = desk

    async def on_user_turn_completed(self, turn_ctx: llm.ChatContext, new_message: llm.ChatMessage) -> None:
        # The caller said no to the number just read back. Saving is refused
        # anyway, but with no tool call in the way the model tends to read the
        # same number again, so say it plainly for this reply.
        if self._desk.awaiting_answer and classify_answer(new_message.text_content or "") == "no":
            turn_ctx.add_message(
                role="system",
                content=[
                    "The caller said the number you read back is wrong. Don't read it again. "
                    "Ask them to say the right number."
                ],
            )

    async def llm_node(
        self, chat_ctx: llm.ChatContext, tools: list[llm.Tool], model_settings: ModelSettings
    ) -> AsyncIterable[llm.ChatChunk | str | FlushSentinel]:
        # Every word the agent says passes here on its way to the voice and
        # the history: glued sentences get their space back, and the reply
        # ends on its first question, also across the tool steps of one reply.
        joiner = SpokenTextJoiner()
        one_question = OneQuestion(already_asked=asked_since_caller_spoke(chat_ctx))
        async for chunk in Agent.default.llm_node(self, chat_ctx, tools, model_settings):
            if isinstance(chunk, str):
                yield one_question.feed(joiner.feed(chunk))
                continue
            if isinstance(chunk, llm.ChatChunk) and chunk.delta is not None and chunk.delta.content:
                chunk.delta.content = one_question.feed(joiner.feed(chunk.delta.content))
            yield chunk

    @function_tool()
    async def lookup_product(
        self,
        context: RunContext,
        query: str,
    ) -> str:
        """Look up a product's price and stock in the store.

        Args:
            query: The product words the caller used, brand included, e.g. "Bosch cordless drill".
        """
        return to_tool_json(lookup(PRODUCTS, query))

    @function_tool()
    async def check_callback_number(
        self,
        context: RunContext,
        phone_number: str,
        use_caller_id: bool = False,
    ) -> str:
        """Check a callback number and get how to read it back to the caller.

        Args:
            phone_number: The number as the caller said it, e.g. "082 123 4567". Empty when use_caller_id is true.
            use_caller_id: True to use the number the caller is phoning from.
        """
        return json.dumps(self._desk.check_number(phone_number, use_caller_id))

    @function_tool()
    async def save_callback(
        self,
        context: RunContext,
        caller_name: str,
        phone_number: str,
        about: str,
    ) -> str:
        """Save a callback request once the caller has confirmed the number.

        Args:
            caller_name: The caller's name as they gave it.
            phone_number: The number the caller confirmed after the read-back.
            about: What the callback is about, e.g. "wants to buy the Bosch GSB 18V drill".
        """
        result = self._desk.save(caller_name, phone_number, about)
        if self._desk.saved is not None and result.get("saved"):
            logger.info("callback saved: call %s, number %s", self._desk.saved.call_id, mask_number(self._desk.saved.number))
        return json.dumps(result)


def asked_since_caller_spoke(chat_ctx: llm.ChatContext) -> bool:
    """Whether the agent has already asked a question in its reply to the caller's last turn."""
    for item in reversed(chat_ctx.items):
        if item.type == "message" and item.role == "user":
            return False
        if item.type == "message" and item.role == "assistant" and "?" in (item.text_content or ""):
            return True
    return False


def count_caller_turns(session: AgentSession, desk: CallbackDesk) -> None:
    """Tell the desk what the caller said, each time they speak.

    LiveKit adds the caller's message to the conversation before it runs any
    tool for the reply, for spoken and typed turns alike, so the desk knows
    the digits said and the answer to a read-back before the model acts on them.
    """

    def _on_item(ev: ConversationItemAddedEvent) -> None:
        if isinstance(ev.item, ChatMessage) and ev.item.role == "user":
            desk.note_caller_turn(ev.item.text_content or "")

    session.on("conversation_item_added", _on_item)


def _make_tts() -> tts.TTS:
    if VOICE == "aura2":
        # Aura-2 streams, so it needs no sentence adapter.
        return inference.TTS("deepgram/aura-2", voice=os.environ.get("AURA_VOICE", "athena"))
    # Orpheus doesn't stream and rejects text over 200 characters, so wrap it
    # in a stream adapter that feeds it one short piece at a time.
    return tts.StreamAdapter(
        tts=groq.TTS(model="canopylabs/orpheus-v1-english", voice=os.environ.get("ORPHEUS_VOICE", "autumn")),
        sentence_tokenizer=TtsSentenceTokenizer(),
    )


server = AgentServer()


def prewarm(proc: JobProcess) -> None:
    proc.userdata["vad"] = silero.VAD.load()


server.setup_fnc = prewarm


@server.rtc_session(agent_name="latency-spike")
async def entrypoint(ctx: JobContext) -> None:
    call_id = uuid.uuid4().hex[:12]
    LOG_DIR.mkdir(exist_ok=True)
    log_file = (LOG_DIR / f"{time.strftime('%Y%m%d')}-{VOICE}.jsonl").open("a", encoding="utf-8")
    started = time.time()
    pending_user: dict[str, float] = {}

    def _caller_number() -> str | None:
        return sip_caller_number(
            (p.kind == rtc.ParticipantKind.PARTICIPANT_KIND_SIP, p.attributes)
            for p in ctx.room.remote_participants.values()
        )

    desk = CallbackDesk(store=CALLBACKS, call_id=call_id, caller_number=_caller_number)

    session: AgentSession = AgentSession(
        stt=inference.STT("deepgram/nova-3", language="en"),
        llm=groq.LLM(model="openai/gpt-oss-120b", reasoning_effort="low"),
        tts=_make_tts(),
        vad=ctx.proc.userdata["vad"],
        turn_handling=TurnHandlingOptions(
            turn_detection=inference.TurnDetector(),
            endpointing=ENDPOINTING,
            preemptive_generation={"enabled": True},
        ),
        stt_context_options={"keyterms": KEYTERMS},
    )

    @session.on("conversation_item_added")
    def _on_item(ev: ConversationItemAddedEvent) -> None:
        item = ev.item
        if not isinstance(item, ChatMessage):
            return
        m = item.metrics
        if item.role == "user":
            pending_user["end_of_turn_delay"] = float(m.get("end_of_turn_delay", -1))
            pending_user["transcription_delay"] = float(m.get("transcription_delay", -1))
            return
        # e2e_latency is LiveKit's own end-of-user-speech to first-agent-audio time.
        if item.role != "assistant" or "e2e_latency" not in m:
            return
        _record(
            log_file,
            {
                "type": "turn",
                "call": call_id,
                "voice": VOICE,
                "t": round(time.time(), 3),
                "end_of_turn_delay": pending_user.pop("end_of_turn_delay", None),
                "transcription_delay": pending_user.pop("transcription_delay", None),
                "llm_ttft": m.get("llm_node_ttft"),
                "tts_ttfb": m.get("tts_node_ttfb"),
                "voice_to_voice": m.get("e2e_latency"),
            },
        )

    async def _on_shutdown() -> None:
        usage = session.usage
        totals = {"llm_input_tokens": 0, "llm_cached_tokens": 0, "llm_output_tokens": 0, "tts_characters": 0}
        for u in usage.model_usage:
            if u.type == "llm_usage":
                totals["llm_input_tokens"] += u.input_tokens
                totals["llm_cached_tokens"] += u.input_cached_tokens
                totals["llm_output_tokens"] += u.output_tokens
            elif u.type == "tts_usage":
                totals["tts_characters"] += u.characters_count
        _record(
            log_file,
            {"type": "call", "call": call_id, "voice": VOICE, "seconds": round(time.time() - started, 1), **totals},
        )
        log_file.close()

    ctx.add_shutdown_callback(_on_shutdown)
    count_caller_turns(session, desk)

    await session.start(agent=StoreAgent(desk), room=ctx.room)
    await session.generate_reply(
        instructions="Greet the caller: say this is Oak Street Hardware's AI assistant and ask how you can help."
    )


if __name__ == "__main__":
    cli.run_app(server)
