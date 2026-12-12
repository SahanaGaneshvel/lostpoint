// Text-to-Speech for audio recaps. Returns an MP3 Buffer.
import { config } from './config.js';
import { spend } from './budget.js';

const VOICE_LANG = { en: 'en-IN', ta: 'ta-IN', hi: 'hi-IN' };
const MAX_BYTES = 4800; // API limit is 5000 bytes of input text

let client = null;

/** Cuts text to the API byte limit on a character boundary. */
export function clipToBytes(text, maxBytes = MAX_BYTES) {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  let out = '';
  for (const ch of text) {
    if (Buffer.byteLength(out + ch, 'utf8') > maxBytes) break;
    out += ch;
  }
  return out;
}

export async function synthesize(text, lang) {
  if (config.ai === 'mock') return Buffer.from('ID3mock', 'latin1');
  const input = clipToBytes(text);
  spend('tts_chars', [...input].length);
  if (!client) {
    const { TextToSpeechClient } = await import('@google-cloud/text-to-speech');
    client = new TextToSpeechClient();
  }
  const [res] = await client.synthesizeSpeech({
    input: { text: input },
    voice: { languageCode: VOICE_LANG[lang] || 'en-IN' },
    audioConfig: { audioEncoding: 'MP3', speakingRate: 0.95 }
  });
  return Buffer.from(res.audioContent);
}
