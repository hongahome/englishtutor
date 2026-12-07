import { useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  Gauge,
  Loader2,
  Plus,
  Search,
  Volume2,
} from 'lucide-react';
import {
  ArticleResult,
  DifficultyLevel,
  VocabItem,
  WordLookupResult,
} from '../types/tutor';
import { requestArticleBreakdown, requestWordLookup } from '../utils/api';
import { speakEnglish } from '../utils/speech';
import { VocabChipRow } from './VocabChipRow';

interface ArticleModuleProps {
  difficulty: DifficultyLevel;
  savedWords: Set<string>;
  onSaveWord: (
    item: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>,
    source?: string
  ) => void;
  onAutoSaveWords: (
    items: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[],
    source?: string
  ) => void;
}

const SAMPLE_ARTICLES = [
  {
    title: '範例 1：Minecraft 生存小攻略',
    text: 'On your first day in Minecraft, gather wood as fast as possible. You need a crafting table to make simple tools. Before the sun goes down, build a small shelter so monsters cannot attack you at night.',
  },
  {
    title: '範例 2：高一社團生活短文',
    text: 'Joining a school club is a great way to make new friends in senior high school. Even if you feel shy at first, everyone shares the same interest. Practicing together after class makes high school life much more exciting.',
  },
];

const SAMPLE_WORDS = [
  { title: '查英文：hang out', text: 'hang out' },
  { title: '查中文：緊張', text: '緊張' },
];

function classifyArticleInput(raw: string): 'word' | 'article' {
  const s = raw.trim();
  if (!s) return 'article';
  if (/[\r\n]/.test(s)) return 'article';
  const hasChinese = /[\u4e00-\u9fff]/.test(s);
  if (hasChinese) {
    if (/[。！？!?.，,;；]/.test(s)) return 'article';
    return s.length <= 12 ? 'word' : 'article';
  }
  if (/[.!?;:]/.test(s)) return 'article';
  const words = s.split(/\s+/).filter(Boolean);
  return words.length >= 1 && words.length <= 4 && s.length <= 42
    ? 'word'
    : 'article';
}

