import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Gauge,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  SwitchCamera,
  Volume2,
  X,
} from 'lucide-react';
import { DifficultyLevel, PhotoTranslateResult, VocabItem } from '../types/tutor';
import { requestPhotoTranslate } from '../utils/api';
import { speakEnglish } from '../utils/speech';
import { FollowReadBox } from './FollowReadBox';
import { VocabChipRow } from './VocabChipRow';

interface PhotoTranslateModuleProps {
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

function compressImageToDataUrl(
  source: HTMLImageElement | HTMLVideoElement,
  maxSide = 1600
): string {
  const srcWidth =
    source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const srcHeight =
    source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;

  const scale = Math.min(1, maxSide / Math.max(srcWidth || 1, srcHeight || 1));
  const targetW = Math.max(1, Math.round(srcWidth * scale));
  const targetH = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('無法處理圖片畫布。');
  }
  ctx.drawImage(source, 0, 0, targetW, targetH);
  return canvas.toDataURL('image/jpeg', 0.86);
}

function fileToCompressedDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('無法讀取這張照片，請再選一次。'));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          resolve(compressImageToDataUrl(img, 1600));
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () =>
        reject(new Error('這張圖片格式無法預覽，建議選擇 JPG 或 PNG 照片。'));
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function PhotoTranslateModule({
  difficulty,
  savedWords,
  onSaveWord,
  onAutoSaveWords,
}: PhotoTranslateModuleProps) {
  const [cameraOpen, setCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [result, setResult] = useState<PhotoTranslateResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const albumInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);

  const stopCameraStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    return () => {
      stopCameraStream();
    };
  }, []);

  const startLiveCamera = async (desiredFacing: 'environment' | 'user' = facingMode) => {
    setErrorMsg(null);
    stopCameraStream();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      // Fallback to native file capture on older Safari/iPad contexts
      nativeCameraInputRef.current?.click();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: desiredFacing },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });

      streamRef.current = stream;
      setCameraOpen(true);
      setPreviewDataUrl(null);
      setResult(null);

      // Attach stream after video element renders
      window.requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setErrorMsg(
          '尚未開啟相機權限。你可以到 Safari 網址列網站設定允許相機，或直接點「從相簿／檔案選照片」上傳圖片翻譯！'
        );
      } else {
        setErrorMsg(
          '目前裝置無法開啟即時鏡頭，請直接點「從相簿／檔案選照片」拍照或選圖翻譯！'
        );
      }
      setCameraOpen(false);
    }
  };

  const translateDataUrl = async (dataUrl: string) => {
    setErrorMsg(null);
    setLoading(true);
    setResult(null);
    try {
      const data = await requestPhotoTranslate({
        imageBase64: dataUrl,
        mimeType: 'image/jpeg',
        difficulty,
      });
      setResult(data);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '照片翻譯失敗，請確認光線清晰後再試一次。'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSnapPhoto = () => {
    if (!videoRef.current) return;
    try {
      const dataUrl = compressImageToDataUrl(videoRef.current, 1600);
      stopCameraStream();
      setCameraOpen(false);
      setPreviewDataUrl(dataUrl);
      void translateDataUrl(dataUrl);
    } catch {
      setErrorMsg('擷取畫面失敗，請再拍一次或改從相簿選圖。');
    }
  };

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    stopCameraStream();
    setCameraOpen(false);

    try {
      const dataUrl = await fileToCompressedDataUrl(file);
      setPreviewDataUrl(dataUrl);
      await translateDataUrl(dataUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '圖片處理失敗，請換一張試試看。');
    } finally {
      e.target.value = '';
    }
  };

  const handleReset = () => {
    stopCameraStream();
    setCameraOpen(false);
    setPreviewDataUrl(null);
    setResult(null);
    setErrorMsg(null);
  };

  return (
    <div className="space-y-6">
      {/* Capture / Upload Control Card */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-bold text-[#102342]">拍照即時翻譯</h2>
            <p className="mt-1 text-sm text-[#526580]">
              拍下英文課本、考卷、菜單或遊戲畫面，立即拆解成逐句中英卡片＋溫柔女聲朗讀＋必背單字。
            </p>
          </div>

          {(previewDataUrl || cameraOpen) && (
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex min-h-[42px] items-center gap-1.5 self-start rounded-xl border border-[#D4DFEC] px-4 text-xs font-semibold text-[#4E627F] hover:bg-[#F2F5FA] sm:self-auto whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-4 w-4" />
              <span>重拍／換一張</span>
            </button>
          )}
        </div>

        {/* Action Buttons when idle */}
        {!cameraOpen && (
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void startLiveCamera(facingMode)}
              className="flex min-h-[58px] items-center justify-center gap-2.5 rounded-2xl bg-emerald-600 px-5 text-base font-bold text-white hover:bg-emerald-700 disabled:opacity-45 whitespace-nowrap transition-colors"
            >
              <Camera className="h-5 w-5" />
              <span>開啟鏡頭直接拍</span>
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => albumInputRef.current?.click()}
              className="flex min-h-[58px] items-center justify-center gap-2.5 rounded-2xl bg-[#102342] px-5 text-base font-bold text-white hover:bg-[#1B3763] disabled:opacity-45 whitespace-nowrap transition-colors"
            >
              <ImageIcon className="h-5 w-5 text-emerald-400" />
              <span>從相簿／檔案選照片</span>
            </button>
          </div>
        )}

        {/* Hidden file inputs */}
        <input
          ref={albumInputRef}
          type="file"
          accept="image/*"
          onChange={(e) => void handleFilePicked(e)}
          className="hidden"
        />
        <input
          ref={nativeCameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(e) => void handleFilePicked(e)}
          className="hidden"
        />

        {/* Live Camera Viewfinder */}
        {cameraOpen && (
          <div className="mt-5 overflow-hidden rounded-2xl bg-[#0C1A30]">
            <div className="relative aspect-[4/3] max-h-[460px] w-full bg-black">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="h-full w-full object-cover"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 p-4 text-white">
              <button
                type="button"
                onClick={() => {
                  const next = facingMode === 'environment' ? 'user' : 'environment';
                  setFacingMode(next);
                  void startLiveCamera(next);
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white/15 px-4 text-xs font-semibold text-white hover:bg-white/25 whitespace-nowrap shrink-0"
              >
                <SwitchCamera className="h-4 w-4" />
                <span>切換鏡頭</span>
              </button>

              <button
                type="button"
                onClick={handleSnapPhoto}
                className="inline-flex min-h-[52px] items-center gap-2 rounded-2xl bg-emerald-500 px-7 text-base font-bold text-[#07182B] hover:bg-emerald-400 whitespace-nowrap shrink-0"
              >
                <Camera className="h-5 w-5" />
                <span>按此拍照並翻譯</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  stopCameraStream();
                  setCameraOpen(false);
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white/15 px-4 text-xs font-semibold text-white hover:bg-white/25 whitespace-nowrap shrink-0"
              >
                <X className="h-4 w-4" />
                <span>關閉鏡頭</span>
              </button>
            </div>
          </div>
        )}

        {/* Photo Preview & Loading State */}
        {previewDataUrl && !cameraOpen && (
          <div className="mt-5 flex flex-col gap-4 rounded-2xl border border-[#E2E8F0] bg-[#FAFBFD] p-4 sm:flex-row sm:items-center">
            <img
              src={previewDataUrl}
              alt="待翻譯照片預覽"
              className="h-40 w-full rounded-xl object-contain bg-[#0C1A30] sm:w-52 shrink-0"
            />
            <div className="flex-1 space-y-2">
              {loading ? (
                <div className="flex items-center gap-2.5 text-base font-bold text-[#102342]">
                  <Loader2 className="h-5 w-5 animate-spin text-emerald-600" />
                  <span>正在辨識照片裡的英文並逐句翻譯...</span>
                </div>
              ) : result ? (
                <>
                  <div className="text-xs font-semibold text-emerald-700">
                    辨識完成 · {result.sceneContext}
                  </div>
                  <p className="text-base font-medium text-[#102342]">
                    {result.summaryZh}
                  </p>
                </>
              ) : (
                <div className="text-sm text-[#526580]">
                  照片已準備就緒，點下方按鈕即可重新辨識翻譯。
                </div>
              )}

              {!loading && (
                <div className="pt-1 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void translateDataUrl(previewDataUrl)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#EEF3F9] px-3.5 text-xs font-semibold text-[#102342] hover:bg-[#E1EAF5] whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>重新辨識翻譯</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {/* Translation Results */}
      {result && (
        <div className="space-y-5">
          {/* Sentence-by-Sentence Bilingual Cards */}
          <div className="space-y-3.5">
            {result.sentences.map((s, idx) => (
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
                    <p className="text-base leading-relaxed text-[#334E6F]">{s.zh}</p>
                    {s.note && (
                      <p className="pt-1 text-sm text-emerald-800">
                        學姊提示：{s.note}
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
                      <span>0.75x 慢速</span>
                    </button>
                  </div>
                </div>

                <FollowReadBox targetText={s.en} compact />
              </article>
            ))}
          </div>

          {/* Essential Vocab Deck from Photo */}
          {result.vocabList && result.vocabList.length > 0 && (
            <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-lg font-bold text-[#102342]">本圖必背單字卡</h3>
                  <p className="text-xs text-[#526580]">
                    拍到的生字一鍵收進《我的單字庫》，之後就能用 2 分鐘測驗複習！
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onAutoSaveWords(result.vocabList, '拍照翻譯')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Plus className="h-4 w-4" />
                  <span>一鍵全部加入我的單字庫</span>
                </button>
              </div>

              <VocabChipRow
                title="照片核心字彙"
                items={result.vocabList}
                savedWords={savedWords}
                onSaveWord={(item) => onSaveWord(item, '拍照翻譯')}
              />
            </section>
          )}
        </div>
      )}
    </div>
  );
}
