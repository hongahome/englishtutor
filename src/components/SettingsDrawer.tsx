import { useState } from 'react';
import { Download, Globe, Smartphone, X } from 'lucide-react';
import { AppSettings, SpeechSpeed } from '../types/tutor';
import {
  DEFAULT_GITHUB_PAGES_URL,
  getIpadProfileDownloadUrl,
} from './PWAInstallButton';

interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  onChangeSettings: (next: AppSettings) => void;
  vocabCount: number;
  onExportVocab: () => void;
}

export function SettingsDrawer({
  open,
  onClose,
  settings,
  onChangeSettings,
  vocabCount,
  onExportVocab,
}: SettingsDrawerProps) {
  const [githubUrl, setGithubUrl] = useState(DEFAULT_GITHUB_PAGES_URL);

  if (!open) return null;

  const trimmedGithubUrl = githubUrl.trim();
  const isValidHttps = trimmedGithubUrl.startsWith('https://');

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#0C1A30]/40 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-md flex-col bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#E6ECF3] px-6 py-4">
          <h2 className="text-lg font-bold text-[#102342]">學習設定與 GitHub / iPad 下載</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉設定"
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[#4E627F] hover:bg-[#F2F5FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Primary: Pure Static GitHub Pages Single-File index.html */}
          <div className="rounded-2xl border border-emerald-200 bg-[#F3FBF7] p-5">
            <div className="flex items-center gap-2 text-sm font-bold text-[#102342]">
              <Globe className="h-4 w-4 text-emerald-700" />
              <span>GitHub Pages ＋ iPad 專用單檔 (index.html)</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#39506F]">
              純淨靜態單檔（零 Cookie check、免終端機編譯），完整內建溫柔真人女聲 AI、拍照翻譯、字幕口說與本機 API Key 設定框。直接上傳覆蓋到你的 GitHub 儲存庫即可在 iPad Safari 秒開並「加入主畫面」！
            </p>
            <a
              href="/api/github-index.html"
              download="index.html"
              className="mt-3.5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white hover:bg-emerald-700 transition-colors"
            >
              <Download className="h-4 w-4" />
              <span>下載 GitHub Pages 專用 index.html</span>
            </a>

            {/* Optional custom GitHub Pages URL .mobileconfig */}
            <div className="mt-4 border-t border-emerald-200/80 pt-3.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#102342]">
                <Smartphone className="h-3.5 w-3.5 text-emerald-700" />
                <span>選用：產生指向你 GitHub Pages 的 iPad 描述檔</span>
              </div>
              <input
                type="url"
                value={githubUrl}
                onChange={(e) => setGithubUrl(e.target.value)}
                placeholder="https://linisforfun.github.io/englishtutor/"
                className="mt-2 w-full rounded-xl border border-[#CFE2D9] bg-white px-3 py-2 text-xs font-mono text-[#102342] focus:border-emerald-600 focus:outline-none"
              />
              <a
                href={isValidHttps ? getIpadProfileDownloadUrl(trimmedGithubUrl) : undefined}
                download="AI_English_Tutor_iPad.mobileconfig"
                aria-disabled={!isValidHttps}
                onClick={(e) => {
                  if (!isValidHttps) e.preventDefault();
                }}
                className={`mt-2 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-white px-3 text-xs font-semibold text-emerald-900 transition-colors ${
                  isValidHttps ? 'hover:bg-emerald-50' : 'opacity-40 pointer-events-none'
                }`}
              >
                <Download className="h-3.5 w-3.5" />
                <span>下載 iPad 桌面安裝檔 (.mobileconfig)</span>
              </a>
            </div>
          </div>

          {/* Voice Engine Selector */}
          <div className="border-t border-[#E6ECF3] pt-5">
            <div className="text-sm font-bold text-[#102342]">朗讀語音聲線</div>
            <p className="mt-1 text-xs text-[#526580]">
              預設使用溫柔清楚的真人感 AI 女聲，發音自然不死板；同一句重聽會自動快取秒播。
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-[#EEF2F7] p-1">
              <button
                type="button"
                onClick={() => onChangeSettings({ ...settings, voiceEngine: 'ai' })}
                className={`min-h-[42px] rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  settings.voiceEngine === 'ai'
                    ? 'bg-white text-[#102342] shadow-xs'
                    : 'text-[#526580] hover:text-[#102342]'
                }`}
              >
                溫柔真人女聲 AI
              </button>
              <button
                type="button"
                onClick={() => onChangeSettings({ ...settings, voiceEngine: 'system' })}
                className={`min-h-[42px] rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  settings.voiceEngine === 'system'
                    ? 'bg-white text-[#102342] shadow-xs'
                    : 'text-[#526580] hover:text-[#102342]'
                }`}
              >
                系統極速語音
              </button>
            </div>
          </div>

          {/* Default Speech Speed */}
          <div className="border-t border-[#E6ECF3] pt-5">
            <div className="text-sm font-bold text-[#102342]">電視字幕口說預設語速</div>
            <p className="mt-1 text-xs text-[#526580]">
              建議高一起步先用 0.75x 慢速清晰，聽熟之後再慢慢調快！
            </p>
            <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-[#EEF2F7] p-1">
              {([0.75, 0.88, 1.0] as SpeechSpeed[]).map((spd) => {
                const label =
                  spd === 0.75 ? '0.75x 慢速' : spd === 0.88 ? '0.88x 適中' : '1.0x 正常';
                const active = settings.defaultSpeed === spd;
                return (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => onChangeSettings({ ...settings, defaultSpeed: spd })}
                    className={`min-h-[42px] rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-white text-[#102342] shadow-xs'
                        : 'text-[#526580] hover:text-[#102342]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Toggles */}
          <div className="space-y-4 border-t border-[#E6ECF3] pt-5">
            <label className="flex cursor-pointer items-start justify-between gap-4">
              <div>
                <div className="text-sm font-bold text-[#102342]">
                  自動將每輪重點單字收入單字庫
                </div>
                <div className="mt-0.5 text-xs text-[#526580]">
                  開啟後，每次 AI 回覆挑出的核心單字都會自動存進你的戰利品單字庫。
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.autoCollectVocab}
                onChange={(e) =>
                  onChangeSettings({ ...settings, autoCollectVocab: e.target.checked })
                }
                className="mt-1 h-5 w-5 rounded accent-emerald-600"
              />
            </label>

            <label className="flex cursor-pointer items-start justify-between gap-4">
              <div>
                <div className="text-sm font-bold text-[#102342]">
                  聊天室預設先顯示中文翻譯
                </div>
                <div className="mt-0.5 text-xs text-[#526580]">
                  關閉時會先藏起中文，讓你先挑戰自己看懂英文（隨時可點按鈕展開）。
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.defaultShowTranslation}
                onChange={(e) =>
                  onChangeSettings({
                    ...settings,
                    defaultShowTranslation: e.target.checked,
                  })
                }
                className="mt-1 h-5 w-5 rounded accent-emerald-600"
              />
            </label>
          </div>

          {/* Vocab Backup */}
          <div className="border-t border-[#E6ECF3] pt-5">
            <div className="text-sm font-bold text-[#102342]">單字庫備份</div>
            <p className="mt-1 text-xs text-[#526580] tabular-nums">
              目前共收藏 {vocabCount} 個單字於本機瀏覽器。建議定期匯出備份以免清除快取遺失。
            </p>
            <button
              type="button"
              disabled={vocabCount === 0}
              onClick={onExportVocab}
              className="mt-2.5 inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#D4DFEC] bg-white px-4 text-xs font-semibold text-[#102342] hover:bg-[#F2F5FA] disabled:opacity-40"
            >
              <Download className="h-4 w-4" />
              <span>匯出我的單字庫 (.json)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