export function ArticleModule({
  difficulty,
  savedWords,
  onSaveWord,
  onAutoSaveWords,
}: ArticleModuleProps) {
  const [articleText, setArticleText] = useState('');
  const [articleResult, setArticleResult] = useState<ArticleResult | null>(null);
  const [wordResult, setWordResult] = useState<WordLookupResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMode, setLoadingMode] = useState<'word' | 'article'>('article');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const detectedMode = classifyArticleInput(articleText);
  const isWordInput = Boolean(articleText.trim()) && detectedMode === 'word';

  const handleSubmit = async (overrideText?: string) => {
    const content = (overrideText ?? articleText).trim();
    if (!content || loading) return;

    const mode = classifyArticleInput(content);
    setErrorMsg(null);
    setLoadingMode(mode);
    setLoading(true);
    try {
      if (mode === 'word') {
        const data = await requestWordLookup({ query: content, difficulty });
        setArticleResult(null);
        setWordResult(data);
      } else {
        const data = await requestArticleBreakdown({
          articleText: content,
          difficulty,
        });
        setWordResult(null);
        setArticleResult(data);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : mode === 'word'
          ? '單字翻譯失敗，請稍後再試一次。'
          : '拆解失敗，請稍後再試一次。'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Unified Input Box (Auto-detects Word/Phrase Lookup vs. Article Breakdown) */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6">
        <h2 className="text-xl font-bold text-[#102342]">
          文章精讀翻譯・單字雙向快查
        </h2>
        <p className="mt-1 text-sm text-[#526580]">
          貼上英文文章會自動逐句拆解；直接輸入單字或片語（支援英翻中、中翻英）會自動切換精簡單字翻譯。
        </p>

        <textarea
          rows={4}
          value={articleText}
          onChange={(e) => setArticleText(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              classifyArticleInput(articleText) === 'word'
            ) {
              e.preventDefault();
              void handleSubmit();
            }
          }}
          placeholder="貼上英文文章拆解，或直接輸入單字／片語（例如：hang out、緊張）..."
          className="mt-4 w-full rounded-xl border border-[#D4DFEC] bg-[#FAFBFD] p-4 text-base text-[#102342] placeholder:text-[#7A8DA8] focus:border-emerald-500 focus:bg-white focus:outline-none"
        />

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-[#64748B]">快速體驗：</span>
          {SAMPLE_WORDS.map((sample) => (
            <button
              key={sample.title}
              type="button"
              onClick={() => {
                setArticleText(sample.text);
                void handleSubmit(sample.text);
              }}
              className="min-h-[36px] rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0 transition-colors"
            >
              {sample.title}
            </button>
          ))}
          {SAMPLE_ARTICLES.map((sample) => (
            <button
              key={sample.title}
              type="button"
              onClick={() => {
                setArticleText(sample.text);
                void handleSubmit(sample.text);
              }}
              className="min-h-[36px] rounded-lg bg-[#F2F5FA] px-3 py-1.5 text-xs font-medium text-[#284060] hover:bg-[#E4ECF7] whitespace-nowrap shrink-0 transition-colors"
            >
              {sample.title}
            </button>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!articleText.trim() || loading}
            onClick={() => void handleSubmit()}
            className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-emerald-600 px-6 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>
                  {loadingMode === 'word'
                    ? '正在查詢翻譯...'
                    : '正在逐句拆解翻譯...'}
                </span>
              </>
            ) : isWordInput ? (
              <>
                <Search className="h-4 w-4" />
                <span>翻譯這個單字</span>
              </>
            ) : (
              <>
                <BookOpen className="h-4 w-4" />
                <span>幫我拆解翻譯</span>
              </>
            )}
          </button>

          {articleText.trim() && (
            <button
              type="button"
              onClick={() => {
                setArticleText('');
                setArticleResult(null);
                setWordResult(null);
                setErrorMsg(null);
              }}
              className="min-h-[48px] rounded-xl border border-[#D4DFEC] px-4 text-sm font-medium text-[#4E627F] hover:bg-[#F2F5FA] whitespace-nowrap shrink-0 transition-colors"
            >
              清空重輸入
            </button>
          )}
        </div>

        {errorMsg && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {/* Compact Word Lookup Result Cards (Meaning + Audio + Save to Vocab Bank) */}
      {wordResult && wordResult.entries.length > 0 && (
        <div className="space-y-3.5">
          <div className="text-xs font-semibold text-[#526580]">
            {wordResult.direction === 'zh-to-en'
              ? `中翻英結果 ·「${wordResult.query}」常見說法`
              : `單字翻譯結果 ·「${wordResult.query}」`}
          </div>

          {wordResult.entries.map((entry, idx) => {
            const isSaved = savedWords.has(entry.word.trim().toLowerCase());
            return (
              <article
                key={`${entry.word}-${idx}`}
                className="rounded-2xl border border-[#E2E8F0] bg-white p-5"
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-baseline gap-2.5">
                      <span className="text-2xl font-extrabold text-[#102342]">
                        {entry.word}
                      </span>
                      {entry.kkOrPhonetic && (
                        <span className="font-mono text-xs text-[#64748B]">
                          {entry.kkOrPhonetic}
                        </span>
                      )}
                      {entry.pos && (
                        <span className="text-xs font-medium text-[#64748B]">
                          {entry.pos}
                        </span>
                      )}
                    </div>
                    <p className="text-lg font-semibold text-[#284060]">
                      {entry.meaning}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => speakEnglish(entry.word, { rate: 1.0 })}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#102342] px-4 text-xs font-semibold text-white hover:bg-[#1B3763] whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Volume2 className="h-4 w-4" />
                      <span>朗讀</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => speakEnglish(entry.word, { rate: 0.75 })}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-50 px-3.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Gauge className="h-4 w-4" />
                      <span>0.75x 慢速</span>
                    </button>
                    <button
                      type="button"
                      disabled={isSaved}
                      onClick={() => onSaveWord(entry, '精讀查字')}
                      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                        isSaved
                          ? 'bg-emerald-50 text-emerald-800'
                          : 'border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50'
                      }`}
                    >
                      {isSaved ? (
                        <>
                          <Check className="h-4 w-4" />
                          <span>已收進單字庫</span>
                        </>
                      ) : (
                        <>
                          <Plus className="h-4 w-4" />
                          <span>存入單字庫</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Breakdown Results */}
      {articleResult && (
        <div className="space-y-5">
          {/* Warm 1-Sentence Overview */}
          <div className="rounded-2xl border border-emerald-200/80 bg-[#F4FBF8] p-5">
            <div className="text-xs font-semibold text-emerald-800">
              先看大意 · 共拆解成 {articleResult.sentences.length} 句
            </div>
            <p className="mt-1.5 text-base font-medium text-[#153448]">
              {articleResult.summaryZh}
            </p>
          </div>

          {/* Sentence-by-Sentence Cards */}
          <div className="space-y-3.5">
            {articleResult.sentences.map((s, idx) => (
              <article
                key={idx}
                className="rounded-2xl border border-[#E2E8F0] bg-white p-5"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1.5">
                    <div className="font-mono text-xs font-semibold text-[#64748B] tabular-nums">
                      第 {idx + 1} 句
                    </div>
                    <p className="text-lg font-bold leading-relaxed text-[#102342]">
                      {s.en}
                    </p>
                    <p className="text-base leading-relaxed text-[#334E6F]">
                      {s.zh}
                    </p>
                    {s.note && (
                      <p className="pt-1 text-sm text-emerald-800">
                        白話提示：{s.note}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => speakEnglish(s.en, { rate: 1.0 })}
                      className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#102342] px-3.5 text-xs font-semibold text-white hover:bg-[#1B3763] whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Volume2 className="h-4 w-4" />
                      <span>朗讀</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => speakEnglish(s.en, { rate: 0.75 })}
                      className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-50 px-3.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Gauge className="h-4 w-4" />
                      <span>慢速</span>
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>

          {/* Essential Vocabulary Deck */}
          {articleResult.vocabList && articleResult.vocabList.length > 0 && (
            <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-lg font-bold text-[#102342]">本篇必背單字卡</h3>
                  <p className="text-xs text-[#526580]">
                    收進《我的單字庫》後就能隨時用 2 分鐘隨堂測驗複習！
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onAutoSaveWords(articleResult.vocabList, '文章精讀')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Plus className="h-4 w-4" />
                  <span>一鍵全部加入我的單字庫</span>
                </button>
              </div>

              <VocabChipRow
                title="文章核心字彙"
                items={articleResult.vocabList}
                savedWords={savedWords}
                onSaveWord={(item) => onSaveWord(item, '文章精讀')}
              />
            </section>
          )}
        </div>
      )}
    </div>
  );
}
