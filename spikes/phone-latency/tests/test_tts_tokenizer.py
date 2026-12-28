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
