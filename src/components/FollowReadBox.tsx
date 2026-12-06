import { useRef, useState } from 'react';
import { CheckCircle2, Mic, MicOff, RotateCcw, AlertCircle } from 'lucide-react';
import { PronunciationComparison } from '../types/tutor';
import {
  SpeechRecognitionLike,
  comparePronunciation,
  startEnglishRecognition,
} from '../utils/speech';

interface FollowReadBoxProps {
  targetText: string;
  compact?: boolean;
}

export function FollowReadBox({ targetText, compact = false }: FollowReadBoxProps) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [result, setResult] = useState<PronunciationComparison | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const toggleListen = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    setErrorMsg(null);
    setInterim('');
    setResult(null);
    setListening(true);

    recognitionRef.current = startEnglishRecognition({
      onInterim: (text) => setInterim(text),
      onFinal: (spoken) => {
        setResult(comparePronunciation(targetText, spoken));
      },
      onError: (msg) => {
        setErrorMsg(msg);
      },
      onEnd: () => {
        setListening(false);
      },
    });
  };

  return (
    <div className={compact ? 'mt-2' : 'mt-3'}>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={toggleListen}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
            listening
              ? 'bg-rose-600 text-white hover:bg-rose-700'
              : 'bg-[#F0F4F9] text-[#102342] hover:bg-[#E4ECF5]'
          }`}
        >
          {listening ? (
            <>
              <MicOff className="h-4 w-4" />
              <span>停止收音（請唸出上方句子）</span>
            </>
          ) : (
            <>
              <Mic className="h-4 w-4 text-emerald-600" />
              <span>{result ? '再跟讀一次' : '跟讀口說挑戰'}</span>
            </>
          )}
        </button>

        {result && (
          <button
            type="button"
            onClick={() => {
              setResult(null);
              setErrorMsg(null);
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 py-2 text-sm text-[#4E627F] hover:bg-[#F0F4F9] whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-4 w-4" />
            <span>收合結果</span>
          </button>
        )}
      </div>

      {listening && (
        <div className="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-sm text-[#102342]">
          <div className="font-medium text-emerald-800">正在聽你唸英文...</div>
          <div className="mt-1 text-[#4E627F]">
            {interim ? `聽到的內容：「${interim}」` : '請輕鬆照著唸，唸完會自動幫你比對發音喔。'}
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {result && (
        <div className="mt-3 rounded-xl border border-[#DCE5F0] bg-[#F8FAFD] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-[#102342]">
              <CheckCircle2
                className={`h-5 w-5 shrink-0 ${
                  result.accuracy >= 70 ? 'text-emerald-600' : 'text-amber-600'
                }`}
              />
              <span className="tabular-nums">{result.feedbackTitle}</span>
            </div>
            <span className="text-xs text-[#4E627F]">
              辨識到：「{result.spoken}」
            </span>
          </div>

          <p className="mt-1.5 text-sm text-[#39506F]">{result.feedbackDetail}</p>

          <div className="mt-3 flex flex-wrap gap-x-2 gap-y-1.5 text-base font-medium leading-relaxed">
            {result.words.map((w, idx) => (
              <span
                key={`${w.text}-${idx}`}
                className={
                  w.matched
                    ? 'text-emerald-700'
                    : 'text-amber-700 underline decoration-amber-400 decoration-2 underline-offset-4'
                }
                title={w.matched ? '發音清晰' : '這個字可以再唸清楚一點'}
              >
                {w.text}
              </span>
            ))}
          </div>
          <div className="mt-2 text-xs text-[#64748B]">
            綠色表示發音清楚 · 橘色底線表示可再放慢唸清楚一點
          </div>
        </div>
      )}
    </div>
  );
}
