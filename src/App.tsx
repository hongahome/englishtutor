import { useEffect, useMemo, useState } from 'react';
import {
  Backpack,
  BookOpen,
  Camera,
  Headphones,
  MessageCircle,
  PenTool,
  Settings,
} from 'lucide-react';
import {
  ActiveTab,
  AppSettings,
  DifficultyLevel,
  VocabItem,
} from './types/tutor';
import {
  STARTER_VOCAB,
  loadDifficulty,
  loadSettings,
  loadVocabList,
  saveDifficulty,
  saveSettings,
  saveVocabList,
} from './utils/storage';
import { setPreferredVoiceEngine } from './utils/speech';
import { TopicChatModule } from './components/TopicChatModule';
import { GrammarModule } from './components/GrammarModule';
import { ArticleModule } from './components/ArticleModule';
import { PhotoTranslateModule } from './components/PhotoTranslateModule';
import { ShadowingModule } from './components/ShadowingModule';
import { VocabBankModule } from './components/VocabBankModule';
import { SettingsDrawer } from './components/SettingsDrawer';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';

const DIFFICULTY_OPTIONS: {
  id: DifficultyLevel;
  label: string;
  shortDesc: string;
}[] = [
  { id: 'foundation', label: '基礎打底', shortDesc: '國中小核心字＋超短句' },
  { id: 'bridge', label: '高一銜接', shortDesc: '生活實用短句' },
  { id: 'challenge', label: '進階挑戰', shortDesc: '自然道地延伸' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('chat');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>(() => loadDifficulty());
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [vocabList, setVocabList] = useState<VocabItem[]>(() => loadVocabList());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  useEffect(() => {
    saveDifficulty(difficulty);
  }, [difficulty]);

  useEffect(() => {
    saveSettings(settings);
    setPreferredVoiceEngine(settings.voiceEngine);
  }, [settings]);

  useEffect(() => {
    saveVocabList(vocabList);
  }, [vocabList]);

  useEffect(() => {
    if (!toastMsg) return;
    const t = window.setTimeout(() => setToastMsg(null), 2600);
    return () => window.clearTimeout(t);
  }, [toastMsg]);

  const savedWordsSet = useMemo(
    () => new Set(vocabList.map((v) => v.word.toLowerCase())),
    [vocabList]
  );

  const handleSaveWord = (
    item: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>,
    source = '學習收藏'
  ) => {
    const key = item.word.trim().toLowerCase();
    if (!key) return;
    setVocabList((prev) => {
      if (prev.some((v) => v.word.toLowerCase() === key)) return prev;
      const created: VocabItem = {
        ...item,
        id: `v-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        mastered: false,
        addedAt: Date.now(),
        source,
      };
      return [created, ...prev];
    });
    setToastMsg(`已收藏「${item.word}」到我的單字庫`);
  };

  const handleAutoSaveWords = (
    items: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[],
    source = '學習收藏'
  ) => {
    if (!items || items.length === 0) return;
    let addedCount = 0;
    setVocabList((prev) => {
      const existing = new Set(prev.map((v) => v.word.toLowerCase()));
      const additions: VocabItem[] = [];
      for (const item of items) {
        const key = item.word.trim().toLowerCase();
        if (!key || existing.has(key)) continue;
        existing.add(key);
        addedCount += 1;
        additions.push({
          ...item,
          id: `v-${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${addedCount}`,
          mastered: false,
          addedAt: Date.now(),
          source,
        });
      }
      return additions.length > 0 ? [...additions, ...prev] : prev;
    });
    if (addedCount > 0) {
      setToastMsg(`已收入 ${addedCount} 個新單字到《我的單字庫》`);
    }
  };

  const handleToggleMastered = (id: string) => {
    setVocabList((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, mastered: !item.mastered } : item
      )
    );
  };

  const handleDeleteWord = (id: string) => {
    setVocabList((prev) => prev.filter((item) => item.id !== id));
  };

  const handleLoadStarterPack = () => {
    handleAutoSaveWords(STARTER_VOCAB, '高一起步精選');
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(vocabList, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `my_english_vocab_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setToastMsg('已匯出單字庫備份檔');
  };

  const handleImportJson = (items: VocabItem[]) => {
    setVocabList((prev) => {
      const existing = new Set(prev.map((v) => v.word.toLowerCase()));
      const merged = [...prev];
      for (const item of items) {
        const key = item.word.trim().toLowerCase();
        if (!key || existing.has(key)) continue;
        existing.add(key);
        merged.unshift(item);
      }
      return merged;
    });
  };

  const navItems: {
    id: ActiveTab;
    label: string;
    mobileLabel: string;
    icon: typeof MessageCircle;
    count?: number;
  }[] = [
    { id: 'chat', label: '主題對話', mobileLabel: '對話', icon: MessageCircle },
    { id: 'grammar', label: '文法急救', mobileLabel: '文法', icon: PenTool },
    { id: 'article', label: '文章精讀', mobileLabel: '精讀', icon: BookOpen },
    { id: 'photo', label: '拍照翻譯', mobileLabel: '拍照', icon: Camera },
    { id: 'shadowing', label: '影子練習', mobileLabel: '影子', icon: Headphones },
    {
      id: 'vocab',
      label: '我的單字庫',
      mobileLabel: '單字',
      icon: Backpack,
      count: vocabList.length,
    },
  ];

  const activeDiffInfo = DIFFICULTY_OPTIONS.find((d) => d.id === difficulty);

  return (
    <div className="min-h-screen bg-[#F6F8FB] text-[#102342] pb-24 md:pb-10">
      {/* Clean 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 h-14 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-8 px-4 sm:px-6">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className="text-base sm:text-lg font-extrabold tracking-tight text-[#102342] whitespace-nowrap shrink-0"
          >
            AI 英語隨身私教
          </button>

          {/* Zone 2: 5 Clean Single-Line Nav Links */}
          <nav className="hidden md:flex items-center gap-6" aria-label="主要學習分頁">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative py-4 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'text-emerald-700'
                      : 'text-[#4E627F] hover:text-[#102342]'
                  }`}
                >
                  <span>{item.label}</span>
                  {typeof item.count === 'number' && (
                    <span className="ml-1.5 font-mono text-xs tabular-nums text-[#64748B]">
                      ({item.count})
                    </span>
                  )}
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-0.5 bg-emerald-600" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Quick Voice Switch + Settings */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const next = settings.voiceEngine === 'ai' ? 'system' : 'ai';
                setSettings((prev) => ({ ...prev, voiceEngine: next }));
                setToastMsg(
                  next === 'ai'
                    ? '朗讀已切換：🎙️ 真人 AI 女聲'
                    : '朗讀已切換：📱 裝置內建語音（弱網零延遲）'
                );
              }}
              className={`inline-flex min-h-[38px] items-center gap-1 rounded-xl px-2.5 text-xs font-bold whitespace-nowrap transition-colors ${
                settings.voiceEngine === 'ai'
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                  : 'bg-[#EEF3F9] text-[#102342] border border-[#D4DFEE] hover:bg-[#E2EAF4]'
              }`}
              title="切換 AI 真人女聲或裝置內建語音"
            >
              <span>{settings.voiceEngine === 'ai' ? '🎙️ AI女聲' : '📱 內建語音'}</span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#102342] px-3 text-xs font-semibold text-white hover:bg-[#1B3763] whitespace-nowrap shrink-0 transition-colors"
            >
              <Settings className="h-4 w-4" />
              <span>設定</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="mx-auto max-w-6xl px-4 sm:px-6 pt-5 sm:pt-6">
        {/* Dynamic Difficulty Switcher Toolbar (Workspace Level, below Top Bar) */}
        <section className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-[#102342]">
              高一無壓力語感練習
            </h1>
            <p className="text-xs sm:text-sm text-[#526580]">
              目前檔位：{activeDiffInfo?.label} · {activeDiffInfo?.shortDesc} ·{' '}
              {settings.voiceEngine === 'ai' ? '溫柔真人女聲 AI 朗讀' : '系統極速語音'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
            <PWAInstallButton compact />
            <div
              className="inline-flex rounded-xl bg-[#E8EEF6] p-1 shrink-0"
              role="group"
              aria-label="動態難度切換"
            >
              {DIFFICULTY_OPTIONS.map((opt) => {
                const active = difficulty === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDifficulty(opt.id)}
                    className={`min-h-[40px] rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-white text-[#102342] shadow-xs'
                        : 'text-[#4E627F] hover:text-[#102342]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Active Learning Module */}
        {activeTab === 'chat' && (
          <TopicChatModule
            difficulty={difficulty}
            settings={settings}
            savedWords={savedWordsSet}
            onSaveWord={handleSaveWord}
            onAutoSaveWords={handleAutoSaveWords}
          />
        )}

        {activeTab === 'grammar' && (
          <GrammarModule
            difficulty={difficulty}
            savedWords={savedWordsSet}
            onSaveWord={handleSaveWord}
            onAutoSaveWords={handleAutoSaveWords}
          />
        )}

        {activeTab === 'article' && (
          <ArticleModule
            difficulty={difficulty}
            savedWords={savedWordsSet}
            onSaveWord={handleSaveWord}
            onAutoSaveWords={handleAutoSaveWords}
          />
        )}

        {activeTab === 'photo' && (
          <PhotoTranslateModule
            difficulty={difficulty}
            savedWords={savedWordsSet}
            onSaveWord={handleSaveWord}
            onAutoSaveWords={handleAutoSaveWords}
          />
        )}

        {activeTab === 'shadowing' && (
          <ShadowingModule
            difficulty={difficulty}
            settings={settings}
            onAutoSaveWords={handleAutoSaveWords}
            onNotify={setToastMsg}
          />
        )}

        {activeTab === 'vocab' && (
          <VocabBankModule
            vocabList={vocabList}
            onToggleMastered={handleToggleMastered}
            onDeleteWord={handleDeleteWord}
            onLoadStarterPack={handleLoadStarterPack}
            onExportJson={handleExportJson}
            onImportJson={handleImportJson}
          />
        )}
      </main>

      {/* Mobile / iPad Portrait Fixed Bottom 6-Tab Bar */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[#E2E8F0] bg-white/95 backdrop-blur-md md:hidden pb-safe"
        aria-label="行動版分頁導覽"
      >
        <div className="grid h-16 grid-cols-6 items-center">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex h-full flex-col items-center justify-center gap-1 transition-colors ${
                  active ? 'text-emerald-700 font-bold' : 'text-[#526580]'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="text-[10px] leading-none whitespace-nowrap tabular-nums">
                  {item.mobileLabel}
                  {typeof item.count === 'number' ? `(${item.count})` : ''}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Offline Banner */}
      <OfflineIndicator />

      {/* Subtle Floating Toast */}
      {toastMsg && (
        <div className="fixed bottom-20 md:bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-[#102342] px-4 py-2.5 text-sm font-medium text-white shadow-lg whitespace-nowrap">
          {toastMsg}
        </div>
      )}

      {/* Settings & Standalone iPad HTML Download Drawer */}
      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChangeSettings={setSettings}
        vocabCount={vocabList.length}
        onExportVocab={handleExportJson}
      />
    </div>
  );
}
