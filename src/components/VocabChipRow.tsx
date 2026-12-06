import { Check, Plus, Volume2 } from 'lucide-react';
import { VocabItem } from '../types/tutor';
import { speakEnglish } from '../utils/speech';

interface VocabChipRowProps {
  items: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>[];
  savedWords: Set<string>;
  onSaveWord: (item: Omit<VocabItem, 'id' | 'mastered' | 'addedAt'>) => void;
  title?: string;
  onSaveAll?: () => void;
}

export function VocabChipRow({
  items,
  savedWords,
  onSaveWord,
  title = '本輪重點單字',
  onSaveAll,
}: VocabChipRowProps) {
  if (!items || items.length === 0) return null;

  const unsavedCount = items.filter(
    (item) => !savedWords.has(item.word.toLowerCase())
  ).length;

  return (
    <div className="mt-4 border-t border-[#E6ECF3] pt-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold text-[#4E627F]">
          {title} · {items.length} 個核心字
        </div>
        {onSaveAll && unsavedCount > 0 && (
          <button
            type="button"
            onClick={onSaveAll}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0 transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>全部加入單字庫（{unsavedCount}）</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {items.map((item, idx) => {
          const isSaved = savedWords.has(item.word.toLowerCase());
          return (
            <div
              key={`${item.word}-${idx}`}
              className="flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] p-3.5"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="text-base font-bold text-[#102342]">
                        {item.word}
                      </span>
                      <span className="font-mono text-xs text-[#64748B]">
                        {item.kkOrPhonetic}
                      </span>
                      <span className="text-xs text-[#4E627F]">· {item.pos}</span>
                    </div>
                    <div className="mt-1 text-sm font-medium text-[#1E3A5F]">
                      {item.meaning}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => speakEnglish(item.word, { rate: 0.88 })}
                    aria-label={`朗讀 ${item.word}`}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[#4E627F] hover:bg-[#E8EFF7] hover:text-[#102342] transition-colors"
                  >
                    <Volume2 className="h-4 w-4" />
                  </button>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#526580]">
                  {item.example}
                </p>
              </div>

              <div className="mt-3 flex items-center justify-end">
                <button
                  type="button"
                  disabled={isSaved}
                  onClick={() => onSaveWord(item)}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    isSaved
                      ? 'bg-emerald-50 text-emerald-700 cursor-default'
                      : 'bg-white border border-[#D4DFEC] text-[#102342] hover:border-emerald-500 hover:text-emerald-700'
                  }`}
                >
                  {isSaved ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span>已收進單字庫</span>
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5" />
                      <span>存入單字庫</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
