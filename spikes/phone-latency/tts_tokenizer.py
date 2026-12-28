"""A LiveKit sentence tokenizer that never hands TTS more than 200 characters."""

from __future__ import annotations

from livekit.agents import tokenize
from livekit.agents.tokenize.tokenizer import SentenceStream, TokenData

from splitter import MAX_CHARS, split_for_tts


class _SpacedSentenceStream(SentenceStream):
    """Gives every piece after the first the space that came before it.

    The pieces go to TTS trimmed, which is what Orpheus wants. But LiveKit
    builds the reply's transcript, which the model reads back next turn, by
    joining the pieces as they are, so trimmed pieces ran sentences together
    ("in stock.Would you like"). The space goes on the front of a piece, not
    the end, because the last piece of a reply needs none.
    """

    def __init__(self, inner: SentenceStream) -> None:
        super().__init__()
        self._inner = inner
        self._first = True

    def push_text(self, text: str) -> None:
        self._inner.push_text(text)

    def flush(self) -> None:
        self._inner.flush()

    def end_input(self) -> None:
        self._inner.end_input()

    async def aclose(self) -> None:
        await self._inner.aclose()

    async def __anext__(self) -> TokenData:
        data = await self._inner.__anext__()
        token = data.token.strip()
        if not self._first:
            token = " " + token
        self._first = False
        return TokenData(segment_id=data.segment_id, token=token)


class TtsSentenceTokenizer(tokenize.SentenceTokenizer):
    def __init__(self, *, limit: int = MAX_CHARS, min_sentence_len: int = 20, stream_context_len: int = 10) -> None:
        self._limit = limit
        self._min_sentence_len = min_sentence_len
        self._stream_context_len = stream_context_len

    def _split(self, text: str) -> list[str]:
        return split_for_tts(text, self._limit)

    def tokenize(self, text: str, *, language: str | None = None) -> list[str]:
        return self._split(text)

    def stream(self, *, language: str | None = None) -> SentenceStream:
        # max_token_len stops the stream from joining short sentences past the
        # limit. One character is kept back for the space the piece may carry.
        return _SpacedSentenceStream(
            tokenize.BufferedSentenceStream(
                tokenizer=self._split_for_stream,
                min_token_len=self._min_sentence_len,
                min_ctx_len=self._stream_context_len,
                max_token_len=self._limit - 1,
            )
        )

    def _split_for_stream(self, text: str) -> list[str]:
        return split_for_tts(text, self._limit - 1)
