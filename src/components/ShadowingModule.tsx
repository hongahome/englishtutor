import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileUp,
  Headphones,
  Loader2,
  Mic,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import {
  AppSettings,
  DifficultyLevel,
  PronunciationComparison,
  ShadowingDayPlan,
  ShadowingStore,
  SpeechSpeed,
  VocabItem,
} from '../types/tutor';
import { requestExtractVocab, requestShadowingLesson } from '../utils/api';
import {
  SpeechRecognitionLike,
  comparePronunciation,
  speakEnglish,
  startEnglishRecognition,
  stopSpeaking,
  tokenizeWithOffsets,
} from '../utils/speech';
import {
  buildMonthCalendarGrid,
  buildWeekPlan,
  formatShortDate,
  getMondayStr,
  getNextMondayStr,
  pruneExpiredShadowingWeeks,
  toDateStr,
} from '../utils/shadowingSchedule';
import { loadShadowingStore, saveShadowingStore } from '../utils/storage';

interface ShadowingModuleProps {
  difficulty: DifficultyLevel;
  settings: AppSettings;
  onAutoSaveWords: (
    items: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[],
    source?: string
  ) => void;
  onNotify: (message: string) => void;
}

const SPEED_OPTIONS: { value: SpeechSpeed; label: string }[] = [
  { value: 0.75, label: '0.75x 慢速' },
  { value: 0.88, label: '0.88x 適中' },
  { value: 1.0, label: '1.0x 正常' },
];

