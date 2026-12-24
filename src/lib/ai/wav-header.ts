/**
 * RIFF/WAV header repair for streaming encoders.
 *
 * Groq's Orpheus TTS (FFmpeg server-side, "Lavf6x") emits WAVs with the
 * RIFF chunk-size field set to 0xFFFFFFFF — the "unknown size" placeholder
 * used when streaming. Chromium's audio element rejects these files with a
 * decode error (surfaced in the widget as "[ChatWidget-TTS] Audio element
 * error"), because the buffered response is a complete file whose header
 * claims an impossible length.
 *
 * repairWavHeader rewrites the placeholder sizes with the actual byte
 * lengths. The audio payload is untouched — only header size fields change.
 * Non-WAV input is returned as-is, so calling this is always safe.
 *
 * @module wav-header
 */

/** 32-bit "unknown size" placeholder used by streaming RIFF writers. */
const UNKNOWN_SIZE = 0xffffffff;

/**
 * Repair a WAV buffer whose RIFF/data chunk size fields use streaming
 * placeholders. Returns the same buffer when nothing needs patching.
 */
export function repairWavHeader(buffer: Buffer): Buffer {
  if (buffer.length < 12) return buffer;
  if (buffer.toString('latin1', 0, 4) !== 'RIFF') return buffer;
  if (buffer.toString('latin1', 8, 12) !== 'WAVE') return buffer;

  let patched: Buffer | null = null;
  const writeSize = (offset: number, value: number): void => {
    if (patched === null) patched = Buffer.from(buffer);
    patched.writeUInt32LE(value, offset);
  };

  // RIFF chunk size = total file length minus the 8-byte RIFF header.
  const riffActual = buffer.length - 8;
  if (buffer.readUInt32LE(4) !== riffActual) {
    writeSize(4, riffActual);
  }

  // Walk sibling chunks starting after the WAVE tag and patch an
  // unknown-size data chunk. Walking stops at an unknown-size chunk
  // (nothing after it can be located reliably). Chunks are word-aligned.
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('latin1', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);

    if (chunkSize === UNKNOWN_SIZE) {
      if (chunkId === 'data') {
        // data payload spans to end of file
        writeSize(offset + 4, buffer.length - (offset + 8));
      }
      break;
    }

    offset += 8 + chunkSize + (chunkSize % 2);
  }

  return patched ?? buffer;
}

/**
 * Playing time of a WAV buffer in seconds: the data chunk's size divided by
 * the byte rate in the fmt chunk. Returns null for anything that is not a
 * readable PCM WAV. A data chunk that claims more bytes than the buffer holds
 * (a streaming placeholder) is measured by the bytes actually present.
 */
export function wavDurationSeconds(buffer: Buffer): number | null {
  if (buffer.length < 12) return null;
  if (buffer.toString('latin1', 0, 4) !== 'RIFF') return null;
  if (buffer.toString('latin1', 8, 12) !== 'WAVE') return null;

  let byteRate: number | null = null;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('latin1', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const payload = offset + 8;

    if (chunkId === 'fmt ' && payload + 12 <= buffer.length) {
      // fmt payload: format(2) channels(2) sampleRate(4) byteRate(4) ...
      byteRate = buffer.readUInt32LE(payload + 8);
    } else if (chunkId === 'data') {
      if (!byteRate) return null;
      const present = Math.min(chunkSize, buffer.length - payload);
      return present / byteRate;
    }

    if (chunkSize === UNKNOWN_SIZE) return null;
    offset = payload + chunkSize + (chunkSize % 2);
  }
  return null;
}
