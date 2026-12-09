import { PronunciationComparison, VoiceEngine } from '../types/tutor';
import {
  requestAudioTranscribe,
  requestTtsAudioBlob,
  requestTtsAudioStream,
  TtsPace,
} from './api';

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: {
        transcript: string;
        confidence: number;
      };
    };
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
}

declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    webkitAudioContext?: typeof AudioContext;
  }
}

interface CachedPcmAudio {
  samples: Float32Array<ArrayBuffer>;
  sampleRate: number;
}

let preferredVoiceEngine: VoiceEngine = 'ai';
let cachedVoice: SpeechSynthesisVoice | null = null;
let activeFallbackTimer: number | null = null;
let activeRafId: number | null = null;
let activeAudioEl: HTMLAudioElement | null = null;
let activeAbortController: AbortController | null = null;
let sharedAudioCtx: AudioContext | null = null;
let activeAudioSources: AudioBufferSourceNode[] = [];
let audioUnlocked = false;
let forceRecorderFallback = false;
let playbackSessionId = 0;

// In-memory cache of text|pace -> decoded PCM Float32Array (max 50 clips for instant replays)
const ttsPcmCache = new Map<string, CachedPcmAudio>();
const MAX_CACHE_ENTRIES = 50;

export function setPreferredVoiceEngine(engine: VoiceEngine): void {
  preferredVoiceEngine = engine;
}

function getPaceFromRate(rate: number): TtsPace {
  if (rate <= 0.8) return 'slow';
  if (rate < 0.95) return 'medium';
  return 'normal';
}

function getCacheKey(text: string, pace: TtsPace): string {
  return `${text.trim().replace(/\s+/g, ' ')}|${pace}`;
}

function storeInPcmCache(key: string, entry: CachedPcmAudio): void {
  if (ttsPcmCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = ttsPcmCache.keys().next().value;
    if (oldestKey) {
      ttsPcmCache.delete(oldestKey);
    }
  }
  ttsPcmCache.set(key, entry);
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

function ensureAudioUnlocked(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    if (!audioUnlocked) {
      audioUnlocked = true;
      const silentBuf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = silentBuf;
      src.connect(ctx.destination);
      src.start(0);
    }
  } catch {
    // Ignore mobile autoplay unlock edge cases
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', ensureAudioUnlocked, { passive: true });
  window.addEventListener('touchstart', ensureAudioUnlocked, { passive: true });
  window.addEventListener('click', ensureAudioUnlocked, { passive: true });
}

function pcm16BytesToFloat32(pcmBytes: Uint8Array): Float32Array<ArrayBuffer> {
  const count = Math.floor(pcmBytes.byteLength / 2);
  const floats = new Float32Array(new ArrayBuffer(count * 4));
  const dv = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, count * 2);
  for (let i = 0; i < count; i += 1) {
    floats[i] = dv.getInt16(i * 2, true) / 32768;
  }
  return floats;
}

function mergeFloat32Chunks(chunks: Float32Array<ArrayBuffer>[]): Float32Array<ArrayBuffer> {
  let total = 0;
  for (const c of chunks) total += c.length;
  const merged = new Float32Array(new ArrayBuffer(total * 4));
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return merged;
}

function pickBestEnglishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return cachedVoice;

  const preferredNames = [
    'Samantha',
    'Ava',
    'Nicky',
    'Google US English',
    'Allison',
    'Microsoft Jenny',
    'Microsoft Aria',
    'Aaron',
  ];

  for (const name of preferredNames) {
    const found = voices.find(
      (v) =>
        v.name.toLowerCase().includes(name.toLowerCase()) &&
        v.lang.toLowerCase().startsWith('en')
    );
    if (found) {
      cachedVoice = found;
      return found;
    }
  }

  const enUS = voices.find((v) => v.lang.toLowerCase() === 'en-us');
  if (enUS) {
    cachedVoice = enUS;
    return enUS;
  }

  const anyEn = voices.find((v) => v.lang.toLowerCase().startsWith('en'));
  cachedVoice = anyEn ?? null;
  return cachedVoice;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  window.speechSynthesis.onvoiceschanged = () => {
    pickBestEnglishVoice();
  };
  pickBestEnglishVoice();
}

function isMobilePhoneDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPod|Android.*Mobile|Windows Phone|Mobile Safari/i.test(
    navigator.userAgent || ''
  );
}

