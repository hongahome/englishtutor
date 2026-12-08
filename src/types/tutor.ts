export type DifficultyLevel = 'foundation' | 'bridge' | 'challenge';

export type ActiveTab =
  | 'chat'
  | 'grammar'
  | 'article'
  | 'photo'
  | 'shadowing'
  | 'vocab';

export type ChatDisplayMode = 'chat' | 'theater';

export type SpeechSpeed = 0.75 | 0.88 | 1.0;

export type VoiceEngine = 'ai' | 'system';

export interface VocabItem {
  id: string;
  word: string;
  kkOrPhonetic: string;
  pos: string;
  meaning: string;
  example: string;
  mastered?: boolean;
  addedAt?: number;
  source?: string;
}

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  chineseTranslation?: string;
  coachTip?: string;
  vocabList?: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[];
  timestamp: number;
}

export interface GrammarResult {
  original: string;
  corrected: string;
  correctedZh: string;
  natural: string;
  naturalZh: string;
  explanation: string;
  vocabList: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[];
}

export interface ArticleSentence {
  en: string;
  zh: string;
  note?: string;
}

export interface ArticleResult {
  summaryZh: string;
  sentences: ArticleSentence[];
  vocabList: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[];
}

export interface WordLookupResult {
  direction: 'en-to-zh' | 'zh-to-en';
  query: string;
  entries: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[];
}

export interface PhotoTranslateResult {
  sceneContext: string;
  summaryZh: string;
  sentences: ArticleSentence[];
  vocabList: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[];
}

export interface AppSettings {
  defaultSpeed: SpeechSpeed;
  autoCollectVocab: boolean;
  defaultShowTranslation: boolean;
  voiceEngine: VoiceEngine;
}

export interface PronunciationComparison {
  spoken: string;
  accuracy: number;
  feedbackTitle: string;
  feedbackDetail: string;
  words: {
    text: string;
    matched: boolean;
  }[];
}

export interface ShadowingSentence {
  en: string;
  zh: string;
  targetWords: string[];
}

export interface ShadowingDayPlan {
  dateStr: string; // YYYY-MM-DD (Mon–Fri)
  weekdayLabel: string; // 週一 ~ 週五
  words: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[];
  titleZh?: string;
  sentences?: ShadowingSentence[];
  completedAt?: number;
}

export interface ShadowingWeekPlan {
  weekStart: string; // YYYY-MM-DD (Monday)
  weekEnd: string; // YYYY-MM-DD (Sunday)
  sourceTitle: string;
  wordsPerDay: number;
  createdAt: number;
  days: ShadowingDayPlan[];
}

export interface ShadowingStore {
  weeks: Record<string, ShadowingWeekPlan>;
  completedDates: string[]; // Permanent YYYY-MM-DD completion log kept even after weekly passages are pruned
}

