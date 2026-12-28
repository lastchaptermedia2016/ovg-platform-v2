"""A LiveKit sentence tokenizer that never hands TTS more than 200 characters."""

from __future__ import annotations

from livekit.agents import tokenize
from livekit.agents.tokenize.tokenizer import SentenceStream

from splitter import MAX_CHARS, split_for_tts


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
        # max_token_len stops the stream from joining short sentences past the limit.
        return tokenize.BufferedSentenceStream(
            tokenizer=self._split,
            min_token_len=self._min_sentence_len,
            min_ctx_len=self._stream_context_len,
            max_token_len=self._limit,
        )