function supportsMediaRecorderMic(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.SpeechRecognition || window.webkitSpeechRecognition || supportsMediaRecorderMic()
  );
}

export function stopSpeaking(): void {
  playbackSessionId += 1;

  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }

  if (activeRafId !== null) {
    window.cancelAnimationFrame(activeRafId);
    activeRafId = null;
  }

  if (activeFallbackTimer !== null) {
    window.clearInterval(activeFallbackTimer);
    activeFallbackTimer = null;
  }

  if (activeAudioSources.length > 0) {
    for (const src of activeAudioSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already-stopped AudioBufferSourceNode
      }
    }
    activeAudioSources = [];
  }

  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.currentTime = 0;
      activeAudioEl.onended = null;
      activeAudioEl.onerror = null;
    } catch {
      // Ignore Safari audio stop edge cases
    }
    activeAudioEl = null;
  }

  if (isSpeechSynthesisSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore Safari cancel edge cases
    }
  }
}

export interface WordToken {
  word: string;
  start: number;
  end: number;
}

export function tokenizeWithOffsets(text: string): WordToken[] {
  const tokens: WordToken[] = [];
  const regex = /\S+/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    tokens.push({
      word: match[0],
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return tokens;
}

function buildWordTimeline(tokens: WordToken[]): number[] {
  if (tokens.length === 0) return [];
  const weights = tokens.map((t) => {
    const cleanLen = t.word.replace(/[^a-zA-Z0-9']/g, '').length;
    const base = Math.max(2.2, cleanLen);
    const pauseBonus = /[.!?]$/.test(t.word) ? 4.2 : /[,;:]$/.test(t.word) ? 2.2 : 0;
    return base + pauseBonus;
  });
  const total = weights.reduce((acc, w) => acc + w, 0) || 1;
  let cumulative = 0;
  return weights.map((w) => {
    cumulative += w;
    return cumulative / total;
  });
}

export interface SpeakOptions {
  rate?: number;
  engine?: VoiceEngine;
  onLoadingChange?: (loading: boolean) => void;
  onStart?: () => void;
  onWordIndex?: (wordIndex: number) => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
}

function speakWithBrowserSynthesis(
  cleanText: string,
  sessionId: number,
  options: SpeakOptions
): void {
  if (!isSpeechSynthesisSupported()) {
    options.onError?.('此瀏覽器目前不支援語音朗讀功能。');
    options.onEnd?.();
    return;
  }

  const rate = options.rate ?? 1.0;
  const tokens = tokenizeWithOffsets(cleanText);
  const utterance = new SpeechSynthesisUtterance(cleanText);
  utterance.lang = 'en-US';
  utterance.rate = rate;
  utterance.pitch = 1.02;

  const voice = pickBestEnglishVoice();
  if (voice) {
    utterance.voice = voice;
  }

  let receivedNativeBoundary = false;
  let finished = false;

  const cleanup = () => {
    if (activeFallbackTimer !== null) {
      window.clearInterval(activeFallbackTimer);
      activeFallbackTimer = null;
    }
  };

  utterance.onstart = () => {
    if (sessionId !== playbackSessionId) return;
    options.onStart?.();
    if (options.onWordIndex && tokens.length > 0) {
      options.onWordIndex(0);
      const estimatedMsPerWord = Math.max(240, Math.round(370 / rate));
      let fallbackIdx = 0;
      activeFallbackTimer = window.setInterval(() => {
        if (receivedNativeBoundary || finished || sessionId !== playbackSessionId) {
          cleanup();
          return;
        }
        fallbackIdx += 1;
        if (fallbackIdx < tokens.length) {
          options.onWordIndex?.(fallbackIdx);
        } else {
          cleanup();
        }
      }, estimatedMsPerWord);
    }
  };

  utterance.onboundary = (event) => {
    if (sessionId !== playbackSessionId || !options.onWordIndex) return;
    if (event.name && event.name !== 'word') return;
    receivedNativeBoundary = true;
    cleanup();
    const charIndex = event.charIndex ?? 0;
    let matchedIdx = tokens.findIndex(
      (t) => charIndex >= t.start && charIndex <= t.end
    );
    if (matchedIdx === -1) {
      matchedIdx = tokens.findIndex((t) => t.start >= charIndex);
    }
    if (matchedIdx >= 0) {
      options.onWordIndex(matchedIdx);
    }
  };

  utterance.onend = () => {
    finished = true;
    cleanup();
    if (sessionId !== playbackSessionId) return;
    options.onWordIndex?.(-1);
    options.onEnd?.();
  };

  utterance.onerror = () => {
    finished = true;
    cleanup();
    if (sessionId !== playbackSessionId) return;
    options.onWordIndex?.(-1);
    options.onEnd?.();
  };

  window.setTimeout(() => {
    if (sessionId !== playbackSessionId) return;
    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      cleanup();
      options.onError?.('無法啟動朗讀，請確認裝置未靜音。');
      options.onEnd?.();
    }
  }, 40);
}

async function playCachedPcm(
  entry: CachedPcmAudio,
  tokens: WordToken[],
  timeline: number[],
  sessionId: number,
  options: SpeakOptions
): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx || entry.samples.length === 0) return false;
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      // Continue anyway
    }
  }
  if (sessionId !== playbackSessionId) return true;

  const audioBuf = ctx.createBuffer(1, entry.samples.length, entry.sampleRate);
  audioBuf.copyToChannel(entry.samples, 0);
  const src = ctx.createBufferSource();
  src.buffer = audioBuf;
  src.connect(ctx.destination);
  activeAudioSources.push(src);

  const startAt = ctx.currentTime + 0.02;
  const duration = audioBuf.duration || 0.1;
  let lastEmittedIdx = -1;

  options.onLoadingChange?.(false);
  options.onStart?.();
  if (options.onWordIndex && tokens.length > 0) {
    lastEmittedIdx = 0;
    options.onWordIndex(0);
  }

  const tickKaraoke = () => {
    if (sessionId !== playbackSessionId) return;
    const elapsed = ctx.currentTime - startAt;
    if (options.onWordIndex && timeline.length > 0 && elapsed >= 0) {
      const progress = Math.min(0.999, Math.max(0, elapsed / duration));
      let idx = timeline.findIndex((threshold) => progress <= threshold);
      if (idx === -1) idx = timeline.length - 1;
      if (idx !== lastEmittedIdx) {
        lastEmittedIdx = idx;
        options.onWordIndex(idx);
      }
    }
    if (elapsed < duration + 0.05) {
      activeRafId = window.requestAnimationFrame(tickKaraoke);
    }
  };

  src.onended = () => {
    activeAudioSources = activeAudioSources.filter((s) => s !== src);
    if (sessionId !== playbackSessionId) return;
    if (activeRafId !== null) {
      window.cancelAnimationFrame(activeRafId);
      activeRafId = null;
    }
    options.onWordIndex?.(-1);
    options.onEnd?.();
  };

  src.start(startAt);
  activeRafId = window.requestAnimationFrame(tickKaraoke);
  return true;
}

