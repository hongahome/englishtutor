import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Tv,
  Volume2,
  Gauge,
  AlertCircle,
} from 'lucide-react';
import {
  AppSettings,
  ChatDisplayMode,
  ChatTurn,
  DifficultyLevel,
  SpeechSpeed,
  VocabItem,
} from '../types/tutor';
import { requestTutorChat } from '../utils/api';
import {
  SpeechLangMode,
  SpeechRecognitionLike,
  speakEnglish,
  startEnglishRecognition,
  stopSpeaking,
  tokenizeWithOffsets,
} from '../utils/speech';
import { FollowReadBox } from './FollowReadBox';
import { VocabChipRow } from './VocabChipRow';

interface TopicChatModuleProps {
  difficulty: DifficultyLevel;
  settings: AppSettings;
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

const PRESET_TOPICS = [
  { id: 'minecraft', label: 'Minecraft / 遊戲', prompt: 'Minecraft and video games' },
  { id: 'nba', label: '運動 / NBA', prompt: 'Sports and NBA basketball' },
  { id: 'anime', label: '動漫電影', prompt: 'Anime and popular movies' },
  { id: 'food', label: '美食日常', prompt: 'Taiwanese night market food and daily snacks' },
  { id: 'school', label: '高中校園', prompt: 'High school life, clubs, and friends' },
];

const INITIAL_WELCOME: ChatTurn = {
  id: 'welcome-turn',
  role: 'assistant',
  text: "Hey! So glad you're here. Wanna chat about games, NBA, or food today?",
  chineseTranslation: '嗨！超開心你來找我聊。今天想聊遊戲、NBA 還是美食呢？',
  coachTip:
    '點上面任一個興趣主題就能立刻開聊！就算只講幾個單字或中英夾雜也沒關係，就像跟朋友聊天一樣放輕鬆。',
  vocabList: [
    {
      word: 'wanna',
      kkOrPhonetic: '/ˈwɑː.nə/',
      pos: 'phr.',
      meaning: '想要（want to 的自然口語）',
      example: 'Do you wanna grab some bubble tea?',
    },
    {
      word: 'glad',
      kkOrPhonetic: '/ɡlæd/',
      pos: 'adj.',
      meaning: '開心的、高興的',
      example: "I'm so glad we're talking today!",
    },
  ],
  timestamp: Date.now(),
};

export function TopicChatModule({
  difficulty,
  settings,
  savedWords,
  onSaveWord,
  onAutoSaveWords,
}: TopicChatModuleProps) {
  const [displayMode, setDisplayMode] = useState<ChatDisplayMode>('chat');
  const [activeTopic, setActiveTopic] = useState<string>('日常聊天');
  const [showCustomTopic, setShowCustomTopic] = useState(false);
  const [customTopicInput, setCustomTopicInput] = useState('');

  const [messages, setMessages] = useState<ChatTurn[]>([INITIAL_WELCOME]);
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Per-message translation visibility in chat mode
  const [visibleTranslations, setVisibleTranslations] = useState<Record<string, boolean>>({
    'welcome-turn': settings.defaultShowTranslation,
  });

  // Speaking / Microphone state
  const [listening, setListening] = useState(false);
  const [speechLang, setSpeechLang] = useState<SpeechLangMode>('en');
  const [micHint, setMicHint] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  // Theater TV Subtitle Mode states
  const [theaterSpeed, setTheaterSpeed] = useState<SpeechSpeed>(settings.defaultSpeed);
  const [theaterShowZh, setTheaterShowZh] = useState<boolean>(true);
  const [activeWordIndex, setActiveWordIndex] = useState<number>(-1);
  const [isSpeakingTheater, setIsSpeakingTheater] = useState<boolean>(false);
  const [isVoiceLoading, setIsVoiceLoading] = useState<boolean>(false);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setTheaterSpeed(settings.defaultSpeed);
  }, [settings.defaultSpeed]);

  useEffect(() => {
    if (displayMode === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, loading, displayMode]);

  useEffect(() => {
    return () => {
      stopSpeaking();
      recognitionRef.current?.abort();
    };
  }, []);

  const latestAssistantTurn = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'assistant') return messages[i];
    }
    return INITIAL_WELCOME;
  }, [messages]);

  const latestUserTurn = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'user') return messages[i];
    }
    return null;
  }, [messages]);

  const theaterTokens = useMemo(
    () => tokenizeWithOffsets(latestAssistantTurn.text),
    [latestAssistantTurn.text]
  );

  const playTheaterSubtitle = (text: string, speed: SpeechSpeed = theaterSpeed) => {
    setActiveWordIndex(-1);
    speakEnglish(text, {
      rate: speed,
      onLoadingChange: (isLoading) => setIsVoiceLoading(isLoading),
      onStart: () => {
        setIsVoiceLoading(false);
        setIsSpeakingTheater(true);
      },
      onWordIndex: (idx) => setActiveWordIndex(idx),
      onEnd: () => {
        setIsVoiceLoading(false);
        setIsSpeakingTheater(false);
        setActiveWordIndex(-1);
      },
      onError: (msg) => {
        setMicHint(msg);
        setIsVoiceLoading(false);
        setIsSpeakingTheater(false);
        setActiveWordIndex(-1);
      },
    });
  };

  const handleStartTopic = async (topicLabel: string, topicPrompt: string) => {
    setActiveTopic(topicLabel);
    setShowCustomTopic(false);
    setErrorMsg(null);
    setMicHint(null);
    setLoading(true);
    stopSpeaking();

    try {
      const data = await requestTutorChat({
        messages: [],
        topic: topicPrompt,
        difficulty,
        mode: displayMode,
        startTopic: true,
      });

      const turnId = `ai-${Date.now()}`;
      const newTurn: ChatTurn = {
        id: turnId,
        role: 'assistant',
        text: data.englishReply,
        chineseTranslation: data.chineseTranslation,
        coachTip: data.coachTip,
        vocabList: data.vocabList ?? [],
        timestamp: Date.now(),
      };

      setMessages([newTurn]);
      setVisibleTranslations({ [turnId]: settings.defaultShowTranslation });

      if (settings.autoCollectVocab && data.vocabList?.length) {
        onAutoSaveWords(data.vocabList, `主題：${topicLabel}`);
      }

      if (displayMode === 'theater') {
        playTheaterSubtitle(data.englishReply, theaterSpeed);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '連線發生問題，請再試一次。');
    } finally {
      setLoading(false);
    }
  };

  const handleSendMessage = async (overrideText?: string) => {
    const content = (overrideText ?? inputText).trim();
    if (!content || loading) return;

    setInputText('');
    setErrorMsg(null);
    setMicHint(null);
    stopSpeaking();

    const userTurn: ChatTurn = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: content,
      timestamp: Date.now(),
    };

    const nextHistory = [...messages, userTurn];
    setMessages(nextHistory);
    setLoading(true);

    try {
      const data = await requestTutorChat({
        messages: nextHistory.map((m) => ({ role: m.role, text: m.text })),
        topic: activeTopic,
        difficulty,
        mode: displayMode,
        startTopic: false,
      });

      const turnId = `ai-${Date.now()}`;
      const aiTurn: ChatTurn = {
        id: turnId,
        role: 'assistant',
        text: data.englishReply,
        chineseTranslation: data.chineseTranslation,
        coachTip: data.coachTip,
        vocabList: data.vocabList ?? [],
        timestamp: Date.now(),
      };

      setMessages((prev) => [...prev, aiTurn]);
      setVisibleTranslations((prev) => ({
        ...prev,
        [turnId]: settings.defaultShowTranslation,
      }));

      // In Theater mode, always auto-collect key words as requested, or respect settings in Chat mode
      if ((displayMode === 'theater' || settings.autoCollectVocab) && data.vocabList?.length) {
        onAutoSaveWords(data.vocabList, `對話：${activeTopic}`);
      }

      if (displayMode === 'theater') {
        playTheaterSubtitle(data.englishReply, theaterSpeed);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '無法取得 AI 回覆，請再試一次。');
    } finally {
      setLoading(false);
    }
  };

  const toggleVoiceInput = (autoSubmit: boolean) => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    setMicHint(null);
    setErrorMsg(null);
    setListening(true);

    recognitionRef.current = startEnglishRecognition(
      {
        onInterim: (transcript) => {
          setInputText(transcript);
        },
        onFinal: (transcript) => {
          setInputText(transcript);
          if (autoSubmit && transcript.trim()) {
            void handleSendMessage(transcript.trim());
          }
        },
        onError: (msg) => {
          setMicHint(msg);
        },
        onEnd: () => {
          setListening(false);
        },
      },
      speechLang
    );
  };

  const toggleTranslation = (id: string) => {
    setVisibleTranslations((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-5">
      {/* Topic Selector & Mode Switch Toolbar */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          {/* Quick Topics */}
          <div className="flex flex-wrap items-center gap-2">
            {PRESET_TOPICS.map((t) => {
              const isSelected = activeTopic === t.label;
              return (
                <button
                  key={t.id}
                  type="button"
                  disabled={loading}
                  onClick={() => void handleStartTopic(t.label, t.prompt)}
                  className={`min-h-[42px] rounded-xl px-3.5 py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                    isSelected
                      ? 'bg-[#102342] text-white'
                      : 'bg-[#F2F5FA] text-[#284060] hover:bg-[#E5EDF7]'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setShowCustomTopic((v) => !v)}
              className={`min-h-[42px] rounded-xl px-3.5 py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                showCustomTopic
                  ? 'bg-emerald-600 text-white'
                  : 'border border-[#D7E1EE] bg-white text-[#284060] hover:border-[#102342]'
              }`}
            >
              自訂主題
            </button>
          </div>

          {/* Chat vs TV Subtitle Speaking Mode Segmented Switcher */}
          <div className="inline-flex self-start rounded-xl bg-[#EEF2F7] p-1 lg:self-auto shrink-0">
            <button
              type="button"
              onClick={() => {
                stopSpeaking();
                setDisplayMode('chat');
              }}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                displayMode === 'chat'
                  ? 'bg-white text-[#102342] shadow-xs'
                  : 'text-[#526580] hover:text-[#102342]'
              }`}
            >
              <MessageSquare className="h-4 w-4" />
              <span>對話聊天室</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setDisplayMode('theater');
                playTheaterSubtitle(latestAssistantTurn.text, theaterSpeed);
              }}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                displayMode === 'theater'
                  ? 'bg-[#102342] text-white shadow-xs'
                  : 'text-[#526580] hover:text-[#102342]'
              }`}
            >
              <Tv className="h-4 w-4 text-emerald-400" />
              <span>電視字幕口說模式</span>
            </button>
          </div>
        </div>

        {showCustomTopic && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!customTopicInput.trim()) return;
              void handleStartTopic(customTopicInput.trim(), customTopicInput.trim());
              setCustomTopicInput('');
            }}
            className="mt-4 flex flex-col gap-2.5 border-t border-[#E6ECF3] pt-4 sm:flex-row"
          >
            <input
              type="text"
              value={customTopicInput}
              onChange={(e) => setCustomTopicInput(e.target.value)}
              placeholder="輸入你想聊的主題（例如：Valorant、周杰倫、社團成發、打羽球）"
              className="min-h-[44px] flex-1 rounded-xl border border-[#D4DFEC] bg-[#FAFBFD] px-4 text-sm text-[#102342] placeholder:text-[#7A8DA8] focus:border-emerald-500 focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={!customTopicInput.trim() || loading}
              className="min-h-[44px] rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
            >
              開始聊這個主題
            </button>
          </form>
        )}
      </section>

      {errorMsg && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* ==================== MODE A: TV SUBTITLE SPEAKING MODE ==================== */}
      {displayMode === 'theater' ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
          {/* Left / Main Theater Stage */}
          <div className="space-y-5 lg:col-span-8">
            {/* Dark Cinema Subtitle Billboard */}
            <div className="rounded-3xl bg-[#0C1A30] p-6 sm:p-8 text-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
                <div className="text-xs font-medium tracking-wide text-slate-300">
                  電視字幕口說劇院 · 目前話題：{activeTopic}
                </div>
                <button
                  type="button"
                  onClick={() => setTheaterShowZh((v) => !v)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-white/15 whitespace-nowrap shrink-0 transition-colors"
                >
                  {theaterShowZh ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5" />
                      <span>隱藏中文（練純聽力）</span>
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5" />
                      <span>顯示中文翻譯</span>
                    </>
                  )}
                </button>
              </div>

              {/* Giant Karaoke Subtitle Area */}
              <div className="flex min-h-[170px] flex-col items-center justify-center py-8 text-center">
                {loading ? (
                  <div className="flex flex-col items-center gap-3 text-slate-300">
                    <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
                    <span className="text-base">私教正在想下一句自然回應...</span>
                  </div>
                ) : (
                  <>
                    <p
                      className="max-w-3xl text-balance font-bold leading-snug tracking-wide"
                      style={{ fontSize: 'clamp(1.65rem, 3vw, 2.65rem)' }}
                    >
                      {theaterTokens.map((token, idx) => {
                        const isActive = isSpeakingTheater && activeWordIndex === idx;
                        const isSpokenPast =
                          isSpeakingTheater && activeWordIndex > idx && activeWordIndex !== -1;
                        return (
                          <span
                            key={`${token.word}-${idx}`}
                            className={`inline-block mx-[0.14em] rounded-md px-1 transition-colors duration-150 ${
                              isActive
                                ? 'bg-emerald-400/20 text-emerald-300 underline decoration-emerald-400 decoration-2 underline-offset-8'
                                : isSpokenPast
                                  ? 'text-white'
                                  : 'text-slate-100'
                            }`}
                          >
                            {token.word}
                          </span>
                        );
                      })}
                    </p>

                    {theaterShowZh && latestAssistantTurn.chineseTranslation && (
                      <p className="mt-5 max-w-2xl text-base sm:text-lg font-normal text-slate-300 leading-relaxed">
                        {latestAssistantTurn.chineseTranslation}
                      </p>
                    )}
                  </>
                )}
              </div>

              {/* Speed Controls + Big Replay Button */}
              <div className="flex flex-col gap-3 border-t border-white/10 pt-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2">
                  <Gauge className="h-4 w-4 text-slate-400 shrink-0" />
                  <div className="inline-flex rounded-xl bg-white/10 p-1">
                    {([0.75, 0.88, 1.0] as SpeechSpeed[]).map((spd) => {
                      const label =
                        spd === 0.75 ? '0.75x 慢速' : spd === 0.88 ? '0.88x 適中' : '1.0x 正常';
                      const active = theaterSpeed === spd;
                      return (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => {
                            setTheaterSpeed(spd);
                            playTheaterSubtitle(latestAssistantTurn.text, spd);
                          }}
                          className={`min-h-[38px] rounded-lg px-3 py-1 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                            active
                              ? 'bg-emerald-500 text-[#07182B]'
                              : 'text-slate-200 hover:bg-white/10'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={loading}
                  onClick={() => playTheaterSubtitle(latestAssistantTurn.text, theaterSpeed)}
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-[#0C1A30] hover:bg-emerald-50 whitespace-nowrap shrink-0 transition-colors"
                >
                  {isVoiceLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin text-emerald-600" />
                      <span>準備女聲朗讀...</span>
                    </>
                  ) : (
                    <>
                      <RotateCcw className="h-4 w-4" />
                      <span>再聽一遍</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Zero-Pressure Giant Circular Mic Interaction Zone */}
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 text-center">
              <div className="flex flex-col items-center">
                <div className="mb-4 inline-flex rounded-xl bg-[#EEF2F7] p-1">
                  <button
                    type="button"
                    disabled={listening}
                    onClick={() => setSpeechLang('en')}
                    className={`min-h-[34px] rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                      speechLang === 'en'
                        ? 'bg-white text-[#102342] shadow-xs'
                        : 'text-[#526580] hover:text-[#102342]'
                    }`}
                  >
                    🇺🇸 純英文練口說
                  </button>
                  <button
                    type="button"
                    disabled={listening}
                    onClick={() => setSpeechLang('bilingual')}
                    className={`min-h-[34px] rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                      speechLang === 'bilingual'
                        ? 'bg-[#102342] text-white shadow-xs'
                        : 'text-[#526580] hover:text-[#102342]'
                    }`}
                  >
                    🇹🇼 中英夾雜（AI 聽懂）
                  </button>
                </div>

                <button
                  type="button"
                  disabled={loading}
                  onClick={() => toggleVoiceInput(true)}
                  className={`flex h-24 w-24 sm:h-28 sm:w-28 flex-col items-center justify-center rounded-full text-white shadow-md transition-transform active:scale-95 disabled:opacity-50 ${
                    listening
                      ? 'bg-rose-600 ring-8 ring-rose-100'
                      : 'bg-emerald-600 hover:bg-emerald-700 ring-8 ring-emerald-50'
                  }`}
                >
                  {listening ? (
                    <MicOff className="h-9 w-9" />
                  ) : (
                    <Mic className="h-9 w-9" />
                  )}
                </button>

                <div className="mt-4 text-base font-bold text-[#102342]">
                  {listening
                    ? speechLang === 'bilingual'
                      ? '正在聽你說（可中英夾雜）⋯（講完自動送出，或再點停止）'
                      : '正在聽你說英文⋯（講完自動送出，或再點停止）'
                    : speechLang === 'bilingual'
                      ? '點擊開口講（可中英夾雜）'
                      : '點擊說英文'}
                </div>
                <p className="mt-1 text-sm text-[#526580]">
                  {speechLang === 'bilingual'
                    ? '忘記單字就夾中文沒關係！學姊會自然接話並在建議區教你那個詞的英文喔。'
                    : '文法有錯或講得斷斷續續都完全沒關係，勇敢開口我就聽得懂！'}
                </p>

                {listening && inputText && (
                  <div className="mt-3 rounded-xl bg-[#F2F6FB] px-4 py-2 text-sm font-medium text-[#102342]">
                    即時辨識：「{inputText}」
                  </div>
                )}

                {micHint && (
                  <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
                    <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
                    <span>{micHint}</span>
                  </div>
                )}

                {/* Keyboard fallback for silent/no-mic places */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSendMessage();
                  }}
                  className="mt-5 flex w-full max-w-xl gap-2"
                >
                  <input
                    type="text"
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    placeholder="在不方便講話的地方，也可以直接打英文回覆..."
                    className="min-h-[44px] flex-1 rounded-xl border border-[#D4DFEC] bg-[#FAFBFD] px-4 text-sm text-[#102342] placeholder:text-[#7A8DA8] focus:border-emerald-500 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!inputText.trim() || loading}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#102342] px-4 text-sm font-semibold text-white hover:bg-[#1A355E] disabled:opacity-40 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Send className="h-4 w-4" />
                    <span>送出</span>
                  </button>
                </form>
              </div>
            </div>
          </div>

          {/* Right Side Deck: Gentle Coaching Tip + Last Spoken + Auto-Collected Vocab */}
          <aside className="space-y-4 lg:col-span-4">
            {latestUserTurn && (
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
                <div className="text-xs font-semibold text-[#526580]">你剛剛說的</div>
                <p className="mt-1.5 text-base font-medium text-[#102342]">
                  “{latestUserTurn.text}”
                </p>
              </div>
            )}

            {latestAssistantTurn.coachTip && (
              <div className="rounded-2xl border border-emerald-200/80 bg-[#F2FBF7] p-5">
                <div className="text-xs font-semibold text-emerald-800">
                  學長姐溫柔小提醒
                </div>
                <p className="mt-2 text-sm leading-relaxed text-[#1B3A4B]">
                  {latestAssistantTurn.coachTip}
                </p>
              </div>
            )}

            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
              <div className="flex items-center justify-between">
                <div className="text-sm font-bold text-[#102342]">本輪關鍵單字</div>
                <span className="text-xs text-emerald-700 font-medium">已自動收入單字庫</span>
              </div>

              <div className="mt-3 space-y-3">
                {(latestAssistantTurn.vocabList ?? []).map((v, idx) => (
                  <div
                    key={`${v.word}-${idx}`}
                    className="border-b border-[#EEF2F7] pb-3 last:border-b-0 last:pb-0"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-[#102342]">{v.word}</span>
                        <span className="ml-2 font-mono text-xs text-[#64748B]">
                          {v.kkOrPhonetic}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => speakEnglish(v.word, { rate: 0.85 })}
                        aria-label={`朗讀 ${v.word}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#4E627F] hover:bg-[#EEF2F7]"
                      >
                        <Volume2 className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mt-0.5 text-sm text-[#284060]">
                      {v.pos} {v.meaning}
                    </div>
                    <div className="mt-1 text-xs text-[#64748B]">{v.example}</div>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </div>
      ) : (
        /* ==================== MODE B: STANDARD CHATROOM ==================== */
        <div className="rounded-2xl border border-[#E2E8F0] bg-white overflow-hidden">
          {/* Messages Feed */}
          <div className="max-h-[60vh] min-h-[380px] overflow-y-auto p-4 sm:p-6 space-y-5 bg-[#FAFBFD]">
            {messages.map((turn) => {
              if (turn.role === 'user') {
                return (
                  <div key={turn.id} className="flex justify-end">
                    <div className="max-w-[85%] sm:max-w-[72%] rounded-2xl rounded-br-md bg-[#102342] px-5 py-3.5 text-white">
                      <p className="text-base leading-relaxed">{turn.text}</p>
                    </div>
                  </div>
                );
              }

              const showZh = Boolean(visibleTranslations[turn.id]);

              return (
                <div key={turn.id} className="flex justify-start">
                  <div className="w-full max-w-3xl rounded-2xl rounded-bl-md border border-[#E2E8F0] bg-white p-5">
                    <div className="text-xs font-semibold text-[#526580]">
                      AI 英語私教 · {activeTopic}
                    </div>

                    {/* English Reply */}
                    <p className="mt-2 text-lg sm:text-xl font-semibold leading-relaxed text-[#102342]">
                      {turn.text}
                    </p>

                    {/* Action Controls Row */}
                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => speakEnglish(turn.text, { rate: 1.0 })}
                        className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#102342] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1B3763] whitespace-nowrap shrink-0 transition-colors"
                      >
                        <Volume2 className="h-4 w-4" />
                        <span>正常朗讀</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => speakEnglish(turn.text, { rate: 0.75 })}
                        className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <Gauge className="h-4 w-4" />
                        <span>0.75x 慢速清晰</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleTranslation(turn.id)}
                        className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#D4DFEC] bg-white px-3.5 py-2 text-xs font-semibold text-[#284060] hover:bg-[#F2F5FA] whitespace-nowrap shrink-0 transition-colors"
                      >
                        {showZh ? (
                          <>
                            <EyeOff className="h-4 w-4" />
                            <span>隱藏中文翻譯</span>
                          </>
                        ) : (
                          <>
                            <Eye className="h-4 w-4" />
                            <span>顯示中文翻譯</span>
                          </>
                        )}
                      </button>
                    </div>

                    {/* Chinese Translation */}
                    {showZh && turn.chineseTranslation && (
                      <div className="mt-3 rounded-xl bg-[#F4F7FB] px-4 py-3 text-sm leading-relaxed text-[#284060]">
                        {turn.chineseTranslation}
                      </div>
                    )}

                    {/* Follow-Read Pronunciation Challenge */}
                    <FollowReadBox targetText={turn.text} />

                    {/* Coach Tip */}
                    {turn.coachTip && (
                      <div className="mt-4 rounded-xl border border-emerald-200/80 bg-[#F2FBF7] px-4 py-3 text-sm leading-relaxed text-[#1B3A4B]">
                        <span className="font-semibold text-emerald-800">學長姐建議：</span>
                        {turn.coachTip}
                      </div>
                    )}

                    {/* Vocab List for this Turn */}
                    {turn.vocabList && turn.vocabList.length > 0 && (
                      <VocabChipRow
                        items={turn.vocabList}
                        savedWords={savedWords}
                        onSaveWord={(item) => onSaveWord(item, `對話：${activeTopic}`)}
                        onSaveAll={() =>
                          onAutoSaveWords(turn.vocabList ?? [], `對話：${activeTopic}`)
                        }
                      />
                    )}
                  </div>
                </div>
              );
            })}

            {loading && (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2.5 rounded-2xl border border-[#E2E8F0] bg-white px-5 py-3.5 text-sm text-[#4E627F]">
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-600" />
                  <span>私教正在回覆你...</span>
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Chat Composer Bar */}
          <div className="border-t border-[#E2E8F0] bg-white p-4 sm:p-5">
            {micHint && (
              <div className="mb-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
                <span>{micHint}</span>
              </div>
            )}

            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-xl bg-[#EEF2F7] p-1">
                <button
                  type="button"
                  disabled={listening}
                  onClick={() => setSpeechLang('en')}
                  className={`min-h-[32px] rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                    speechLang === 'en'
                      ? 'bg-white text-[#102342] shadow-xs'
                      : 'text-[#526580] hover:text-[#102342]'
                  }`}
                >
                  🇺🇸 純英文
                </button>
                <button
                  type="button"
                  disabled={listening}
                  onClick={() => setSpeechLang('bilingual')}
                  className={`min-h-[32px] rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                    speechLang === 'bilingual'
                      ? 'bg-[#102342] text-white shadow-xs'
                      : 'text-[#526580] hover:text-[#102342]'
                  }`}
                >
                  🇹🇼 中英夾雜（AI 聽懂）
                </button>
              </div>
              <span className="text-xs text-[#64748B]">
                {speechLang === 'bilingual'
                  ? '忘記英文詞就直接講中文，學姊會接話並教你英文說法'
                  : '使用免費裝置內建英文收音'}
              </span>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendMessage();
              }}
              className="flex flex-col gap-2.5 sm:flex-row sm:items-center"
            >
              <button
                type="button"
                onClick={() => toggleVoiceInput(false)}
                className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  listening
                    ? 'bg-rose-600 text-white hover:bg-rose-700'
                    : speechLang === 'bilingual'
                      ? 'bg-indigo-50 text-[#102342] hover:bg-indigo-100'
                      : 'bg-[#EEF3F9] text-[#102342] hover:bg-[#E1EAF5]'
                }`}
              >
                {listening ? (
                  <>
                    <MicOff className="h-4 w-4" />
                    <span>停止收音</span>
                  </>
                ) : (
                  <>
                    <Mic className="h-4 w-4 text-emerald-600" />
                    <span>{speechLang === 'bilingual' ? '中英夾雜說' : '語音說英文'}</span>
                  </>
                )}
              </button>

              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={
                  listening
                    ? speechLang === 'bilingual'
                      ? '正在辨識中英夾雜語音...'
                      : '正在辨識英文語音...'
                    : '輸入簡單英文回覆（忘記單字夾雜一點中文也沒關係）...'
                }
                className="min-h-[48px] flex-1 rounded-xl border border-[#D4DFEC] bg-[#FAFBFD] px-4 text-base text-[#102342] placeholder:text-[#7A8DA8] focus:border-emerald-500 focus:bg-white focus:outline-none"
              />

              <button
                type="submit"
                disabled={!inputText.trim() || loading}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
              >
                <Send className="h-4 w-4" />
                <span>送出</span>
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
