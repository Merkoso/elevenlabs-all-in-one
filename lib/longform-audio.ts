import { type Segment, type Take, selectedTake } from './longform';

export const WAV_RATE = 44100;
export const WAV_LIMIT = 96 * 1024 * 1024;
type Decoded = Pick<AudioBuffer, 'sampleRate' | 'length' | 'numberOfChannels' | 'getChannelData'>;

// Some decoders truncate a fractional resampling ratio, including at the
// last frame of an exact second. Keep the original PCM clock for both mixes.
const frameCounts = new WeakMap<Decoded, number>();
export const frameCount = (buffer: Decoded) => frameCounts.get(buffer) ?? buffer.length;

export function pcmOutputFrames(bytes: ArrayBuffer) {
  const view = new DataView(bytes);
  if (bytes.byteLength < 44 || view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645) return;
  let stride = 0, rate = 0;
  for (let offset = 12; offset + 8 <= bytes.byteLength; ) {
    const tag = view.getUint32(offset);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + size > bytes.byteLength) return;
    if (tag === 0x666d7420 && size >= 16) {
      if (view.getUint16(start, true) !== 1) return;
      rate = view.getUint32(start + 4, true);
      stride = view.getUint16(start + 12, true);
    } else if (tag === 0x64617461 && stride && rate && size % stride === 0) {
      return Math.round((size / stride) * WAV_RATE / rate);
    }
    offset = start + size + size % 2;
  }
}

export function decoder() {
  // Native Web Audio resamples every input to one clock. No live output,
  // autoplay permission, network access or full-project AudioBuffer.
  const context = new OfflineAudioContext(1, 1, WAV_RATE);
  return async (blob: Blob) => {
    if (!blob.size || blob.size > 24 * 1024 * 1024) throw Error('Clip empty or too large to decode safely.');
    const bytes = await blob.arrayBuffer();
    const expected = pcmOutputFrames(bytes);
    if (expected && expected > 600 * WAV_RATE) throw Error('Use clips up to 10 minutes for local editing.');
    const buffer = await context.decodeAudioData(bytes);
    if (expected && buffer.sampleRate === WAV_RATE && Math.abs(buffer.length - expected) === 1) {
      frameCounts.set(buffer, expected);
    }
    if (!buffer.length || buffer.duration > 600) throw Error('Use clips up to 10 minutes for local editing.');
    return buffer;
  };
}

function clipBounds(buffer: Decoded, take: Take) {
  const start = Math.round(take.trimStart * buffer.sampleRate / 1000);
  const end = frameCount(buffer) - Math.round(take.trimEnd * buffer.sampleRate / 1000);
  if (end <= start) throw Error('Trim would remove the entire recording.');
  return { start, end };
}

export function peaks(buffer: Decoded, count = 180) {
  const values = new Array<number>(count).fill(0);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i++) {
      const bucket = Math.floor(i * count / buffer.length);
      values[bucket] = Math.max(values[bucket], Math.abs(data[i]));
    }
  }
  return values;
}

function wavHeader(size: number) {
  const data = new ArrayBuffer(44);
  const header = new DataView(data);
  const ascii = (i: number, tag: string) => {
    for (const c of tag) header.setUint8(i++, c.charCodeAt(0));
  };
  ascii(0, 'RIFF');
  header.setUint32(4, size + 36, true);
  ascii(8, 'WAVEfmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, WAV_RATE, true);
  header.setUint32(28, WAV_RATE * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  ascii(36, 'data');
  header.setUint32(40, size, true);
  return data;
}

type Assembly = {
  decode: (id: string) => Promise<Decoded>;
  preview?: boolean;
  includeTrailingPause?: boolean;
  byteLimit?: number;
  stopped?: () => boolean;
  progress?: (done: number, total: number) => void;
};

export async function assembleWav(segments: Segment[], options: Assembly): Promise<Blob> {
  const clips = segments.filter(s => s.text.trim());
  if (!clips.length || clips.some(s => !selectedTake(s))) throw Error('Choose a take for each segment in this range.');
  const parts: Blob[] = [];
  let size = 0;
  for (const [i, segment] of clips.entries()) {
    if (options.stopped?.()) throw Error('Export cancelled.');
    const take = selectedTake(segment)!;
    const audio = await options.decode(take.id);
    if (audio.sampleRate !== WAV_RATE) throw Error('Browser could not resample this recording.');
    let { start, end } = clipBounds(audio, take);
    if (options.preview) {
      // Listen to just the edges that meet instead of replaying entire takes.
      if (i === 0) start = Math.max(start, end - 4 * WAV_RATE);
      if (i === clips.length - 1) end = Math.min(end, start + 4 * WAV_RATE);
    }
    const gap = i === clips.length - 1 && !options.includeTrailingPause
      ? 0 : Math.round(segment.pauseMs * WAV_RATE / 1000);
    const markers = (take.silences ?? []).map(({ atMs, durationMs }) => ({
      frame: Math.round(atMs * WAV_RATE / 1000),
      length: Math.round(durationMs * WAV_RATE / 1000)
    })).filter(m => m.frame > start && m.frame < end);
    const inserted = markers.reduce((sum, m) => sum + m.length, 0);
    const bytes = 2 * (end - start + gap + inserted);
    if (size + bytes + 44 > (options.byteLimit ?? WAV_LIMIT)) {
      throw Error('WAV memory limit before clip ' + (i + 1) + '. Export a shorter range.');
    }
    const pcm = new DataView(new ArrayBuffer(bytes)); // silence already zero-filled
    const channels = Array.from({ length: audio.numberOfChannels }, (_, c) => audio.getChannelData(c));
    let marker = 0, offset = 0;
    for (let n = start; n < end; n++) {
      if (markers[marker]?.frame === n) offset += markers[marker++].length;
      let sample = 0;
      for (const channel of channels) sample += channel[n] ?? 0;
      sample = Math.max(-1, Math.min(1, sample / channels.length));
      // Short ramps only at user cuts to avoid discontinuities.
      const ramp = Math.round(WAV_RATE * 0.003);
      if (take.trimStart) sample *= Math.min(1, (n - start) / ramp);
      if (take.trimEnd) sample *= Math.min(1, (end - n - 1) / ramp);
      pcm.setInt16((n - start + offset) * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
    }
    size += bytes;
    parts.push(new Blob([pcm.buffer]));
    options.progress?.(i + 1, clips.length);
  }
  return new Blob([wavHeader(size), ...parts], { type: 'audio/wav' });
}
