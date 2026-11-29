/**
 * Convert any browser-decodable audio (recorded webm/mp4, uploaded mp3/m4a/wav…)
 * into a 16 kHz, mono, 16-bit PCM WAV. The backend only accepts this format.
 */

const TARGET_SAMPLE_RATE = 16000;

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const bytesPerSample = 2;
  const dataLength = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeString = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true); // bits per sample
  writeString(36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += bytesPerSample;
  }

  return new Blob([buffer], {type: 'audio/wav'});
}

export async function toVoiceWav(
  input: Blob,
): Promise<{wav: Blob; durationSeconds: number}> {
  const AudioContextCtor =
    window.AudioContext ||
    (window as unknown as {webkitAudioContext: typeof AudioContext})
      .webkitAudioContext;
  const decodeContext = new AudioContextCtor();

  let decoded: AudioBuffer;
  try {
    decoded = await decodeContext.decodeAudioData(await input.arrayBuffer());
  } catch {
    throw new Error('Could not read this audio. Try a different file or record again.');
  } finally {
    void decodeContext.close();
  }

  // Resample to 16 kHz mono; OfflineAudioContext downmixes stereo for us.
  const frameCount = Math.ceil(decoded.duration * TARGET_SAMPLE_RATE);
  const offline = new OfflineAudioContext(1, frameCount, TARGET_SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start(0);
  const rendered = await offline.startRendering();
  const samples = rendered.getChannelData(0);

  return {
    wav: encodeWav(samples, TARGET_SAMPLE_RATE),
    durationSeconds: samples.length / TARGET_SAMPLE_RATE,
  };
}
