import { useState } from 'react';
import { Download, Globe, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const DEFAULT_GITHUB_PAGES_URL =
  'https://hongahome.github.io/englishtutor/public/ai_english_tutor_ipad.html';

export function getIpadProfileDownloadUrl(customHttpsUrl?: string): string {
  const trimmed = (customHttpsUrl || '').trim();
  if (trimmed.startsWith('https://')) {
    return `/api/ipad-profile.mobileconfig?url=${encodeURIComponent(trimmed)}`;
  }
  if (typeof window === 'undefined') return '/api/ipad-profile.mobileconfig';
  const origin = window.location.origin;
  if (origin.startsWith('https://')) {
    return `/api/ipad-profile.mobileconfig?origin=${encodeURIComponent(origin)}`;
  }
  return '/api/ipad-profile.mobileconfig';
}

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstalled } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [customUrl, setCustomUrl] = useState(DEFAULT_GITHUB_PAGES_URL);

  if (isInstalled) {
    return null;
  }

  const normalizedUrl = customUrl.trim();
  const validHttps = normalizedUrl.startsWith('https://');

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap shrink-0 transition-colors ${
          compact ? '' : 'w-full'
        }`}
      >
        <Smartphone className="h-4 w-4 text-emerald-700" />
        <span>下載 GitHub / iPad 版</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C1A30]/50 p-4 backdrop-blur-[2px]"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold text-[#102342]">
                部署到 GitHub Pages ＋ iPad 秒開安裝
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="關閉視窗"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[#4E627F] hover:bg-[#F2F5FA]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-sm text-[#334E6F]">
              <div className="rounded-xl border border-emerald-200 bg-[#F3FBF7] p-4">
                <div className="flex items-center gap-2 font-bold text-[#102342]">
                  <Globe className="h-4 w-4 text-emerald-700" />
                  <span>步驟 1：下載純淨單檔 index.html（直上 GitHub Pages）</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed">
                  完全不含 AI Studio 驗證外殼（零 Cookie check）、免跑終端機編譯，內含溫柔女聲 AI 語音、拍照翻譯、單字庫與本機 API Key 設定視窗：
                </p>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs leading-relaxed">
                  <li>點下方按鈕下載純淨的 <span className="font-mono font-semibold">index.html</span></li>
                  <li>上傳覆蓋到你的 GitHub 儲存庫根目錄（例如 <span className="font-mono">englishtutor</span>）</li>
                  <li>用 iPad Safari 打開你的 GitHub Pages 網址 → 貼一次免費 Gemini API Key → 點分享「加入主畫面」即可！</li>
                </ol>
                <a
                  href="/api/github-index.html"
                  download="index.html"
                  className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700 transition-colors"
                >
                  <Download className="h-4 w-4" />
                  <span>下載 GitHub Pages 專用 index.html</span>
                </a>
              </div>

              <div className="rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] p-4">
                <div className="font-bold text-[#102342]">
                  步驟 2（選用）：產生指向 GitHub Pages 的 iPad 描述檔
                </div>
                <p className="mt-1 text-xs leading-relaxed">
                  確認你的 GitHub Pages 網址能打開後，可在這裡產生原生 <span className="font-mono">.mobileconfig</span> 檔，傳到 iPad 點開即可一鍵建立桌面全螢幕 App 圖示：
                </p>
                <input
                  type="url"
                  value={customUrl}
                  onChange={(e) => setCustomUrl(e.target.value)}
                  placeholder="https://linisforfun.github.io/englishtutor/"
                  className="mt-2.5 w-full rounded-xl border border-[#D4DFEC] bg-white px-3 py-2 text-xs font-mono text-[#102342] focus:border-emerald-500 focus:outline-none"
                />
                <a
                  href={validHttps ? getIpadProfileDownloadUrl(normalizedUrl) : undefined}
                  download="AI_English_Tutor_iPad.mobileconfig"
                  aria-disabled={!validHttps}
                  onClick={(e) => {
                    if (!validHttps) e.preventDefault();
                  }}
                  className={`mt-2.5 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[#D4DFEC] bg-white px-4 text-xs font-semibold text-[#102342] transition-colors ${
                    validHttps ? 'hover:bg-[#F2F5FA]' : 'opacity-40 pointer-events-none'
                  }`}
                >
                  <Smartphone className="h-4 w-4 text-emerald-700" />
                  <span>下載指向此網址的 iPad 安裝檔 (.mobileconfig)</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 md:bottom-5 left-4 z-50 inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 shadow-md">
      <WifiOff className="h-4 w-4 text-amber-700 shrink-0" />
      <span>目前離線中 · 可先複習《我的單字庫》已快取內容</span>
    </div>
  );
}
