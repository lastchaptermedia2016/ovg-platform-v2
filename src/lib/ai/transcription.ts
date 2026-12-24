/**
 * The audio length Whisper reports in a verbose_json transcription, in
 * seconds, or null when it is missing. groq-sdk types a transcription as
 * { text } only, so the field is read through an unknown guard.
 */
export function transcriptionSeconds(transcription: unknown): number | null {
  if (typeof transcription !== 'object' || transcription === null || !('duration' in transcription)) {
    return null;
  }
  const duration = transcription.duration;
  return typeof duration === 'number' && Number.isFinite(duration) && duration >= 0 ? duration : null;
}
