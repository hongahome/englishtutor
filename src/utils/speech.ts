import { PronunciationComparison, VoiceEngine } from '../types/tutor';
import { requestTtsAudioBlob } from './api';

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
  }
}

let preferredVoiceEngine: VoiceEngine = 'ai';
let cachedVoice: SpeechSynthesisVoice | null = null;
let activeFallbackTimer: number | null = null;
let activeRafId: number | null = null;
let activeAudioEl: HTMLAudioElement | null = null;
let activeAbortController: AbortController | null = null;
let playbackSessionId = 0;

// In-memory cache of text -> WAV Object URL (max 60 clips to stay light on iPad memory)
const ttsAudioCache = new Map<string, string>();
const MAX_CACHE_ENTRIES = 60;

export function setPreferredVoiceEngine(engine: VoiceEngine): void {
  preferredVoiceEngine = engine;
}

function getCacheKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

function storeInAudioCache(key: string, blobUrl: string): void {
  if (ttsAudioCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = ttsAudioCache.keys().next().value;
    if (oldestKey) {
      const oldUrl = ttsAudioCache.get(oldestKey);
      if (oldUrl) URL.revokeObjectURL(oldUrl);
      ttsAudioCache.delete(oldestKey);
    }
  }
  ttsAudioCache.set(key, blobUrl);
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

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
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

/**
 * Computes weighted normalized timeline thresholds [0..1] per word so karaoke
 * highlighting tracks spoken pacing including punctuation pauses.
 */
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

/**
 * Speaks English text using warm, clear female Gemini AI TTS (with instant WAV caching
 * and smooth timeline karaoke tracking). Automatically falls back to browser speechSynthesis
 * if the user chooses system voice or if cloud TTS is unavailable.
 */
export function speakEnglish(text: string, options: SpeakOptions = {}): void {
  const cleanText = text.trim();
  if (!cleanText) return;

  stopSpeaking();
  const sessionId = playbackSessionId;
  const engine = options.engine ?? preferredVoiceEngine;
  const rate = options.rate ?? 1.0;

  if (engine === 'system') {
    speakWithBrowserSynthesis(cleanText, sessionId, options);
    return;
  }

  const tokens = tokenizeWithOffsets(cleanText);
  const timeline = buildWordTimeline(tokens);
  const cacheKey = getCacheKey(cleanText);

  const playBlobUrl = (blobUrl: string) => {
    if (sessionId !== playbackSessionId) return;

    const audio = new Audio(blobUrl);
    audio.playbackRate = rate;
    // Preserve natural female pitch when slowed down to 0.75x on Safari/Chrome
    const audioWithPitch = audio as HTMLAudioElement & {
      preservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    audioWithPitch.preservesPitch = true;
    audioWithPitch.webkitPreservesPitch = true;

    activeAudioEl = audio;

    let lastEmittedIdx = -1;

    const tickKaraoke = () => {
      if (sessionId !== playbackSessionId || !activeAudioEl) return;
      if (options.onWordIndex && timeline.length > 0 && audio.duration > 0) {
        const progress = Math.min(1, Math.max(0, audio.currentTime / audio.duration));
        let idx = timeline.findIndex((threshold) => progress <= threshold);
        if (idx === -1) idx = timeline.length - 1;
        if (idx !== lastEmittedIdx) {
          lastEmittedIdx = idx;
          options.onWordIndex(idx);
        }
      }
      if (!audio.paused && !audio.ended) {
        activeRafId = window.requestAnimationFrame(tickKaraoke);
      }
    };

    audio.onplay = () => {
      if (sessionId !== playbackSessionId) return;
      options.onLoadingChange?.(false);
      options.onStart?.();
      if (options.onWordIndex && tokens.length > 0) {
        lastEmittedIdx = 0;
        options.onWordIndex(0);
        activeRafId = window.requestAnimationFrame(tickKaraoke);
      }
    };

    audio.onended = () => {
      if (activeRafId !== null) {
        window.cancelAnimationFrame(activeRafId);
        activeRafId = null;
      }
      if (sessionId !== playbackSessionId) return;
      activeAudioEl = null;
      options.onWordIndex?.(-1);
      options.onEnd?.();
    };

    audio.onerror = () => {
      if (activeRafId !== null) {
        window.cancelAnimationFrame(activeRafId);
        activeRafId = null;
      }
      if (sessionId !== playbackSessionId) return;
      activeAudioEl = null;
      options.onLoadingChange?.(false);
      speakWithBrowserSynthesis(cleanText, sessionId, options);
    };

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        if (sessionId !== playbackSessionId) return;
        activeAudioEl = null;
        options.onLoadingChange?.(false);
        // iPad Safari autoplay policy fallback: gracefully switch to speechSynthesis or notify
        speakWithBrowserSynthesis(cleanText, sessionId, options);
      });
    }
  };

  const cachedUrl = ttsAudioCache.get(cacheKey);
  if (cachedUrl) {
    playBlobUrl(cachedUrl);
    return;
  }

  const controller = new AbortController();
  activeAbortController = controller;
  options.onLoadingChange?.(true);

  requestTtsAudioBlob(cleanText, controller.signal)
    .then((blob) => {
      if (sessionId !== playbackSessionId) return;
      const blobUrl = URL.createObjectURL(blob);
      storeInAudioCache(cacheKey, blobUrl);
      playBlobUrl(blobUrl);
    })
    .catch((err) => {
      if (sessionId !== playbackSessionId) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      options.onLoadingChange?.(false);
      // Seamless fallback to browser speech synthesis so playback never breaks
      speakWithBrowserSynthesis(cleanText, sessionId, options);
    });
}