async function streamTtsOnAudioContext(
  cleanText: string,
  pace: TtsPace,
  cacheKey: string,
  tokens: WordToken[],
  timeline: number[],
  sessionId: number,
  options: SpeakOptions,
  signal: AbortSignal
): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      // Continue
    }
  }

  const response = await requestTtsAudioStream(cleanText, pace, signal);
  if (sessionId !== playbackSessionId) return true;

  if (!response.body || typeof response.body.getReader !== 'function') {
    // Fallback to unary WAV blob decoded into AudioContext
    const blob = await requestTtsAudioBlob(cleanText, signal, pace);
    if (sessionId !== playbackSessionId) return true;
    const arrayBuf = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    const channelData = decoded.getChannelData(0);
    const copiedSamples = new Float32Array(new ArrayBuffer(channelData.length * 4));
    copiedSamples.set(channelData);
    const entry: CachedPcmAudio = {
      samples: copiedSamples,
      sampleRate: decoded.sampleRate,
    };
    storeInPcmCache(cacheKey, entry);
    return playCachedPcm(entry, tokens, timeline, sessionId, options);
  }

  const reader = response.body.getReader();
  const sampleRate = 24000;
  let leftoverByte: number | null = null;
  let startedPlaying = false;
  let firstChunkScheduledAt = 0;
  let nextPlayTime = 0;
  let scheduledDuration = 0;
  let streamDone = false;
  let lastSource: AudioBufferSourceNode | null = null;
  let lastEmittedIdx = -1;
  const collectedChunks: Float32Array<ArrayBuffer>[] = [];
  const estimatedTotalDur = Math.max(
    0.8,
    tokens.length * (pace === 'slow' ? 0.56 : pace === 'medium' ? 0.44 : 0.36)
  );

  const startKaraokeLoop = () => {
    const tick = () => {
      if (sessionId !== playbackSessionId) return;
      const elapsed = ctx.currentTime - firstChunkScheduledAt;
      const totalDur = streamDone
        ? Math.max(0.2, scheduledDuration)
        : Math.max(estimatedTotalDur, scheduledDuration + 0.35);
      if (options.onWordIndex && timeline.length > 0 && elapsed >= 0) {
        const progress = Math.min(0.999, Math.max(0, elapsed / totalDur));
        let idx = timeline.findIndex((threshold) => progress <= threshold);
        if (idx === -1) idx = timeline.length - 1;
        if (idx !== lastEmittedIdx) {
          lastEmittedIdx = idx;
          options.onWordIndex(idx);
        }
      }
      if (!streamDone || ctx.currentTime < nextPlayTime + 0.05) {
        activeRafId = window.requestAnimationFrame(tick);
      }
    };
    activeRafId = window.requestAnimationFrame(tick);
  };

  while (true) {
    const { value, done } = await reader.read();
    if (sessionId !== playbackSessionId) {
      try {
        await reader.cancel();
      } catch {
        // Ignore cancel errors
      }
      return true;
    }
    if (done) break;
    if (!value || value.byteLength === 0) continue;

    let pcm: Uint8Array = value;
    if (leftoverByte !== null) {
      const combined = new Uint8Array(pcm.byteLength + 1);
      combined[0] = leftoverByte;
      combined.set(pcm, 1);
      pcm = combined;
      leftoverByte = null;
    }
    if (pcm.byteLength % 2 === 1) {
      leftoverByte = pcm[pcm.byteLength - 1];
      pcm = pcm.subarray(0, pcm.byteLength - 1);
    }
    if (pcm.byteLength < 2) continue;

    const floats = pcm16BytesToFloat32(pcm);
    if (floats.length === 0) continue;
    collectedChunks.push(floats);

    const audioBuf = ctx.createBuffer(1, floats.length, sampleRate);
    audioBuf.copyToChannel(floats, 0);
    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(ctx.destination);
    activeAudioSources.push(src);

    const now = ctx.currentTime;
    if (!startedPlaying) {
      startedPlaying = true;
      nextPlayTime = now + 0.04;
      firstChunkScheduledAt = nextPlayTime;
      options.onLoadingChange?.(false);
      options.onStart?.();
      if (options.onWordIndex && tokens.length > 0) {
        lastEmittedIdx = 0;
        options.onWordIndex(0);
        startKaraokeLoop();
      }
    } else if (nextPlayTime < now + 0.01) {
      nextPlayTime = now + 0.015;
    }

    src.start(nextPlayTime);
    nextPlayTime += audioBuf.duration;
    scheduledDuration += audioBuf.duration;
    lastSource = src;

    src.onended = () => {
      activeAudioSources = activeAudioSources.filter((s) => s !== src);
      if (streamDone && src === lastSource && sessionId === playbackSessionId) {
        if (activeRafId !== null) {
          window.cancelAnimationFrame(activeRafId);
          activeRafId = null;
        }
        options.onWordIndex?.(-1);
        options.onEnd?.();
      }
    };
  }

  streamDone = true;
  if (!startedPlaying) return false;

  if (collectedChunks.length > 0) {
    storeInPcmCache(cacheKey, {
      samples: mergeFloat32Chunks(collectedChunks),
      sampleRate,
    });
  }

  if (activeAudioSources.length === 0 && sessionId === playbackSessionId) {
    if (activeRafId !== null) {
      window.cancelAnimationFrame(activeRafId);
      activeRafId = null;
    }
    options.onWordIndex?.(-1);
    options.onEnd?.();
  }

  return true;
}

