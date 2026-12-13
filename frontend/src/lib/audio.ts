/**
 * Outdoor mobile wind-filtered Push-to-Talk recorder:
 * - getUserMedia with noiseSuppression + echoCancellation + autoGainControl
 * - BiquadFilterNode highpass @ 180 Hz (wind rumble) + lowpass @ 3800 Hz (hiss)
 * - DynamicsCompressorNode for outdoor voice clarity on low-end phone mics
 * - Live 16 kHz mono 16-bit PCM streaming chunks (1,024-byte frames for Prisma v3.0 WS)
 * - Fallback 16 kHz mono WAV encoding for REST upload
 */

export interface WindFilteredRecorder {
  stop: () => Promise<{ wavBlob: Blob; durationSec: number }>;
  cancel: () => void;
}

const TARGET_SAMPLE_RATE = 16000;
const WS_PCM_CHUNK_BYTES = 1024; // 512 samples @ 16kHz 16-bit

function downsampleBuffer(samples: Float32Array, inputRate: number, outputRate: number): Float32Array {
  if (outputRate === inputRate) {
    return samples;
  }
  const ratio = inputRate / outputRate;
  const newLength = Math.max(1, Math.round(samples.length / ratio));
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < samples.length; i++) {
      accum += samples[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function encodeWav16BitMono(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  view.setUint32(8, 0x45564157, true); // 'WAVE' little-endian check below overwritten cleanly:
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export function unlockMobileAudio(audioEl: HTMLAudioElement | null): void {
  if (!audioEl) return;
  try {
    // 1-sample silent WAV unlocks autoplay permission on mobile Android/iOS browsers
    audioEl.src =
      'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
    void audioEl.play().then(() => audioEl.pause()).catch(() => undefined);
  } catch {
    // ignore
  }
}

export async function startWindFilteredRecording(
  onLevel?: (rms: number) => void,
  onPcmChunk?: (pcm16: ArrayBuffer) => void,
): Promise<WindFilteredRecorder> {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('Microphone recording is unavailable in this browser context.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      noiseSuppression: true,
      echoCancellation: true,
      autoGainControl: true,
    },
  });

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  const source = ctx.createMediaStreamSource(stream);

  // 180 Hz high-pass cuts low-frequency wind rumble
  const highPass = ctx.createBiquadFilter();
  highPass.type = 'highpass';
  highPass.frequency.value = 180;
  highPass.Q.value = 0.707;

  // 3800 Hz low-pass cuts high-frequency wind hiss while keeping speech crisp
  const lowPass = ctx.createBiquadFilter();
  lowPass.type = 'lowpass';
  lowPass.frequency.value = 3800;
  lowPass.Q.value = 0.707;

  // Gentle compressor keeps spoken words intelligible on budget phone mics
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -24;
  compressor.knee.value = 18;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.15;

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;

  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;

  const chunks: Float32Array[] = [];
  let totalSamples = 0;
  let stopped = false;
  let pendingBytes = new Uint8Array(0);

  processor.onaudioprocess = (event) => {
    if (stopped) return;
    const input = event.inputBuffer.getChannelData(0);
    const copy = new Float32Array(input.length);
    copy.set(input);
    chunks.push(copy);
    totalSamples += copy.length;

    if (onLevel) {
      let sum = 0;
      for (let i = 0; i < copy.length; i += 4) {
        sum += copy[i] * copy[i];
      }
      const rms = Math.sqrt(sum / Math.max(1, copy.length / 4));
      onLevel(Math.min(1, rms * 4.5));
    }

    if (onPcmChunk) {
      const ds = downsampleBuffer(copy, ctx.sampleRate, TARGET_SAMPLE_RATE);
      const nextBytes = new Uint8Array(pendingBytes.length + ds.length * 2);
      nextBytes.set(pendingBytes, 0);
      const view = new DataView(nextBytes.buffer);
      let pos = pendingBytes.length;
      for (let i = 0; i < ds.length; i++) {
        const s = Math.max(-1, Math.min(1, ds[i]));
        view.setInt16(pos, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        pos += 2;
      }

      let offset = 0;
      while (offset + WS_PCM_CHUNK_BYTES <= nextBytes.length) {
        const slice = nextBytes.slice(offset, offset + WS_PCM_CHUNK_BYTES);
        onPcmChunk(slice.buffer);
        offset += WS_PCM_CHUNK_BYTES;
      }
      pendingBytes = nextBytes.slice(offset);
    }
  };

  source.connect(highPass);
  highPass.connect(lowPass);
  lowPass.connect(compressor);
  compressor.connect(analyser);
  analyser.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(ctx.destination);

  const cleanup = async () => {
    stopped = true;
    try {
      processor.disconnect();
      analyser.disconnect();
      compressor.disconnect();
      lowPass.disconnect();
      highPass.disconnect();
      source.disconnect();
      silentGain.disconnect();
    } catch {
      // ignore disconnect errors
    }
    stream.getTracks().forEach((track) => track.stop());
    if (ctx.state !== 'closed') {
      await ctx.close().catch(() => undefined);
    }
  };

  return {
    stop: async () => {
      const inputRate = ctx.sampleRate;
      await cleanup();
      const merged = new Float32Array(totalSamples);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      const resampled = downsampleBuffer(merged, inputRate, TARGET_SAMPLE_RATE);
      const wavBlob = encodeWav16BitMono(resampled, TARGET_SAMPLE_RATE);
      const durationSec = resampled.length / TARGET_SAMPLE_RATE;
      return { wavBlob, durationSec };
    },
    cancel: () => {
      void cleanup();
    },
  };
}
