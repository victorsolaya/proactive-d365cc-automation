const sampleRate = 8000

/** One piece of a generated tone. A zero frequency renders silence. */
type ToneSegment = {
  frequencyHz: number
  durationSeconds: number
}

export const toneKinds = ["voicemail", "sit", "fax"] as const
export type ToneKind = (typeof toneKinds)[number]

/**
 * Tones the simulator plays into an answered call so Dynamics 365 classifies
 * the outcome. The SIT and fax tones are what drive a NotAHandset result;
 * the single beep stands in for an answering machine greeting.
 */
const tonePresets: Record<ToneKind, ToneSegment[]> = {
  voicemail: [{ frequencyHz: 1000, durationSeconds: 0.45 }],
  // Special Information Tone: three ascending bursts, ITU-T style.
  sit: [
    { frequencyHz: 950, durationSeconds: 0.33 },
    { frequencyHz: 1400, durationSeconds: 0.33 },
    { frequencyHz: 1800, durationSeconds: 0.33 },
    { frequencyHz: 0, durationSeconds: 0.1 },
  ],
  // Fax calling tone (CNG): 1100 Hz for 0.5 s every 3 s, two cycles.
  fax: [
    { frequencyHz: 1100, durationSeconds: 0.5 },
    { frequencyHz: 0, durationSeconds: 3 },
    { frequencyHz: 1100, durationSeconds: 0.5 },
    { frequencyHz: 0, durationSeconds: 3 },
  ],
}

export function isToneKind(value: string): value is ToneKind {
  return (toneKinds as readonly string[]).includes(value)
}

export function toneWav(kind: ToneKind): Uint8Array {
  return renderWav(tonePresets[kind])
}

/** Kept for the original voicemail-tone route and its SSML audio source. */
export function voicemailToneWav(): Uint8Array {
  return toneWav("voicemail")
}

function renderWav(segments: ToneSegment[]): Uint8Array {
  const sampleCounts = segments.map((segment) =>
    Math.floor(sampleRate * segment.durationSeconds)
  )
  const sampleCount = sampleCounts.reduce((total, count) => total + count, 0)
  const dataSize = sampleCount * 2
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)

  writeAscii(view, 0, "RIFF")
  view.setUint32(4, 36 + dataSize, true)
  writeAscii(view, 8, "WAVE")
  writeAscii(view, 12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeAscii(view, 36, "data")
  view.setUint32(40, dataSize, true)

  let writtenSamples = 0

  segments.forEach((segment, segmentIndex) => {
    const segmentSamples = sampleCounts[segmentIndex]

    for (let index = 0; index < segmentSamples; index += 1) {
      const amplitude = segment.frequencyHz
        ? Math.sin((2 * Math.PI * segment.frequencyHz * index) / sampleRate) *
          0.35 *
          // Fade the edges so each burst does not click.
          envelope(index, segmentSamples)
        : 0
      view.setInt16(
        44 + (writtenSamples + index) * 2,
        Math.round(amplitude * 32767),
        true
      )
    }

    writtenSamples += segmentSamples
  })

  return new Uint8Array(buffer)
}

function envelope(index: number, sampleCount: number): number {
  const fadeIn = Math.min(1, index / (sampleRate * 0.02))
  const fadeOut = Math.min(1, (sampleCount - index) / (sampleRate * 0.04))
  return Math.min(fadeIn, fadeOut)
}

function writeAscii(view: DataView, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index))
  }
}
