import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  Headphones,
  Mic,
  MicOff,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  Zap,
} from 'lucide-react';
import { VocabItem } from '../types/tutor';
import {
  SpeechRecognitionLike,
  comparePronunciation,
  speakEnglish,
  startEnglishRecognition,
  stopSpeaking,
} from '../utils/speech';

interface VocabBankModuleProps {
  vocabList: VocabItem[];
  onToggleMastered: (id: string) => void;
  onDeleteWord: (id: string) => void;
  onLoadStarterPack: () => void;
  onExportJson: () => void;
  onImportJson: (items: VocabItem[]) => void;
}

type FilterMode = 'all' | 'learning' | 'mastered';
type QuizType = 'listen-choice' | 'speak-word';

interface QuizQuestion {
  target: VocabItem;
  options: VocabItem[];
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function VocabBankModule({
  vocabList,
  onToggleMastered,
  onDeleteWord,
  onLoadStarterPack,
  onExportJson,
  onImportJson,
}: VocabBankModuleProps) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [importNotice, setImportNotice] = useState<string | null>(null);

  // Per-card speaking pronunciation test
  const [testingCardId, setTestingCardId] = useState<string | null>(null);
  const [cardTestResult, setCardTestResult] = useState<
    Record<string, { passed: boolean; message: string }>
  >({});
  const cardRecRef = useRef<SpeechRecognitionLike | null>(null);

  // 2-Minute Quiz State
  const [quizActive, setQuizActive] = useState(false);
  const [quizType, setQuizType] = useState<QuizType>('listen-choice');
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(120);
  const [score, setScore] = useState(0);
  const [answeredCount, setAnsweredCount] = useState(0);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [quizFinished, setQuizFinished] = useState(false);

  // Speaking Quiz states
  const [quizListening, setQuizListening] = useState(false);
  const [quizSpokenFeedback, setQuizSpokenFeedback] = useState<{
    passed: boolean;
    spoken: string;
    message: string;
  } | null>(null);
  const quizRecRef = useRef<SpeechRecognitionLike | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const masteredCount = useMemo(
    () => vocabList.filter((v) => v.mastered).length,
    [vocabList]
  );

