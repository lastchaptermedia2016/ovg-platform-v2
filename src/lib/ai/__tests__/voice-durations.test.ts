import { describe, it, expect } from 'vitest';
import { wavDurationSeconds } from '../wav-header';
import { transcriptionSeconds } from '../transcription';

function wav(dataBytes: number, byteRate: number, declared = dataBytes): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(36 + declared, 4);
  header.write('WAVE', 8, 'latin1');
  header.write('fmt ', 12, 'latin1');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(byteRate / 2, 24); // sample rate
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'latin1');
  header.writeUInt32LE(declared, 40);
  return Buffer.concat([header, Buffer.alloc(dataBytes)]);
}

describe('wavDurationSeconds', () => {
  it('is the data size over the byte rate', () => {
    expect(wavDurationSeconds(wav(48_000 * 3, 48_000))).toBe(3);
  });

  it('measures the bytes present when the header claims more (streaming placeholder)', () => {
    expect(wavDurationSeconds(wav(24_000, 48_000, 10_000_000))).toBe(0.5);
  });

  it('is null for anything that is not a WAV', () => {
    expect(wavDurationSeconds(Buffer.from('ID3 not a wav file at all'))).toBeNull();
  });
});

describe('transcriptionSeconds', () => {
  it('reads Whisper’s verbose_json duration', () => {
    expect(transcriptionSeconds({ text: 'hi', duration: 4.2 })).toBe(4.2);
  });

  it('is null when there is no usable duration', () => {
    expect(transcriptionSeconds({ text: 'hi' })).toBeNull();
    expect(transcriptionSeconds({ text: 'hi', duration: -1 })).toBeNull();
    expect(transcriptionSeconds('hi')).toBeNull();
  });
});
