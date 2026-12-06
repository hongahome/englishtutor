import { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Gauge,
  Lightbulb,
  Loader2,
  Mic,
  MicOff,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { DifficultyLevel, GrammarResult, VocabItem } from '../types/tutor';
import { requestGrammarCheck } from '../utils/api';
import {
  SpeechRecognitionLike,
  speakEnglish,
  startEnglishRecognition,
} from '../utils/speech';
import { FollowReadBox } from './FollowReadBox';
import { VocabChipRow } from './VocabChipRow';

interface GrammarModuleProps {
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

const SAMPLE_SENTENCES = [
  'Yesterday I go to night market eat stinky tofu with my friend.',
  'I very like play Minecraft after finish homework.',
  'Today math test is very hard, I feel very tire.',
];

export function GrammarModule({
  difficulty,
  savedWords,
  onSaveWord,
  onAutoSaveWords,
}: GrammarModuleProps) {
  const [sentence, setSentence] = useState('');
  const [result, setResult] = useState<GrammarResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const handleCheck = async (overrideText?: string) => {
    const target = (overrideText ?? sentence).trim();
    if (!target || loading) return;

    setErrorMsg(null);
    setLoading(true);
    try {
      const data = await requestGrammarCheck({ sentence: target, difficulty });
      setResult(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '檢查失敗，請稍後再試一次。');
    } finally {
      setLoading(false);
    }
  };

  const toggleMic = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    setErrorMsg(null);
    setListening(true);
    recognitionRef.current = startEnglishRecognition({
      onInterim: (text) => setSentence(text),
      onFinal: (text) => setSentence(text),
      onError: (msg) => setErrorMsg(msg),
      onEnd: () => setListening(false),
    });
  };

  return (
    <div className="space-y-6">
      {/* Input Card */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6">
        <h2 className="text-xl font-bold text-[#102342]">文法急救站</h2>
        <p className="mt-1 text-sm text-[#526580]">
          寫錯或文法卡住都沒關係！把你想表達的英文句子打出來（或直接唸出來），我用最白話的方式幫你修順。
        </p>

        <textarea
          rows={3}
          value={sentence}
          onChange={(e) => setSentence(e.target.value)}
          placeholder="例如：Yesterday I go to play basketball with my classmate, very fun."
          className="mt-4 w-full rounded-xl border border-[#D4DFEC] bg-[#FAFBFD] p-4 text-base text-[#102342] placeholder:text-[#7A8DA8] focus:border-emerald-500 focus:bg-white focus:outline-none"
        />

        {/* Quick Examples */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-[#64748B]">試試範例句：</span>
          {SAMPLE_SENTENCES.map((sample, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => {
                setSentence(sample);
                void handleCheck(sample);
              }}
              className="min-h-[36px] rounded-lg bg-[#F2F5FA] px-3 py-1.5 text-xs font-medium text-[#284060] hover:bg-[#E4ECF7] text-left transition-colors"
            >
              範例 {idx + 1}
            </button>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!sentence.trim() || loading}
            onClick={() => void handleCheck()}
            className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-emerald-600 px-6 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>正在幫你抓錯改寫...</span>
              </>
            ) : (
              <span>幫我看看文法</span>
            )}
          </button>

          <button
            type="button"
            onClick={toggleMic}
            className={`inline-flex min-h-[48px] items-center gap-2 rounded-xl px-4 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
              listening
                ? 'bg-rose-600 text-white hover:bg-rose-700'
                : 'bg-[#EEF3F9] text-[#102342] hover:bg-[#E1EAF5]'
            }`}
          >
            {listening ? (
              <>
                <MicOff className="h-4 w-4" />
                <span>停止錄音</span>
              </>
            ) : (
              <>
                <Mic className="h-4 w-4 text-emerald-600" />
                <span>用說的輸入句子</span>
              </>
            )}
          </button>
        </div>

        {errorMsg && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {/* 3 Result Cards */}
      {result && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Card 1: Corrected Version */}
          <article className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6">
            <div className="flex items-center gap-2 text-sm font-bold text-emerald-700">
              <CheckCircle2 className="h-5 w-5" />
              <span>修正正確版（保留你原本的意思）</span>
            </div>
            <p className="mt-3 text-xl font-bold leading-relaxed text-[#102342]">
              {result.corrected}
            </p>
            <p className="mt-1.5 text-sm text-[#526580]">{result.correctedZh}</p>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => speakEnglish(result.corrected, { rate: 1.0 })}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#102342] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1B3763] whitespace-nowrap shrink-0 transition-colors"
              >
                <Volume2 className="h-4 w-4" />
                <span>正常朗讀</span>
              </button>
              <button
                type="button"
                onClick={() => speakEnglish(result.corrected, { rate: 0.75 })}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0 transition-colors"
              >
                <Gauge className="h-4 w-4" />
                <span>0.75x 慢速</span>
              </button>
            </div>

            <FollowReadBox targetText={result.corrected} />
          </article>

          {/* Card 2: Natural Native Version */}
          <article className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6">
            <div className="flex items-center gap-2 text-sm font-bold text-[#102342]">
              <Sparkles className="h-5 w-5 text-emerald-600" />
              <span>外國人自然說法（更道地口語）</span>
            </div>
            <p className="mt-3 text-xl font-bold leading-relaxed text-[#102342]">
              {result.natural}
            </p>
            <p className="mt-1.5 text-sm text-[#526580]">{result.naturalZh}</p>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => speakEnglish(result.natural, { rate: 1.0 })}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#102342] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1B3763] whitespace-nowrap shrink-0 transition-colors"
              >
                <Volume2 className="h-4 w-4" />
                <span>正常朗讀</span>
              </button>
              <button
                type="button"
                onClick={() => speakEnglish(result.natural, { rate: 0.75 })}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0 transition-colors"
              >
                <Gauge className="h-4 w-4" />
                <span>0.75x 慢速</span>
              </button>
            </div>

            <FollowReadBox targetText={result.natural} />
          </article>

          {/* Card 3: Plain-Language Senior Tip + Key Vocab */}
          <article className="rounded-2xl border border-emerald-200/80 bg-[#F4FBF8] p-5 sm:p-6 lg:col-span-2">
            <div className="flex items-center gap-2 text-sm font-bold text-emerald-800">
              <Lightbulb className="h-5 w-5" />
              <span>學長姐白話講解</span>
            </div>
            <p className="mt-2.5 text-base leading-relaxed text-[#153448]">
              {result.explanation}
            </p>

            {result.vocabList && result.vocabList.length > 0 && (
              <div className="mt-4 rounded-xl bg-white p-4 border border-[#E2E8F0]">
                <VocabChipRow
                  title="本句值得收進來的關鍵字／片語"
                  items={result.vocabList}
                  savedWords={savedWords}
                  onSaveWord={(item) => onSaveWord(item, '文法急救站')}
                  onSaveAll={() => onAutoSaveWords(result.vocabList, '文法急救站')}
                />
              </div>
            )}
          </article>
        </div>
      )}
    </div>
  );
}
