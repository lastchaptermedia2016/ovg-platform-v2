import { describe, it, expect } from 'vitest';
import { repairWavHeader } from './wav-header';

/**
 * Build a minimal well-formed WAV: RIFF header + fmt chunk (PCM, mono,
 * 24kHz, 16-bit) + data chunk with the given payload.
 */
function makeWav(payload: Buffer, opts?: { riffSize?: number; dataSize?: number }): Buffer {
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0); // PCM
  fmt.writeUInt16LE(1, 2); // mono
  fmt.writeUInt32LE(24000, 4); // sample rate
  fmt.writeUInt32LE(24000 * 2, 8); // byte rate
  fmt.writeUInt16LE(2, 12); // block align
  fmt.writeUInt16LE(16, 14); // bits per sample

  const dataSize = opts?.dataSize ?? payload.length;
  const dataHeader = Buffer.alloc(8);
  dataHeader.write('data', 0, 'latin1');
  dataHeader.writeUInt32LE(dataSize, 4);

  const body = Buffer.concat([
    Buffer.from('fmt ', 'latin1'),
    (() => { const b = Buffer.alloc(4); b.writeUInt32LE(16); return b; })(),
    fmt,
    dataHeader,
    payload,
  ]);

  // RIFF size = bytes after the 8-byte RIFF header = WAVE tag (4) + body.
  const riffSize = opts?.riffSize ?? body.length + 4;
  const riffHeader = Buffer.alloc(8);
  riffHeader.write('RIFF', 0, 'latin1');
  riffHeader.writeUInt32LE(riffSize, 4);
  const wave = Buffer.from('WAVE', 'latin1');

  return Buffer.concat([riffHeader, wave, body]);
}

describe('repairWavHeader — streaming WAV size repair', () => {
  it('leaves a fully valid WAV untouched (same buffer, no copies)', () => {
    const payload = Buffer.from([0x01, 0x02, 0x03, 0x04]);
    const wav = makeWav(payload);
    const result = repairWavHeader(wav);
    expect(result).toBe(wav); // identity — nothing patched
  });

  it('repairs the RIFF size placeholder (0xFFFFFFFF) from Groq streaming output', () => {
    const payload = Buffer.alloc(100, 0x7f);
    const wav = makeWav(payload, { riffSize: 0xffffffff });
    const result = repairWavHeader(wav);

    expect(result).not.toBe(wav); // patched copy
    expect(result.length).toBe(wav.length); // payload untouched
    expect(result.readUInt32LE(4)).toBe(wav.length - 8); // actual RIFF size
    expect(result.toString('latin1', 0, 4)).toBe('RIFF');
    expect(result.toString('latin1', 8, 12)).toBe('WAVE');
    // Audio data byte-identical after the 44-byte canonical header
    expect(result.subarray(44)).toEqual(payload);
  });

  it('repairs an unknown-size data chunk too (streaming data length)', () => {
    const payload = Buffer.alloc(50, 0xaa);
    const wav = makeWav(payload, { dataSize: 0xffffffff });
    const result = repairWavHeader(wav);

    expect(result).not.toBe(wav);
    // data chunk starts at offset 36 (8 RIFF + 4 WAVE + 24 fmt): size at 40
    expect(result.readUInt32LE(40)).toBe(50);
  });

  it('repairs both placeholders in one pass (fully streaming file)', () => {
    const payload = Buffer.alloc(64, 0x55);
    const wav = makeWav(payload, { riffSize: 0xffffffff, dataSize: 0xffffffff });
    const result = repairWavHeader(wav);

    expect(result.readUInt32LE(4)).toBe(wav.length - 8);
    expect(result.readUInt32LE(40)).toBe(64);
  });

  it('passes non-WAV bytes through unchanged', () => {
    const json = Buffer.from('{"error":"Speech generation failed"}');
    expect(repairWavHeader(json)).toBe(json);
  });

  it('passes truncated/short buffers through unchanged', () => {
    const tiny = Buffer.from('RIFF');
    expect(repairWavHeader(tiny)).toBe(tiny);
    expect(repairWavHeader(Buffer.alloc(0))).toEqual(Buffer.alloc(0));
  });

  it('handles a wrong-but-not-placeholder RIFF size (still spec-invalid)', () => {
    const payload = Buffer.alloc(80, 0x33);
    const wav = makeWav(payload, { riffSize: 12345 });
    const result = repairWavHeader(wav);
    expect(result.readUInt32LE(4)).toBe(wav.length - 8);
  });
});
