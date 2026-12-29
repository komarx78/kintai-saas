import React, { useState, useEffect, useMemo } from 'react';
import { Calendar as CalendarIcon, ArrowLeft, ArrowRight, CheckCircle2, AlertTriangle, Users, Loader2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { format, startOfMonth, endOfMonth, startOfWeek, endOfWeek, eachDayOfInterval, addMonths, subMonths, isSameMonth, isToday } from 'date-fns';
import { supabase } from '../lib/supabase';
import AppSwitcher from '../components/AppSwitcher';

interface Requirement {
  id: string;
  tenant_id: string;
  target_date: string | null;
  day_of_week: number | null;
  role: string;
  start_time: string;
  end_time: string;
  required_count: number;
}

interface Shift {
  id: string;
  tenant_id: string;
  user_id: string;
  target_date: string;
  role: string;
  start_time: string;
  end_time: string;
  status: string;
}

const ShiftMonthlyView: React.FC = () => {
  const navigate = useNavigate();
  const [currentDate, setCurrentDate] = useState(new Date());
  const [loading, setLoading] = useState(true);
  const [requirements, setRequirements] = useState<Requirement[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [highlightShortageOnly, setHighlightShortageOnly] = useState(false);

  const monthStart = startOfMonth(currentDate);
  const calendarStart = startOfWeek(monthStart, { weekStartsOn: 0 }); // Sunday start
  const calendarEnd = endOfWeek(endOfMonth(monthStart), { weekStartsOn: 0 });

  const calendarDays = useMemo(() => {
    try {
      return eachDayOfInterval({ start: calendarStart, end: calendarEnd });
    } catch (e) {
      console.error("カレンダーの日付生成に失敗:", e);
      return [];
    }
  }, [calendarStart, calendarEnd]);

  const weekDays = ['日', '月', '火', '水', '木', '金', '土'];

  const prevMonth = () => setCurrentDate(subMonths(currentDate, 1));
  const nextMonth = () => setCurrentDate(addMonths(currentDate, 1));

  // 実データベースからの必要枠＆シフトデータ取得
  useEffect(() => {
    const fetchMonthData = async () => {
      setLoading(true);
      try {
        const { data: tenantId } = await supabase.rpc('get_user_tenant_id');
        if (!tenantId) return;

        const startStr = format(calendarStart, 'yyyy-MM-dd');
        const endStr = format(calendarEnd, 'yyyy-MM-dd');

        // 1. 必要人数枠マスタ取得
        const { data: reqData } = await supabase
          .from('advanced_shift_requirements')
          .select('*')
          .eq('tenant_id', tenantId);
        setRequirements(reqData || []);

        // 2. 確定＆ドラフトシフトデータ取得
        const { data: shiftData } = await supabase
          .from('advanced_shifts')
          .select('*')
          .eq('tenant_id', tenantId)
          .gte('target_date', startStr)
          .lte('target_date', endStr);
        setShifts(shiftData || []);
      } catch (err) {
        console.error('月間シフトデータ取得エラー:', err);
      } finally {
        setLoading(false);
      }
    };

    fetchMonthData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentDate]);

  // 実データに基づく日別の不足・充足判定（不足役割内訳＋確定/下書き件数付き）
  const getDayStatus = (date: Date) => {
    if (!date || isNaN(date.getTime())) {
      return { shortage: 0, hasRequirements: false, isFulfilled: true, assignedCount: 0, shortageRoles: [] as { role: string; count: number }[], draftCount: 0 };
    }

    const dateStr = format(date, 'yyyy-MM-dd');
    const dow = date.getDay();

    const dayReqs = requirements.filter(r =>
      (r.target_date === dateStr) ||
      (!r.target_date && r.day_of_week === dow)
    );

    const dayShifts = shifts.filter(s => s.target_date === dateStr && s.status !== 'request');
    const draftCount = dayShifts.filter(s => s.status === 'draft').length;

    if (dayReqs.length === 0) {
      return {
        shortage: 0,
        hasRequirements: false,
        isFulfilled: true,
        assignedCount: dayShifts.length,
        shortageRoles: [] as { role: string; count: number }[],
        draftCount
      };
    }

    const uniqueRoles = [...new Set(dayReqs.map(r => r.role))];
    let totalShortageSlots = 0;
    const shortageRoles: { role: string; count: number }[] = [];

    uniqueRoles.forEach(roleName => {
      const roleReqs = dayReqs.filter(r => r.role === roleName);
      const roleShifts = dayShifts.filter(s => s.role === roleName);
      let maxRoleShortage = 0;

      for (let h = 0; h < 24; h++) {
        let required = 0;
        roleReqs.forEach(req => {
          if (!req.start_time || !req.end_time) return;
          const [sh] = req.start_time.split(':').map(Number);
          const [eh, em] = req.end_time.split(':').map(Number);
          const endHour = em > 0 ? eh : eh - 1;
          if (h >= sh && h <= endHour) {
            required += req.required_count || 1;
          }
        });

        let actual = 0;
        if (required > 0) {
          roleShifts.forEach(shift => {
            if (!shift.start_time || !shift.end_time) return;
            const [sh] = shift.start_time.split(':').map(Number);
            const [eh, em] = shift.end_time.split(':').map(Number);
            const endHour = em > 0 ? eh : eh - 1;
            if (h >= sh && h <= endHour) {
              actual++;
            }
          });
        }

        const diff = required - actual;
        if (diff > maxRoleShortage) {
          maxRoleShortage = diff;
        }
      }

      if (maxRoleShortage > 0) {
        shortageRoles.push({ role: roleName, count: maxRoleShortage });
      }
      totalShortageSlots += maxRoleShortage;
    });

    return {
      shortage: totalShortageSlots,
      hasRequirements: true,
      isFulfilled: totalShortageSlots === 0,
      assignedCount: dayShifts.length,
      shortageRoles,
      draftCount
    };
  };

  // 月間サマリーKPI算出
  const monthSummary = useMemo(() => {
    let fulfilledDays = 0;
    let shortageDays = 0;
    let emptyDays = 0;
    let totalAssigned = 0;
    calendarDays.forEach(d => {
      if (!isSameMonth(d, monthStart)) return;
      const st = getDayStatus(d);
      totalAssigned += st.assignedCount;
      if (st.assignedCount === 0) emptyDays++;
      else if (st.hasRequirements && st.shortage > 0) shortageDays++;
      else fulfilledDays++;
    });
    return { fulfilledDays, shortageDays, emptyDays, totalAssigned };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calendarDays, requirements, shifts, currentDate]);

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 to-indigo-50/30 pb-20">
      {/* App Bar */}
      <div className="bg-white/80 backdrop-blur-md border-b border-white shadow-sm sticky top-0 z-30 px-4 py-4 flex items-center justify-between">
        <button onClick={() => navigate('/shift/admin')} className="p-2 -ml-2 rounded-full hover:bg-slate-100 transition-colors cursor-pointer">
          <ArrowLeft className="w-5 h-5 text-slate-600" />
        </button>
        <h1 className="text-lg font-bold text-slate-800 flex items-center">
          <CalendarIcon className="w-5 h-5 mr-2 text-indigo-600" />
          月間シフト状況
        </h1>
        <AppSwitcher currentApp="shift" role="admin" />
      </div>

      <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-6 mt-4">
        {/* 月切り替えヘッダー */}
        <div className="flex items-center justify-between bg-white rounded-2xl p-4 shadow-sm border border-slate-100">
          <button 
            onClick={prevMonth}
            className="p-2 hover:bg-slate-100 rounded-xl transition-colors flex items-center text-slate-600 font-bold cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5 mr-1" />
            <span className="hidden md:inline">先月</span>
          </button>
          
          <div className="flex items-center gap-3">
            <h2 className="text-2xl font-black text-slate-800">
              {format(currentDate, 'yyyy年 M月')}
            </h2>
            {loading && <Loader2 className="w-5 h-5 animate-spin text-indigo-600" />}
          </div>
          
          <button 
            onClick={nextMonth}
            className="p-2 hover:bg-slate-100 rounded-xl transition-colors flex items-center text-slate-600 font-bold cursor-pointer"
          >
            <span className="hidden md:inline">翌月</span>
            <ArrowRight className="w-5 h-5 ml-1" />
          </button>
        </div>

        {/* 📊 月間サマリーKPIバー */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-white rounded-2xl p-3.5 border border-emerald-200 shadow-2xs flex items-center justify-between">
            <div>
              <div className="text-[11px] font-bold text-slate-500">充足している日</div>
              <div className="text-2xl font-black text-emerald-600 mt-0.5">{monthSummary.fulfilledDays}<span className="text-xs font-bold ml-0.5">日</span></div>
            </div>
            <CheckCircle2 className="w-7 h-7 text-emerald-500/80" />
          </div>
          <div className="bg-white rounded-2xl p-3.5 border border-rose-200 shadow-2xs flex items-center justify-between">
            <div>
              <div className="text-[11px] font-bold text-slate-500">人手不足の日</div>
              <div className="text-2xl font-black text-rose-600 mt-0.5">{monthSummary.shortageDays}<span className="text-xs font-bold ml-0.5">日</span></div>
            </div>
            <AlertTriangle className="w-7 h-7 text-rose-500/80" />
          </div>
          <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-2xs flex items-center justify-between">
            <div>
              <div className="text-[11px] font-bold text-slate-500">未作成の日</div>
              <div className="text-2xl font-black text-slate-600 mt-0.5">{monthSummary.emptyDays}<span className="text-xs font-bold ml-0.5">日</span></div>
            </div>
            <CalendarIcon className="w-7 h-7 text-slate-400" />
          </div>
          <div className="bg-white rounded-2xl p-3.5 border border-indigo-200 shadow-2xs flex items-center justify-between">
            <div>
              <div className="text-[11px] font-bold text-slate-500">月間配置シフト総数</div>
              <div className="text-2xl font-black text-indigo-600 mt-0.5">{monthSummary.totalAssigned}<span className="text-xs font-bold ml-0.5">枠</span></div>
            </div>
            <Users className="w-7 h-7 text-indigo-500/80" />
          </div>
        </div>

        {/* 凡例 ＆ 不足日ハイライト切替 */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-600 font-bold">
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />
              充足
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" />
              不足あり（役割内訳表示）
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-slate-300 inline-block" />
              未作成
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setHighlightShortageOnly(v => !v)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                highlightShortageOnly
                  ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                  : 'bg-white text-rose-700 border-rose-200 hover:bg-rose-50'
              }`}
            >
              {highlightShortageOnly ? '✓ 不足日のみ強調中' : '⚠️ 不足日だけ強調表示'}
            </button>
            <button
              type="button"
              onClick={() => navigate(`/shift/admin/calendar?date=${format(monthStart, 'yyyy-MM-dd')}`)}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white transition cursor-pointer whitespace-nowrap shrink-0"
            >
              📊 一覧表で開く ≫
            </button>
          </div>
        </div>

        {/* カレンダー */}
        <div className="bg-white rounded-3xl shadow-sm border border-slate-100 p-2 md:p-4 overflow-hidden">
          <div className="grid grid-cols-7 gap-1 md:gap-2 mb-2">
            {weekDays.map((day, i) => (
              <div key={day} className={`text-center font-bold py-2 text-sm md:text-base ${
                i === 0 ? 'text-red-500' : i === 6 ? 'text-blue-500' : 'text-slate-500'
              }`}>
                {day}
              </div>
            ))}
          </div>
          
          <div className="grid grid-cols-7 gap-1 md:gap-2">
            {calendarDays.map((date, i) => {
              if (!date) return null;
              const isCurrentMonth = isSameMonth(date, monthStart);
              const isTodayDate = isToday(date);
              const status = getDayStatus(date);
              
              const isShortageDay = isCurrentMonth && status.hasRequirements && status.shortage > 0;
              return (
                <button
                  key={i}
                  onClick={() => navigate(`/shift/admin/calendar?date=${format(date, 'yyyy-MM-dd')}`)}
                  className={`flex flex-col items-center justify-start min-h-[96px] md:min-h-[118px] p-1.5 md:p-2 rounded-xl transition-all border cursor-pointer ${
                    !isCurrentMonth ? 'opacity-35 bg-slate-50/50 border-transparent' : 
                    highlightShortageOnly && !isShortageDay ? 'opacity-35 bg-slate-50 border-slate-100' :
                    isTodayDate ? 'border-indigo-400 bg-indigo-50/70 ring-2 ring-indigo-200' :
                    isShortageDay ? 'border-rose-300 bg-rose-50/30 hover:border-rose-400 hover:shadow-md' :
                    'border-slate-200 bg-white hover:border-indigo-300 hover:shadow-md'
                  }`}
                >
                  <div className="w-full flex items-center justify-between mb-1">
                    <span className={`text-sm font-black ${
                      date.getDay() === 0 ? 'text-rose-500' : 
                      date.getDay() === 6 ? 'text-blue-500' : 
                      'text-slate-700'
                    } ${isTodayDate ? 'bg-indigo-600 text-white w-6 h-6 flex items-center justify-center rounded-full text-xs' : ''}`}>
                      {format(date, 'd')}
                    </span>
                    {isCurrentMonth && status.draftCount > 0 && (
                      <span className="text-[9px] font-bold bg-amber-100 text-amber-800 px-1 rounded">
                        下書{status.draftCount}
                      </span>
                    )}
                  </div>
                  
                  {isCurrentMonth && (
                    <div className="w-full mt-auto space-y-1">
                      {!status.hasRequirements ? (
                        status.assignedCount > 0 ? (
                          <div className="bg-slate-100 text-slate-700 text-[10px] md:text-xs font-bold py-1 px-1 rounded-lg w-full text-center flex items-center justify-center border border-slate-200">
                            <Users className="w-3 h-3 mr-1 shrink-0" />
                            <span>{status.assignedCount}名</span>
                          </div>
                        ) : (
                          <div className="text-slate-300 text-[10px] font-medium py-1 w-full text-center">
                            枠設定なし
                          </div>
                        )
                      ) : status.assignedCount === 0 ? (
                        <div className="bg-slate-100 text-slate-500 text-[10px] font-bold py-1 px-1 rounded-lg w-full text-center border border-slate-200">
                          未作成 (要{status.shortage})
                        </div>
                      ) : status.shortage === 0 ? (
                        <div className="bg-emerald-50 text-emerald-700 text-[10px] md:text-xs font-black py-1 px-1 rounded-lg w-full text-center flex items-center justify-center gap-1 border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                          <span>充足 {status.assignedCount}名</span>
                        </div>
                      ) : (
                        <div className="bg-rose-50 text-rose-700 text-[10px] font-bold py-1 px-1 rounded-lg w-full text-center border border-rose-300 space-y-0.5">
                          <div className="flex items-center justify-center gap-0.5 font-black text-rose-600">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span>不足 {status.shortage}名</span>
                          </div>
                          {status.shortageRoles.length > 0 && (
                            <div className="text-[9px] text-rose-800 font-bold truncate">
                              {status.shortageRoles.slice(0, 2).map(sr => `${sr.role}-${sr.count}`).join(' / ')}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ShiftMonthlyView;
