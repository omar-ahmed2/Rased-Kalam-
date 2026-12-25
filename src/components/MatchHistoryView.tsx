import React, { useState } from "react";
import { History, Trash2, Calendar, Award, ChevronLeft } from "lucide-react";
import { MatchHistoryItem } from "../types";

interface MatchHistoryViewProps {
  matchHistory: MatchHistoryItem[];
  onClearHistory: () => void;
  activeTheme?: any;
  onViewDetails: (item: MatchHistoryItem) => void;
}

export default function MatchHistoryView({
  matchHistory,
  onClearHistory,
  onViewDetails,
}: MatchHistoryViewProps) {
  const [confirmClear, setConfirmClear] = useState(false);

  const formatTime = (secs: number) => {
    const safe = Math.max(0, Number(secs) || 0);
    const min = Math.floor(safe / 60);
    const sec = safe % 60;
    return `${min.toString().padStart(2, "0")}:${sec.toString().padStart(2, "0")}`;
  };

  return (
    <div
      className="bg-white border-2 border-slate-200 rounded-3xl p-4 sm:p-6 w-full"
      id="match-history-card-tab"
      style={{ direction: "rtl" }}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b-2 border-slate-100 pb-4 mb-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#2563EB] text-white flex items-center justify-center shrink-0">
            <History className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-black text-slate-900 text-base sm:text-lg">
              سجل المباريات ({matchHistory.length})
            </h3>
            <p className="text-xs font-medium text-slate-500">جميع المباريات والنتائج والتقارير المحفوظة</p>
          </div>
        </div>

        {matchHistory.length > 0 && (
          <div className="flex items-center gap-2">
            {!confirmClear ? (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="min-h-[40px] text-xs text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 px-3.5 py-2 rounded-xl transition-colors flex items-center gap-1 cursor-pointer font-black"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>مسح السجل</span>
              </button>
            ) : (
              <div className="flex items-center gap-2 bg-[#FFE4E6] border-2 border-[#FDA4AF] px-3 py-1.5 rounded-xl text-xs">
                <span className="font-black text-rose-950">تأكيد المسح؟</span>
                <button
                  type="button"
                  onClick={() => {
                    onClearHistory();
                    setConfirmClear(false);
                  }}
                  className="bg-red-600 text-white font-black px-3 py-1.5 rounded-lg cursor-pointer"
                >
                  نعم
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="bg-white border border-slate-200 text-slate-800 font-black px-3 py-1.5 rounded-lg cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {matchHistory.length === 0 ? (
        <div className="text-center py-12 border-2 border-dashed border-slate-300 rounded-3xl bg-[#F3F4F8]">
          <Calendar className="w-10 h-10 text-slate-400 mx-auto mb-2" />
          <p className="text-sm text-slate-900 font-black mb-1">
            لا توجد مباريات محفوظة حتى الآن
          </p>
          <p className="text-xs text-slate-600 max-w-sm mx-auto leading-relaxed">
            ابدأ مباراة جديدة من تبويب المباراة، وعند إنهائها ستُحفظ نتيجتها وإحصائياتها هنا تلقائياً.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {matchHistory.map((item) => {
            const isAWinner = item.scoreA > item.scoreB;
            const isBWinner = item.scoreB > item.scoreA;
            const cardTint = isAWinner
              ? "bg-[#DCFCE7] border-[#4ADE80] hover:border-[#16A34A]"
              : isBWinner
              ? "bg-[#DBEAFE] border-[#60A5FA] hover:border-[#2563EB]"
              : "bg-[#FEF08A] border-[#FACC15] hover:border-[#CA8A04]";

            return (
              <div
                key={item.id}
                onClick={() => onViewDetails(item)}
                className={`${cardTint} border-2 transition-colors rounded-3xl p-4 sm:p-5 flex flex-col gap-3.5 cursor-pointer`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
                  <span className="font-bold">{item.date}</span>
                  <span className="font-mono tabular-nums font-black text-slate-800">
                    {formatTime(item.duration)} · {item.eventsCount} حدث
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-black/10 pt-3">
                  <div className="flex-1 min-w-0 flex items-center gap-2.5">
                    <div className="w-11 h-11 shrink-0 rounded-2xl bg-[#0F172A] flex items-center justify-center font-black text-lg font-mono tabular-nums text-white">
                      {item.scoreA}
                    </div>
                    <span
                      className={`text-sm font-black truncate ${
                        isAWinner ? "text-[#052E16]" : "text-slate-900"
                      }`}
                    >
                      {item.teamNameA}
                    </span>
                  </div>

                  <span className="text-slate-600 font-black text-xs shrink-0">ضد</span>

                  <div className="flex-1 min-w-0 flex items-center justify-end gap-2.5">
                    <span
                      className={`text-sm font-black truncate text-left ${
                        isBWinner ? "text-[#1E3A8A]" : "text-slate-900"
                      }`}
                    >
                      {item.teamNameB}
                    </span>
                    <div className="w-11 h-11 shrink-0 rounded-2xl bg-[#0F172A] flex items-center justify-center font-black text-lg font-mono tabular-nums text-white">
                      {item.scoreB}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/10 pt-3 text-xs">
                  <div className="flex items-center gap-1.5 text-slate-800 min-w-0 flex-1">
                    {item.mvp ? (
                      <>
                        <Award className="w-4 h-4 text-amber-800 shrink-0" />
                        <span className="truncate font-bold">
                          الأفضل: <strong className="text-slate-950 font-black">{item.mvp.name}</strong> ({item.mvp.teamName})
                        </span>
                      </>
                    ) : (
                      <span className="text-slate-600 font-bold">لا يوجد تقييم MVP</span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onViewDetails(item);
                    }}
                    className="min-h-[38px] text-xs font-black px-3.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-black/15 text-slate-950 flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                  >
                    <span>التفاصيل</span>
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