/**
 * Speaks English text using true streaming warm female Gemini AI TTS on Web Audio
 * AudioContext (unlocked for iPhone/Android mobile browsers, with native slow pace
 * and instant PCM replay caching). Falls back smoothly to browser speechSynthesis.
 */
export function speakEnglish(text: string, options: SpeakOptions = {}): void {
  const cleanText = text.trim();
  if (!cleanText) return;

  ensureAudioUnlocked();
  stopSpeaking();
  const sessionId = playbackSessionId;
  const engine = options.engine ?? preferredVoiceEngine;
  const rate = options.rate ?? 1.0;

  if (engine === 'system') {
    speakWithBrowserSynthesis(cleanText, sessionId, options);
    return;
  }

  const pace = getPaceFromRate(rate);
  const tokens = tokenizeWithOffsets(cleanText);
  const timeline = buildWordTimeline(tokens);
  const cacheKey = getCacheKey(cleanText, pace);

  const cachedEntry = ttsPcmCache.get(cacheKey);
  if (cachedEntry) {
    void playCachedPcm(cachedEntry, tokens, timeline, sessionId, options).then((ok) => {
      if (!ok && sessionId === playbackSessionId) {
        speakWithBrowserSynthesis(cleanText, sessionId, options);
      }
    });
    return;
  }

  const controller = new AbortController();
  activeAbortController = controller;
  options.onLoadingChange?.(true);

  streamTtsOnAudioContext(
    cleanText,
    pace,
    cacheKey,
    tokens,
    timeline,
    sessionId,
    options,
    controller.signal
  )
    .then((ok) => {
      if (sessionId !== playbackSessionId) return;
      if (!ok) {
        options.onLoadingChange?.(false);
        speakWithBrowserSynthesis(cleanText, sessionId, options);
      }
    })
    .catch((err) => {
      if (sessionId !== playbackSessionId) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (activeAudioSources.length > 0) return;
      options.onLoadingChange?.(false);
      speakWithBrowserSynthesis(cleanText, sessionId, options);
    });
}