export const ShadowingModule: React.FC<ShadowingModuleProps> = ({
  difficulty,
  settings,
  onAutoSaveWords,
  onNotify,
}) => {
  const today = useMemo(() => new Date(), []);
  const todayStr = useMemo(() => toDateStr(today), [today]);
  const currentWeekStart = useMemo(() => getMondayStr(today), [today]);
  const nextWeekStart = useMemo(() => getNextMondayStr(today), [today]);
  const isSunday = today.getDay() === 0;
  const isWeekend = today.getDay() === 0 || today.getDay() === 6;

  const [store, setStore] = useState<ShadowingStore>(() => loadShadowingStore());
  const [viewingWeekStart, setViewingWeekStart] = useState<string>(() => {
    const initial = loadShadowingStore();
    if (initial.weeks[currentWeekStart]) return currentWeekStart;
    if (initial.weeks[nextWeekStart]) return nextWeekStart;
    return currentWeekStart;
  });
  const [selectedDateStr, setSelectedDateStr] = useState<string>(() => todayStr);
  const [showMonthCal, setShowMonthCal] = useState(false);
  const [calMonth, setCalMonth] = useState(() => ({
    year: today.getFullYear(),
    month: today.getMonth(),
  }));

  // Planner Modal / Drawer State
  const [plannerOpen, setPlannerOpen] = useState(false);
  const [planTargetWeek, setPlanTargetWeek] = useState<'current' | 'next'>(
    isSunday ? 'next' : 'current'
  );
  const [wordsPerDay, setWordsPerDay] = useState<number>(4);
  const [planTitle, setPlanTitle] = useState('');
  const [rawTextInput, setRawTextInput] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [uploadedFileBase64, setUploadedFileBase64] = useState('');
  const [uploadedMimeType, setUploadedMimeType] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [extractedWords, setExtractedWords] = useState<
    Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[]
  >([]);
  const [plannerError, setPlannerError] = useState<string | null>(null);

  // Daily Shadowing Player State
  const [generatingLesson, setGeneratingLesson] = useState(false);
  const [lessonError, setLessonError] = useState<string | null>(null);
  const [sentenceIdx, setSentenceIdx] = useState(0);
  const [speed, setSpeed] = useState<SpeechSpeed>(settings.defaultSpeed);
  const [showZh, setShowZh] = useState(true);
  const [loopSentence, setLoopSentence] = useState(false);
  const [extraLongPause, setExtraLongPause] = useState(false);
  const [playerPhase, setPlayerPhase] = useState<'idle' | 'speaking' | 'pausing'>('idle');
  const [activeWordIdx, setActiveWordIdx] = useState(-1);
  const [pauseRemainingMs, setPauseRemainingMs] = useState(0);
  const [pauseTotalMs, setPauseTotalMs] = useState(3500);
  const [loadingAudio, setLoadingAudio] = useState(false);

  // Optional Pronunciation Check (Only when student clicks the button!)
  const [checkingPronunciation, setCheckingPronunciation] = useState(false);
  const [interimSpoken, setInterimSpoken] = useState('');
  const [pronResult, setPronResult] = useState<PronunciationComparison | null>(null);
  const [pronError, setPronError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sessionIdRef = useRef(0);
  const pauseIntervalRef = useRef<number | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const loopRef = useRef(loopSentence);
  const extraPauseRef = useRef(extraLongPause);
  const speedRef = useRef(speed);
  const voiceEngineRef = useRef(settings.voiceEngine);

  useEffect(() => {
    loopRef.current = loopSentence;
  }, [loopSentence]);
  useEffect(() => {
    extraPauseRef.current = extraLongPause;
  }, [extraLongPause]);
  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);
  useEffect(() => {
    voiceEngineRef.current = settings.voiceEngine;
  }, [settings.voiceEngine]);

  // Weekly 7-day auto-prune: delete old weekly passages and archive their vocab into 《我的單字庫》
  useEffect(() => {
    const { nextStore, archivedWords, prunedWeekCount } = pruneExpiredShadowingWeeks(
      store,
      todayStr
    );
    if (prunedWeekCount > 0) {
      setStore(nextStore);
      saveShadowingStore(nextStore);
      if (archivedWords.length > 0) {
        onAutoSaveWords(archivedWords, '影子練習每週歸檔');
      }
      onNotify(
        `已自動清理上週練習段落，並將 ${archivedWords.length} 個複習單字收入《我的單字庫》！`
      );
    }
    // Run once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    saveShadowingStore(store);
  }, [store]);

  useEffect(() => {
    return () => {
      stopShadowingPlayback();
      recRef.current?.abort();
    };
  }, []);

  const completedSet = useMemo(
    () => new Set(store.completedDates),
    [store.completedDates]
  );

  const activeWeek = store.weeks[viewingWeekStart] || null;

  // Pick a sensible active day within activeWeek (today if Mon–Fri, or first unfinished day on weekend)
  const activeDay: ShadowingDayPlan | null = useMemo(() => {
    if (!activeWeek) return null;
    const exact = activeWeek.days.find((d) => d.dateStr === selectedDateStr);
    if (exact) return exact;
    const todayMatch = activeWeek.days.find((d) => d.dateStr === todayStr);
    if (todayMatch) return todayMatch;
    const firstUnfinished = activeWeek.days.find(
      (d) => !completedSet.has(d.dateStr)
    );
    return firstUnfinished || activeWeek.days[0] || null;
  }, [activeWeek, selectedDateStr, todayStr, completedSet]);

  const missedDaysThisWeek = useMemo(() => {
    const thisWeek = store.weeks[currentWeekStart];
    if (!thisWeek) return [];
    return thisWeek.days.filter(
      (d) => d.dateStr <= todayStr && !completedSet.has(d.dateStr)
    );
  }, [store.weeks, currentWeekStart, todayStr, completedSet]);

  const sentences = activeDay?.sentences || [];
  const currentSentence = sentences[sentenceIdx] || null;

  const stopShadowingPlayback = () => {
    sessionIdRef.current += 1;
    if (pauseIntervalRef.current !== null) {
      window.clearInterval(pauseIntervalRef.current);
      pauseIntervalRef.current = null;
    }
    stopSpeaking();
    setPlayerPhase('idle');
    setActiveWordIdx(-1);
    setPauseRemainingMs(0);
    setLoadingAudio(false);
  };

  // Reset sentence index & pronunciation card when switching day
  useEffect(() => {
    stopShadowingPlayback();
    setSentenceIdx(0);
    setPronResult(null);
    setPronError(null);
    setLessonError(null);
  }, [activeDay?.dateStr, viewingWeekStart]);

  const playSentenceStep = (
    targetIdx: number,
    autoContinue: boolean,
    lessonList = sentences
  ) => {
    const item = lessonList[targetIdx];
    if (!item) {
      stopShadowingPlayback();
      return;
    }
    stopShadowingPlayback();
    const mySession = sessionIdRef.current;
    setSentenceIdx(targetIdx);
    setPronResult(null);
    setPronError(null);
    setPlayerPhase('speaking');
    setActiveWordIdx(0);

    speakEnglish(item.en, {
      rate: speedRef.current,
      engine: voiceEngineRef.current,
      onLoadingChange: (loading) => {
        if (mySession === sessionIdRef.current) setLoadingAudio(loading);
      },
      onWordIndex: (wIdx) => {
        if (mySession === sessionIdRef.current) setActiveWordIdx(wIdx);
      },
      onEnd: () => {
        if (mySession !== sessionIdRef.current) return;
        setActiveWordIdx(-1);
        setLoadingAudio(false);

        // Calculate generous repeat-after-me pause based on sentence word count
        const wordCount = item.en.trim().split(/\s+/).filter(Boolean).length;
        const baseMs = Math.max(
          3200,
          Math.min(8000, wordCount * (speedRef.current <= 0.8 ? 720 : 580))
        );
        const totalPause = Math.round(baseMs * (extraPauseRef.current ? 1.45 : 1.0));
        const endAt = Date.now() + totalPause;
        setPauseTotalMs(totalPause);
        setPauseRemainingMs(totalPause);
        setPlayerPhase('pausing');

        pauseIntervalRef.current = window.setInterval(() => {
          if (mySession !== sessionIdRef.current) {
            if (pauseIntervalRef.current !== null) {
              window.clearInterval(pauseIntervalRef.current);
              pauseIntervalRef.current = null;
            }
            return;
          }
          const left = Math.max(0, endAt - Date.now());
          setPauseRemainingMs(left);
          if (left <= 0) {
            if (pauseIntervalRef.current !== null) {
              window.clearInterval(pauseIntervalRef.current);
              pauseIntervalRef.current = null;
            }
            if (loopRef.current) {
              playSentenceStep(targetIdx, autoContinue, lessonList);
            } else if (autoContinue && targetIdx + 1 < lessonList.length) {
              playSentenceStep(targetIdx + 1, true, lessonList);
            } else {
              setPlayerPhase('idle');
              if (autoContinue && targetIdx + 1 >= lessonList.length) {
                onNotify('🎉 這一段全部跟唸完了！可以按下方「完成今日打卡」喔！');
              }
            }
          }
        }, 80);
      },
    });
  };

  const handleGenerateDailySentences = async (forceRefresh = false) => {
    if (!activeWeek || !activeDay) return;
    if (!forceRefresh && activeDay.sentences && activeDay.sentences.length > 0) return;

    stopShadowingPlayback();
    setGeneratingLesson(true);
    setLessonError(null);
    try {
      const result = await requestShadowingLesson({
        words: activeDay.words.map((w) => ({ word: w.word, meaning: w.meaning })),
        difficulty,
      });
      if (!result.sentences || result.sentences.length === 0) {
        throw new Error('沒有產生出練習句子，請再試一次。');
      }
      setStore((prev) => {
        const week = prev.weeks[activeWeek.weekStart];
        if (!week) return prev;
        return {
          ...prev,
          weeks: {
            ...prev.weeks,
            [activeWeek.weekStart]: {
              ...week,
              days: week.days.map((d) =>
                d.dateStr === activeDay.dateStr
                  ? { ...d, titleZh: result.titleZh, sentences: result.sentences }
                  : d
              ),
            },
          },
        };
      });
      setSentenceIdx(0);
    } catch (err) {
      setLessonError(
        err instanceof Error ? err.message : '無法產生今日影子練習，請稍後再試。'
      );
    } finally {
      setGeneratingLesson(false);
    }
  };

  const handleCompleteToday = () => {
    if (!activeWeek || !activeDay) return;
    stopShadowingPlayback();
    const dateStr = activeDay.dateStr;
    setStore((prev) => {
      const nextCompleted = prev.completedDates.includes(dateStr)
        ? prev.completedDates
        : [...prev.completedDates, dateStr].sort();
      const week = prev.weeks[activeWeek.weekStart];
      const nextWeeks = week
        ? {
            ...prev.weeks,
            [activeWeek.weekStart]: {
              ...week,
              days: week.days.map((d) =>
                d.dateStr === dateStr ? { ...d, completedAt: Date.now() } : d
              ),
            },
          }
        : prev.weeks;
      return {
        weeks: nextWeeks,
        completedDates: nextCompleted,
      };
    });
    if (activeDay.words.length > 0) {
      onAutoSaveWords(activeDay.words, `影子練習・${activeWeek.sourceTitle}`);
    }
    onNotify(`🎉 太棒了！已完成 ${activeDay.weekdayLabel}（${formatShortDate(dateStr)}）影子練習並存入單字！`);
  };

  const handleCheckPronunciation = () => {
    if (!currentSentence) return;
    if (checkingPronunciation && recRef.current) {
      recRef.current.stop();
      return;
    }
    stopShadowingPlayback();
    setPronError(null);
    setPronResult(null);
    setInterimSpoken('');
    setCheckingPronunciation(true);

    const rec = startEnglishRecognition({
      onInterim: (t) => setInterimSpoken(t),
      onFinal: (spoken) => {
        setPronResult(comparePronunciation(currentSentence.en, spoken));
      },
      onError: (msg) => setPronError(msg),
      onEnd: () => {
        setCheckingPronunciation(false);
        recRef.current = null;
      },
    });
    recRef.current = rec;
  };

  // File Upload (PDF / Image / TXT / CSV)
  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPlannerError(null);
    setUploadedFileName(file.name);
    if (!planTitle) {
      setPlanTitle(file.name.replace(/\.[^.]+$/, ''));
    }

    const lower = file.name.toLowerCase();
    if (lower.endsWith('.txt') || lower.endsWith('.csv') || file.type.startsWith('text/')) {
      const reader = new FileReader();
      reader.onload = () => {
        setRawTextInput(String(reader.result || ''));
        setUploadedFileBase64('');
        setUploadedMimeType('');
      };
      reader.readAsText(file);
    } else {
      if (file.size > 14 * 1024 * 1024) {
        setPlannerError('檔案大小超過 14MB，請選小一點的 PDF 或分批匯入喔！');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const comma = res.indexOf(',');
        setUploadedFileBase64(comma >= 0 ? res.slice(comma + 1) : res);
        setUploadedMimeType(file.type || (lower.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'));
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  };

  const handleExtractVocab = async () => {
    setPlannerError(null);
    if (!rawTextInput.trim() && !uploadedFileBase64) {
      setPlannerError('請先上傳單字 PDF／照片／文字檔，或在下方貼上單字清單喔！');
      return;
    }
    setExtracting(true);
    try {
      const result = await requestExtractVocab({
        rawText: rawTextInput.trim() || undefined,
        fileBase64: uploadedFileBase64 || undefined,
        mimeType: uploadedMimeType || undefined,
        difficulty,
      });
      if (!result.words || result.words.length === 0) {
        throw new Error('檔案裡沒有辨識到英文單字，請確認內容再試一次！');
      }
      setExtractedWords(result.words);
      if (!planTitle && result.sourceTitle) {
        setPlanTitle(result.sourceTitle);
      }
    } catch (err) {
      setPlannerError(
        err instanceof Error ? err.message : '單字擷取失敗，請稍後再試。'
      );
    } finally {
      setExtracting(false);
    }
  };

  const handleConfirmScheduleWeek = () => {
    if (extractedWords.length === 0) {
      setPlannerError('請先按「讀取單字清單」確認單字內容再排課喔！');
      return;
    }
    const targetMon = planTargetWeek === 'next' ? nextWeekStart : currentWeekStart;
    const plan = buildWeekPlan({
      weekStart: targetMon,
      sourceTitle: planTitle || uploadedFileName || '本週單字課',
      words: extractedWords,
      wordsPerDay,
      shuffle: true,
    });
    setStore((prev) => ({
      ...prev,
      weeks: {
        ...prev.weeks,
        [targetMon]: plan,
      },
    }));
    setViewingWeekStart(targetMon);
    setSelectedDateStr(
      planTargetWeek === 'current' && plan.days.some((d) => d.dateStr === todayStr)
        ? todayStr
        : plan.days[0].dateStr
    );
    setPlannerOpen(false);
    setExtractedWords([]);
    setRawTextInput('');
    setUploadedFileBase64('');
    setUploadedFileName('');
    setPlanTitle('');
    onNotify(
      `已排好 ${planTargetWeek === 'next' ? '下週' : '本週'}（週一～週五）共 ${extractedWords.length} 個單字的影子練習！`
    );
  };

  const targetWordLowerSet = useMemo(() => {
    const s = new Set<string>();
    (activeDay?.words || []).forEach((w) => {
      w.word
        .toLowerCase()
        .split(/\s+/)
        .forEach((part) => {
          const clean = part.replace(/[^a-z']/g, '');
          if (clean.length >= 2) s.add(clean);
        });
    });
    return s;
  }, [activeDay]);

  const monthCells = useMemo(
    () => buildMonthCalendarGrid(calMonth.year, calMonth.month),
    [calMonth]
  );

  const scheduledDateSet = useMemo(() => {
    const s = new Set<string>();
    Object.values(store.weeks).forEach((w) => {
      w.days.forEach((d) => s.add(d.dateStr));
    });
    return s;
  }, [store.weeks]);

  return (
    <div className="space-y-4">
      {/* Sunday Evening Next-Week Reminder */}
      {isSunday && !store.weeks[nextWeekStart] && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-950">
          <div className="text-sm font-semibold">
            📅 今天是星期日！要來上傳單字 PDF，安排下週（週一～週五）的影子練習課嗎？
          </div>
          <button
            type="button"
            onClick={() => {
              setPlanTargetWeek('next');
              setPlannerOpen(true);
            }}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-4 text-xs font-bold text-white hover:bg-amber-700 shrink-0"
          >
            <Plus className="h-4 w-4" />
            <span>安排下週課程</span>
          </button>
        </div>
      )}

      {/* Top Header + Weekly Schedule Strip + Calendar Toggle */}
      <div className="rounded-2xl border border-[#DDE6F2] bg-white p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold text-[#102342] flex items-center gap-2">
              <Headphones className="h-5 w-5 text-emerald-600" />
              <span>影子練習（Shadowing）</span>
            </h2>
            <p className="text-xs sm:text-sm text-[#526580] mt-0.5">
              週一～週五每天少量單字一句一句跟唸，沒做到週末補做；跨週自動清除舊段落並將單字收入《我的單字庫》。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowMonthCal((v) => !v)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#D4DFEE] bg-white px-3 text-xs font-bold text-[#102342] hover:bg-[#F5F8FC]"
            >
              <Calendar className="h-4 w-4 text-emerald-600" />
              <span>{showMonthCal ? '收起月曆' : `打卡月曆 (${store.completedDates.length}天)`}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPlanTargetWeek(isSunday ? 'next' : 'current');
                setPlannerOpen(true);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-700"
            >
              <FileUp className="h-4 w-4" />
              <span>排週課 / 匯入 PDF</span>
            </button>
          </div>
        </div>

        {/* Week Switcher (This Week vs Next Week) */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EDF2F8]">
          <div className="inline-flex rounded-xl bg-[#EEF3F9] p-1">
            <button
              type="button"
              onClick={() => setViewingWeekStart(currentWeekStart)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                viewingWeekStart === currentWeekStart
                  ? 'bg-white text-[#102342] shadow-xs'
                  : 'text-[#526580]'
              }`}
            >
              本週（{formatShortDate(currentWeekStart)} 起）
            </button>
            <button
              type="button"
              onClick={() => setViewingWeekStart(nextWeekStart)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                viewingWeekStart === nextWeekStart
                  ? 'bg-white text-[#102342] shadow-xs'
                  : 'text-[#526580]'
              }`}
            >
              下週（{formatShortDate(nextWeekStart)} 起）
              {store.weeks[nextWeekStart] ? ' ✓' : ''}
            </button>
          </div>

          {activeWeek && (
            <div className="text-xs font-semibold text-[#526580]">
              教材：<span className="text-[#102342] font-bold">{activeWeek.sourceTitle}</span>
              {' · '}
              已完成{' '}
              <span className="text-emerald-700 font-bold">
                {activeWeek.days.filter((d) => completedSet.has(d.dateStr)).length} / 5
              </span>{' '}
              天
            </div>
          )}
        </div>

        {/* Mon–Fri 5-Day Strip */}
        {activeWeek ? (
          <div className="grid grid-cols-5 gap-2">
            {activeWeek.days.map((day) => {
              const isDone = completedSet.has(day.dateStr);
              const isSelected = activeDay?.dateStr === day.dateStr;
              const isToday = day.dateStr === todayStr;
              const isMissed = day.dateStr < todayStr && !isDone;
              return (
                <button
                  key={day.dateStr}
                  type="button"
                  onClick={() => setSelectedDateStr(day.dateStr)}
                  className={`flex flex-col items-center justify-center rounded-xl border p-2.5 text-center transition-all ${
                    isSelected
                      ? 'border-emerald-600 bg-emerald-50/80 ring-2 ring-emerald-500/20'
                      : isDone
                      ? 'border-emerald-200 bg-[#F4FBF8]'
                      : isMissed
                      ? 'border-amber-200 bg-amber-50/50'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] hover:bg-white'
                  }`}
                >
                  <span className="text-xs font-extrabold text-[#102342]">
                    {day.weekdayLabel}
                    {isToday ? '·今' : ''}
                  </span>
                  <span className="text-[11px] font-mono text-[#64748B] mt-0.5">
                    {formatShortDate(day.dateStr)}
                  </span>
                  <span className="mt-1.5 text-xs font-bold">
                    {isDone ? (
                      <span className="text-emerald-600">✅ 完成</span>
                    ) : isMissed ? (
                      <span className="text-amber-700">📌 補做</span>
                    ) : (
                      <span className="text-[#64748B]">{day.words.length}字</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-6 text-center space-y-3">
            <div className="text-sm font-bold text-[#102342]">
              {viewingWeekStart === nextWeekStart
                ? '下週（週一～週五）還沒有安排單字課程喔！'
                : '本週（週一～週五）還沒有安排單字課程喔！'}
            </div>
            <p className="text-xs text-[#526580]">
              上傳學校的單字 PDF、照片，或直接貼上單字清單，系統會自動幫你拆成週一到週五每天 3～5 個字！
            </p>
            <button
              type="button"
              onClick={() => {
                setPlanTargetWeek(
                  viewingWeekStart === nextWeekStart ? 'next' : 'current'
                );
                setPlannerOpen(true);
              }}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700"
            >
              <FileUp className="h-4 w-4" />
              <span>立刻匯入 PDF / 單字安排課程</span>
            </button>
          </div>
        )}

        {/* Weekend Make-up Banner */}
        {isWeekend && missedDaysThisWeek.length > 0 && viewingWeekStart === currentWeekStart && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900">
            <span className="font-semibold">
              🌟 週末輕鬆補做：本週還有 {missedDaysThisWeek.length} 天還沒打勾（
              {missedDaysThisWeek.map((d) => d.weekdayLabel).join('、')}），點上方日期就能補完！
            </span>
          </div>
        )}

        {/* Collapsible Monthly Check-in Calendar */}
        {showMonthCal && (
          <div className="rounded-xl border border-[#DDE6F2] bg-[#F8FAFC] p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() =>
                  setCalMonth((prev) =>
                    prev.month === 0
                      ? { year: prev.year - 1, month: 11 }
                      : { year: prev.year, month: prev.month - 1 }
                  )
                }
                className="rounded-lg border border-[#D4DFEE] bg-white p-1.5 hover:bg-[#EEF3F9]"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div className="text-sm font-extrabold text-[#102342]">
                {calMonth.year} 年 {calMonth.month + 1} 月 · 打卡紀錄
              </div>
              <button
                type="button"
                onClick={() =>
                  setCalMonth((prev) =>
                    prev.month === 11
                      ? { year: prev.year + 1, month: 0 }
                      : { year: prev.year, month: prev.month + 1 }
                  )
                }
                className="rounded-lg border border-[#D4DFEE] bg-white p-1.5 hover:bg-[#EEF3F9]"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-[#64748B]">
              {['一', '二', '三', '四', '五', '六', '日'].map((wd) => (
                <div key={wd}>{wd}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1 text-center">
              {monthCells.map((cell, idx) => {
                if (!cell) return <div key={`empty-${idx}`} className="h-9" />;
                const done = completedSet.has(cell);
                const isT = cell === todayStr;
                const planned = scheduledDateSet.has(cell);
                const dayNum = parseInt(cell.split('-')[2], 10);
                return (
                  <div
                    key={cell}
                    className={`flex h-9 flex-col items-center justify-center rounded-lg text-xs font-bold ${
                      done
                        ? 'bg-emerald-600 text-white'
                        : isT
                        ? 'border-2 border-[#102342] bg-white text-[#102342]'
                        : planned
                        ? 'bg-amber-100/80 text-amber-900'
                        : 'bg-white text-[#64748B]'
                    }`}
                  >
                    <span className="leading-none">{dayNum}</span>
                    {done && <span className="text-[9px] leading-none mt-0.5">✓</span>}
                  </div>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#526580]">
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded bg-emerald-600" /> 已完成打卡
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded bg-amber-100 border border-amber-300" /> 已排定課程
              </span>
              <span>（跨週會自動清除舊對話段落，但打卡紀錄與單字永久保留）</span>
            </div>
          </div>
        )}
      </div>

      {/* Active Day Practice Workspace */}
      {activeWeek && activeDay && (
        <div className="space-y-4">
          {/* Today's Target Vocab (3–5 words, tap to hear first) */}
          <div className="rounded-2xl border border-[#DDE6F2] bg-white p-4 sm:p-5 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-extrabold text-[#102342]">
                🎯 {activeDay.weekdayLabel}（{formatShortDate(activeDay.dateStr)}）目標單字（先點來聽熟悉一下）
              </div>
              {completedSet.has(activeDay.dateStr) && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 border border-emerald-200">
                  <CheckCircle2 className="h-3.5 w-3.5" /> 本日已完成
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {activeDay.words.map((w) => (
                <button
                  key={w.word}
                  type="button"
                  onClick={() => {
                    stopShadowingPlayback();
                    speakEnglish(w.word, { rate: 0.88, engine: settings.voiceEngine });
                  }}
                  className="flex items-start justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-left hover:border-emerald-400 hover:bg-white transition-colors"
                >
                  <div className="min-w-0">
                    <div className="font-extrabold text-[#102342] text-base leading-tight">
                      {w.word}
                    </div>
                    <div className="text-[11px] font-mono text-[#64748B] mt-0.5">
                      {w.kkOrPhonetic} {w.pos}
                    </div>
                    <div className="text-xs font-semibold text-[#2B4362] mt-1">
                      {w.meaning}
                    </div>
                  </div>
                  <Volume2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                </button>
              ))}
            </div>
          </div>

          {/* Sentence-by-Sentence Shadowing Stage */}
          <div className="rounded-2xl bg-[#0D1E38] text-white p-4 sm:p-6 shadow-md space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div className="text-xs sm:text-sm font-bold text-emerald-300">
                🎧 {activeDay.titleZh || '今日一句一句影子跟唸'}
                {sentences.length > 0 && (
                  <span className="ml-2 text-slate-300 font-mono">
                    第 {sentenceIdx + 1} / {sentences.length} 句
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowZh((v) => !v)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-white/10 px-2.5 text-xs font-semibold text-white hover:bg-white/20"
                >
                  {showZh ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  <span>{showZh ? '隱藏中文' : '顯示中文'}</span>
                </button>
                <button
                  type="button"
                  disabled={generatingLesson}
                  onClick={() => handleGenerateDailySentences(true)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-white/10 px-2.5 text-xs font-semibold text-emerald-200 hover:bg-white/20 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${generatingLesson ? 'animate-spin' : ''}`} />
                  <span>{sentences.length > 0 ? '換一段新句子' : '產生今日短文'}</span>
                </button>
              </div>
            </div>

            {lessonError && (
              <div className="rounded-xl bg-rose-500/20 border border-rose-400/40 px-3.5 py-2.5 text-xs text-rose-100">
                {lessonError}
              </div>
            )}

            {sentences.length === 0 ? (
              <div className="py-8 text-center space-y-4">
                <p className="text-sm sm:text-base text-slate-200">
                  準備好了嗎？AI 會用上面這 {activeDay.words.length} 個單字，幫你編一段短短 3～4 句的生活英文來一句一句跟唸！
                </p>
                <button
                  type="button"
                  disabled={generatingLesson}
                  onClick={() => handleGenerateDailySentences(false)}
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-6 text-sm font-extrabold text-[#062016] hover:bg-emerald-400 disabled:opacity-60"
                >
                  {generatingLesson ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>正在編寫今日短句...</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 fill-current" />
                      <span>開始產生今日影子練習</span>
                    </>
                  )}
                </button>
              </div>
            ) : (
              <>
                {/* Large Subtitle Display */}
                <div className="min-h-[120px] flex flex-col items-center justify-center text-center py-3 px-2 space-y-3">
                  <p className="text-2xl sm:text-3xl font-extrabold leading-relaxed tracking-tight flex flex-wrap justify-center gap-x-2 gap-y-1">
                    {currentSentence &&
                      tokenizeWithOffsets(currentSentence.en).map((tok, idx) => {
                        const clean = tok.word.toLowerCase().replace(/[^a-z']/g, '');
                        const isTarget = targetWordLowerSet.has(clean);
                        const isActive = idx === activeWordIdx;
                        return (
                          <span
                            key={`${sentenceIdx}-${idx}`}
                            className={`rounded-md px-1 transition-colors ${
                              isActive
                                ? 'bg-emerald-400 text-[#06182C]'
                                : isTarget
                                ? 'text-amber-300 underline decoration-amber-400/70 underline-offset-4'
                                : 'text-white'
                            }`}
                          >
                            {tok.word}
                          </span>
                        );
                      })}
                  </p>

                  {showZh && currentSentence && (
                    <p className="text-sm sm:text-base text-slate-300 font-medium">
                      {currentSentence.zh}
                    </p>
                  )}

                  {/* Repeat-After-Me Pause Countdown Bar */}
                  <div className="w-full max-w-md min-h-[42px] flex flex-col items-center justify-center">
                    {loadingAudio ? (
                      <div className="text-xs font-semibold text-emerald-300">
                        🎙️ 正在準備真人女聲...
                      </div>
                    ) : playerPhase === 'speaking' ? (
                      <div className="text-xs font-bold text-emerald-300">
                        🔊 老師正在唸這一句⋯先專心聽（等等會停下來讓你唸）
                      </div>
                    ) : playerPhase === 'pausing' ? (
                      <div className="w-full space-y-1.5">
                        <div className="flex items-center justify-between text-xs font-extrabold text-amber-300">
                          <span>🗣️ 換你跟著唸出來！</span>
                          <span className="font-mono">
                            {(pauseRemainingMs / 1000).toFixed(1)} 秒
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-white/15">
                          <div
                            className="h-full bg-amber-400 transition-all duration-75"
                            style={{
                              width: `${Math.max(
                                0,
                                Math.min(100, (pauseRemainingMs / Math.max(1, pauseTotalMs)) * 100)
                              )}%`,
                            }}
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-slate-400">
                        點下方「逐句自動跟唸」，每句唸完都會自動停頓留時間讓你跟著開口！
                      </div>
                    )}
                  </div>
                </div>

                {/* Sentence Dots Selector */}
                <div className="flex items-center justify-center gap-2">
                  {sentences.map((_, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => playSentenceStep(i, false)}
                      className={`h-8 min-w-[36px] rounded-lg px-2 text-xs font-bold transition-colors ${
                        i === sentenceIdx
                          ? 'bg-emerald-400 text-[#06182C]'
                          : 'bg-white/10 text-slate-200 hover:bg-white/20'
                      }`}
                    >
                      第{i + 1}句
                    </button>
                  ))}
                </div>

                {/* Primary Playback Controls */}
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2 border-t border-white/10">
                  <button
                    type="button"
                    disabled={sentenceIdx === 0}
                    onClick={() => playSentenceStep(Math.max(0, sentenceIdx - 1), false)}
                    className="inline-flex min-h-[42px] items-center gap-1 rounded-xl bg-white/10 px-3 text-xs font-bold text-white hover:bg-white/20 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-4 w-4" /> 上一句
                  </button>

                  {playerPhase === 'idle' ? (
                    <button
                      type="button"
                      onClick={() => playSentenceStep(sentenceIdx, true)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-500 px-5 text-sm font-extrabold text-[#062016] hover:bg-emerald-400"
                    >
                      <Play className="h-4 w-4 fill-current" />
                      <span>逐句自動跟唸</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopShadowingPlayback}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-500 px-5 text-sm font-extrabold text-white hover:bg-rose-400"
                    >
                      <Pause className="h-4 w-4" />
                      <span>暫停播放</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => playSentenceStep(sentenceIdx, false)}
                    className="inline-flex min-h-[42px] items-center gap-1 rounded-xl bg-white/10 px-3 text-xs font-bold text-white hover:bg-white/20"
                  >
                    <Volume2 className="h-4 w-4" /> 重聽這句
                  </button>

                  <button
                    type="button"
                    disabled={sentenceIdx >= sentences.length - 1}
                    onClick={() =>
                      playSentenceStep(Math.min(sentences.length - 1, sentenceIdx + 1), false)
                    }
                    className="inline-flex min-h-[42px] items-center gap-1 rounded-xl bg-white/10 px-3 text-xs font-bold text-white hover:bg-white/20 disabled:opacity-40"
                  >
                    下一句 <ChevronRight className="h-4 w-4" />
                  </button>
                </div>

                {/* Speed + Loop + Extra Pause Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
                  <div className="inline-flex rounded-xl bg-white/10 p-1">
                    {SPEED_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setSpeed(opt.value)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                          speed === opt.value
                            ? 'bg-white text-[#06182C]'
                            : 'text-slate-200 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setLoopSentence((v) => !v)}
                      className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl px-3 text-xs font-bold transition-colors ${
                        loopSentence
                          ? 'bg-amber-400 text-[#06182C]'
                          : 'bg-white/10 text-slate-200 hover:bg-white/20'
                      }`}
                    >
                      <Repeat className="h-3.5 w-3.5" />
                      <span>{loopSentence ? '單句循環：開' : '單句循環'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setExtraLongPause((v) => !v)}
                      className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl px-3 text-xs font-bold transition-colors ${
                        extraLongPause
                          ? 'bg-emerald-400 text-[#06182C]'
                          : 'bg-white/10 text-slate-200 hover:bg-white/20'
                      }`}
                    >
                      <span>{extraLongPause ? '⏱️ 停頓加長：開' : '⏱️ 停頓加長'}</span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Optional Pronunciation Check + Complete Today Bar */}
          {sentences.length > 0 && currentSentence && (
            <div className="rounded-2xl border border-[#DDE6F2] bg-white p-4 shadow-xs space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={handleCheckPronunciation}
                  className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition-colors ${
                    checkingPronunciation
                      ? 'bg-rose-600 text-white'
                      : 'border border-[#D4DFEE] bg-[#F8FAFC] text-[#102342] hover:bg-[#EEF3F9]'
                  }`}
                >
                  {checkingPronunciation ? (
                    <>
                      <Square className="h-4 w-4 fill-current" />
                      <span>正在聽你唸這句⋯（點一下停止）</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-4 w-4 text-emerald-600" />
                      <span>幫我檢查這句發音（想測再按）</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleCompleteToday}
                  className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-extrabold text-white hover:bg-emerald-700"
                >
                  <CheckCircle2 className="h-5 w-5" />
                  <span>
                    {completedSet.has(activeDay.dateStr)
                      ? '再次打卡完成（已收進單字庫）'
                      : `完成 ${activeDay.weekdayLabel} 影子練習（打勾＋存單字）`}
                  </span>
                </button>
              </div>

              {checkingPronunciation && interimSpoken && (
                <div className="rounded-xl bg-[#F4F7FB] px-3.5 py-2 text-xs font-semibold text-[#102342]">
                  即時聽到：「{interimSpoken}」
                </div>
              )}

              {pronError && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2 text-xs font-semibold text-amber-900">
                  {pronError}
                </div>
              )}

              {pronResult && (
                <div className="rounded-xl bg-[#F7FAFD] border border-[#DDE6F2] p-3.5 space-y-1.5">
                  <div className="text-sm font-extrabold text-[#102342]">
                    {pronResult.feedbackTitle}
                  </div>
                  <div className="text-xs text-[#526580]">{pronResult.feedbackDetail}</div>
                  <div className="flex flex-wrap gap-x-2 gap-y-1 pt-1 text-base font-bold">
                    {pronResult.words.map((w, i) => (
                      <span
                        key={i}
                        className={
                          w.matched
                            ? 'text-emerald-700'
                            : 'text-amber-700 underline decoration-amber-400 underline-offset-4'
                        }
                      >
                        {w.text}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Weekly Planner Modal (Upload PDF / Photo / Text -> Distribute Mon–Fri) */}
      {plannerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C1A30]/55 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPlannerOpen(false);
          }}
        >
          <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-[#102342]">
                📅 安排每週影子練習（週一～週五）
              </h3>
              <button
                type="button"
                onClick={() => setPlannerOpen(false)}
                className="rounded-lg bg-[#EEF3F9] px-3 py-1.5 text-xs font-bold text-[#102342]"
              >
                關閉
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPlanTargetWeek('next')}
                className={`rounded-xl border p-2.5 text-xs font-bold ${
                  planTargetWeek === 'next'
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                    : 'border-[#DDE6F2] text-[#526580]'
                }`}
              >
                排入下週（{formatShortDate(nextWeekStart)} 週一起）
              </button>
              <button
                type="button"
                onClick={() => setPlanTargetWeek('current')}
                className={`rounded-xl border p-2.5 text-xs font-bold ${
                  planTargetWeek === 'current'
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                    : 'border-[#DDE6F2] text-[#526580]'
                }`}
              >
                排入本週（{formatShortDate(currentWeekStart)} 週一起）
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-[#102342] mb-1">
                  本週教材名稱（選填）
                </label>
                <input
                  value={planTitle}
                  onChange={(e) => setPlanTitle(e.target.value)}
                  placeholder="例如：高一英文 U3 單字表"
                  className="w-full rounded-xl border border-[#D4DFEE] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-[#102342] mb-1">
                  每天練習幾個單字
                </label>
                <select
                  value={wordsPerDay}
                  onChange={(e) => setWordsPerDay(parseInt(e.target.value, 10))}
                  className="w-full rounded-xl border border-[#D4DFEE] px-3 py-2 text-sm bg-white"
                >
                  <option value={3}>每天 3 個字（超輕鬆）</option>
                  <option value={4}>每天 4 個字（推薦）</option>
                  <option value={5}>每天 5 個字（充實）</option>
                  <option value={6}>每天 6 個字（進階）</option>
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-[#102342]">
                  上傳單字 PDF / 照片 / TXT，或直接貼上單字清單
                </label>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#102342] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#1B3763]"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  <span>選擇 PDF / 檔案</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,application/pdf,image/*,.txt,.csv"
                  onChange={handleFileSelected}
                  className="hidden"
                />
              </div>

              {uploadedFileName && (
                <div className="flex items-center justify-between rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs font-semibold text-emerald-900">
                  <span>📎 已選擇檔案：{uploadedFileName}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setUploadedFileName('');
                      setUploadedFileBase64('');
                      setUploadedMimeType('');
                    }}
                    className="text-rose-600 font-bold"
                  >
                    移除
                  </button>
                </div>
              )}

              <textarea
                rows={4}
                value={rawTextInput}
                onChange={(e) => setRawTextInput(e.target.value)}
                placeholder="也可以直接貼上一串單字（每行一個字，或整段貼上，AI 會自動整理並補中文與音標）..."
                className="w-full rounded-xl border border-[#D4DFEE] p-3 text-sm"
              />

              <button
                type="button"
                disabled={extracting}
                onClick={handleExtractVocab}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#102342] text-sm font-bold text-white hover:bg-[#1B3763] disabled:opacity-60"
              >
                {extracting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>正在讀取檔案並整理單字...</span>
                  </>
                ) : (
                  <span>🔍 讀取並預覽單字清單</span>
                )}
              </button>
            </div>

            {plannerError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-semibold text-rose-800">
                {plannerError}
              </div>
            )}

            {extractedWords.length > 0 && (
              <div className="space-y-2.5 rounded-xl border border-[#DDE6F2] bg-[#F8FAFC] p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-[#102342]">
                    ✅ 已讀出 {extractedWords.length} 個單字（可刪掉不要的字）
                  </span>
                  <span className="text-[11px] text-[#526580]">
                    將自動隨機分配到週一～週五
                  </span>
                </div>
                <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                  {extractedWords.map((w, idx) => (
                    <div
                      key={`${w.word}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-lg bg-white border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
                    >
                      <div className="truncate">
                        <strong className="text-[#102342]">{w.word}</strong>{' '}
                        <span className="text-[#64748B]">{w.pos}</span>{' '}
                        <span className="text-[#2B4362]">{w.meaning}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setExtractedWords((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-slate-400 hover:text-rose-600 shrink-0"
                        aria-label="移除單字"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleConfirmScheduleWeek}
                  className="w-full min-h-[44px] rounded-xl bg-emerald-600 text-sm font-extrabold text-white hover:bg-emerald-700"
                >
                  ✅ 確認排入{planTargetWeek === 'next' ? '下週' : '本週'}（週一～週五）
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
