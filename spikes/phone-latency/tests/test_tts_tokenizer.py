import pytest

pytest.importorskip("livekit.agents")

from tts_tokenizer import TtsSentenceTokenizer  # noqa: E402


@pytest.mark.asyncio
async def test_stream_never_emits_more_than_200_characters():
    tok = TtsSentenceTokenizer()
    stream = tok.stream()
    text = "Sure. " + "The drill costs R1 899 and is in stock, " * 12 + "anything else?"
    for i in range(0, len(text), 7):
        stream.push_text(text[i : i + 7])
    stream.end_input()
    pieces = [t.token async for t in stream]
    assert pieces
    assert all(len(p) <= 200 for p in pieces)
    assert all("R1 899" in p or "R1" not in p for p in pieces)


async def _tokens(text: str, chunk: int = 5, flush_at: int | None = None) -> list[str]:
    stream = TtsSentenceTokenizer().stream()
    for i in range(0, len(text), chunk):
        if flush_at is not None and i == flush_at:
            stream.flush()
        stream.push_text(text[i : i + chunk])
    stream.end_input()
    return [t.token async for t in stream]


@pytest.mark.asyncio
async def test_pieces_join_back_into_the_reply_with_its_spaces() -> None:
    # The transcript is the pieces joined as they come out, so a piece after
    # the first must carry the space that separated it ("in stock.Would").
    text = (
        "We have Dulux Weatherguard exterior paint, 20 litre, white for R2 399, and it's in stock. "
        "Would you like the owner to call you back about that?"
    )
    pieces = await _tokens(text)
    assert len(pieces) >= 2
    assert "".join(pieces) == text


@pytest.mark.asyncio
async def test_a_flush_between_two_parts_still_leaves_a_space() -> None:
    pieces = await _tokens("Could you tell me the product name you're looking for?", flush_at=None)
    more = TtsSentenceTokenizer().stream()
    more.push_text("Sure, the drill is in stock.")
    more.flush()
    more.push_text("Anything else I can check for you today?")
    more.end_input()
    joined = "".join([t.token async for t in more])
    assert joined == "Sure, the drill is in stock. Anything else I can check for you today?"
    assert pieces[0].startswith("Could")


@pytest.mark.asyncio
async def test_pieces_stay_within_the_tts_limit_once_trimmed() -> None:
    pieces = await _tokens("Sure. " + "The drill costs R1 899 and is in stock, " * 12 + "anything else?", chunk=7)
    assert all(len(p.strip()) <= 200 for p in pieces)
