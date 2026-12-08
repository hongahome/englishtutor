import {
  AppSettings,
  DifficultyLevel,
  ShadowingStore,
  VocabItem,
} from '../types/tutor';

const VOCAB_KEY = 'ai_english_tutor_vocab_v1';
const SETTINGS_KEY = 'ai_english_tutor_settings_v1';
const DIFFICULTY_KEY = 'ai_english_tutor_difficulty_v1';
const SHADOWING_KEY = 'ai_english_tutor_shadowing_v1';

export const DEFAULT_SETTINGS: AppSettings = {
  defaultSpeed: 0.75,
  autoCollectVocab: true,
  defaultShowTranslation: false,
  voiceEngine: 'ai',
};

export const STARTER_VOCAB: Omit<VocabItem, 'id' | 'addedAt'>[] = [
  {
    word: 'awesome',
    kkOrPhonetic: '/ˈɔː.səm/',
    pos: 'adj.',
    meaning: '超棒的、很讚的',
    example: 'Your new Minecraft house looks awesome!',
    mastered: false,
    source: '高一起步精選',
  },
  {
    word: 'hang out',
    kkOrPhonetic: '/hæŋ aʊt/',
    pos: 'phr.',
    meaning: '出去玩、待在一起放鬆',
    example: 'Let us hang out after school today.',
    mastered: false,
    source: '高一起步精選',
  },
  {
    word: 'practice',
    kkOrPhonetic: '/ˈpræk.tɪs/',
    pos: 'v. / n.',
    meaning: '練習',
    example: 'I practice basketball every Friday afternoon.',
    mastered: false,
    source: '高一起步精選',
  },
  {
    word: 'recommend',
    kkOrPhonetic: '/ˌrek.əˈmend/',
    pos: 'v.',
    meaning: '推薦',
    example: 'Can you recommend a good anime to watch?',
    mastered: false,
    source: '高一起步精選',
  },
  {
    word: 'confident',
    kkOrPhonetic: '/ˈkɑːn.fə.dənt/',
    pos: 'adj.',
    meaning: '有自信的',
    example: 'I feel more confident speaking English now.',
    mastered: false,
    source: '高一起步精選',
  },
  {
    word: 'favorite',
    kkOrPhonetic: '/ˈfeɪ.vər.ɪt/',
    pos: 'adj. / n.',
    meaning: '最喜歡的',
    example: 'Bubble tea is my favorite drink in Taiwan.',
    mastered: false,
    source: '高一起步精選',
  },
];

export function loadVocabList(): VocabItem[] {
  try {
    const raw = window.localStorage.getItem(VOCAB_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveVocabList(list: VocabItem[]): void {
  try {
    window.localStorage.setItem(VOCAB_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota issues gracefully
  }
}

export function loadSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function loadDifficulty(): DifficultyLevel {
  try {
    const raw = window.localStorage.getItem(DIFFICULTY_KEY);
    if (raw === 'foundation' || raw === 'bridge' || raw === 'challenge') {
      return raw;
    }
    return 'bridge';
  } catch {
    return 'bridge';
  }
}

export function saveDifficulty(level: DifficultyLevel): void {
  try {
    window.localStorage.setItem(DIFFICULTY_KEY, level);
  } catch {
    // Ignore
  }
}

export function loadShadowingStore(): ShadowingStore {
  try {
    const raw = window.localStorage.getItem(SHADOWING_KEY);
    if (!raw) return { weeks: {}, completedDates: [] };
    const parsed = JSON.parse(raw) as Partial<ShadowingStore>;
    return {
      weeks: parsed.weeks && typeof parsed.weeks === 'object' ? parsed.weeks : {},
      completedDates: Array.isArray(parsed.completedDates) ? parsed.completedDates : [],
    };
  } catch {
    return { weeks: {}, completedDates: [] };
  }
}

export function saveShadowingStore(store: ShadowingStore): void {
  try {
    window.localStorage.setItem(SHADOWING_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage errors
  }
}