export interface ListenCallbacks {
  onInterim?: (transcript: string) => void;
  onFinal: (transcript: string) => void;
  onError: (friendlyMessage: string) => void;
  onEnd?: () => void;
}

export function startEnglishRecognition(
  callbacks: ListenCallbacks
): SpeechRecognitionLike | null {
  if (!isSpeechRecognitionSupported()) {
    callbacks.onError(
      '這個瀏覽器目前不支援語音辨識（建議使用 iPad Safari 或 Chrome），你也可以直接打字輸入喔！'
    );
    callbacks.onEnd?.();
    return null;
  }

  stopSpeaking();

  const RecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!RecognitionCtor) {
    callbacks.onError('無法啟用麥克風語音辨識，請改用鍵盤輸入。');
    callbacks.onEnd?.();
    return null;
  }

  const recognition = new RecognitionCtor();
  recognition.lang = 'en-US';
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let finalTranscript = '';
  let latestInterim = '';
  let hasReportedResult = false;
  let hadError = false;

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
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      callbacks.onError('尚未允許麥克風權限，請到 Safari 網址列點「大小 / 網站設定」開啟麥克風權限。');
    } else if (code === 'no-speech') {
      callbacks.onError('剛剛沒有聽到聲音喔，靠近麥克風再試一次吧！');
    } else if (code === 'audio-capture') {
      callbacks.onError('找不到麥克風裝置，你可以先直接用打字練習。');
    } else if (code !== 'aborted') {
      callbacks.onError('語音辨識暫時中斷，再點一次麥克風或直接打字都可以！');
    }
  };

  recognition.onend = () => {
    const result = (finalTranscript || latestInterim).trim();
    if (result && !hasReportedResult) {
      hasReportedResult = true;
      callbacks.onFinal(result);
    } else if (!result && !hadError) {
      callbacks.onError('沒有偵測到英文語音，再點一次麥克風慢慢唸看看！');
    }
    callbacks.onEnd?.();
  };

  try {
    recognition.start();
    return recognition;
  } catch {
    callbacks.onError('麥克風正在忙碌中，請稍候一秒再試。');
    callbacks.onEnd?.();
    return null;
  }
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