export interface ListenCallbacks {
  onInterim?: (transcript: string) => void;
  onFinal: (transcript: string) => void;
  onError: (friendlyMessage: string) => void;
  onEnd?: () => void;
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/mp4',
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/aac',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // Ignore unsupported mime check errors
    }
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('錄音讀取失敗'));
    reader.readAsDataURL(blob);
  });
}

export type SpeechLangMode = 'en' | 'bilingual';

function startMediaRecorderRecognition(
  callbacks: ListenCallbacks,
  langMode: SpeechLangMode = 'en'
): SpeechRecognitionLike | null {
  if (!supportsMediaRecorderMic()) {
    callbacks.onError(
      '這個瀏覽器目前不支援麥克風錄音（建議使用 Safari 或 Chrome），你也可以直接打字輸入喔！'
    );
    callbacks.onEnd?.();
    return null;
  }

  stopSpeaking();

  let mediaStream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  let audioChunks: Blob[] = [];
  let aborted = false;
  let stopped = false;
  let finalized = false;
  let maxTimer: number | null = null;
  let silenceRaf: number | null = null;
  let monitorCtx: AudioContext | null = null;
  let recordedMime = 'audio/mp4';

  const cleanupMedia = () => {
    if (maxTimer !== null) {
      window.clearTimeout(maxTimer);
      maxTimer = null;
    }
    if (silenceRaf !== null) {
      window.cancelAnimationFrame(silenceRaf);
      silenceRaf = null;
    }
    if (monitorCtx) {
      try {
        void monitorCtx.close();
      } catch {
        // Ignore close errors
      }
      monitorCtx = null;
    }
    if (mediaStream) {
      try {
        mediaStream.getTracks().forEach((t) => t.stop());
      } catch {
        // Ignore track stop errors
      }
      mediaStream = null;
    }
  };

  const finishAll = () => {
    if (finalized) return;
    finalized = true;
    cleanupMedia();
    callbacks.onEnd?.();
  };

  const handle: SpeechRecognitionLike = {
    lang: 'en-US',
    continuous: false,
    interimResults: true,
    maxAlternatives: 1,
    onstart: null,
    onend: null,
    onresult: null,
    onerror: null,
    start: () => {},
    stop: () => {
      if (stopped) return;
      stopped = true;
      if (recorder && recorder.state === 'recording') {
        try {
          recorder.stop();
        } catch {
          finishAll();
        }
      } else {
        finishAll();
      }
    },
    abort: () => {
      aborted = true;
      stopped = true;
      if (recorder && recorder.state === 'recording') {
        try {
          recorder.stop();
        } catch {
          // Ignore stop error on abort
        }
      }
      finishAll();
    },
  };

  callbacks.onInterim?.('🎙️ 正在開啟手機麥克風...');

  navigator.mediaDevices
    .getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })
    .catch(() => navigator.mediaDevices.getUserMedia({ audio: true }))
    .then((stream) => {
      if (aborted || stopped) {
        stream.getTracks().forEach((t) => t.stop());
        finishAll();
        return;
      }
      mediaStream = stream;
      const preferredMime = pickRecorderMimeType();
      try {
        recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);
      } catch {
        recorder = new MediaRecorder(stream);
      }
      recordedMime = recorder.mimeType || preferredMime || 'audio/mp4';
      audioChunks = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunks.push(ev.data);
        }
      };

      recorder.onerror = () => {
        if (!aborted) {
          callbacks.onError('手機錄音發生中斷，再點一次麥克風試試看！');
        }
        finishAll();
      };

      recorder.onstop = async () => {
        cleanupMedia();
        if (aborted) {
          finishAll();
          return;
        }
        const blob = new Blob(audioChunks, { type: recordedMime });
        if (blob.size < 500) {
          callbacks.onError('剛剛沒有聽到聲音喔，靠近麥克風再說一次吧！');
          finishAll();
          return;
        }
        callbacks.onInterim?.(
          langMode === 'bilingual'
            ? '✨ 正在辨識中英夾雜語音...'
            : '✨ 正在辨識你剛剛說的英文...'
        );
        try {
          const audioBase64 = await blobToBase64(blob);
          const { text } = await requestAudioTranscribe({
            audioBase64,
            mimeType: recordedMime,
            mode: langMode,
          });
          if (aborted) {
            finishAll();
            return;
          }
          if (text) {
            ensureAudioUnlocked();
            callbacks.onFinal(text);
          } else {
            callbacks.onError(
              langMode === 'bilingual'
                ? '沒有聽清楚內容，再點一次麥克風試試看！'
                : '沒有偵測到英文語音，再點一次麥克風慢慢唸看看！'
            );
          }
        } catch (err) {
          if (!aborted) {
            callbacks.onError(
              err instanceof Error ? err.message : '語音辨識暫時失敗，請稍後再試或改用打字！'
            );
          }
        } finally {
          finishAll();
        }
      };

      recorder.start(250);
      callbacks.onInterim?.(
        langMode === 'bilingual'
          ? '🎙️ 正在聽你說（可中英夾雜）⋯（停頓 1.5 秒自動送出，或再點停止）'
          : '🎙️ 正在聽你說英文⋯（說完停頓 1.5 秒自動送出，或再點一下停止）'
      );

      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) {
          monitorCtx = new Ctx();
          const srcNode = monitorCtx.createMediaStreamSource(stream);
          const analyser = monitorCtx.createAnalyser();
          analyser.fftSize = 512;
          srcNode.connect(analyser);
          const samples = new Uint8Array(analyser.fftSize);
          let speechHeardAt = 0;
          let lastLoudAt = Date.now();
          const startedAt = Date.now();

          const watchSilence = () => {
            if (stopped || aborted || !recorder || recorder.state !== 'recording') return;
            analyser.getByteTimeDomainData(samples);
            let sumSq = 0;
            for (let i = 0; i < samples.length; i += 1) {
              const norm = (samples[i] - 128) / 128;
              sumSq += norm * norm;
            }
            const rms = Math.sqrt(sumSq / samples.length);
            const now = Date.now();
            if (rms > 0.024) {
              if (!speechHeardAt) speechHeardAt = now;
              lastLoudAt = now;
            }
            if (speechHeardAt && now - speechHeardAt > 450 && now - lastLoudAt > 1500) {
              handle.stop();
              return;
            }
            if (now - startedAt < 12000) {
              silenceRaf = window.requestAnimationFrame(watchSilence);
            }
          };
          silenceRaf = window.requestAnimationFrame(watchSilence);
        }
      } catch {
        // Silence auto-stop is optional; tap-to-stop and 12s cap always work
      }

      maxTimer = window.setTimeout(() => {
        if (!stopped) handle.stop();
      }, 12000);
    })
    .catch((err: unknown) => {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        callbacks.onError('尚未允許麥克風權限，請到手機瀏覽器網站設定開啟麥克風權限。');
      } else if (name === 'NotFoundError') {
        callbacks.onError('找不到麥克風裝置，你可以先直接用打字練習。');
      } else {
        callbacks.onError('無法啟動手機麥克風，請確認已允許麥克風權限或先改用打字！');
      }
      finishAll();
    });

  return handle;
}

