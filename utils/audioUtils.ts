import { Blob } from '@google/genai';

export const PCM_SAMPLE_RATE = 16000; // Gemini prefers 16kHz for input
export const OUTPUT_SAMPLE_RATE = 24000; // Gemini native output

/**
 * Encodes Float32 audio data (from WebAudio) to Int16 PCM binary string (for Gemini)
 */
export function encodePCM(data: Float32Array): string {
  let binary = '';
  const l = data.length;
  for (let i = 0; i < l; i++) {
    // Convert float (-1.0 to 1.0) to int16 (-32768 to 32767)
    const s = Math.max(-1, Math.min(1, data[i]));
    const int16 = s < 0 ? s * 0x8000 : s * 0x7FFF;
    
    // Write 16-bit integer as two bytes (little-endian)
    const low = int16 & 0x00FF;
    const high = (int16 & 0xFF00) >> 8;
    binary += String.fromCharCode(low, high);
  }
  return btoa(binary);
}

/**
 * Creates a Blob object compatible with Gemini Live API input
 */
export function createAudioBlob(data: Float32Array): Blob {
  return {
    data: encodePCM(data),
    mimeType: 'audio/pcm;rate=16000',
  };
}

/**
 * Decodes base64 string to Uint8Array
 */
export function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

/**
 * Decodes raw PCM 16-bit bytes to AudioBuffer
 */
export async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number = OUTPUT_SAMPLE_RATE,
  numChannels: number = 1
): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}
