import { i18n } from "./i18n";
import { ASR_WAV_DATA_URL_PREFIX, asrDataUrlByteLength, MAX_ASR_DATA_URL_BYTES } from "../shared/asr-limits";

const MAX_ASR_SECONDS = 180;
const MAX_ASR_RAW_BYTES = Math.floor(((MAX_ASR_DATA_URL_BYTES - ASR_WAV_DATA_URL_PREFIX.length) * 3) / 4);

export function downsampleToMono16k(audio: AudioBuffer): Float32Array {
  const ratio = audio.sampleRate / 16_000;
  const length = Math.floor(audio.length / ratio);
  const output = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const sourceIndex = Math.floor(i * ratio);
    let value = 0;
    for (let channel = 0; channel < audio.numberOfChannels; channel += 1) {
      value += audio.getChannelData(channel)[sourceIndex] ?? 0;
    }
    output[i] = value / audio.numberOfChannels;
  }
  return output;
}

export { encodePcm16Wav } from "../shared/asr-wav";

export function wavToBase64(buffer: ArrayBuffer): string {
  if (buffer.byteLength > MAX_ASR_RAW_BYTES) {
    throw new Error(i18n.t("desktopGlobal.speech.tooLarge"));
  }
  const bytes = new Uint8Array(buffer);
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)));
  }
  const base64 = btoa(parts.join(""));
  if (asrDataUrlByteLength(base64) > MAX_ASR_DATA_URL_BYTES) {
    throw new Error(i18n.t("desktopGlobal.speech.tooLarge"));
  }
  return base64;
}

export { MAX_ASR_DATA_URL_BYTES, MAX_ASR_RAW_BYTES, MAX_ASR_SECONDS };
