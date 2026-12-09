import {
  ArticleResult,
  ChatDisplayMode,
  DifficultyLevel,
  GrammarResult,
  PhotoTranslateResult,
  VocabItem,
  WordLookupResult,
} from '../types/tutor';

export interface ChatApiResponse {
  englishReply: string;
  chineseTranslation: string;
  coachTip: string;
  vocabList: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[];
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const errMsg =
      typeof payload?.error === 'string'
        ? payload.error
        : `連線發生錯誤（狀態碼 ${response.status}），請稍後再試一次。`;
    throw new Error(errMsg);
  }
  return payload as T;
}

export function requestTutorChat(params: {
  messages: { role: 'user' | 'assistant'; text: string }[];
  topic: string;
  difficulty: DifficultyLevel;
  mode: ChatDisplayMode;
  startTopic?: boolean;
}): Promise<ChatApiResponse> {
  return postJson<ChatApiResponse>('/api/tutor/chat', params);
}

export function requestGrammarCheck(params: {
  sentence: string;
  difficulty: DifficultyLevel;
}): Promise<GrammarResult> {
  return postJson<GrammarResult>('/api/tutor/grammar', params);
}

export function requestArticleBreakdown(params: {
  articleText: string;
  difficulty: DifficultyLevel;
}): Promise<ArticleResult> {
  return postJson<ArticleResult>('/api/tutor/article', params);
}

export function requestWordLookup(params: {
  query: string;
  difficulty: DifficultyLevel;
}): Promise<WordLookupResult> {
  return postJson<WordLookupResult>('/api/tutor/word-lookup', params);
}

export function requestPhotoTranslate(params: {
  imageBase64: string;
  mimeType: string;
  difficulty: DifficultyLevel;
}): Promise<PhotoTranslateResult> {
  return postJson<PhotoTranslateResult>('/api/tutor/photo-translate', params);
}

export type TtsPace = 'slow' | 'medium' | 'normal';

export async function requestTtsAudioBlob(
  text: string,
  signal?: AbortSignal,
  pace: TtsPace = 'normal'
): Promise<Blob> {
  const response = await fetch('/api/tutor/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, pace }),
    signal,
  });

  if (!response.ok) {
    const errPayload = await response.json().catch(() => ({}));
    throw new Error(
      typeof errPayload?.error === 'string'
        ? errPayload.error
        : `語音合成暫時不可用（${response.status}）`
    );
  }

  return response.blob();
}

export async function requestTtsAudioStream(
  text: string,
  pace: TtsPace = 'normal',
  signal?: AbortSignal
): Promise<Response> {
  const response = await fetch('/api/tutor/tts-stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, pace }),
    signal,
  });

  if (!response.ok) {
    const errPayload = await response.json().catch(() => ({}));
    throw new Error(
      typeof errPayload?.error === 'string'
        ? errPayload.error
        : `串流語音暫時不可用（${response.status}）`
    );
  }

  return response;
}

export function requestAudioTranscribe(params: {
  audioBase64: string;
  mimeType: string;
  mode?: 'en' | 'bilingual';
}): Promise<{ text: string }> {
  return postJson<{ text: string }>('/api/tutor/transcribe', params);
}

export function requestExtractVocab(params: {
  rawText?: string;
  fileBase64?: string;
  mimeType?: string;
  difficulty: DifficultyLevel;
}): Promise<{
  sourceTitle: string;
  words: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[];
}> {
  return postJson('/api/tutor/extract-vocab', params);
}

export function requestShadowingLesson(params: {
  words: { word: string; meaning?: string }[];
  difficulty: DifficultyLevel;
}): Promise<{
  titleZh: string;
  sentences: { en: string; zh: string; targetWords: string[] }[];
}> {
  return postJson('/api/tutor/shadowing-lesson', params);
}