export function startEnglishRecognition(
  callbacks: ListenCallbacks,
  langMode: SpeechLangMode = 'en'
): SpeechRecognitionLike | null {
  const RecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canRecordFallback = supportsMediaRecorderMic();

  // For bilingual (中英夾雜) code-switching, Gemini MediaRecorder handles Mandarin + English in the same sentence far more accurately;
  // if MediaRecorder isn't available, fall back to built-in SpeechRecognition with zh-TW.
  if (langMode === 'bilingual' && canRecordFallback) {
    return startMediaRecorderRecognition(callbacks, 'bilingual');
  }

  // Option A (English mode): Prefer FREE built-in device speech recognition first (iPhone Safari, Android Chrome, iPad, Desktop).
  // Only fall back to MediaRecorder transcription when the browser has no SpeechRecognition or fails immediately.
  if (!RecognitionCtor || forceRecorderFallback) {
    if (canRecordFallback) {
      return startMediaRecorderRecognition(callbacks, langMode);
    }
    callbacks.onError(
      '這個瀏覽器目前不支援內建語音辨識（iPhone 請改用 Safari），你也可以直接打字輸入喔！'
    );
    callbacks.onEnd?.();
    return null;
  }

  stopSpeaking();

  const isIos =
    typeof navigator !== 'undefined' &&
    /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  if (sharedAudioCtx && sharedAudioCtx.state === 'running') {
    try {
      void sharedAudioCtx.suspend();
    } catch {
      // Ignore AudioContext suspend error
    }
  }

  const speechLang = langMode === 'bilingual' ? 'zh-TW' : 'en-US';
  const recognition = new RecognitionCtor();
  recognition.lang = speechLang;
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let finalTranscript = '';
  let latestInterim = '';
  let hasReportedResult = false;
  let hadError = false;
  let switchedToRecorder = false;
  let cancelledBeforeStart = false;
  let startDelayTimer: number | null = null;
  let startedAt = Date.now();

  const wrapper: SpeechRecognitionLike = {
    lang: speechLang,
    continuous: false,
    interimResults: true,
    maxAlternatives: 1,
    onstart: null,
    onend: null,
    onresult: null,
    onerror: null,
    start: () => {},
    stop: () => {
      if (startDelayTimer !== null) {
        window.clearTimeout(startDelayTimer);
        startDelayTimer = null;
        cancelledBeforeStart = true;
        callbacks.onEnd?.();
        return;
      }
      try {
        recognition.stop();
      } catch {
        // Ignore stop errors
      }
    },
    abort: () => {
      if (startDelayTimer !== null) {
        window.clearTimeout(startDelayTimer);
        startDelayTimer = null;
      }
      cancelledBeforeStart = true;
      try {
        recognition.abort();
      } catch {
        // Ignore abort errors
      }
    },
  };

  recognition.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const piece = event.results[i]?.[0]?.transcript ?? '';
      if (event.results[i]?.isFinal) {
        finalTranscript += piece + ' ';
      } else {
        interim += piece;
      }
    }
    latestInterim = interim.trim();
    const combined = (finalTranscript + latestInterim).trim();
    if (combined) {
      callbacks.onInterim?.(combined);
    }
  };

  recognition.onerror = (event) => {
    hadError = true;
    const code = event.error;
    const recoverableByRecorder =
      code === 'service-not-allowed' ||
      code === 'language-not-supported' ||
      code === 'audio-capture' ||
      code === 'network';
    if (recoverableByRecorder && canRecordFallback && !switchedToRecorder) {
      switchedToRecorder = true;
      forceRecorderFallback = true;
      startMediaRecorderRecognition(callbacks, langMode);
      return;
    }
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      callbacks.onError('尚未允許麥克風權限，請到瀏覽器網址列網站設定開啟麥克風權限（iPhone 也請確認已開啟「聽寫」）。');
    } else if (code === 'no-speech') {
      callbacks.onError('剛剛沒有聽到聲音喔，靠近麥克風再試一次吧！');
    } else if (code === 'audio-capture') {
      callbacks.onError('找不到麥克風裝置，你可以先直接用打字練習。');
    } else if (code !== 'aborted') {
      callbacks.onError('語音辨識暫時中斷，再點一次麥克風或直接打字都可以！');
    }
  };

  recognition.onend = () => {
    if (switchedToRecorder || cancelledBeforeStart) return;
    ensureAudioUnlocked();
    const result = (finalTranscript || latestInterim).trim();
    const elapsedMs = Date.now() - startedAt;
    if (!result && !hadError && elapsedMs < 450 && canRecordFallback) {
      forceRecorderFallback = true;
      startMediaRecorderRecognition(callbacks, langMode);
      return;
    }
    if (result && !hasReportedResult) {
      hasReportedResult = true;
      callbacks.onFinal(result);
    } else if (!result && !hadError) {
      callbacks.onError(
        langMode === 'bilingual'
          ? '沒有偵測到語音，再點一次麥克風試試看！'
          : '沒有偵測到英文語音，再點一次麥克風慢慢唸看看！'
      );
    }
    callbacks.onEnd?.();
  };

  const launchRecognition = () => {
    startDelayTimer = null;
    if (cancelledBeforeStart) return;
    startedAt = Date.now();
    try {
      recognition.start();
    } catch {
      if (canRecordFallback) {
        forceRecorderFallback = true;
        startMediaRecorderRecognition(callbacks, langMode);
        return;
      }
      callbacks.onError('麥克風正在忙碌中，請稍候一秒再試。');
      callbacks.onEnd?.();
    }
  };

  if (isIos) {
    startDelayTimer = window.setTimeout(launchRecognition, 160);
  } else {
    launchRecognition();
  }
  return wrapper;
}

