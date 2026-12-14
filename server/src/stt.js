// Speech-to-Text streaming bridge, one per live session.
// Google closes a streaming request after about 5 minutes, so a new stream is opened every
// STT_RESTART_MS (default 4.5 min). New audio goes to the new stream at once; the old stream
// is ended (not destroyed) so it still delivers final results for audio it already received.
import { config } from './config.js';
import { spend } from './budget.js';

// LINEAR16 at 16 kHz mono = 32000 bytes a second of audio.
const BYTES_PER_SECOND = 32000;

let client = null;
async function getClient() {
  if (!client) {
    const speech = await import('@google-cloud/speech');
    client = new speech.default.SpeechClient();
  }
  return client;
}

/**
 * @param {object} opts
 * @param {string[]} opts.phrases  key terms used as phrase hints
 * @param {(c:{text:string,isFinal:boolean})=>void} opts.onCaption
 * @param {(err:Error)=>void} [opts.onError]
 */
export function createCaptionStream({ phrases = [], onCaption, onError = () => {} }) {
  let current = null;
  let restartTimer = null;
  let idleTimer = null;
  let closed = false;
  let opening = null;
  let sttBytes = 0;
  let capWarned = false;

  async function open() {
    if (config.ai === 'mock') {
      current = mockStream(onCaption);
      return;
    }
    const speech = await getClient();
    const stream = speech.streamingRecognize({
      config: {
        encoding: 'LINEAR16',
        sampleRateHertz: 16000,
        languageCode: config.sttLanguage,
        model: config.sttModel,
        enableAutomaticPunctuation: true,
        speechContexts: phrases.length ? [{ phrases: phrases.slice(0, 500), boost: 10 }] : []
      },
      interimResults: true
    });
    stream.on('data', (data) => {
      const result = data.results?.[0];
      const text = result?.alternatives?.[0]?.transcript?.trim();
      if (text) onCaption({ text, isFinal: Boolean(result.isFinal) });
    });
    stream.on('error', (err) => {
      // 11 = OUT_OF_RANGE (stream too long). Anything else: report, then reopen on next chunk.
      if (stream === current) current = null;
      if (err.code !== 11) onError(err);
    });
    current = stream;
    clearTimeout(restartTimer);
    restartTimer = setTimeout(rotate, config.sttRestartMs);
  }

  async function rotate() {
    if (closed) return;
    const old = current;
    current = null;
    opening = open().catch(onError).finally(() => { opening = null; });
    await opening;
    try { old?.end(); } catch { /* already closed */ }
  }

  return {
    async write(chunk) {
      if (closed) return;
      // Bill in whole seconds; once the cap is hit, drop audio and close the stream.
      if (config.ai !== 'mock') {
        sttBytes += chunk.byteLength ?? chunk.length ?? 0;
        while (sttBytes >= BYTES_PER_SECOND) {
          try {
            spend('stt_seconds');
          } catch (e) {
            this.pause();
            if (!capWarned) { capWarned = true; onError(e); }
            return;
          }
          sttBytes -= BYTES_PER_SECOND;
        }
      }
      // Stop paying for an open stream when the teacher's mic goes quiet for 15 s.
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => this.pause(), 15000);
      if (!current) {
        if (!opening) opening = open().catch(onError).finally(() => { opening = null; });
        await opening;
      }
      if (current && !current.destroyed && !current.writableEnded) current.write(chunk);
    },
    pause() {
      clearTimeout(restartTimer);
      clearTimeout(idleTimer);
      try { current?.end(); } catch { /* ignore */ }
      current = null;
    },
    close() {
      closed = true;
      this.pause();
    }
  };
}

/** Local stand-in: one caption every ~2 s of audio received. */
function mockStream(onCaption) {
  let bytes = 0;
  let n = 0;
  return {
    destroyed: false,
    writableEnded: false,
    write(chunk) {
      bytes += chunk.byteLength ?? chunk.length ?? 0;
      if (bytes >= 64000) {
        bytes = 0;
        n += 1;
        onCaption({ text: `[mock caption ${n}]`, isFinal: true });
      }
    },
    end() { this.writableEnded = true; }
  };
}
