import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { 
  Calendar, Download, ChevronLeft, ChevronRight, Users, Loader2, 
  FileText, ArrowLeft, Edit3, X, CheckCircle, AlertCircle,
  Lock, Unlock, CheckCheck, MapPin, ExternalLink
} from 'lucide-react';
import {
  type AttendanceRoundingRules,
  DEFAULT_ROUNDING_RULES,
  fetchAttendanceRoundingRulesFromDb,
  calculateDailyAttendanceDetails
} from '../lib/attendanceRounding';
import { calculateUsedPaidLeaveDaysInPeriod } from '../lib/paidLeaveCalculation';

interface MonthlyAttendanceManagementProps {
  tenantId: string | null;
  onRefreshRequests?: () => Promise<void>;
  initialMonth?: string;
}

export const MonthlyAttendanceManagement: React.FC<MonthlyAttendanceManagementProps> = ({ tenantId, onRefreshRequests, initialMonth }) => {
  const [currentMonth, setCurrentMonth] = useState(() => {
    if (initialMonth) {
      const parts = initialMonth.split('-');
      if (parts.length === 2) {
        const y = parseInt(parts[0], 10);
        const m = parseInt(parts[1], 10);
        if (!isNaN(y) && !isNaN(m) && m >= 1 && m <= 12) {
          return new Date(y, m - 1, 1);
        }
      }
    }
    return new Date();
  });

  useEffect(() => {
    if (initialMonth) {
      const parts = initialMonth.split('-');
      if (parts.length === 2) {
        const y = parseInt(parts[0], 10);
        const m = parseInt(parts[1], 10);
        if (!isNaN(y) && !isNaN(m) && m >= 1 && m <= 12) {
          setCurrentMonth(new Date(y, m - 1, 1));
        }
      }
    }
  }, [initialMonth]);
  const [users, setUsers] = useState<any[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<any[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<any[]>([]);
  const [shiftsList, setShiftsList] = useState<any[]>([]);
  const [onboardingMap, setOnboardingMap] = useState<Record<string, any>>({});
  const [closingDaySetting, setClosingDaySetting] = useState<string>('end_of_month');
  const [periodRange, setPeriodRange] = useState<{ startDate: string; endDate: string }>({ startDate: '', endDate: '' });
  const [isLoading, setIsLoading] = useState(true);
  const [isBulkApproving, setIsBulkApproving] = useState(false);
  
  // ⚙️ 打刻丸めルール ＆ 就業パターンState
  const [roundingRules, setRoundingRules] = useState<AttendanceRoundingRules>(DEFAULT_ROUNDING_RULES);
  const [workPatterns, setWorkPatterns] = useState<any[]>([]);
  
  // 🔒 月次勤怠締め確定State
  const [closingInfo, setClosingInfo] = useState<{
    isClosed: boolean;
    closedAt: string | null;
    closedByName: string | null;
    notes: string;
  } | null>(null);
  const [isProcessingClosing, setIsProcessingClosing] = useState(false);
  
  // viewMode: 'summary' (全社サマリー) | 'individual' (個人別タイムカード)
  const [viewMode, setViewMode] = useState<'summary' | 'individual'>('summary');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  // 管理者打刻修正モーダル
  const [editModal, setEditModal] = useState<{
    isOpen: boolean;
    userId: string;
    userName: string;
    date: string;
    recordId: string | null;
    checkIn: string;
    checkOut: string;
    breakMinutes: string;
    status: string;
    note: string;
    checkInGps?: { lat: number | null; lng: number | null; accuracy: number | null; device: string | null } | null;
    checkOutGps?: { lat: number | null; lng: number | null; accuracy: number | null; device: string | null } | null;
  }>({
    isOpen: false,
    userId: '',
    userName: '',
    date: '',
    recordId: null,
    checkIn: '',
    checkOut: '',
    breakMinutes: '60',
    status: '退勤済',
    note: '',
    checkInGps: null,
    checkOutGps: null
  });

  // ✏️ 勤怠タイムカード一括編集モード State
  const [isBulkEditMode, setIsBulkEditMode] = useState(false);
  const [bulkDrafts, setBulkDrafts] = useState<Record<string, {
    recordId: string | null;
    checkIn: string;
    checkOut: string;
    breakMinutes: string;
    status: string;
    note: string;
    dirty: boolean;
  }>>({});
  const [bulkSelectedDates, setBulkSelectedDates] = useState<string[]>([]);
  const [bulkFillCheckIn, setBulkFillCheckIn] = useState('09:00');
  const [bulkFillCheckOut, setBulkFillCheckOut] = useState('18:00');
  const [bulkFillBreak, setBulkFillBreak] = useState('60');
  const [bulkFillStatus, setBulkFillStatus] = useState('退勤済');
  const [isSavingBulk, setIsSavingBulk] = useState(false);

  // 従業員・月切り替え時は一括編集モードを安全にリセット
  useEffect(() => {
    setIsBulkEditMode(false);
    setBulkDrafts({});
    setBulkSelectedDates([]);
  }, [selectedUserId, currentMonth, viewMode]);

  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // 締め日設定に基づく対象集計期間の算出ヘルパー
  const computePeriodRange = (targetMonthDate: Date, closingDay: string) => {
    const year = targetMonthDate.getFullYear();
    const month = targetMonthDate.getMonth() + 1;
    const lastDay = new Date(year, month, 0).getDate();
    let startDate = `${year}-${month.toString().padStart(2, '0')}-01`;
    let endDate = `${year}-${month.toString().padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

    if (closingDay === '20') {
      const prevM = month === 1 ? 12 : month - 1;
      const prevY = month === 1 ? year - 1 : year;
      startDate = `${prevY}-${prevM.toString().padStart(2, '0')}-21`;
      endDate = `${year}-${month.toString().padStart(2, '0')}-20`;
    } else if (closingDay === '25') {
      const prevM = month === 1 ? 12 : month - 1;
      const prevY = month === 1 ? year - 1 : year;
      startDate = `${prevY}-${prevM.toString().padStart(2, '0')}-26`;
      endDate = `${year}-${month.toString().padStart(2, '0')}-25`;
    }
    return { startDate, endDate };
  };

  const fetchData = async () => {
    if (!tenantId) return;
    setIsLoading(true);
    try {
      // 0. 給与基本設定（締め日）を取得して集計期間を決定（給与計算画面と100%完全同期）
      let resolvedClosingDay = 'end_of_month';
      try {
        const { data: setRow } = await supabase
          .from('payroll_settings')
          .select('closing_day')
          .eq('tenant_id', tenantId)
          .maybeSingle();
        if (setRow?.closing_day) {
          resolvedClosingDay = setRow.closing_day;
        }
      } catch {}
      setClosingDaySetting(resolvedClosingDay);

      const { startDate, endDate } = computePeriodRange(currentMonth, resolvedClosingDay);
      setPeriodRange({ startDate, endDate });

      // 1. 従業員一覧取得
      const { data: uData } = await supabase
        .from('users')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('name');

      const currentUsers = uData || [];
      setUsers(currentUsers);

      if (currentUsers.length > 0) {
        if (!selectedUserId && currentUsers.length > 0) {
          setSelectedUserId(currentUsers[0].id);
        }

        // 2. 当月度集計期間の打刻レコード取得
        const { data: attData } = await supabase
          .from('attendance_records')
          .select('*')
          .eq('tenant_id', tenantId)
          .gte('date', startDate)
          .lte('date', endDate);

        setAttendanceRecords(attData || []);

        // 3. 当月度集計期間に関わる全申請（期間またぎ連休も捕捉）を取得
        const { data: reqData } = await supabase
          .from('leave_requests')
          .select('*')
          .eq('tenant_id', tenantId);

        const filteredReqs = (reqData || []).filter((r: any) => {
          if (r.type === 'シフト希望') {
            return r.start_date >= startDate && r.start_date <= endDate;
          }
          return (r.end_date || r.start_date) >= startDate && r.start_date <= endDate;
        });
        setLeaveRequests(filteredReqs);

        // 3.5 当月度集計期間の確定シフト取得（advanced_shifts と shifts をマージ）＆個人契約プロファイル取得
        try {
          const [advRes, legRes, onbRes] = await Promise.all([
            supabase
              .from('advanced_shifts')
              .select('*')
              .eq('tenant_id', tenantId)
              .gte('target_date', startDate)
              .lte('target_date', endDate),
            supabase
              .from('shifts')
              .select('*')
              .eq('tenant_id', tenantId)
              .gte('work_date', startDate)
              .lte('work_date', endDate),
            supabase
              .from('employee_onboarding_profiles')
              .select('*')
              .eq('tenant_id', tenantId)
          ]);

          const advShifts = (advRes.data || []).map((s: any) => ({
            ...s,
            date: s.date || s.target_date,
            work_date: s.date || s.target_date
          }));
          const legShifts = (legRes.data || []).map((s: any) => ({
            ...s,
            date: s.work_date || s.date,
            work_date: s.work_date || s.date
          }));
          const mergedMap = new Map<string, any>();
          legShifts.forEach((s: any) => {
            if (s.user_id && s.date) mergedMap.set(`${s.user_id}_${s.date}`, s);
          });
          advShifts.forEach((s: any) => {
            if (s.user_id && s.date) mergedMap.set(`${s.user_id}_${s.date}`, s);
          });
          setShiftsList(Array.from(mergedMap.values()));

          const oMap: Record<string, any> = {};
          (onbRes.data || []).forEach((o: any) => {
            if (o.user_id) oMap[o.user_id] = o;
          });
          setOnboardingMap(oMap);
        } catch (sErr) {
          console.warn('shifts / onboarding fetch warning:', sErr);
        }

        // 4. 就業時間パターンマスタ取得
        try {
          const { data: patData } = await supabase
            .from('work_schedule_patterns')
            .select('*')
            .eq('tenant_id', tenantId)
            .order('display_order', { ascending: true });
          setWorkPatterns(patData || []);
        } catch (patErr) {
          console.warn('work_schedule_patterns fetch warning:', patErr);
        }

        // 5. 現場即応 打刻丸めルールの取得（実DB SSOT対応）
        const rules = await fetchAttendanceRoundingRulesFromDb(tenantId);
        setRoundingRules(rules);
      } else {
        setAttendanceRecords([]);
        setLeaveRequests([]);
        setShiftsList([]);
      }
    } catch (err) {
      console.error('Monthly attendance fetch error:', err);
    } finally {
      setIsLoading(false);
    }
  };

  // 🔒 月次締め状態の取得
  const fetchClosingStatus = async () => {
    if (!tenantId) return;
    const yearMonth = `${currentMonth.getFullYear()}-${String(currentMonth.getMonth() + 1).padStart(2, '0')}`;
    
    // ローカルキャッシュからの即時読み出し
    let localInfo: any = null;
    try {
      const raw = localStorage.getItem(`attendance_closing_${tenantId}_${yearMonth}`);
      if (raw) localInfo = JSON.parse(raw);
    } catch {}

    try {
      const { data } = await supabase.from('attendance_monthly_closings')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('year_month', yearMonth)
        .maybeSingle();

      if (data && data.status === 'closed') {
        const closedUser = users.find(u => u.id === data.closed_by);
        const info = {
          isClosed: true,
          closedAt: data.closed_at,
          closedByName: closedUser?.name || '全社管理者',
          notes: data.notes || ''
        };
        setClosingInfo(info);
        localStorage.setItem(`attendance_closing_${tenantId}_${yearMonth}`, JSON.stringify(info));
      } else if (data && data.status === 'open') {
        setClosingInfo({ isClosed: false, closedAt: null, closedByName: null, notes: '' });
        localStorage.removeItem(`attendance_closing_${tenantId}_${yearMonth}`);
      } else if (localInfo && localInfo.isClosed) {
        setClosingInfo(localInfo);
      } else {
        setClosingInfo({ isClosed: false, closedAt: null, closedByName: null, notes: '' });
      }
    } catch {
      if (localInfo) setClosingInfo(localInfo);
      else setClosingInfo({ isClosed: false, closedAt: null, closedByName: null, notes: '' });
    }
  };

  // 🔒 月次勤怠締め確定の実行
  const handleCloseAttendance = async () => {
    if (!tenantId) return;
    const yearMonth = `${currentMonth.getFullYear()}-${String(currentMonth.getMonth() + 1).padStart(2, '0')}`;

    // 未承認の申請が残っているかチェック（シフト希望はシフト管理側で扱うため除外）
    const pendingList = leaveRequests.filter(r => r.status === '申請中' && r.type !== 'シフト希望');
    if (pendingList.length > 0) {
      alert(`⚠️ 未承認の申請が ${pendingList.length} 件残っています。\n未承認申請（有給休暇・打刻修正等）をすべて「承認」または「却下」してから、勤怠締め処理を行ってください。`);
      return;
    }

    if (!confirm(`【${yearMonth}度】の勤怠締め処理（確定ロック）を実行しますか？\n\n・確定後は従業員の打刻修正や申請がロックされます。\n・確定した勤怠実績データは給与計算へ安全に引き渡されます。`)) {
      return;
    }

    setIsProcessingClosing(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const closedAt = new Date().toISOString();
      const currentUserName = users.find(u => u.id === user?.id)?.name || '全社管理者';

      const payload = {
        tenant_id: tenantId,
        year_month: yearMonth,
        status: 'closed',
        closed_at: closedAt,
        closed_by: user?.id || null,
        notes: `${yearMonth} 勤怠締め確定実行`
      };

      try {
        const { error: upsertErr } = await supabase.from('attendance_monthly_closings').upsert(payload, { onConflict: 'tenant_id,year_month' });
        if (upsertErr) {
          console.warn('attendance_monthly_closings upsert warning:', upsertErr.message);
        }
      } catch (dbErr) {
        console.warn('attendance_monthly_closings upsert fallback:', dbErr);
      }

      const info = {
        isClosed: true,
        closedAt,
        closedByName: currentUserName,
        notes: payload.notes
      };
      setClosingInfo(info);
      localStorage.setItem(`attendance_closing_${tenantId}_${yearMonth}`, JSON.stringify(info));

      showToast(`🔒 ${yearMonth}度の勤怠締め確定ロックを完了しました！`);
      await fetchClosingStatus();
    } catch (err: any) {
      console.error('Close attendance error:', err);
      alert('勤怠締め処理に失敗しました: ' + err.message);
    } finally {
      setIsProcessingClosing(false);
    }
  };

  // 🔓 月次勤怠締めロックの解除
  const handleReopenAttendance = async () => {
    if (!tenantId) return;
    const yearMonth = `${currentMonth.getFullYear()}-${String(currentMonth.getMonth() + 1).padStart(2, '0')}`;

    if (!confirm(`【${yearMonth}度】の勤怠締めロックを解除しますか？\n\n・解除すると、再度打刻修正や申請の受付・編集が可能になります。`)) {
      return;
    }

    setIsProcessingClosing(true);
    try {
      try {
        const { error: updateErr } = await supabase
          .from('attendance_monthly_closings')
          .update({ status: 'open', notes: `${yearMonth} 勤怠締め解除` })
          .eq('tenant_id', tenantId)
          .eq('year_month', yearMonth);
        if (updateErr) {
          console.warn('attendance_monthly_closings reopen warning:', updateErr.message);
        }
      } catch (dbErr) {
        console.warn('attendance_monthly_closings reopen fallback:', dbErr);
      }

      setClosingInfo({ isClosed: false, closedAt: null, closedByName: null, notes: '' });
      localStorage.removeItem(`attendance_closing_${tenantId}_${yearMonth}`);

      showToast(`🔓 ${yearMonth}度の勤怠締めロックを解除しました。`);
      await fetchClosingStatus();
    } catch (err: any) {
      alert('締め解除に失敗しました: ' + err.message);
    } finally {
      setIsProcessingClosing(false);
    }
  };

  useEffect(() => {
    fetchData();
    fetchClosingStatus();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, currentMonth]);

  // 申請の承認処理（打刻修正はattendance_recordsにも自動反映）
  const handleApproveRequest = async (req: any) => {
    try {
      const activeTenantId = req.tenant_id || tenantId;
      const query = supabase
        .from('leave_requests')
        .update({ status: '承認' })
        .eq('id', req.id);
      if (activeTenantId) query.eq('tenant_id', activeTenantId);
      const { error } = await query;

      if (error) throw error;

      // シフト希望申請の場合、shifts テーブルへ確定シフトを一括自動投入！
      if (req.type === 'シフト希望') {
        const match = req.reason?.match(/【シフトデータ:\s*(\[.+\])】/s);
        if (match) {
          try {
            const shiftArr = JSON.parse(match[1]);
            const upsertRows = shiftArr.map((item: any) => {
              const isHoli = Boolean(item.isHoliday);
              return {
                tenant_id: activeTenantId,
                user_id: req.user_id,
                work_date: item.date,
                start_time: isHoli ? '00:00:00' : (item.startTime || '09:00:00'),
                end_time: isHoli ? '00:00:00' : (item.endTime || '18:00:00'),
                break_minutes: isHoli ? 0 : 60
              };
            });

            // shiftsテーブルへ投入（start_time/end_timeのNOT NULL制約に対応）
            const { error: shiftErr } = await supabase
              .from('shifts')
              .upsert(upsertRows, { onConflict: 'user_id,work_date' });

            if (shiftErr) {
              console.warn('Shifts upsert notice:', shiftErr);
            }
          } catch (pe) {
            console.error('Parse shift data error:', pe);
          }
        }
      }

      // 打刻修正申請の場合、attendance_records に打刻時刻および休憩時間を自動反映
      if (req.type === '打刻修正' && req.start_date) {
        const reasonText = req.reason || '';
        const punchTypeMatch = reasonText.match(/【修正区分:\s*([^】]+)】/);
        const punchTimeMatch = reasonText.match(/【修正時刻:\s*([^】]+)】/);
        const breakMatch = reasonText.match(/【休憩時間:\s*(\d+)分】/);

        const pType = punchTypeMatch ? punchTypeMatch[1].trim() : '';
        const pTime = punchTimeMatch ? punchTimeMatch[1].trim() : '';
        const parsedBreak = breakMatch ? parseInt(breakMatch[1], 10) : null;
        const targetDate = req.start_date;

        if (pType && pTime) {
          const { data: existRec } = await supabase
            .from('attendance_records')
            .select('*')
            .eq('tenant_id', activeTenantId)
            .eq('user_id', req.user_id)
            .eq('date', targetDate)
            .maybeSingle();

          if (existRec) {
            const updatePayload: any = {};
            if (pType === '出勤') updatePayload.check_in_time = pTime;
            if (pType === '退勤') {
              updatePayload.check_out_time = pTime;
              updatePayload.status = '退勤済';
            }
            if (parsedBreak !== null) updatePayload.break_minutes = parsedBreak;
            const attQuery = supabase
              .from('attendance_records')
              .update(updatePayload)
              .eq('id', existRec.id);
            if (activeTenantId) attQuery.eq('tenant_id', activeTenantId);
            await attQuery;
          } else {
            const insertPayload: any = {
              tenant_id: req.tenant_id || tenantId,
              user_id: req.user_id,
              date: targetDate,
              status: pType === '退勤' ? '退勤済' : '勤務中'
            };
            if (pType === '出勤') insertPayload.check_in_time = pTime;
            if (pType === '退勤') insertPayload.check_out_time = pTime;
            if (parsedBreak !== null) insertPayload.break_minutes = parsedBreak;

            await supabase
              .from('attendance_records')
              .insert(insertPayload);
          }
        }
      }

      showToast(`🎉 ${req.type}申請を承認し、反映しました！`);
      await fetchData();
      if (onRefreshRequests) await onRefreshRequests();
    } catch (err: any) {
      console.error('Error approving request:', err);
      alert('承認処理に失敗しました: ' + err.message);
    }
  };

  // 申請の却下処理
  const handleRejectRequest = async (req: any) => {
    if (!confirm('この申請を却下しますか？')) return;
    try {
      const activeTenantId = req.tenant_id || tenantId;
      const query = supabase
        .from('leave_requests')
        .update({ status: '却下' })
        .eq('id', req.id);
      if (activeTenantId) query.eq('tenant_id', activeTenantId);
      const { error } = await query;

      if (error) throw error;

      showToast(`申請を却下しました`);
      await fetchData();
      if (onRefreshRequests) await onRefreshRequests();
    } catch (err: any) {
      console.error('Error rejecting request:', err);
      alert('却下処理に失敗しました: ' + err.message);
    }
  };

  // 全件一括承認（有給・打刻修正等の勤怠関連申請のみ）
  const handleBulkApprove = async () => {
    const pendingList = leaveRequests.filter(r => r.status === '申請中' && r.type !== 'シフト希望');
    if (pendingList.length === 0) return;
    if (!confirm(`未承認の勤怠申請 ${pendingList.length} 件を一括承認しますか？`)) return;

    setIsBulkApproving(true);
    try {
      for (const req of pendingList) {
        const activeTenantId = req.tenant_id || tenantId;
        const query = supabase
          .from('leave_requests')
          .update({ status: '承認' })
          .eq('id', req.id);
        if (activeTenantId) query.eq('tenant_id', activeTenantId);
        await query;

        if (req.type === '打刻修正' && req.start_date) {
          const reasonText = req.reason || '';
          const punchTypeMatch = reasonText.match(/【修正区分:\s*([^】]+)】/);
          const punchTimeMatch = reasonText.match(/【修正時刻:\s*([^】]+)】/);
          const breakMatch = reasonText.match(/【休憩時間:\s*(\d+)分】/);

          const pType = punchTypeMatch ? punchTypeMatch[1].trim() : '';
          const pTime = punchTimeMatch ? punchTimeMatch[1].trim() : '';
          const parsedBreak = breakMatch ? parseInt(breakMatch[1], 10) : null;
          const targetDate = req.start_date;

          if (pType && pTime) {
            const { data: existRec } = await supabase
              .from('attendance_records')
              .select('*')
              .eq('tenant_id', activeTenantId)
              .eq('user_id', req.user_id)
              .eq('date', targetDate)
              .maybeSingle();

            if (existRec) {
              const updatePayload: any = {};
              if (pType === '出勤') updatePayload.check_in_time = pTime;
              if (pType === '退勤') {
                updatePayload.check_out_time = pTime;
                updatePayload.status = '退勤済';
              }
              if (parsedBreak !== null) updatePayload.break_minutes = parsedBreak;
              const attQuery = supabase.from('attendance_records').update(updatePayload).eq('id', existRec.id);
              if (activeTenantId) attQuery.eq('tenant_id', activeTenantId);
              await attQuery;
            } else {
              const insertPayload: any = {
                tenant_id: req.tenant_id || tenantId,
                user_id: req.user_id,
                date: targetDate,
                status: pType === '退勤' ? '退勤済' : '勤務中'
              };
              if (pType === '出勤') insertPayload.check_in_time = pTime;
              if (pType === '退勤') insertPayload.check_out_time = pTime;
              if (parsedBreak !== null) insertPayload.break_minutes = parsedBreak;
              await supabase.from('attendance_records').insert(insertPayload);
            }
          }
        }
      }

      showToast(`⚡ ${pendingList.length} 件の申請を一括承認しました！`);
      await fetchData();
      if (onRefreshRequests) await onRefreshRequests();
    } catch (e: any) {
      console.error(e);
      alert('一括承認中にエラーが発生しました: ' + e.message);
    } finally {
      setIsBulkApproving(false);
    }
  };

  // 前月・次月移動
  const handlePrevMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1));
  };
  const handleNextMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));
  };
  const handleCurrentMonth = () => {
    setCurrentMonth(new Date());
  };

  // 従業員ごとの就業時間パターン特定ヘルパー
  const getUserWorkPattern = useCallback((user: any) => {
    if (!user || workPatterns.length === 0) return null;
    const deptMatch = workPatterns.find(p => p.target_department && p.target_department === user.department);
    if (deptMatch) return deptMatch;
    const globalPattern = workPatterns.find(p => !p.target_department);
    if (globalPattern) return globalPattern;
    return workPatterns[0] || null;
  }, [workPatterns]);

  // 所定労働時間の優先解決ヘルパー（①当日確定シフト ➔ ②個人契約時間 ➔ ③部署パターン ➔ ④09:00〜18:00）
  const resolveUserScheduledTime = useCallback((user: any, dateStr: string) => {
    const dayShift = shiftsList.find(s => s.user_id === user?.id && (s.date || s.work_date) === dateStr);
    if (dayShift && dayShift.start_time && dayShift.end_time && !dayShift.is_holiday && dayShift.shift_type !== 'holiday' && dayShift.start_time !== '00:00:00') {
      return {
        startTime: dayShift.start_time.slice(0, 5),
        endTime: dayShift.end_time.slice(0, 5),
        breakMinutes: dayShift.break_minutes !== undefined && dayShift.break_minutes !== null ? Number(dayShift.break_minutes) : 60,
        dayShift
      };
    }

    const onb = user?.id ? onboardingMap[user.id] : null;
    if (onb && onb.work_start_time && onb.work_end_time) {
      return {
        startTime: String(onb.work_start_time).slice(0, 5),
        endTime: String(onb.work_end_time).slice(0, 5),
        breakMinutes: onb.break_minutes !== undefined && onb.break_minutes !== null ? Number(onb.break_minutes) : 60,
        dayShift
      };
    }

    const userPattern = getUserWorkPattern(user);
    if (userPattern && userPattern.start_time && userPattern.end_time) {
      return {
        startTime: String(userPattern.start_time).slice(0, 5),
        endTime: String(userPattern.end_time).slice(0, 5),
        breakMinutes: userPattern.break_minutes !== undefined && userPattern.break_minutes !== null ? Number(userPattern.break_minutes) : 60,
        dayShift
      };
    }

    return {
      startTime: '09:00',
      endTime: '18:00',
      breakMinutes: 60,
      dayShift
    };
  }, [shiftsList, onboardingMap, getUserWorkPattern]);

  // 1人あたりの集計計算ヘルパー（現場即応 打刻丸めエンジン・給与計算SSOT連動）
  const calculateUserMonthlySummary = (user: any) => {
    const userRecords = attendanceRecords.filter(r => r.user_id === user.id);
    const userLeaves = leaveRequests.filter(r => r.user_id === user.id);

    let totalDays = 0;
    let totalActualMins = 0;
    let totalOvertimeMins = 0;
    let totalMidnightMins = 0;
    let totalHolidayMins = 0;
    let missedPunchCount = 0;
    let lateCount = 0;

    userRecords.forEach(r => {
      if (r.check_in_time) {
        totalDays += 1;
        if (r.check_out_time) {
          const resolvedSched = resolveUserScheduledTime(user, r.date);
          const details = calculateDailyAttendanceDetails(
            r.check_in_time,
            r.check_out_time,
            r.break_minutes,
            resolvedSched.startTime,
            resolvedSched.endTime,
            resolvedSched.breakMinutes,
            roundingRules
          );

          totalActualMins += details.actualWorkMinutes;

          // 🛡️ 休日判定（労基法第35条・第37条準拠）
          const recDate = new Date(r.date);
          const isSunday = !isNaN(recDate.getTime()) && recDate.getDay() === 0;
          const dayShift = resolvedSched.dayShift;
          const isHoliday = Boolean(
            r.is_holiday || 
            r.status === '休日出勤' || 
            r.status?.includes('休日') ||
            dayShift?.is_holiday ||
            dayShift?.shift_type === 'holiday' ||
            (!dayShift && !r.shift_id && isSunday)
          );

          if (isHoliday) {
            // 法定休日労働: 割増手当1.35倍対象・36協定80h/100h算入
            totalHolidayMins += details.actualWorkMinutes;
          } else {
            totalOvertimeMins += (r.overtime_minutes && r.overtime_minutes > 0) ? r.overtime_minutes : details.overtimeMinutes;
            if (details.isLate) lateCount += 1;
          }

          totalMidnightMins += details.midnightMinutes;
        } else {
          missedPunchCount += 1;
        }
      }
    });

    const approvedPaidLeaves = userLeaves.filter(l => 
      (l.status === '承認' || l.status === 'approved') && 
      l.type !== 'シフト希望' &&
      (l.type?.includes('有給') || l.type?.includes('年休') || l.leave_type?.includes('有給') || l.reason?.includes('有給'))
    );
    const pendingRequests = userLeaves.filter(l => l.status === '申請中' && l.type !== 'シフト希望');

    const { startDate: pStart, endDate: pEnd } = periodRange.startDate
      ? periodRange
      : computePeriodRange(currentMonth, closingDaySetting);
    const paidLeaveDays = calculateUsedPaidLeaveDaysInPeriod(approvedPaidLeaves, pStart, pEnd);

    const overtimeHoursNum = totalOvertimeMins / 60;
    const holidayHoursNum = totalHolidayMins / 60;
    const overtimePlusHolidayHoursNum = (totalOvertimeMins + totalHolidayMins) / 60;

    return {
      totalDays,
      totalHours: (totalActualMins / 60).toFixed(1),
      overtimeHours: overtimeHoursNum.toFixed(1),
      holidayHours: holidayHoursNum.toFixed(1),
      overtimePlusHolidayHours: overtimePlusHolidayHoursNum.toFixed(1),
      midnightHours: (totalMidnightMins / 60).toFixed(1),
      paidLeaveDays,
      missedPunchCount,
      lateCount,
      pendingRequestsCount: pendingRequests.length
    };
  };


  // 選択中従業員の当月度集計期間カレンダー行データ生成（締め日設定に完全連動）
  const selectedUserRows = useMemo(() => {
    if (!selectedUserId) return [];
    const user = users.find(u => u.id === selectedUserId);
    if (!user) return [];

    const dayNames = ['日', '月', '火', '水', '木', '金', '土'];
    const { startDate: pStart, endDate: pEnd } = periodRange.startDate
      ? periodRange
      : computePeriodRange(currentMonth, closingDaySetting);

    const userRecords = attendanceRecords.filter(r => r.user_id === selectedUserId);
    const userLeaves = leaveRequests.filter(r => r.user_id === selectedUserId);

    // シフト希望（月間一括申請）のパース
    const monthlyShiftReq = userLeaves.find(l => l.status === '申請中' && l.type === 'シフト希望');
    let shiftDataMap: Record<string, { isHoliday: boolean; startTime: string | null; endTime: string | null }> = {};
    if (monthlyShiftReq && monthlyShiftReq.reason) {
      const match = monthlyShiftReq.reason.match(/【シフトデータ:\s*(\[.+\])】/s);
      if (match) {
        try {
          const arr = JSON.parse(match[1]);
          arr.forEach((item: any) => {
            shiftDataMap[item.date] = {
              isHoliday: item.isHoliday ?? false,
              startTime: item.startTime,
              endTime: item.endTime
            };
          });
        } catch {}
      }
    }

    const rows = [];
    const curDate = new Date(pStart + 'T00:00:00');
    const lastDate = new Date(pEnd + 'T00:00:00');

    while (curDate <= lastDate) {
      const yNum = curDate.getFullYear();
      const mNum = curDate.getMonth() + 1;
      const dNum = curDate.getDate();
      const dateStr = `${yNum}-${String(mNum).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
      const dayOfWeek = curDate.getDay();
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

      const record = userRecords.find(r => r.date === dateStr);
      
      // 当日の通常申請（シフト希望以外）を取得
      const dayPendingRequests = userLeaves.filter(l => 
        l.status === '申請中' && 
        l.type !== 'シフト希望' && 
        l.start_date <= dateStr && 
        (l.end_date ? l.end_date >= dateStr : l.start_date >= dateStr)
      );

      // 当日のシフト希望データ
      const dayShiftData = shiftDataMap[dateStr] || null;

      const dayApprovedLeave = userLeaves.find(l => 
        l.status === '承認' && 
        l.type !== 'シフト希望' && 
        l.start_date <= dateStr && 
        (l.end_date ? l.end_date >= dateStr : l.start_date >= dateStr)
      );

      const resolvedSched = resolveUserScheduledTime(user, dateStr);
      const details = calculateDailyAttendanceDetails(
        record?.check_in_time,
        record?.check_out_time,
        record?.break_minutes,
        resolvedSched.startTime,
        resolvedSched.endTime,
        resolvedSched.breakMinutes,
        roundingRules
      );

      const breakStr = details.breakMinutes > 0 ? `${details.breakMinutes}m` : '-';
      const actualStr = details.actualWorkMinutes > 0
        ? `${Math.floor(details.actualWorkMinutes / 60)}h ${(details.actualWorkMinutes % 60).toString().padStart(2, '0')}m`
        : '-';
      const overMins = (record?.overtime_minutes && record.overtime_minutes > 0) ? record.overtime_minutes : details.overtimeMinutes;
      const overtimeStr = overMins > 0
        ? `${Math.floor(overMins / 60)}h ${(overMins % 60).toString().padStart(2, '0')}m`
        : '-';
      const midnightStr = details.midnightMinutes > 0
        ? `${Math.floor(details.midnightMinutes / 60)}h ${(details.midnightMinutes % 60).toString().padStart(2, '0')}m`
        : '-';

      rows.push({
        day: dNum,
        monthNum: mNum,
        dateStr,
        dayOfWeekStr: dayNames[dayOfWeek],
        isWeekend,
        dayOfWeek,
        record,
        approvedLeave: dayApprovedLeave,
        pendingRequests: dayPendingRequests,
        dayShiftData,
        monthlyShiftReq,
        checkIn: record?.check_in_time || '-',
        checkOut: record?.check_out_time || '-',
        roundedCheckIn: details.roundedCheckIn,
        roundedCheckOut: details.roundedCheckOut,
        isLate: details.isLate,
        isEarlyLeave: details.isEarlyLeave,
        breakStr,
        breakMins: details.breakMinutes,
        actualStr,
        actualMins: details.actualWorkMinutes,
        overtimeStr,
        overtimeMins: overMins,
        midnightStr,
        midnightMins: details.midnightMinutes,
        status: record?.status || (dayApprovedLeave ? dayApprovedLeave.type : '-'),
        note: record?.note || dayApprovedLeave?.reason || ''
      });

      curDate.setDate(curDate.getDate() + 1);
    }

    return rows;
  }, [selectedUserId, users, attendanceRecords, leaveRequests, resolveUserScheduledTime, currentMonth, roundingRules, periodRange, closingDaySetting]);

  // 打刻編集モーダルを開く
  const handleOpenEditModal = (row: any) => {
    const user = users.find(u => u.id === selectedUserId);
    const breakMinutesStr = row.record?.break_minutes != null 
      ? String(row.record.break_minutes) 
      : (row.breakMins ? String(row.breakMins) : '60');

    setEditModal({
      isOpen: true,
      userId: selectedUserId || '',
      userName: user?.name || '',
      date: row.dateStr,
      recordId: row.record?.id || null,
      checkIn: row.record?.check_in_time || '',
      checkOut: row.record?.check_out_time || '',
      breakMinutes: breakMinutesStr,
      status: row.record?.status || '退勤済',
      note: row.record?.note || '',
      checkInGps: row.record?.check_in_lat && row.record?.check_in_lng ? {
        lat: row.record.check_in_lat,
        lng: row.record.check_in_lng,
        accuracy: row.record.check_in_accuracy,
        device: row.record.check_in_device
      } : null,
      checkOutGps: row.record?.check_out_lat && row.record?.check_out_lng ? {
        lat: row.record.check_out_lat,
        lng: row.record.check_out_lng,
        accuracy: row.record.check_out_accuracy,
        device: row.record.check_out_device
      } : null
    });
  };

  // 打刻編集の保存処理
  const handleSaveRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenantId || !editModal.userId || !editModal.date) return;

    if (closingInfo?.isClosed) {
      alert(`⚠️ 当月（${currentMonth.getFullYear()}年${currentMonth.getMonth() + 1}月）は勤怠締め確定済みのため、打刻修正はロックされています。\n修正が必要な場合は、先に「締めロックを解除」してください。`);
      return;
    }

    const breakMinsNum = editModal.breakMinutes !== '' ? parseInt(editModal.breakMinutes, 10) : null;
    const breakMinsVal = breakMinsNum !== null && !isNaN(breakMinsNum) ? breakMinsNum : null;

    try {
      if (editModal.recordId) {
        // 更新
        const { error } = await supabase
          .from('attendance_records')
          .update({
            check_in_time: editModal.checkIn || null,
            check_out_time: editModal.checkOut || null,
            break_minutes: breakMinsVal,
            status: editModal.status,
            note: editModal.note || null
          })
          .eq('id', editModal.recordId)
          .eq('tenant_id', tenantId);
        if (error) throw error;
      } else {
        // 新規登録
        const { error } = await supabase
          .from('attendance_records')
          .insert({
            tenant_id: tenantId,
            user_id: editModal.userId,
            date: editModal.date,
            check_in_time: editModal.checkIn || null,
            check_out_time: editModal.checkOut || null,
            break_minutes: breakMinsVal,
            status: editModal.status,
            note: editModal.note || null
          });
        if (error) throw error;
      }

      showToast(`💾 ${editModal.date} の打刻データを保存しました！`);
      setEditModal(prev => ({ ...prev, isOpen: false }));
      await fetchData();
    } catch (err: any) {
      console.error('Save attendance record error:', err);
      alert('保存に失敗しました: ' + err.message);
    }
  };

  // ✏️ 一括編集モードを開始（当月全日程を下書きに展開）
  const handleStartBulkEdit = () => {
    if (closingInfo?.isClosed) {
      alert(`⚠️ 当月（${currentMonth.getFullYear()}年${currentMonth.getMonth() + 1}月）は勤怠締め確定済みのため、一括編集はロックされています。\n修正が必要な場合は、先に「締めロックを解除」してください。`);
      return;
    }
    const initialDrafts: typeof bulkDrafts = {};
    selectedUserRows.forEach((row: any) => {
      const breakStr = row.record?.break_minutes != null
        ? String(row.record.break_minutes)
        : (row.breakMins ? String(row.breakMins) : '60');
      initialDrafts[row.dateStr] = {
        recordId: row.record?.id || null,
        checkIn: row.record?.check_in_time ? String(row.record.check_in_time).slice(0, 5) : '',
        checkOut: row.record?.check_out_time ? String(row.record.check_out_time).slice(0, 5) : '',
        breakMinutes: breakStr,
        status: row.record?.status || '退勤済',
        note: row.record?.note || '',
        dirty: false
      };
    });
    setBulkDrafts(initialDrafts);
    setBulkSelectedDates([]);
    setIsBulkEditMode(true);
  };

  // ✏️ 1行の下書き更新
  const updateBulkDraftRow = (
    dateStr: string,
    patch: Partial<{ checkIn: string; checkOut: string; breakMinutes: string; status: string; note: string }>
  ) => {
    setBulkDrafts(prev => {
      const cur = prev[dateStr] || {
        recordId: null,
        checkIn: '',
        checkOut: '',
        breakMinutes: '60',
        status: '退勤済',
        note: '',
        dirty: false
      };
      return {
        ...prev,
        [dateStr]: { ...cur, ...patch, dirty: true }
      };
    });
  };

  // ⚡ チェックした複数日に一括適用
  const handleApplyBulkFillToSelected = () => {
    if (bulkSelectedDates.length === 0) {
      alert('一括反映する日付にチェックを入れてください。');
      return;
    }
    setBulkDrafts(prev => {
      const next = { ...prev };
      bulkSelectedDates.forEach(dateStr => {
        const cur = next[dateStr];
        if (!cur) return;
        const isOffStatus = bulkFillStatus === '欠勤' || bulkFillStatus === '有給休暇' || bulkFillStatus === '公休';
        next[dateStr] = {
          ...cur,
          checkIn: isOffStatus ? '' : bulkFillCheckIn,
          checkOut: isOffStatus ? '' : bulkFillCheckOut,
          breakMinutes: isOffStatus ? '0' : bulkFillBreak,
          status: bulkFillStatus,
          dirty: true
        };
      });
      return next;
    });
    showToast(`⚡ ${bulkSelectedDates.length}日分に一括反映しました（「一括保存」で確定します）`);
  };

  // 🗓️ 確定シフト時刻を未打刻日に一括反映
  const handleApplyShiftsToEmptyDays = () => {
    if (!selectedUserId) return;
    let appliedCount = 0;
    setBulkDrafts(prev => {
      const next = { ...prev };
      selectedUserRows.forEach((row: any) => {
        const cur = next[row.dateStr];
        if (!cur || (cur.checkIn && cur.checkOut)) return;
        const shift = shiftsList.find(
          (s: any) => s.user_id === selectedUserId && (s.date === row.dateStr || s.work_date === row.dateStr || s.target_date === row.dateStr)
        );
        if (shift && shift.start_time && shift.end_time && !shift.is_holiday) {
          next[row.dateStr] = {
            ...cur,
            checkIn: String(shift.start_time).slice(0, 5),
            checkOut: String(shift.end_time).slice(0, 5),
            breakMinutes: shift.break_minutes != null ? String(shift.break_minutes) : '60',
            status: '退勤済',
            dirty: true
          };
          appliedCount++;
        }
      });
      return next;
    });
    if (appliedCount > 0) {
      showToast(`🗓️ 確定シフトから ${appliedCount}日分の時刻を反映しました（「一括保存」で確定します）`);
    } else {
      alert('反映対象の確定シフト（未打刻日）が見つかりませんでした。');
    }
  };

  // 💾 変更した全日程を実DB（attendance_records）へ一括保存
  const handleSaveBulkEdit = async () => {
    if (!tenantId || !selectedUserId) return;
    if (closingInfo?.isClosed) {
      alert('⚠️ 当月は勤怠締め確定済みのため保存できません。');
      return;
    }

    const dirtyEntries = Object.entries(bulkDrafts).filter(([, d]) => d.dirty);
    if (dirtyEntries.length === 0) {
      setIsBulkEditMode(false);
      return;
    }

    setIsSavingBulk(true);
    try {
      let savedCount = 0;
      for (const [dateStr, d] of dirtyEntries) {
        const breakNum = d.breakMinutes !== '' ? parseInt(d.breakMinutes, 10) : null;
        const breakVal = breakNum !== null && !isNaN(breakNum) ? breakNum : null;

        if (d.recordId) {
          const { error } = await supabase
            .from('attendance_records')
            .update({
              check_in_time: d.checkIn || null,
              check_out_time: d.checkOut || null,
              break_minutes: breakVal,
              status: d.status,
              note: d.note || null
            })
            .eq('id', d.recordId)
            .eq('tenant_id', tenantId);
          if (error) throw error;
          savedCount++;
        } else {
          // 完全に空（時刻なし・備考なし・デフォルト退勤済）の新規行は無駄に作成しない
          if (!d.checkIn && !d.checkOut && !d.note && d.status === '退勤済') {
            continue;
          }
          const { error } = await supabase
            .from('attendance_records')
            .insert({
              tenant_id: tenantId,
              user_id: selectedUserId,
              date: dateStr,
              check_in_time: d.checkIn || null,
              check_out_time: d.checkOut || null,
              break_minutes: breakVal,
              status: d.status,
              note: d.note || null
            });
          if (error) throw error;
          savedCount++;
        }
      }

      setIsBulkEditMode(false);
      setBulkDrafts({});
      setBulkSelectedDates([]);
      await fetchData();
      showToast(`💾 ${savedCount}日分の勤怠データを一括保存しました！`);
    } catch (err: any) {
      console.error('Bulk save attendance error:', err);
      alert('一括保存中にエラーが発生しました: ' + (err?.message || '不明なエラー'));
    } finally {
      setIsSavingBulk(false);
    }
  };

  // 月間勤怠CSVダウンロード
  const handleExportCsv = () => {
    const year = currentMonth.getFullYear();
    const month = (currentMonth.getMonth() + 1).toString().padStart(2, '0');

    if (viewMode === 'summary') {
      const filename = `全社月間勤怠集計_${year}年${month}月.csv`;
      const headers = ['従業員名', '部署', '雇用形態', '出勤日数', '総実働時間(h)', '総残業時間(h)', '休日労働時間(h)', '深夜労働時間(h)', '有給取得日数', '打刻漏れ'];
      const rows = users.map(u => {
        const s = calculateUserMonthlySummary(u);
        return [
          u.name,
          u.department || '-',
          u.employment_type === 'part-time' ? 'パート' : '正社員',
          s.totalDays,
          s.totalHours,
          s.overtimeHours,
          s.holidayHours,
          s.midnightHours,
          s.paidLeaveDays,
          s.missedPunchCount
        ];
      });

      const csvContent = [headers, ...rows].map(row => 
        row.map(val => `"${String(val ?? '').replace(/"/g, '""')}"`).join(',')
      ).join('\r\n');

      const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      showToast(`📄 ${filename} をダウンロードしました！`);
    } else {
      const user = users.find(u => u.id === selectedUserId);
      const filename = `出勤簿_${user?.name || '従業員'}_${year}年${month}月.csv`;
      const headers = ['日付', '曜日', '出勤時刻', '退勤時刻', '丸め出勤', '丸め退勤', '休憩時間', '実働時間', '残業時間', '深夜時間', 'ステータス', '備考'];
      const rows = selectedUserRows.map(r => [
        r.dateStr,
        r.dayOfWeekStr,
        r.checkIn,
        r.checkOut,
        r.roundedCheckIn,
        r.roundedCheckOut,
        r.breakStr,
        r.actualStr,
        r.overtimeStr,
        r.midnightStr,
        r.status,
        r.note
      ]);

      const csvContent = [headers, ...rows].map(row => 
        row.map(val => `"${String(val ?? '').replace(/"/g, '""')}"`).join(',')
      ).join('\r\n');

      const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      showToast(`📄 ${filename} をダウンロードしました！`);
    }
  };

  // 全社未承認申請リスト（有給・打刻修正等の勤怠関連申請のみ。シフト希望はシフト管理側で扱う）
  const allPendingRequests = useMemo(() => {
    return leaveRequests
      .filter(r => r.status === '申請中' && r.type !== 'シフト希望')
      .map(r => ({
        ...r,
        user: users.find(u => u.id === r.user_id)
      }));
  }, [leaveRequests, users]);

  const selectedUser = users.find(u => u.id === selectedUserId);
  const selectedUserSummary = selectedUser ? calculateUserMonthlySummary(selectedUser) : null;

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      
      {/* 上部ヘッダー & ナビゲーション */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-slate-200 shadow-sm print:hidden">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white flex items-center justify-center shadow-lg shadow-blue-500/25">
              <Calendar className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-3 flex-wrap">
                <h1 className="text-2xl font-black text-slate-800 tracking-tight">月間勤怠・出勤簿管理</h1>
                <button
                  type="button"
                  onClick={() => {
                    const ym = `${currentMonth.getFullYear()}-${String(currentMonth.getMonth() + 1).padStart(2, '0')}`;
                    window.location.href = tenantId ? `/payroll/admin?month=${ym}&tenant_id=${tenantId}` : `/payroll/admin?month=${ym}`;
                  }}
                  className="bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-black text-xs px-3 py-1.5 rounded-xl transition shadow-2xs flex items-center gap-1.5 cursor-pointer"
                  title="打刻を修正した後、給与計算画面に戻って最新勤怠から再計算します"
                >
                  <span>⬅ 給与計算（{currentMonth.getMonth() + 1}月度）へ戻る</span>
                </button>
              </div>
              <div className="flex items-center gap-2 flex-wrap mt-1">
                <p className="text-xs font-bold text-slate-500">
                  全社および各従業員の月別打刻実績・残業集計・タイムカード詳細
                </p>
                {periodRange.startDate && periodRange.endDate && (
                  <span className="text-[11px] font-black text-indigo-700 bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 rounded-full">
                    📅 集計対象期間: {periodRange.startDate.replace(/-/g, '/')} 〜 {periodRange.endDate.replace(/-/g, '/')}
                    （{closingDaySetting === '20' ? '20日締め' : closingDaySetting === '25' ? '25日締め' : '末日締め'}）
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* 月切り替え & アクション */}
        <div className="flex flex-wrap items-center gap-3">
          {/* 月度セレクター */}
          <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 shadow-inner">
            <button 
              onClick={handlePrevMonth}
              className="p-1.5 hover:bg-white text-slate-600 rounded-lg transition shadow-2xs cursor-pointer"
              title="前月"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-3 text-sm font-black text-slate-800 tracking-tight">
              {currentMonth.getFullYear()}年 {currentMonth.getMonth() + 1}月度
            </span>
            <button 
              onClick={handleNextMonth}
              className="p-1.5 hover:bg-white text-slate-600 rounded-lg transition shadow-2xs cursor-pointer"
              title="次月"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button 
              onClick={handleCurrentMonth}
              className="ml-1 text-[11px] font-bold bg-white text-blue-600 border border-slate-200 px-2 py-1 rounded-lg hover:bg-blue-50 transition cursor-pointer"
            >
              今月
            </button>
          </div>

          {/* 表示モード切り替え */}
          <div className="bg-slate-100 p-1 rounded-xl flex items-center border border-slate-200">
            <button 
              onClick={() => setViewMode('summary')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                viewMode === 'summary' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              全社集計
            </button>
            <button 
              onClick={() => setViewMode('individual')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                viewMode === 'individual' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              個人別出勤簿
            </button>
          </div>

          {/* CSV出力ボタン */}
          <button 
            type="button"
            onClick={handleExportCsv}
            className="flex items-center gap-1.5 bg-white border border-slate-200 text-slate-700 hover:text-blue-700 hover:border-blue-300 px-3.5 py-2 rounded-xl font-bold text-xs hover:bg-blue-50/50 shadow-sm transition-all cursor-pointer"
          >
            <Download className="w-4 h-4 text-blue-600" /> CSV出力
          </button>
        </div>
      </div>

      {/* 🔒 月次勤怠締め確定コントロールパネル */}
      <div className={`p-4 rounded-2xl border transition-all duration-200 print:hidden ${
        closingInfo?.isClosed
          ? 'bg-gradient-to-r from-emerald-50 via-teal-50/40 to-emerald-50 border-emerald-300 shadow-xs'
          : 'bg-gradient-to-r from-slate-50 via-indigo-50/30 to-slate-50 border-slate-200 shadow-2xs'
      }`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-black shrink-0 ${
              closingInfo?.isClosed
                ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/20'
                : 'bg-white text-slate-500 border border-slate-200 shadow-2xs'
            }`}>
              {closingInfo?.isClosed ? <Lock className="w-5 h-5" /> : <Unlock className="w-5 h-5 text-indigo-600" />}
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-black text-slate-800">
                  {currentMonth.getFullYear()}年 {currentMonth.getMonth() + 1}月度 勤怠締めステータス
                </h3>
                {closingInfo?.isClosed ? (
                  <span className="text-[10px] bg-emerald-100 text-emerald-800 font-black px-2.5 py-0.5 rounded-full border border-emerald-300 flex items-center gap-1">
                    <CheckCheck className="w-3 h-3" />
                    締め確定済み（給与連携ロック完了）
                  </span>
                ) : (
                  <span className="text-[10px] bg-slate-100 text-slate-600 font-bold px-2 py-0.5 rounded-full border border-slate-200">
                    集計中（未確定・修正可能）
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 font-medium mt-0.5">
                {closingInfo?.isClosed ? (
                  <span>
                    確定日時: {new Date(closingInfo.closedAt || '').toLocaleString('ja-JP')} （確定者: {closingInfo.closedByName || '全社管理者'}）
                    <span className="text-emerald-700 ml-1.5 font-bold">※ 給与計算データとして確定・打刻修正はロックされています</span>
                  </span>
                ) : (
                  <span>
                    当月の打刻修正・申請確認が完了したら、締め確定ボタンを押して勤怠実績を確定・ロックしてください。
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {closingInfo?.isClosed ? (
              <button
                type="button"
                onClick={handleReopenAttendance}
                disabled={isProcessingClosing}
                className="px-3.5 py-2 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 hover:border-rose-300 font-bold text-xs rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-2xs disabled:opacity-50"
                title="勤怠締めのロックを解除して再編集を可能にします（管理者権限）"
              >
                {isProcessingClosing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Unlock className="w-3.5 h-3.5" />}
                締めロックを解除
              </button>
            ) : (
              <button
                type="button"
                onClick={handleCloseAttendance}
                disabled={isProcessingClosing}
                className="px-4 py-2 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-black text-xs rounded-xl shadow-md shadow-indigo-600/20 transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                title="当月の全勤怠データを締め確定して変更をロックします"
              >
                {isProcessingClosing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Lock className="w-3.5 h-3.5" />}
                {currentMonth.getMonth() + 1}月度 勤怠締め確定
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 🔔 未承認申請クイック確認＆一括承認バナー */}
      {allPendingRequests.length > 0 && (
        <div className="bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-orange-500/10 border-2 border-amber-300 rounded-2xl p-5 shadow-sm space-y-3 print:hidden animate-in fade-in">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-3 w-3 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3 w-3 bg-amber-500"></span>
              </span>
              <h3 className="text-sm font-black text-amber-950 flex items-center gap-1.5">
                🔔 未承認の申請が <span className="text-base text-amber-700 font-black">{allPendingRequests.length}</span> 件あります
              </h3>
              <span className="text-xs text-amber-700/80 font-bold hidden md:inline">
                （打刻修正・有給休暇など）
              </span>
            </div>

            <button
              type="button"
              onClick={handleBulkApprove}
              disabled={isBulkApproving}
              className="flex items-center gap-1.5 bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 text-white px-4 py-2 rounded-xl font-black text-xs shadow-md shadow-amber-600/20 transition cursor-pointer disabled:opacity-50"
            >
              {isBulkApproving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
              全 {allPendingRequests.length} 件を一括承認する
            </button>
          </div>

          {/* 申請カード一覧 */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
            {allPendingRequests.map(req => {
              const displayText = req.reason || '（理由なし）';

              return (
                <div key={req.id} className="bg-white/95 border border-amber-200/80 rounded-xl p-3 shadow-2xs flex flex-col justify-between gap-2">
                  <div>
                    <div className="flex items-center justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedUserId(req.user_id);
                          setViewMode('individual');
                        }}
                        className="font-black text-xs text-slate-900 hover:text-blue-600 underline cursor-pointer"
                        title="このスタッフの出勤簿を開く"
                      >
                        {req.user?.name || '従業員'}
                      </button>
                      <span className="text-[10px] font-black px-1.5 py-0.5 rounded border bg-amber-100 text-amber-900 border-amber-300">
                        {req.type}
                      </span>
                    </div>
                    <div className="text-[11px] font-bold text-slate-500 mt-0.5">
                      対象期間: {req.start_date} {req.end_date && req.end_date !== req.start_date ? `〜 ${req.end_date}` : ''}
                    </div>
                    <div className="text-xs mt-1 text-slate-700 line-clamp-2">
                      {displayText}
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-1.5 pt-1.5 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => handleApproveRequest(req)}
                      className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black rounded-lg shadow-2xs transition cursor-pointer"
                    >
                      ✓ 承認
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRejectRequest(req)}
                      className="px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold rounded-lg transition cursor-pointer"
                    >
                      ✗ 却下
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="bg-white rounded-2xl p-16 flex flex-col items-center justify-center gap-3 border border-slate-200 shadow-sm">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
          <span className="text-xs font-bold text-slate-400">勤怠データを集計中...</span>
        </div>
      ) : (
        <>
          {/* ========================================================================= */}
          {/* VIEW 1: 全社月次サマリー一覧                                               */}
          {/* ========================================================================= */}
          {viewMode === 'summary' && (
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
              <div className="p-4 bg-slate-50 border-b border-slate-200 flex justify-between items-center">
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                  <Users className="w-4 h-4 text-blue-600" />
                  従業員別 月間勤怠集計（{currentMonth.getFullYear()}年{currentMonth.getMonth() + 1}月）
                </h3>
                <span className="text-xs text-slate-500 font-medium">
                  全 {users.length} 名の勤務状況
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[1140px]">
                  <thead>
                    <tr className="bg-slate-100/70 border-b border-slate-200 text-xs font-black text-slate-600 uppercase tracking-wider">
                      <th className="p-4 min-w-[180px] whitespace-nowrap">従業員名</th>
                      <th className="p-4 min-w-[120px] whitespace-nowrap">部署</th>
                      <th className="p-4 min-w-[110px] whitespace-nowrap">雇用形態</th>
                      <th className="p-4 text-right min-w-[100px] whitespace-nowrap">出勤日数</th>
                      <th className="p-4 text-right min-w-[120px] whitespace-nowrap">総実働時間</th>
                      <th className="p-4 text-right min-w-[140px] whitespace-nowrap">総残業時間</th>
                      <th className="p-4 text-right min-w-[110px] whitespace-nowrap">有給取得</th>
                      <th className="p-4 text-center min-w-[120px] whitespace-nowrap">打刻エラー</th>
                      <th className="p-4 text-center min-w-[110px] whitespace-nowrap">各種申請</th>
                      <th className="p-4 text-center min-w-[120px] whitespace-nowrap">アクション</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {users.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="p-12 text-center text-slate-400 font-bold">
                          登録されている従業員がいません
                        </td>
                      </tr>
                    ) : users.map(user => {
                      const summary = calculateUserMonthlySummary(user);
                      const overtimeNum = parseFloat(summary.overtimeHours);
                      const holidayNum = parseFloat(summary.holidayHours);
                      const overtimePlusHolidayNum = parseFloat(summary.overtimePlusHolidayHours);

                      return (
                        <tr key={user.id} className="hover:bg-blue-50/30 transition-colors">
                          <td className="p-4 whitespace-nowrap">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 font-black text-xs flex items-center justify-center shrink-0">
                                {user.name.substring(0, 1)}
                              </div>
                              <span className="font-bold text-slate-900 text-sm">{user.name}</span>
                            </div>
                          </td>
                          <td className="p-4 text-xs font-medium text-slate-600 whitespace-nowrap">{user.department || '-'}</td>
                          <td className="p-4 text-xs whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                              user.employment_type === 'part-time' 
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200' 
                                : 'bg-blue-50 text-blue-700 border-blue-200'
                            }`}>
                              {user.employment_type === 'part-time' ? 'パート' : '正社員'}
                            </span>
                          </td>
                          <td className="p-4 text-right whitespace-nowrap">
                            <span className="font-bold text-slate-800 text-sm">{summary.totalDays}</span>
                            <span className="text-xs font-bold text-slate-500 ml-1">日</span>
                          </td>
                          <td className="p-4 text-right whitespace-nowrap">
                            <span className="font-black text-slate-800 text-sm">{summary.totalHours}</span>
                            <span className="text-xs font-bold text-slate-500 ml-1">時間</span>
                          </td>
                          <td className="p-4 text-right font-black text-sm whitespace-nowrap">
                            {(overtimeNum > 0 || holidayNum > 0) ? (
                              <div className="flex flex-col items-end">
                                <span className={
                                  overtimePlusHolidayNum >= 100 ? 'text-red-700 font-black bg-red-100 px-1.5 py-0.5 rounded' :
                                  overtimePlusHolidayNum >= 80 ? 'text-rose-600 font-black animate-pulse' :
                                  overtimeNum >= 60 ? 'text-orange-600 font-black' :
                                  overtimeNum >= 45 ? 'text-amber-600 font-black' :
                                  'text-slate-800 font-black'
                                }>
                                  {summary.overtimeHours} 時間
                                </span>
                                {holidayNum > 0 && (
                                  <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1 py-0.5 rounded mt-0.5">
                                    休日労働: {summary.holidayHours}h (計: {summary.overtimePlusHolidayHours}h)
                                  </span>
                                )}
                                {overtimePlusHolidayNum >= 100 && (
                                  <span className="text-[10px] font-bold text-red-700 bg-red-50 border border-red-200 px-1 py-0.5 rounded mt-0.5">
                                    🛑 法令違反(休日含100h超)
                                  </span>
                                )}
                                {overtimePlusHolidayNum >= 80 && overtimePlusHolidayNum < 100 && (
                                  <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-1 py-0.5 rounded mt-0.5">
                                    🚨 過労死ライン(休日含80h超)
                                  </span>
                                )}
                                {overtimeNum >= 60 && overtimePlusHolidayNum < 80 && (
                                  <span className="text-[10px] font-bold text-orange-700 bg-orange-50 border border-orange-200 px-1 py-0.5 rounded mt-0.5">
                                    ⚡ 割増50%適用(60h超)
                                  </span>
                                )}
                                {overtimeNum >= 45 && overtimeNum < 60 && overtimePlusHolidayNum < 80 && (
                                  <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1 py-0.5 rounded mt-0.5">
                                    ⚠️ 36協定限度(45h)超
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400 font-normal">0.0 時間</span>
                            )}
                          </td>
                          <td className="p-4 text-right whitespace-nowrap">
                            <span className="font-bold text-slate-700 text-sm">{summary.paidLeaveDays}</span>
                            <span className="text-xs font-bold text-slate-500 ml-1">日</span>
                          </td>
                          <td className="p-4 text-center whitespace-nowrap">
                            <div className="flex flex-col items-center gap-1">
                              {summary.missedPunchCount > 0 && (
                                <span className="inline-flex items-center gap-1 bg-rose-50 text-rose-700 border border-rose-200 px-2 py-0.5 rounded text-xs font-black animate-pulse">
                                  <AlertCircle className="w-3.5 h-3.5" />
                                  未打刻 {summary.missedPunchCount}件
                                </span>
                              )}
                              {summary.lateCount > 0 && (
                                <span className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded text-[11px] font-bold">
                                  遅刻 {summary.lateCount}回
                                </span>
                              )}
                              {summary.missedPunchCount === 0 && summary.lateCount === 0 && (
                                <span className="text-slate-300 text-xs">-</span>
                              )}
                            </div>
                          </td>
                          <td className="p-4 text-center whitespace-nowrap">
                            {summary.pendingRequestsCount > 0 ? (
                              <span className="inline-flex items-center gap-1 bg-amber-100 text-amber-900 border border-amber-300 px-2.5 py-0.5 rounded-full text-xs font-black shadow-2xs animate-pulse">
                                🟡 申請中 {summary.pendingRequestsCount}件
                              </span>
                            ) : (
                              <span className="text-slate-300 text-xs">-</span>
                            )}
                          </td>
                          <td className="p-4 text-center whitespace-nowrap">
                            <button 
                              onClick={() => {
                                setSelectedUserId(user.id);
                                setViewMode('individual');
                              }}
                              className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-bold text-xs rounded-xl transition cursor-pointer shadow-2xs whitespace-nowrap"
                            >
                              出勤簿を見る ➔
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ========================================================================= */}
          {/* VIEW 2: 個人別タイムカード・出勤簿                                         */}
          {/* ========================================================================= */}
          {viewMode === 'individual' && (
            <div className="space-y-6">
              
              {/* スタッフ切り替えバー & 個人サマリーカード */}
              <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <button 
                    onClick={() => setViewMode('summary')}
                    className="p-2 hover:bg-slate-100 text-slate-600 rounded-xl transition border border-slate-200 cursor-pointer"
                    title="全社一覧に戻る"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-400">表示中の従業員</label>
                    <select 
                      value={selectedUserId || ''} 
                      onChange={(e) => setSelectedUserId(e.target.value)}
                      className="mt-0.5 text-base font-black text-slate-800 bg-slate-50 border border-slate-300 rounded-xl px-3 py-1.5 focus:ring-2 focus:ring-blue-500 cursor-pointer"
                    >
                      {users.map(u => (
                        <option key={u.id} value={u.id}>{u.name} ({u.department || '部署なし'})</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* 個人月次集計カード */}
                {selectedUserSummary && (
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="bg-blue-50/70 border border-blue-100 px-3.5 py-2 rounded-xl text-center">
                      <div className="text-[11px] font-bold text-blue-600">出勤日数</div>
                      <div className="text-lg font-black text-blue-900">{selectedUserSummary.totalDays}<span className="text-xs font-normal ml-0.5">日</span></div>
                    </div>
                    <div className="bg-indigo-50/70 border border-indigo-100 px-3.5 py-2 rounded-xl text-center">
                      <div className="text-[11px] font-bold text-indigo-600">総実働時間</div>
                      <div className="text-lg font-black text-indigo-900">{selectedUserSummary.totalHours}<span className="text-xs font-normal ml-0.5">h</span></div>
                    </div>
                    <div className={`px-3.5 py-2 rounded-xl text-center border ${
                      parseFloat(selectedUserSummary.overtimePlusHolidayHours) >= 80 ? 'bg-red-50 border-red-300' :
                      parseFloat(selectedUserSummary.overtimeHours) >= 60 ? 'bg-orange-50 border-orange-300' :
                      parseFloat(selectedUserSummary.overtimeHours) >= 45 ? 'bg-amber-50 border-amber-300' :
                      'bg-rose-50/70 border-rose-100'
                    }`}>
                      <div className="text-[11px] font-bold text-rose-600">総残業・休日労働</div>
                      <div className="text-lg font-black text-rose-900">
                        {selectedUserSummary.overtimeHours}<span className="text-xs font-normal ml-0.5">h</span>
                        {parseFloat(selectedUserSummary.holidayHours) > 0 && (
                          <span className="text-xs font-bold text-indigo-700 ml-1.5">(休{selectedUserSummary.holidayHours}h)</span>
                        )}
                      </div>
                      {parseFloat(selectedUserSummary.overtimePlusHolidayHours) >= 100 && (
                        <div className="text-[9px] font-black text-red-700 bg-red-100 px-1 rounded mt-0.5 animate-pulse">🛑 労基法違反(休日含100h超)</div>
                      )}
                      {parseFloat(selectedUserSummary.overtimePlusHolidayHours) >= 80 && parseFloat(selectedUserSummary.overtimePlusHolidayHours) < 100 && (
                        <div className="text-[9px] font-black text-rose-700 bg-rose-100 px-1 rounded mt-0.5 animate-pulse">🚨 過労死ライン(休日含80h超)</div>
                      )}
                      {parseFloat(selectedUserSummary.overtimeHours) >= 60 && parseFloat(selectedUserSummary.overtimePlusHolidayHours) < 80 && (
                        <div className="text-[9px] font-black text-orange-700 bg-orange-100 px-1 rounded mt-0.5">⚡ 割増50%適用</div>
                      )}
                      {parseFloat(selectedUserSummary.overtimeHours) >= 45 && parseFloat(selectedUserSummary.overtimeHours) < 60 && parseFloat(selectedUserSummary.overtimePlusHolidayHours) < 80 && (
                        <div className="text-[9px] font-black text-amber-700 bg-amber-100 px-1 rounded mt-0.5">⚠️ 36協定限度超</div>
                      )}
                    </div>
                    <div className="bg-amber-50/70 border border-amber-100 px-3.5 py-2 rounded-xl text-center">
                      <div className="text-[11px] font-bold text-amber-600">有給取得</div>
                      <div className="text-lg font-black text-amber-900">{selectedUserSummary.paidLeaveDays}<span className="text-xs font-normal ml-0.5">日</span></div>
                    </div>
                    {selectedUserSummary.pendingRequestsCount > 0 && (
                      <div className="bg-amber-50 border border-amber-300 px-3.5 py-2 rounded-xl text-center animate-pulse">
                        <div className="text-[11px] font-bold text-amber-700">申請中</div>
                        <div className="text-lg font-black text-amber-900">{selectedUserSummary.pendingRequestsCount}<span className="text-xs font-normal ml-0.5">件</span></div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 選択中従業員の月間シフト希望提出状況（確認・案内） */}
              {(() => {
                const shiftReq = selectedUserRows[0]?.monthlyShiftReq;
                if (!shiftReq) return null;
                const matchSummary = shiftReq.reason?.match(/【([^】]+シフト希望提出[^】]*)】/);
                const summaryTitle = matchSummary ? matchSummary[1] : '月度 シフト希望提出';

                return (
                  <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-4 shadow-md border border-indigo-700/60 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 animate-in slide-in-from-top-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="bg-indigo-500/20 text-indigo-200 border border-indigo-400/40 text-[11px] font-bold px-2.5 py-0.5 rounded-full">
                          🗓️ シフト希望 提出済
                        </span>
                        <span className="text-xs text-indigo-300">
                          {selectedUser?.name} さんからの提出（{shiftReq.start_date} 〜 {shiftReq.end_date}）
                        </span>
                      </div>
                      <h4 className="text-sm font-black text-white">
                        {summaryTitle}
                      </h4>
                      <p className="text-xs text-indigo-200/90 font-medium">
                        ※ シフトの確定・調整は【シフト管理】画面のカレンダーにて全スタッフの配置バランスを見ながら行います。
                      </p>
                      <details className="text-xs text-indigo-200 mt-1 cursor-pointer">
                        <summary className="font-bold text-amber-300 hover:text-amber-200 select-none">
                          ▼ 提出されたシフト希望の内訳を展開
                        </summary>
                        <div className="mt-2 text-[11px] font-mono whitespace-pre-wrap max-h-40 overflow-y-auto bg-slate-950/80 p-3 rounded-xl border border-indigo-800 text-indigo-100">
                          {shiftReq.reason?.split('【シフトデータ')[0] || shiftReq.reason}
                        </div>
                      </details>
                    </div>

                    <div className="flex items-center gap-2 self-end md:self-auto shrink-0">
                      <a
                        href="/shift/admin"
                        className="bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white font-bold px-4 py-2.5 rounded-xl shadow-md transition flex items-center gap-1.5 text-xs cursor-pointer"
                      >
                        <Calendar className="w-4 h-4" />
                        シフト管理で確認・確定 ➔
                      </a>
                    </div>
                  </div>
                );
              })()}

              {/* 1日〜末日 タイムカードテーブル */}
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap justify-between items-center gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                      <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                      <span>{selectedUser?.name} さんの月間出勤簿明細（{currentMonth.getFullYear()}年{currentMonth.getMonth() + 1}月）</span>
                    </h3>
                    <span className="text-xs text-slate-400 font-medium">
                      {isBulkEditMode
                        ? '✏️ 一括編集モード中：表を直接書き換えて「一括保存」を押してください（青枠が変更済みの行です）'
                        : '※申請中の項目はその場で「承認」「却下」できます'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!isBulkEditMode ? (
                      <button
                        type="button"
                        onClick={handleStartBulkEdit}
                        disabled={closingInfo?.isClosed}
                        className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                        title={closingInfo?.isClosed ? '月次締めロック中は一括編集できません' : '当月の出勤簿を一覧表のまま一括編集します'}
                      >
                        <Edit3 className="w-3.5 h-3.5 shrink-0" />
                        <span>勤怠を一括編集</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setIsBulkEditMode(false);
                            setBulkDrafts({});
                            setBulkSelectedDates([]);
                          }}
                          disabled={isSavingBulk}
                          className="px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-600 border border-slate-300 font-bold text-xs rounded-xl transition cursor-pointer whitespace-nowrap shrink-0"
                        >
                          キャンセル
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveBulkEdit}
                          disabled={isSavingBulk}
                          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white font-black text-xs rounded-xl shadow-md transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {isSavingBulk ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          ) : (
                            <CheckCheck className="w-4 h-4 shrink-0" />
                          )}
                          <span>
                            {isSavingBulk
                              ? '一括保存中...'
                              : `変更した ${Object.values(bulkDrafts).filter(d => d.dirty).length}日分を一括保存`}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* ⚡ 一括入力アシストツールバー（一括編集モード時のみ表示） */}
                {isBulkEditMode && (
                  <div className="p-3.5 bg-blue-50/70 border-b border-blue-200 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-black text-blue-900 whitespace-nowrap">⚡ 一括選択:</span>
                        <button
                          type="button"
                          onClick={() => {
                            const targets = selectedUserRows
                              .filter((r: any) => r.dayOfWeek !== 0 && r.dayOfWeek !== 6 && !bulkDrafts[r.dateStr]?.checkIn && !r.approvedLeave)
                              .map((r: any) => r.dateStr);
                            setBulkSelectedDates(targets);
                          }}
                          className="px-2.5 py-1 bg-white hover:bg-blue-100 text-blue-800 border border-blue-300 rounded-lg font-bold transition cursor-pointer whitespace-nowrap"
                        >
                          平日の未打刻日を選択
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const targets = selectedUserRows
                              .filter((r: any) => !bulkDrafts[r.dateStr]?.checkIn)
                              .map((r: any) => r.dateStr);
                            setBulkSelectedDates(targets);
                          }}
                          className="px-2.5 py-1 bg-white hover:bg-blue-100 text-blue-800 border border-blue-300 rounded-lg font-bold transition cursor-pointer whitespace-nowrap"
                        >
                          未打刻日をすべて選択
                        </button>
                        <button
                          type="button"
                          onClick={() => setBulkSelectedDates([])}
                          className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-600 border border-slate-300 rounded-lg font-bold transition cursor-pointer whitespace-nowrap"
                        >
                          選択解除
                        </button>
                        <span className="text-blue-700 font-bold ml-1 whitespace-nowrap">
                          （選択中: {bulkSelectedDates.length}日）
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={handleApplyShiftsToEmptyDays}
                        className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg shadow-2xs transition cursor-pointer whitespace-nowrap shrink-0"
                      >
                        🗓️ 確定シフト時刻を未打刻日に一括反映
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 bg-white p-2.5 rounded-xl border border-blue-200">
                      <span className="font-bold text-slate-700 whitespace-nowrap">選択日に一括セット:</span>
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] text-slate-500 font-bold">出勤</span>
                        <input
                          type="time"
                          value={bulkFillCheckIn}
                          onChange={e => setBulkFillCheckIn(e.target.value)}
                          className="bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 font-mono font-bold text-slate-800"
                        />
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] text-slate-500 font-bold">退勤</span>
                        <input
                          type="time"
                          value={bulkFillCheckOut}
                          onChange={e => setBulkFillCheckOut(e.target.value)}
                          className="bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 font-mono font-bold text-slate-800"
                        />
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] text-slate-500 font-bold">休憩(分)</span>
                        <input
                          type="number"
                          min="0"
                          max="240"
                          value={bulkFillBreak}
                          onChange={e => setBulkFillBreak(e.target.value)}
                          className="w-16 bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 font-bold text-center text-slate-800"
                        />
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] text-slate-500 font-bold">区分</span>
                        <select
                          value={bulkFillStatus}
                          onChange={e => setBulkFillStatus(e.target.value)}
                          className="bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 font-bold text-slate-800"
                        >
                          <option value="退勤済">退勤済（通常出勤）</option>
                          <option value="出勤中">出勤中</option>
                          <option value="欠勤">欠勤</option>
                          <option value="有給休暇">有給休暇</option>
                          <option value="公休">公休</option>
                        </select>
                      </div>
                      <button
                        type="button"
                        onClick={handleApplyBulkFillToSelected}
                        className="ml-auto px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-black rounded-lg shadow-2xs transition cursor-pointer whitespace-nowrap shrink-0"
                      >
                        チェックした {bulkSelectedDates.length}日に一括反映
                      </button>
                    </div>
                  </div>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[1050px]">
                    <thead>
                      <tr className="bg-slate-100/70 border-b border-slate-200 text-xs font-black text-slate-600 uppercase tracking-wider">
                        {isBulkEditMode && (
                          <th className="p-3 text-center w-10">
                            <input
                              type="checkbox"
                              checked={selectedUserRows.length > 0 && bulkSelectedDates.length === selectedUserRows.length}
                              onChange={e => {
                                if (e.target.checked) {
                                  setBulkSelectedDates(selectedUserRows.map((r: any) => r.dateStr));
                                } else {
                                  setBulkSelectedDates([]);
                                }
                              }}
                              className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
                              title="全日程を選択/解除"
                            />
                          </th>
                        )}
                        <th className="p-3.5 min-w-[120px] whitespace-nowrap">日付</th>
                        <th className="p-3.5 min-w-[140px] whitespace-nowrap">出勤打刻</th>
                        <th className="p-3.5 min-w-[140px] whitespace-nowrap">退勤打刻</th>
                        <th className="p-3.5 text-center min-w-[90px] whitespace-nowrap">休憩</th>
                        <th className="p-3.5 text-right min-w-[100px] whitespace-nowrap">{isBulkEditMode ? '区分' : '実働時間'}</th>
                        {!isBulkEditMode && <th className="p-3.5 text-right min-w-[100px] whitespace-nowrap">残業時間</th>}
                        <th className="p-3.5 min-w-[220px]">{isBulkEditMode ? '備考（インライン編集）' : '事由・申請・備考'}</th>
                        {!isBulkEditMode && <th className="p-3.5 text-center min-w-[140px] whitespace-nowrap">操作</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {selectedUserRows.map(row => {
                        let dateColorClass = "text-slate-900";
                        let rowBgClass = "hover:bg-blue-50/20";
                        const hasPending = (row.pendingRequests && row.pendingRequests.length > 0) || !!row.dayShiftData;
                        const draft = bulkDrafts[row.dateStr];

                        if (isBulkEditMode && draft?.dirty) {
                          rowBgClass = "bg-blue-50/70 border-l-4 border-l-blue-500";
                        } else if (hasPending) {
                          rowBgClass = "bg-amber-50/60 hover:bg-amber-100/60 border-l-4 border-l-amber-500";
                        } else if (row.dayOfWeek === 0) {
                          dateColorClass = "text-red-500 font-bold";
                          rowBgClass = "bg-red-50/20 hover:bg-red-50/40";
                        } else if (row.dayOfWeek === 6) {
                          dateColorClass = "text-blue-500 font-bold";
                          rowBgClass = "bg-blue-50/20 hover:bg-blue-50/40";
                        }

                        if (isBulkEditMode) {
                          const isChecked = bulkSelectedDates.includes(row.dateStr);
                          return (
                            <tr key={row.dateStr} className={`transition-colors ${rowBgClass}`}>
                              <td className="p-2.5 text-center">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={e => {
                                    if (e.target.checked) {
                                      setBulkSelectedDates(prev => [...prev, row.dateStr]);
                                    } else {
                                      setBulkSelectedDates(prev => prev.filter(d => d !== row.dateStr));
                                    }
                                  }}
                                  className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
                                />
                              </td>
                              <td className={`p-2.5 whitespace-nowrap text-xs ${dateColorClass}`}>
                                <div className="flex items-center gap-1.5">
                                  <span>{String((row as any).monthNum || (currentMonth.getMonth() + 1)).padStart(2, '0')}/{row.day.toString().padStart(2, '0')} ({row.dayOfWeekStr})</span>
                                  {draft?.dirty && (
                                    <span className="text-[9px] font-black bg-blue-600 text-white px-1.5 py-0.2 rounded-full">変更</span>
                                  )}
                                </div>
                              </td>
                              <td className="p-2">
                                <input
                                  type="time"
                                  value={draft?.checkIn || ''}
                                  onChange={e => updateBulkDraftRow(row.dateStr, { checkIn: e.target.value })}
                                  className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 font-mono font-bold text-xs text-slate-800 focus:ring-2 focus:ring-blue-400"
                                />
                              </td>
                              <td className="p-2">
                                <input
                                  type="time"
                                  value={draft?.checkOut || ''}
                                  onChange={e => updateBulkDraftRow(row.dateStr, { checkOut: e.target.value })}
                                  className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 font-mono font-bold text-xs text-slate-800 focus:ring-2 focus:ring-blue-400"
                                />
                              </td>
                              <td className="p-2 text-center">
                                <input
                                  type="number"
                                  min="0"
                                  max="240"
                                  value={draft?.breakMinutes ?? '60'}
                                  onChange={e => updateBulkDraftRow(row.dateStr, { breakMinutes: e.target.value })}
                                  className="w-16 bg-white border border-slate-300 rounded-lg px-2 py-1.5 font-bold text-xs text-center text-slate-800 focus:ring-2 focus:ring-blue-400"
                                />
                              </td>
                              <td className="p-2">
                                <select
                                  value={draft?.status || '退勤済'}
                                  onChange={e => updateBulkDraftRow(row.dateStr, { status: e.target.value })}
                                  className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 font-bold text-xs text-slate-800 focus:ring-2 focus:ring-blue-400"
                                >
                                  <option value="退勤済">退勤済</option>
                                  <option value="出勤中">出勤中</option>
                                  <option value="欠勤">欠勤</option>
                                  <option value="有給休暇">有給休暇</option>
                                  <option value="公休">公休</option>
                                </select>
                              </td>
                              <td className="p-2">
                                <input
                                  type="text"
                                  value={draft?.note || ''}
                                  placeholder="備考を入力..."
                                  onChange={e => updateBulkDraftRow(row.dateStr, { note: e.target.value })}
                                  className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 focus:ring-2 focus:ring-blue-400"
                                />
                              </td>
                            </tr>
                          );
                        }

                        return (
                          <tr key={row.dateStr} className={`transition-colors ${rowBgClass}`}>
                            <td className={`p-3.5 whitespace-nowrap text-xs ${dateColorClass}`}>
                              {String((row as any).monthNum || (currentMonth.getMonth() + 1)).padStart(2, '0')}/{row.day.toString().padStart(2, '0')} ({row.dayOfWeekStr})
                            </td>
                            <td className="p-3.5 font-bold text-slate-800 text-xs">
                              {row.checkIn !== '-' ? (
                                <div className="flex flex-col items-start gap-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="bg-slate-100 px-2 py-1 rounded border border-slate-200 font-mono">{row.checkIn}</span>
                                    {row.roundedCheckIn && row.roundedCheckIn !== row.checkIn && (
                                      <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded" title="丸め・始業補正後の計算時刻">
                                        ➔ {row.roundedCheckIn}
                                      </span>
                                    )}
                                    {row.isLate && (
                                      <span className="text-[10px] font-black text-rose-700 bg-rose-50 border border-rose-200 px-1 py-0.5 rounded animate-pulse">
                                        遅刻
                                      </span>
                                    )}
                                  </div>
                                  {row.record?.check_in_lat && row.record?.check_in_lng ? (
                                    <a
                                      href={`https://www.google.com/maps?q=${row.record.check_in_lat},${row.record.check_in_lng}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-0.5 text-[10px] text-blue-600 hover:text-blue-800 font-bold bg-blue-50 hover:bg-blue-100 px-1.5 py-0.5 rounded border border-blue-200 transition"
                                      title={`出勤GPS: 精度±${row.record.check_in_accuracy || 0}m (Googleマップで表示)`}
                                    >
                                      <MapPin className="w-2.5 h-2.5 text-blue-600 shrink-0" />
                                      <span>GPS</span>
                                      <ExternalLink className="w-2 h-2 text-blue-400" />
                                    </a>
                                  ) : row.record?.check_in_device === 'pc' ? (
                                    <span className="text-[10px] text-slate-400 font-normal">💻 PC</span>
                                  ) : null}
                                </div>
                              ) : (
                                <span className="text-slate-300">-</span>
                              )}
                            </td>
                            <td className="p-3.5 font-bold text-slate-800 text-xs">
                              {row.checkOut !== '-' ? (
                                <div className="flex flex-col items-start gap-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="bg-slate-100 px-2 py-1 rounded border border-slate-200 font-mono">{row.checkOut}</span>
                                    {row.roundedCheckOut && row.roundedCheckOut !== row.checkOut && (
                                      <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded" title="丸め・定時バッファ後の計算時刻">
                                        ➔ {row.roundedCheckOut}
                                      </span>
                                    )}
                                    {row.isEarlyLeave && (
                                      <span className="text-[10px] font-black text-amber-700 bg-amber-50 border border-amber-200 px-1 py-0.5 rounded">
                                        早退
                                      </span>
                                    )}
                                  </div>
                                  {row.record?.check_out_lat && row.record?.check_out_lng ? (
                                    <a
                                      href={`https://www.google.com/maps?q=${row.record.check_out_lat},${row.record.check_out_lng}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-0.5 text-[10px] text-orange-600 hover:text-orange-800 font-bold bg-orange-50 hover:bg-orange-100 px-1.5 py-0.5 rounded border border-orange-200 transition"
                                      title={`退勤GPS: 精度±${row.record.check_out_accuracy || 0}m (Googleマップで表示)`}
                                    >
                                      <MapPin className="w-2.5 h-2.5 text-orange-600 shrink-0" />
                                      <span>GPS</span>
                                      <ExternalLink className="w-2 h-2 text-orange-400" />
                                    </a>
                                  ) : row.record?.check_out_device === 'pc' ? (
                                    <span className="text-[10px] text-slate-400 font-normal">💻 PC</span>
                                  ) : null}
                                </div>
                              ) : (
                                <span className="text-slate-300">-</span>
                              )}
                            </td>
                            <td className="p-3.5 text-center font-medium text-xs">
                              {row.breakStr !== '-' ? (
                                <span className="bg-blue-50 text-blue-700 px-2 py-0.5 rounded border border-blue-200 font-bold">{row.breakStr}</span>
                              ) : (
                                <span className="text-slate-300">-</span>
                              )}
                            </td>
                            <td className="p-3.5 text-right font-medium text-slate-700 text-xs">{row.actualStr}</td>
                            <td className={`p-3.5 text-right font-bold text-xs ${row.overtimeMins > 0 ? 'text-red-600' : 'text-slate-400'}`}>
                              {row.overtimeStr}
                            </td>
                            <td className="p-3.5 text-xs text-slate-600">
                              <div className="space-y-1.5">
                                {/* 承認済み休暇バッジ */}
                                {row.approvedLeave && (
                                  <div className="flex items-center gap-1.5">
                                    <span className="inline-block bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded text-[11px] font-bold">
                                      ✓ 承認済: {row.approvedLeave.type}
                                    </span>
                                    <span className="text-slate-500">{row.approvedLeave.reason}</span>
                                  </div>
                                )}

                                {/* 当日のシフト希望（参考表示） */}
                                {row.dayShiftData && (
                                  <div className="inline-flex items-center gap-1.5 bg-indigo-50/80 border border-indigo-200 px-2 py-0.5 rounded-lg text-indigo-900 shadow-2xs font-bold text-xs">
                                    <span className="bg-indigo-100 text-indigo-700 border border-indigo-200 text-[10px] font-bold px-1.5 py-0.5 rounded">
                                      シフト希望
                                    </span>
                                    <span className="text-[11px]">
                                      {row.dayShiftData.isHoliday ? (
                                        '公休希望（休み）'
                                      ) : (
                                        `希望: ${row.dayShiftData.startTime || '09:00'}〜${row.dayShiftData.endTime || '18:00'}`
                                      )}
                                    </span>
                                  </div>
                                )}

                                {/* 申請中の通常申請（打刻修正・有給など） */}
                                {row.pendingRequests?.map((pReq: any) => (
                                  <div key={pReq.id} className="flex flex-wrap items-center gap-2 bg-white/90 border border-amber-300 p-1.5 rounded-lg shadow-2xs">
                                    <span className="bg-amber-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded">
                                      申請中
                                    </span>
                                    <span className="font-bold text-slate-800 text-xs">
                                      【{pReq.type}】
                                    </span>
                                    <span className="text-slate-600 text-xs">
                                      {pReq.reason}
                                    </span>
                                    <div className="ml-auto flex items-center gap-1">
                                      <button 
                                        type="button"
                                        onClick={() => handleApproveRequest(pReq)}
                                        className="bg-emerald-600 hover:bg-emerald-700 text-white px-2 py-0.5 rounded text-[11px] font-bold shadow-2xs transition cursor-pointer"
                                      >
                                        ✓ 承認
                                      </button>
                                      <button 
                                        type="button"
                                        onClick={() => handleRejectRequest(pReq)}
                                        className="bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 px-2 py-0.5 rounded text-[11px] font-bold transition cursor-pointer"
                                      >
                                        ✗ 却下
                                      </button>
                                    </div>
                                  </div>
                                ))}

                                {/* 通常備考 */}
                                {row.note && !row.approvedLeave && !hasPending && (
                                  <span className="text-slate-500">{row.note}</span>
                                )}
                                {!row.note && !row.approvedLeave && !hasPending && (
                                  <span className="text-slate-300">-</span>
                                )}
                              </div>
                            </td>
                            <td className="p-3.5 text-center">
                              <button 
                                onClick={() => handleOpenEditModal(row)}
                                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-lg transition flex items-center justify-center gap-1 mx-auto cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3 text-slate-500" /> 編集
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

            </div>
          )}
        </>
      )}

      {/* 管理者用 打刻編集モーダル */}
      {editModal.isOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden border border-slate-200">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <h3 className="font-black text-base">{editModal.userName} の打刻修正</h3>
                <p className="text-xs text-slate-400 font-bold mt-0.5">対象日: {editModal.date}</p>
              </div>
              <button 
                onClick={() => setEditModal(prev => ({ ...prev, isOpen: false }))} 
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {closingInfo?.isClosed && (
              <div className="mx-6 mt-4 p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs text-rose-700 font-bold">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>当月（{currentMonth.getFullYear()}年{currentMonth.getMonth() + 1}月度）は勤怠締め確定済みのため打刻修正はロックされています。「締めロックを解除」してから修正してください。</span>
              </div>
            )}

            <form onSubmit={handleSaveRecord} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-black text-slate-700 mb-1">出勤時刻</label>
                  <input 
                    type="time" 
                    disabled={closingInfo?.isClosed}
                    value={editModal.checkIn} 
                    onChange={e => setEditModal({ ...editModal, checkIn: e.target.value })} 
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold text-sm disabled:bg-slate-100 disabled:text-slate-400" 
                  />
                </div>
                <div>
                  <label className="block text-xs font-black text-slate-700 mb-1">退勤時刻</label>
                  <input 
                    type="time" 
                    disabled={closingInfo?.isClosed}
                    value={editModal.checkOut} 
                    onChange={e => setEditModal({ ...editModal, checkOut: e.target.value })} 
                    className="w-full p-2.5 border border-slate-200 rounded-xl font-bold text-sm disabled:bg-slate-100 disabled:text-slate-400" 
                  />
                </div>
              </div>

              {/* 📍 GPS位置情報（記録がある場合） */}
              {(editModal.checkInGps || editModal.checkOutGps) && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2 text-xs">
                  <div className="font-black text-slate-800 flex items-center gap-1.5 text-xs">
                    <MapPin className="w-3.5 h-3.5 text-blue-600" />
                    <span>打刻時 GPS位置情報（不正打刻防止ログ）</span>
                  </div>
                  {editModal.checkInGps && (
                    <div className="flex items-center justify-between text-[11px] bg-white p-2 rounded-lg border border-slate-200">
                      <span className="font-medium text-slate-700">
                        出勤: 緯度 {editModal.checkInGps.lat}, 経度 {editModal.checkInGps.lng} (精度 ±{editModal.checkInGps.accuracy}m)
                      </span>
                      <a
                        href={`https://www.google.com/maps?q=${editModal.checkInGps.lat},${editModal.checkInGps.lng}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-blue-600 hover:text-blue-800 font-bold flex items-center gap-0.5 shrink-0 ml-2"
                      >
                        地図で確認 <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    </div>
                  )}
                  {editModal.checkOutGps && (
                    <div className="flex items-center justify-between text-[11px] bg-white p-2 rounded-lg border border-slate-200">
                      <span className="font-medium text-slate-700">
                        退勤: 緯度 {editModal.checkOutGps.lat}, 経度 {editModal.checkOutGps.lng} (精度 ±{editModal.checkOutGps.accuracy}m)
                      </span>
                      <a
                        href={`https://www.google.com/maps?q=${editModal.checkOutGps.lat},${editModal.checkOutGps.lng}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-orange-600 hover:text-orange-800 font-bold flex items-center gap-0.5 shrink-0 ml-2"
                      >
                        地図で確認 <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    </div>
                  )}
                </div>
              )}

              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-black text-slate-700">休憩時間（分）</label>
                  <span className="text-[11px] text-blue-600 font-bold">※実働から差し引く休憩</span>
                </div>
                <div className="flex items-center gap-2">
                  <input 
                    type="number"
                    min="0"
                    max="360"
                    step="5"
                    disabled={closingInfo?.isClosed}
                    value={editModal.breakMinutes} 
                    onChange={e => setEditModal({ ...editModal, breakMinutes: e.target.value })} 
                    className="w-24 p-2 border border-slate-300 rounded-lg font-bold text-sm bg-white disabled:bg-slate-100 disabled:text-slate-400" 
                    placeholder="60"
                  />
                  <span className="text-xs font-bold text-slate-600">分</span>
                  <div className="flex items-center gap-1 ml-auto">
                    {['0', '45', '60', '90'].map(mins => (
                      <button
                        key={mins}
                        type="button"
                        disabled={closingInfo?.isClosed}
                        onClick={() => setEditModal(prev => ({ ...prev, breakMinutes: mins }))}
                        className={`px-2 py-1 text-xs font-bold rounded-md border transition cursor-pointer ${
                          editModal.breakMinutes === mins 
                            ? 'bg-blue-600 text-white border-blue-600 shadow-2xs' 
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {mins}分
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-black text-slate-700 mb-1">ステータス</label>
                <select 
                  disabled={closingInfo?.isClosed}
                  value={editModal.status} 
                  onChange={e => setEditModal({ ...editModal, status: e.target.value })} 
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold text-sm bg-white disabled:bg-slate-100 disabled:text-slate-400"
                >
                  <option value="退勤済">退勤済（通常勤務）</option>
                  <option value="休日出勤">休日出勤</option>
                  <option value="勤務中">勤務中</option>
                  <option value="有給">有給休暇</option>
                  <option value="代休">代休</option>
                  <option value="欠勤">欠勤</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-black text-slate-700 mb-1">事由・備考</label>
                <input 
                  type="text" 
                  disabled={closingInfo?.isClosed}
                  value={editModal.note} 
                  onChange={e => setEditModal({ ...editModal, note: e.target.value })} 
                  className="w-full p-2.5 border border-slate-200 rounded-xl font-bold text-xs disabled:bg-slate-100 disabled:text-slate-400" 
                  placeholder="管理者による修正理由など" 
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
                <button 
                  type="button" 
                  onClick={() => setEditModal(prev => ({ ...prev, isOpen: false }))} 
                  className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition cursor-pointer"
                >
                  キャンセル
                </button>
                <button 
                  type="submit" 
                  disabled={closingInfo?.isClosed}
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-black text-xs rounded-xl shadow-md transition cursor-pointer flex items-center gap-1.5"
                >
                  {closingInfo?.isClosed ? <Lock className="w-3.5 h-3.5" /> : null}
                  {closingInfo?.isClosed ? '締め確定のため編集不可' : '保存する'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* トースト通知 */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white px-5 py-3 rounded-2xl shadow-2xl border border-slate-700 flex items-center gap-2 text-sm font-bold animate-in slide-in-from-bottom-5">
          <CheckCircle className="w-4 h-4 text-emerald-400" />
          {toastMessage}
        </div>
      )}

    </div>
  );
};