function normalizeWord(word: string): string {
  return word.toLowerCase().replace(/[^a-z0-9']/g, '');
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

export function comparePronunciation(
  targetSentence: string,
  spokenText: string
): PronunciationComparison {
  const targetRawWords = targetSentence.trim().split(/\s+/).filter(Boolean);
  const spokenNormalized = spokenText
    .trim()
    .split(/\s+/)
    .map(normalizeWord)
    .filter(Boolean);

  const usedIndices = new Set<number>();

  const words = targetRawWords.map((raw) => {
    const norm = normalizeWord(raw);
    if (!norm) return { text: raw, matched: true };

    let foundIdx = spokenNormalized.findIndex(
      (s, idx) => !usedIndices.has(idx) && s === norm
    );

    if (foundIdx === -1) {
      foundIdx = spokenNormalized.findIndex((s, idx) => {
        if (usedIndices.has(idx)) return false;
        const maxDist = norm.length >= 6 ? 2 : norm.length >= 4 ? 1 : 0;
        return levenshtein(s, norm) <= maxDist;
      });
    }

    if (foundIdx !== -1) {
      usedIndices.add(foundIdx);
      return { text: raw, matched: true };
    }
    return { text: raw, matched: false };
  });

  const total = words.length || 1;
  const matchedCount = words.filter((w) => w.matched).length;
  const accuracy = Math.round((matchedCount / total) * 100);
  const missedWords = words
    .filter((w) => !w.matched)
    .map((w) => w.text.replace(/[.,!?;:"()]/g, ''))
    .slice(0, 3);

  let feedbackTitle = '';
  let feedbackDetail = '';

  if (accuracy >= 90) {
    feedbackTitle = `發音超準 ${accuracy}%！`;
    feedbackDetail = '語感跟節奏都很自然，這個句子你已經完全駕馭了！';
  } else if (accuracy >= 70) {
    feedbackTitle = `很不錯喔 ${accuracy}%！`;
    feedbackDetail = missedWords.length
      ? `大部分都唸得很清楚，試著把「${missedWords.join('、')}」唸得更響亮一點就會滿分！`
      : '節奏很順，再跟讀一次會更流利！';
  } else if (accuracy >= 45) {
    feedbackTitle = `已經抓到感覺 ${accuracy}%！`;
    feedbackDetail = missedWords.length
      ? `先按「0.75x 慢速」聽一次，特別留意「${missedWords.join('、')}」的發音喔！`
      : '慢慢唸沒關係，敢開口就已經贏一半了！';
  } else {
    feedbackTitle = `完成開口練習（比對 ${accuracy}%）`;
    feedbackDetail =
      '剛開始唸不順超正常！先用 0.75x 慢速聽兩遍，一個字一個字慢慢跟唸試試看。';
  }

  return {
    spoken: spokenText,
    accuracy,
    feedbackTitle,
    feedbackDetail,
    words,
  };
}