  const filteredVocab = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return vocabList.filter((item) => {
      if (filter === 'learning' && item.mastered) return false;
      if (filter === 'mastered' && !item.mastered) return false;
      if (!q) return true;
      return (
        item.word.toLowerCase().includes(q) ||
        item.meaning.toLowerCase().includes(q) ||
        item.example.toLowerCase().includes(q)
      );
    });
  }, [vocabList, filter, searchQuery]);

  // Countdown timer for 2-minute quiz
  useEffect(() => {
    if (!quizActive || quizFinished) return;
    if (secondsLeft <= 0) {
      setQuizFinished(true);
      stopSpeaking();
      return;
    }
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => prev - 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [quizActive, quizFinished, secondsLeft]);

  useEffect(() => {
    return () => {
      cardRecRef.current?.abort();
      quizRecRef.current?.abort();
      stopSpeaking();
    };
  }, []);

  const currentQuestion = questions[currentIdx] ?? null;

  const startQuiz = (type: QuizType) => {
    if (vocabList.length === 0) return;
    // Prioritize unmastered words, fall back to all saved words
    const learningPool = vocabList.filter((v) => !v.mastered);
    const pool = learningPool.length >= 2 ? learningPool : vocabList;
    const picked = shuffle(pool).slice(0, Math.min(10, pool.length));

    const generated: QuizQuestion[] = picked.map((target) => {
      const distractors = shuffle(
        vocabList.filter((v) => v.id !== target.id)
      ).slice(0, 3);
      return {
        target,
        options: shuffle([target, ...distractors]),
      };
    });

    setQuizType(type);
    setQuestions(generated);
    setCurrentIdx(0);
    setSecondsLeft(120);
    setScore(0);
    setAnsweredCount(0);
    setSelectedOptionId(null);
    setQuizSpokenFeedback(null);
    setQuizFinished(false);
    setQuizActive(true);

    if (type === 'listen-choice' && generated[0]) {
      speakEnglish(generated[0].target.word, { rate: 0.85 });
    }
  };

  const goToNextQuestion = () => {
    setSelectedOptionId(null);
    setQuizSpokenFeedback(null);
    if (currentIdx + 1 >= questions.length) {
      setQuizFinished(true);
      stopSpeaking();
      return;
    }
    const next = currentIdx + 1;
    setCurrentIdx(next);
    if (quizType === 'listen-choice' && questions[next]) {
      speakEnglish(questions[next].target.word, { rate: 0.85 });
    }
  };

  const handleSelectOption = (option: VocabItem) => {
    if (!currentQuestion || selectedOptionId) return;
    setSelectedOptionId(option.id);
    setAnsweredCount((c) => c + 1);
    if (option.id === currentQuestion.target.id) {
      setScore((s) => s + 1);
    }
  };

  const handleQuizSpeak = () => {
    if (!currentQuestion) return;
    if (quizListening) {
      quizRecRef.current?.stop();
      setQuizListening(false);
      return;
    }
    setQuizSpokenFeedback(null);
    setQuizListening(true);

    quizRecRef.current = startEnglishRecognition({
      onFinal: (spoken) => {
        const cmp = comparePronunciation(currentQuestion.target.word, spoken);
        const passed = cmp.accuracy >= 70;
        setAnsweredCount((c) => c + 1);
        if (passed) {
          setScore((s) => s + 1);
        }
        setQuizSpokenFeedback({
          passed,
          spoken,
          message: passed
            ? `超讚！你唸出「${currentQuestion.target.word}」準確率 ${cmp.accuracy}%！`
            : `辨識到「${spoken}」，正確是「${currentQuestion.target.word}」，先聽一遍發音再前進吧！`,
        });
      },
      onError: (msg) => {
        setQuizSpokenFeedback({
          passed: false,
          spoken: '',
          message: msg,
        });
      },
      onEnd: () => setQuizListening(false),
    });
  };

  const handleCardSpeakTest = (item: VocabItem) => {
    if (testingCardId === item.id) {
      cardRecRef.current?.stop();
      setTestingCardId(null);
      return;
    }

    cardRecRef.current?.abort();
    setTestingCardId(item.id);
    cardRecRef.current = startEnglishRecognition({
      onFinal: (spoken) => {
        const cmp = comparePronunciation(item.word, spoken);
        const passed = cmp.accuracy >= 70;
        setCardTestResult((prev) => ({
          ...prev,
          [item.id]: {
            passed,
            message: passed
              ? `發音過關（${cmp.accuracy}%）！辨識到「${spoken}」`
              : `再試一次！辨識到「${spoken}」，先按喇叭聽一次喔。`,
          },
        }));
      },
      onError: (msg) => {
        setCardTestResult((prev) => ({
          ...prev,
          [item.id]: { passed: false, message: msg },
        }));
      },
      onEnd: () => setTestingCardId(null),
    });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!Array.isArray(parsed)) {
          throw new Error('格式不正確');
        }
        const validItems: VocabItem[] = parsed
          .filter((item) => item && typeof item.word === 'string' && typeof item.meaning === 'string')
          .map((item, index) => ({
            id: typeof item.id === 'string' ? item.id : `imp-${Date.now()}-${index}`,
            word: String(item.word),
            kkOrPhonetic: String(item.kkOrPhonetic ?? ''),
            pos: String(item.pos ?? ''),
            meaning: String(item.meaning),
            example: String(item.example ?? ''),
            mastered: Boolean(item.mastered),
            addedAt: typeof item.addedAt === 'number' ? item.addedAt : Date.now(),
            source: typeof item.source === 'string' ? item.source : '匯入備份',
          }));
        onImportJson(validItems);
        setImportNotice(`已成功匯入 ${validItems.length} 個單字！`);
      } catch {
        setImportNotice('檔案格式有誤，請選擇本 App 匯出的 JSON 備份檔。');
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsText(file);
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  /* ==================== 2-MINUTE QUIZ VIEW ==================== */
  if (quizActive) {
    return (
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6ECF3] pb-4">
          <div>
            <h2 className="text-lg font-bold text-[#102342]">
              {quizType === 'listen-choice'
                ? '2 分鐘隨堂測驗 · 聽音辨字選擇題'
                : '2 分鐘隨堂測驗 · 看中文開口說英文'}
            </h2>
            <div className="mt-0.5 text-xs text-[#526580] tabular-nums">
              進度 {Math.min(currentIdx + 1, questions.length)} / {questions.length} · 答對 {score} 題
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="inline-flex items-center gap-1.5 font-mono text-base font-bold text-[#102342] tabular-nums">
              <Clock className="h-4 w-4 text-emerald-600" />
              <span>{formatTimer(secondsLeft)}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                stopSpeaking();
                quizRecRef.current?.abort();
                setQuizActive(false);
              }}
              className="min-h-[40px] rounded-xl border border-[#D4DFEC] px-3.5 text-xs font-semibold text-[#4E627F] hover:bg-[#F2F5FA] whitespace-nowrap shrink-0"
            >
              返回單字庫
            </button>
          </div>
        </div>

        {quizFinished ? (
          <div className="py-10 text-center">
            <Sparkles className="mx-auto h-10 w-10 text-emerald-600" />
            <h3 className="mt-3 text-2xl font-bold text-[#102342] tabular-nums">
              小測驗完成！答對 {score} / {answeredCount || questions.length} 題
            </h3>
            <p className="mt-2 text-sm text-[#526580]">
              {score === questions.length
                ? '全對超強！這些單字已經穩穩記在你腦海裡了！'
                : '每次花 2 分鐘複習一下，單字就會越記越牢喔！'}
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => startQuiz(quizType)}
                className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-bold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-4 w-4" />
                <span>再挑戰一次</span>
              </button>
              <button
                type="button"
                onClick={() => setQuizActive(false)}
                className="min-h-[46px] rounded-xl bg-[#102342] px-5 text-sm font-bold text-white hover:bg-[#1B3763] whitespace-nowrap shrink-0"
              >
                回到我的單字庫
              </button>
            </div>
          </div>
        ) : currentQuestion ? (
          <div className="py-6 max-w-2xl mx-auto">
            {quizType === 'listen-choice' ? (
              <div className="text-center">
                <p className="text-sm text-[#526580]">
                  先仔細聽發音，選出正確的中文意思！
                </p>

                <div className="mt-5 flex flex-wrap justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => speakEnglish(currentQuestion.target.word, { rate: 0.9 })}
                    className="inline-flex min-h-[52px] items-center gap-2 rounded-2xl bg-[#102342] px-6 text-base font-bold text-white hover:bg-[#1B3763] whitespace-nowrap shrink-0"
                  >
                    <Volume2 className="h-5 w-5 text-emerald-400" />
                    <span>播放單字發音</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => speakEnglish(currentQuestion.target.word, { rate: 0.7 })}
                    className="inline-flex min-h-[52px] items-center gap-2 rounded-2xl bg-emerald-50 px-5 text-sm font-bold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0"
                  >
                    <Headphones className="h-4 w-4" />
                    <span>慢速再聽一次</span>
                  </button>
                </div>

                {selectedOptionId && (
                  <div className="mt-4 text-lg font-bold text-[#102342]">
                    {currentQuestion.target.word}{' '}
                    <span className="font-mono text-sm font-normal text-[#64748B]">
                      {currentQuestion.target.kkOrPhonetic}
                    </span>
                  </div>
                )}

                <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 text-left">
                  {currentQuestion.options.map((opt) => {
                    const isPicked = selectedOptionId === opt.id;
                    const isCorrect = opt.id === currentQuestion.target.id;
                    let cardStyle =
                      'border-[#DCE5F0] bg-[#FAFBFD] text-[#102342] hover:border-emerald-500 hover:bg-white';
                    if (selectedOptionId) {
                      if (isCorrect) {
                        cardStyle = 'border-emerald-500 bg-emerald-50 text-emerald-900 font-bold';
                      } else if (isPicked && !isCorrect) {
                        cardStyle = 'border-rose-400 bg-rose-50 text-rose-900';
                      } else {
                        cardStyle = 'border-[#E6ECF3] bg-white text-[#7A8DA8]';
                      }
                    }

                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={Boolean(selectedOptionId)}
                        onClick={() => handleSelectOption(opt)}
                        className={`min-h-[60px] rounded-xl border p-4 text-base transition-colors ${cardStyle}`}
                      >
                        <div>{opt.meaning}</div>
                        <div className="mt-0.5 text-xs opacity-75">{opt.pos}</div>
                      </button>
                    );
                  })}
                </div>

                {selectedOptionId && (
                  <div className="mt-6">
                    <button
                      type="button"
                      onClick={goToNextQuestion}
                      className="min-h-[48px] rounded-xl bg-emerald-600 px-8 text-sm font-bold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                    >
                      {currentIdx + 1 >= questions.length ? '看測驗成績' : '下一題'}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center">
                <div className="text-xs font-semibold text-[#526580]">
                  看著中文，按下麥克風唸出英文單字！
                </div>
                <div className="mt-4 rounded-2xl bg-[#F4F7FB] px-6 py-8">
                  <div className="text-2xl sm:text-3xl font-bold text-[#102342]">
                    {currentQuestion.target.meaning}
                  </div>
                  <div className="mt-2 text-sm text-[#526580]">
                    詞性 {currentQuestion.target.pos} · 首字母提示：
                    <span className="font-mono font-bold text-emerald-700">
                      {currentQuestion.target.word.slice(0, 1).toUpperCase()}...
                    </span>
                  </div>
                </div>

                <div className="mt-6 flex flex-col items-center gap-3">
                  <button
                    type="button"
                    onClick={handleQuizSpeak}
                    className={`flex h-20 w-20 items-center justify-center rounded-full text-white shadow-md transition-transform active:scale-95 ${
                      quizListening
                        ? 'bg-rose-600 ring-8 ring-rose-100'
                        : 'bg-emerald-600 hover:bg-emerald-700 ring-8 ring-emerald-50'
                    }`}
                  >
                    {quizListening ? (
                      <MicOff className="h-8 w-8" />
                    ) : (
                      <Mic className="h-8 w-8" />
                    )}
                  </button>
                  <span className="text-sm font-medium text-[#284060]">
                    {quizListening ? '正在聽你唸單字...' : '點擊開口唸英文'}
                  </span>
                </div>

                {quizSpokenFeedback && (
                  <div
                    className={`mt-5 rounded-xl border p-4 text-sm ${
                      quizSpokenFeedback.passed
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-amber-200 bg-amber-50 text-amber-900'
                    }`}
                  >
                    <div className="font-semibold">{quizSpokenFeedback.message}</div>
                    <div className="mt-3 flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          speakEnglish(currentQuestion.target.word, { rate: 0.85 })
                        }
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-white px-3.5 text-xs font-semibold text-[#102342] border border-[#D4DFEC]"
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                        <span>聽標準發音</span>
                      </button>
                      <button
                        type="button"
                        onClick={goToNextQuestion}
                        className="min-h-[40px] rounded-lg bg-[#102342] px-5 text-xs font-bold text-white"
                      >
                        {currentIdx + 1 >= questions.length ? '看測驗成績' : '下一題'}
                      </button>
                    </div>
                  </div>
                )}

                {!quizSpokenFeedback && (
                  <div className="mt-5">
                    <button
                      type="button"
                      onClick={() => {
                        speakEnglish(currentQuestion.target.word, { rate: 0.85 });
                        setQuizSpokenFeedback({
                          passed: false,
                          spoken: '',
                          message: `這題的答案是「${currentQuestion.target.word}」，聽完發音再挑戰下一題吧！`,
                        });
                      }}
                      className="text-xs font-medium text-[#64748B] underline underline-offset-4 hover:text-[#102342]"
                    >
                      忘記怎麼唸了？看答案並聽發音
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : null}
      </section>
    );
  }

  /* ==================== VOCAB BANK MAIN VIEW ==================== */
  return (
    <div className="space-y-6">
      {/* Quiz Launcher + Backup Header */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-xl font-bold text-[#102342]">我的戰利品單字庫</h2>
            <p className="mt-1 text-sm text-[#526580] tabular-nums">
              已收集 {vocabList.length} 個單字 · 已熟練 {masteredCount} 個 · 學習中{' '}
              {vocabList.length - masteredCount} 個
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={vocabList.length < 2}
              onClick={() => startQuiz('listen-choice')}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-40 whitespace-nowrap shrink-0 transition-colors"
            >
              <Zap className="h-4 w-4" />
              <span>2 分鐘聽音辨字測驗</span>
            </button>
            <button
              type="button"
              disabled={vocabList.length < 1}
              onClick={() => startQuiz('speak-word')}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#102342] px-4 text-sm font-bold text-white hover:bg-[#1B3763] disabled:opacity-40 whitespace-nowrap shrink-0 transition-colors"
            >
              <Mic className="h-4 w-4 text-emerald-400" />
              <span>看中文開口說單字</span>
            </button>
          </div>
        </div>

        {/* Filter, Search, Backup Controls */}
        <div className="mt-5 flex flex-col gap-3 border-t border-[#E6ECF3] pt-4 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-xl bg-[#EEF2F7] p-1">
              {(
                [
                  { id: 'all', label: `全部 (${vocabList.length})` },
                  { id: 'learning', label: `學習中 (${vocabList.length - masteredCount})` },
                  { id: 'mastered', label: `已熟練 (${masteredCount})` },
                ] as { id: FilterMode; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[38px] rounded-lg px-3 text-xs font-semibold whitespace-nowrap shrink-0 tabular-nums transition-colors ${
                    filter === tab.id
                      ? 'bg-white text-[#102342] shadow-xs'
                      : 'text-[#526580] hover:text-[#102342]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative flex-1 min-w-[200px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7A8DA8]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜尋單字或中文..."
                className="min-h-[42px] w-full rounded-xl border border-[#D4DFEC] bg-[#FAFBFD] pl-9 pr-3 text-sm text-[#102342] placeholder:text-[#7A8DA8] focus:border-emerald-500 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onExportJson}
              disabled={vocabList.length === 0}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#D4DFEC] bg-white px-3.5 text-xs font-semibold text-[#284060] hover:bg-[#F2F5FA] disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>匯出備份</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#D4DFEC] bg-white px-3.5 text-xs font-semibold text-[#284060] hover:bg-[#F2F5FA] whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>匯入備份</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              className="hidden"
            />
          </div>
        </div>

        {importNotice && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
            <AlertCircle className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{importNotice}</span>
          </div>
        )}
      </section>

      {/* Empty State */}
      {vocabList.length === 0 ? (
        <section className="rounded-2xl border border-[#E2E8F0] bg-white px-6 py-12 text-center">
          <h3 className="text-lg font-bold text-[#102342]">
            你的戰利品單字庫還是空的喔！
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-[#526580]">
            去「主題對話」、「文法急救」或「文章精讀」互動時，按一下就能把實用的單字存進來；也可以先載入 6 個高一必備起步單字立刻玩隨堂測驗。
          </p>
          <button
            type="button"
            onClick={onLoadStarterPack}
            className="mt-5 inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-bold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0 transition-colors"
          >
            <Sparkles className="h-4 w-4" />
            <span>載入 6 個高一起步核心字</span>
          </button>
        </section>
      ) : filteredVocab.length === 0 ? (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center text-sm text-[#526580]">
          找不到符合條件的單字，試試切換篩選或清空搜尋文字。
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredVocab.map((item) => {
            const isTesting = testingCardId === item.id;
            const testInfo = cardTestResult[item.id];

            return (
              <article
                key={item.id}
                className={`flex flex-col justify-between rounded-2xl border p-5 transition-colors ${
                  item.mastered
                    ? 'border-emerald-200 bg-[#F7FCFA]'
                    : 'border-[#E2E8F0] bg-white'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-baseline gap-2">
                        <h3 className="text-xl font-bold text-[#102342]">{item.word}</h3>
                        <span className="font-mono text-xs text-[#64748B]">
                          {item.kkOrPhonetic}
                        </span>
                        <span className="text-xs text-[#4E627F]">· {item.pos}</span>
                      </div>
                      <div className="mt-1 text-base font-semibold text-[#1E3A5F]">
                        {item.meaning}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onDeleteWord(item.id)}
                      aria-label={`刪除 ${item.word}`}
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[#94A3B8] hover:bg-rose-50 hover:text-rose-600 transition-colors"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  {item.example && (
                    <p className="mt-3 rounded-xl bg-[#F4F7FB] px-3.5 py-2.5 text-sm text-[#334E6F]">
                      {item.example}
                    </p>
                  )}

                  {testInfo && (
                    <div
                      className={`mt-3 rounded-xl px-3.5 py-2 text-xs font-medium ${
                        testInfo.passed
                          ? 'bg-emerald-100/70 text-emerald-900'
                          : 'bg-amber-50 text-amber-900'
                      }`}
                    >
                      {testInfo.message}
                    </div>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#EDF2F7] pt-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        speakEnglish(
                          item.example ? `${item.word}. ${item.example}` : item.word,
                          { rate: 0.85 }
                        )
                      }
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#102342] px-3.5 text-xs font-semibold text-white hover:bg-[#1B3763] whitespace-nowrap shrink-0"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                      <span>朗讀單字＋例句</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCardSpeakTest(item)}
                      className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        isTesting
                          ? 'bg-rose-600 text-white'
                          : 'bg-[#EEF3F9] text-[#102342] hover:bg-[#E1EAF5]'
                      }`}
                    >
                      {isTesting ? (
                        <>
                          <MicOff className="h-3.5 w-3.5" />
                          <span>停止收音</span>
                        </>
                      ) : (
                        <>
                          <Mic className="h-3.5 w-3.5 text-emerald-600" />
                          <span>口說測試</span>
                        </>
                      )}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onToggleMastered(item.id)}
                    className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      item.mastered
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : 'border border-[#D4DFEC] bg-white text-[#4E627F] hover:border-emerald-500 hover:text-emerald-700'
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{item.mastered ? '已熟練' : '標記已熟練'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
