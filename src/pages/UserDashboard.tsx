import { useState, useEffect } from 'react';
import { Clock, Calendar, LogOut, FileText, CheckCircle, UserCheck, XCircle, ChevronLeft, ChevronRight, Settings, Bot, ArrowLeft, RotateCcw, MapPin, Smartphone, Laptop, ExternalLink, AlertTriangle, Loader2, Globe } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { RulesAiAssistant } from '../components/RulesAiAssistant';
import { UserPayslipView } from '../components/UserPayslipView';
import AppSwitcher from '../components/AppSwitcher';
import { HelpGuideModal } from '../components/HelpGuideModal';
import { calculateStatutoryLeaveWithMode, calculateUsedPaidLeaveDaysInPeriod } from '../lib/paidLeaveCalculation';
import { purgeTenantLocalStorageCache } from '../lib/tenantCache';
import {
  ATTENDANCE_LANG_OPTIONS,
  type AttendanceLang,
  type AttendanceDictKey,
  getAttendanceText,
  getAttendanceWeekdaysHeader,
  getAttendanceWeekdaysShort,
  isValidAttendanceLang,
  loadAttendanceLang,
  saveAttendanceLang,
  translateAttendanceStatus,
  translateLeaveType,
  translateRequestStatus,
} from '../lib/attendanceI18n';
import {
  type CustomAttendancePolicy,
  DEFAULT_CUSTOM_ATTENDANCE_POLICY,
  normalizeCustomAttendancePolicy,
} from '../lib/attendancePolicy';

const UserDashboard = () => {
  const navigate = useNavigate();
  const [lang, setLang] = useState<AttendanceLang>(() => loadAttendanceLang());
  const t = (key: AttendanceDictKey, params?: Record<string, string | number>) => getAttendanceText(lang, key, params);
  const handleChangeLang = (nextLang: AttendanceLang) => {
    setLang(nextLang);
    saveAttendanceLang(nextLang);
  };
  const [currentTime, setCurrentTime] = useState(new Date());
  const [status, setStatus] = useState('未出勤'); // 未出勤, 勤務中, 退勤済
  const [activeTab, setActiveTab] = useState('home');
  const [viewMonth, setViewMonth] = useState(new Date()); // 現在の月に変更
  const [user, setUser] = useState<any>(null);
  const [currentRecord, setCurrentRecord] = useState<any>(null);
  const [monthlyRecords, setMonthlyRecords] = useState<any[]>([]);
  const [isHelpOpen, setIsHelpOpen] = useState(false);

  const [companyHolidays, setCompanyHolidays] = useState<Set<string>>(new Set());
  const [roundingUnit, setRoundingUnit] = useState<number>(15);
  const [customPolicy, setCustomPolicy] = useState<CustomAttendancePolicy>(DEFAULT_CUSTOM_ATTENDANCE_POLICY);

  // 📍 スマートフォンGPS打刻 ＆ 不正打刻防止 State
  const [isPunching, setIsPunching] = useState(false);
  const [gpsStatusText, setGpsStatusText] = useState<string | null>(null);
  const [gpsErrorModal, setGpsErrorModal] = useState<{ isOpen: boolean; message: string } | null>(null);

  // 📱 スマートフォン（モバイル端末）判定
  const checkIsMobile = (): boolean => {
    if (typeof window === 'undefined') return false;
    const ua = navigator.userAgent || '';
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) ||
           (navigator.maxTouchPoints > 1 && /Macintosh/i.test(ua));
  };
  const isMobile = checkIsMobile();

  // 📍 GPS位置情報取得ヘルパー
  const getGpsPosition = (): Promise<{ latitude: number; longitude: number; accuracy: number }> => {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error(t('gpsUnsupported')));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          resolve({
            latitude: Number(pos.coords.latitude.toFixed(7)),
            longitude: Number(pos.coords.longitude.toFixed(7)),
            accuracy: Math.round(pos.coords.accuracy)
          });
        },
        (err) => {
          let msg = t('gpsErrorDefault');
          if (err.code === err.PERMISSION_DENIED) {
            msg = t('gpsDenied');
          } else if (err.code === err.POSITION_UNAVAILABLE) {
            msg = t('gpsUnavailable');
          } else if (err.code === err.TIMEOUT) {
            msg = t('gpsTimeout');
          }
          reject(new Error(msg));
        },
        {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 0
        }
      );
    });
  };

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const fetchUserAndStatus = async () => {
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (authUser) {
        const metaLang = authUser.user_metadata?.preferred_lang;
        if (isValidAttendanceLang(metaLang)) {
          setLang(metaLang);
        }
        const { data: profile } = await supabase.from('users').select('*').eq('id', authUser.id).maybeSingle();
        setUser(profile);

        // 今日の打刻データを取得
        const today = new Date().toLocaleDateString('en-CA');
        let recordQuery = supabase
          .from('attendance_records')
          .select('*')
          .eq('user_id', authUser.id)
          .eq('date', today);
        if (profile?.tenant_id) {
          recordQuery = recordQuery.eq('tenant_id', profile.tenant_id);
        }
        const { data: record } = await recordQuery.maybeSingle();
          
        if (record) {
          setCurrentRecord(record);
          if (record.check_out_time) setStatus('退勤済');
          else if (record.check_in_time) setStatus('勤務中');
        }

        // 🏢 会社カレンダー休日設定 ＆ 打刻丸め単位のDB自動同期（全端末完全共有・テナント厳格分離）
        if (profile?.tenant_id) {
          purgeTenantLocalStorageCache(profile.tenant_id);
          // 初期ローカルキャッシュ復元
          const storedHols = localStorage.getItem(`mock_company_holidays_${profile.tenant_id}`);
          if (storedHols) {
            try { setCompanyHolidays(new Set(JSON.parse(storedHols))); } catch {}
          }
          const storedRound = localStorage.getItem(`mock_rounding_unit_${profile.tenant_id}`);
          if (storedRound) setRoundingUnit(parseInt(storedRound));

          try {
            const { data: tData } = await supabase.from('tenants').select('work_calendar_settings, payroll_common_settings').eq('id', profile.tenant_id).maybeSingle();

            if (tData?.payroll_common_settings?.rounding_unit) {
              const rUnit = parseInt(tData.payroll_common_settings.rounding_unit);
              setRoundingUnit(rUnit);
              localStorage.setItem(`mock_rounding_unit_${profile.tenant_id}`, rUnit.toString());
              localStorage.removeItem('mock_rounding_unit');
            }

            if (tData?.work_calendar_settings) {
              const cal = tData.work_calendar_settings;
              setCustomPolicy(normalizeCustomAttendancePolicy(cal.custom_attendance_policy));
              const holSet = new Set<string>();
              const curYear = new Date().getFullYear();
              
              // 固定休日（日曜 0、土曜 6など）
              const fixedHols = Array.isArray(cal.fixed_holidays) ? cal.fixed_holidays : [0, 6];
              for (let m = 0; m < 12; m++) {
                const daysInMonth = new Date(curYear, m + 1, 0).getDate();
                for (let d = 1; d <= daysInMonth; d++) {
                  const dateObj = new Date(curYear, m, d);
                  if (fixedHols.includes(dateObj.getDay())) {
                    holSet.add(`${curYear}-${m + 1}-${d}`);
                  }
                }
              }

              // 年末年始・夏季
              if (cal.winter_vacation_start && cal.winter_vacation_end) {
                let cur = new Date(cal.winter_vacation_start);
                const end = new Date(cal.winter_vacation_end);
                while (cur <= end) {
                  holSet.add(`${cur.getFullYear()}-${cur.getMonth() + 1}-${cur.getDate()}`);
                  cur.setDate(cur.getDate() + 1);
                }
              }
              if (cal.summer_vacation_start && cal.summer_vacation_end) {
                let cur = new Date(cal.summer_vacation_start);
                const end = new Date(cal.summer_vacation_end);
                while (cur <= end) {
                  holSet.add(`${cur.getFullYear()}-${cur.getMonth() + 1}-${cur.getDate()}`);
                  cur.setDate(cur.getDate() + 1);
                }
              }
              // 独自休日
              if (Array.isArray(cal.custom_holidays)) {
                cal.custom_holidays.forEach((h: any) => {
                  if (h?.date) {
                    const [y, m, d] = h.date.split('-').map(Number);
                    holSet.add(`${y}-${m}-${d}`);
                  }
                });
              }
              // 個別上書き
              if (cal.individual_overrides && typeof cal.individual_overrides === 'object') {
                Object.entries(cal.individual_overrides).forEach(([k, isHol]) => {
                  const [y, m, d] = k.split('-').map(Number);
                  const key = `${y}-${m}-${d}`;
                  if (isHol) holSet.add(key);
                  else holSet.delete(key);
                });
              }

              setCompanyHolidays(holSet);
              const holArr = Array.from(holSet);
              if (tData?.work_calendar_settings) {
                // supabase.from('tenants') から取得済みの会社休日カレンダーをテナント専用キャッシュへ反映
                localStorage.setItem(`mock_company_holidays_${profile.tenant_id}`, JSON.stringify(holArr));
                localStorage.removeItem('mock_company_holidays');
              }
            }
          } catch (calErr) {
            console.warn('DB calendar sync notice:', calErr);
          }
        }
      }
    };
    fetchUserAndStatus();
  }, []);

  const [userTakenLeaveDays, setUserTakenLeaveDays] = useState(0);
  const [userTotalTakenLeaveDays, setUserTotalTakenLeaveDays] = useState(0);

  useEffect(() => {
    if (user) {
      const fetchMonthly = async () => {
        const y = viewMonth.getFullYear();
        const m = viewMonth.getMonth() + 1;
        const lastDay = new Date(y, m, 0).getDate();
        const start = `${y}-${m.toString().padStart(2, '0')}-01`;
        const end = `${y}-${m.toString().padStart(2, '0')}-${lastDay.toString().padStart(2, '0')}`;
        
        let attQuery = supabase
          .from('attendance_records')
          .select('*')
          .eq('user_id', user.id)
          .gte('date', start)
          .lte('date', end)
          .order('date', { ascending: false });
        if (user.tenant_id) {
          attQuery = attQuery.eq('tenant_id', user.tenant_id);
        }
        const { data } = await attQuery;
          
        if (data) setMonthlyRecords(data);
      };
      
      const fetchLeaveUsage = async () => {
        // 🛡️ 労働基準法第39条第7項 基準日（直近付与日）に基づく年5日取得義務の進捗を正確に算出
        const empType = user.employment_type === 'part-time' || user.employment_type === 'パート' ? 'パート' : '正社員';
        const weeklyDays = Number(user.weekly_working_days) || 5;
        const statutory = calculateStatutoryLeaveWithMode(user.join_date, empType, weeklyDays);

        const periodStart = statutory.obligationPeriodStart || `${new Date().getFullYear()}-01-01`;
        const periodEnd = statutory.obligationPeriodEnd;

        // 当該ユーザーの全承認済み有休申請を取得（全休・半休・単日・期間申請を完全網羅）
        let leaveQuery = supabase
          .from('leave_requests')
          .select('*')
          .eq('user_id', user.id)
          .eq('status', '承認');
        if (user.tenant_id) {
          leaveQuery = leaveQuery.eq('tenant_id', user.tenant_id);
        }
        const { data } = await leaveQuery;
        
        if (data) {
          const days = calculateUsedPaidLeaveDaysInPeriod(data, periodStart, periodEnd);
          const totalDays = calculateUsedPaidLeaveDaysInPeriod(data);
          setUserTakenLeaveDays(days);
          setUserTotalTakenLeaveDays(totalDays);
        }
      };

      fetchMonthly();
      fetchLeaveUsage();
    }
  }, [user, viewMonth]);

  const [compressedFile, setCompressedFile] = useState<{name: string, originalSize: string, compressedSize: string, dataUrl?: string} | null>(null);

  // Leave Request Form States
  const [leaveTypes, setLeaveTypes] = useState<any[]>([]);
  const [leaveType, setLeaveType] = useState('有給休暇（全休）');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [leaveReason, setLeaveReason] = useState('');
  const [punchTime, setPunchTime] = useState('');
  const [punchType, setPunchType] = useState('出勤');
  const [punchBreakMins, setPunchBreakMins] = useState<string>('60');
  const [isSubmittingLeave, setIsSubmittingLeave] = useState(false);
  const [pendingApprovals, setPendingApprovals] = useState<any[]>([]);

  const [myRecentRequests, setMyRecentRequests] = useState<any[]>([]);

  // シフト希望・確定シフト State
  const [shiftMonth, setShiftMonth] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}`;
  });
  const [myShifts, setMyShifts] = useState<any[]>([]);
  const [todayShift, setTodayShift] = useState<any>(null);
  const [shiftRequestsMap, setShiftRequestsMap] = useState<Record<string, { type: 'working' | 'off'; startTime: string; endTime: string }>>({});
  const [isSubmittingShift, setIsSubmittingShift] = useState(false);

  const fetchMyShifts = async () => {
    if (!user) return;
    try {
      const todayStr = new Date().toISOString().split('T')[0];
      const [y, m] = shiftMonth.split('-');
      const yNum = parseInt(y, 10);
      const mNum = parseInt(m, 10);
      const lastDay = new Date(yNum, mNum, 0).getDate();
      const startOfMonthStr = `${y}-${m}-01`;
      const endOfMonthStr = `${y}-${m}-${String(lastDay).padStart(2, '0')}`;

      // 1-1. 新シフト管理テーブル（advanced_shifts）から確定シフトを取得
      let advShiftsQuery = supabase
        .from('advanced_shifts')
        .select('*')
        .eq('user_id', user.id)
        .eq('status', 'confirmed')
        .gte('target_date', startOfMonthStr)
        .lte('target_date', endOfMonthStr);
      if (user.tenant_id) {
        advShiftsQuery = advShiftsQuery.eq('tenant_id', user.tenant_id);
      }
      const { data: advShifts } = await advShiftsQuery;

      const formattedAdvShifts = (advShifts || []).map((s: any) => ({
        id: s.id,
        tenant_id: s.tenant_id,
        user_id: s.user_id,
        work_date: s.target_date,
        start_time: s.start_time,
        end_time: s.end_time,
        role: s.role,
        is_holiday: false,
        status: 'confirmed'
      }));

      // 1-2. 旧確定シフトテーブル（shifts）の取得
      let shiftListQuery = supabase
        .from('shifts')
        .select('*')
        .eq('user_id', user.id)
        .gte('work_date', startOfMonthStr)
        .lte('work_date', endOfMonthStr);
      if (user.tenant_id) {
        shiftListQuery = shiftListQuery.eq('tenant_id', user.tenant_id);
      }
      const { data: shiftList } = await shiftListQuery;

      // 新シフト（advanced_shifts）を最優先にして統合
      let finalShifts = [...formattedAdvShifts, ...(shiftList || [])];

      // 2. 承認済みのシフト希望申請（leave_requests）からも確定シフトを自動復元！
      let approvedReqQuery = supabase
        .from('leave_requests')
        .select('*')
        .eq('user_id', user.id)
        .eq('type', 'シフト希望')
        .eq('status', '承認')
        .gte('start_date', startOfMonthStr)
        .lte('start_date', endOfMonthStr)
        .order('created_at', { ascending: false })
        .limit(1);
      if (user.tenant_id) {
        approvedReqQuery = approvedReqQuery.eq('tenant_id', user.tenant_id);
      }
      const { data: approvedReq } = await approvedReqQuery.maybeSingle();

      if (approvedReq && approvedReq.reason) {
        const match = approvedReq.reason.match(/【シフトデータ:\s*(\[.+\])】/s);
        if (match) {
          try {
            const arr = JSON.parse(match[1]);
            const approvedShifts = arr.map((item: any) => ({
              id: `appr-${item.date}`,
              tenant_id: user.tenant_id,
              user_id: user.id,
              work_date: item.date,
              start_time: item.isHoliday ? null : (item.startTime ? `${item.startTime}:00` : '09:00:00'),
              end_time: item.isHoliday ? null : (item.endTime ? `${item.endTime}:00` : '18:00:00'),
              is_holiday: item.isHoliday ?? false
            }));

            // shiftsテーブルが空の場合は承認データから即時確定反映
            if (finalShifts.length === 0) {
              finalShifts = approvedShifts;
            }
          } catch {}
        }
      }

      setMyShifts(finalShifts);
      const tS = finalShifts.find(s => s.work_date === todayStr);
      if (tS) setTodayShift(tS);

      // 3-1. 新シフト管理の希望テーブル（advanced_shift_requests）から復元
      let advReqQuery = supabase
        .from('advanced_shift_requests')
        .select('*')
        .eq('user_id', user.id)
        .gte('target_date', startOfMonthStr)
        .lte('target_date', endOfMonthStr);
      if (user.tenant_id) {
        advReqQuery = advReqQuery.eq('tenant_id', user.tenant_id);
      }
      const { data: advReqData } = await advReqQuery;

      const restoredMap: Record<string, { type: 'working' | 'off'; startTime: string; endTime: string }> = {};

      if (advReqData && advReqData.length > 0) {
        advReqData.forEach((req: any) => {
          restoredMap[req.target_date] = {
            type: req.available_start_time ? 'working' : 'off',
            startTime: req.available_start_time ? req.available_start_time.substring(0, 5) : '09:00',
            endTime: req.available_end_time ? req.available_end_time.substring(0, 5) : '18:00'
          };
        });
      }

      // 3-2. 提出中（申請中）のシフト希望申請（leave_requests）があれば自動復元
      let reqDataQuery = supabase
        .from('leave_requests')
        .select('*')
        .eq('user_id', user.id)
        .eq('type', 'シフト希望')
        .eq('status', '申請中')
        .gte('start_date', startOfMonthStr)
        .lte('start_date', endOfMonthStr)
        .order('created_at', { ascending: false })
        .limit(1);
      if (user.tenant_id) {
        reqDataQuery = reqDataQuery.eq('tenant_id', user.tenant_id);
      }
      const { data: reqData } = await reqDataQuery.maybeSingle();

      if (reqData && reqData.reason) {
        const match = reqData.reason.match(/【シフトデータ:\s*(\[.+\])】/s);
        if (match) {
          try {
            const arr = JSON.parse(match[1]);
            arr.forEach((item: any) => {
              if (!restoredMap[item.date]) {
                restoredMap[item.date] = {
                  type: item.isHoliday ? 'off' : 'working',
                  startTime: item.startTime || '09:00',
                  endTime: item.endTime || '18:00'
                };
              }
            });
          } catch {}
        }
      }

      setShiftRequestsMap(restoredMap);
    } catch (e) {
      console.warn('Fetch my shifts error:', e);
    }
  };

  const handleSubmitShiftRequests = async () => {
    if (!user) return;
    const entries = Object.entries(shiftRequestsMap);
    if (entries.length === 0) {
      alert(t('alertShiftEmpty'));
      return;
    }
    setIsSubmittingShift(true);
    try {
      const [y, m] = shiftMonth.split('-');
      const yNum = parseInt(y, 10);
      const mNum = parseInt(m, 10);
      const lastDay = new Date(yNum, mNum, 0).getDate();
      const startOfMonthStr = `${y}-${m}-01`;
      const endOfMonthStr = `${y}-${m}-${String(lastDay).padStart(2, '0')}`;

      // 1. 新シフト管理システム（advanced_shift_requests）へも一括同期登録！
      const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
      const activeTenantId = tenantIdData || user.tenant_id;

      if (activeTenantId) {
        // 当月の既存希望をクリア
        await supabase
          .from('advanced_shift_requests')
          .delete()
          .eq('user_id', user.id)
          .gte('target_date', startOfMonthStr)
          .lte('target_date', endOfMonthStr);

        const advInsertList = entries.map(([date, val]) => ({
          tenant_id: activeTenantId,
          user_id: user.id,
          target_date: date,
          available_start_time: val.type === 'working' ? `${val.startTime}:00` : null,
          available_end_time: val.type === 'working' ? `${val.endTime}:00` : null,
          status: 'submitted'
        }));

        if (advInsertList.length > 0) {
          await supabase.from('advanced_shift_requests').insert(advInsertList);
        }
      }

      const shiftDataArray = entries.map(([date, val]) => ({
        date,
        isHoliday: val.type === 'off',
        startTime: val.type === 'working' ? val.startTime : null,
        endTime: val.type === 'working' ? val.endTime : null
      }));

      const workingCount = shiftDataArray.filter(s => !s.isHoliday).length;
      const offCount = shiftDataArray.filter(s => s.isHoliday).length;

      const summaryText = entries.map(([date, val]) => 
        `${date}: ${val.type === 'working' ? `${val.startTime}〜${val.endTime}` : '公休'}`
      ).join('\n');

      const fullReason = `【${shiftMonth}月度 シフト希望提出（出勤: ${workingCount}日 / 休み: ${offCount}日）】\n${summaryText}\n\n【シフトデータ: ${JSON.stringify(shiftDataArray)}】`;

      // 既存の当月未承認シフト申請があれば古いものを更新（重複防止）
      await supabase
        .from('leave_requests')
        .update({ status: '取下' })
        .eq('user_id', user.id)
        .eq('type', 'シフト希望')
        .eq('status', '申請中')
        .gte('start_date', startOfMonthStr)
        .lte('start_date', endOfMonthStr);

      // 最新のシフト希望を新規申請
      const { error } = await supabase.from('leave_requests').insert({
        tenant_id: user.tenant_id,
        user_id: user.id,
        approver_id: user.approver_id || null,
        start_date: startOfMonthStr,
        end_date: endOfMonthStr,
        type: 'シフト希望',
        reason: fullReason,
        status: '申請中'
      });

      if (error) throw error;

      alert(t('alertShiftSubmitted'));
      fetchMyRequests();
      fetchMyShifts();
      setActiveTab('shifts');
    } catch (err: any) {
      console.error('Submit shift error:', err);
      alert(t('alertShiftSubmitError') + err.message);
    } finally {
      setIsSubmittingShift(false);
    }
  };

  // 申請の取下げ・取消
  const handleCancelRequest = async (requestId: string, reqType: string) => {
    if (!confirm(t('confirmCancelReq', { type: translateLeaveType(reqType, lang) }))) return;

    try {
      let cancelQuery = supabase
        .from('leave_requests')
        .delete()
        .eq('id', requestId)
        .eq('user_id', user.id);
      if (user.tenant_id) {
        cancelQuery = cancelQuery.eq('tenant_id', user.tenant_id);
      }
      const { error } = await cancelQuery;

      if (error) throw error;

      alert(t('alertCancelReqDone'));
      setMyRecentRequests(prev => prev.filter(r => r.id !== requestId));
      fetchMyRequests();
      fetchMyShifts();
    } catch (err: any) {
      console.error('Cancel Request Error:', err);
      alert(t('alertCancelReqError') + (err.message || err));
    }
  };

  const fetchMyRequests = async () => {
    if (!user) return;
    let reqQuery = supabase
      .from('leave_requests')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(6);
    if (user.tenant_id) {
      reqQuery = reqQuery.eq('tenant_id', user.tenant_id);
    }
    const { data } = await reqQuery;
    if (data) setMyRecentRequests(data);
  };

  useEffect(() => {
    if (user) {
      fetchMyShifts();
      const fetchApprovals = async () => {
        // 管理者の場合は全社の未承認申請、一般上長の場合は自分宛ての未承認申請を取得
        let query = supabase
          .from('leave_requests')
          .select('*')
          .eq('status', '申請中')
          .order('created_at', { ascending: false });

        if (user.role === 'admin' && user.tenant_id) {
          query = query.eq('tenant_id', user.tenant_id);
        } else {
          query = query.eq('approver_id', user.id);
        }

        const { data: requests, error } = await query;
        
        if (error) {
          console.error('fetchApprovals error:', error);
          return;
        }

        if (requests && requests.length > 0) {
          const userIds = [...new Set(requests.map(r => r.user_id))];
          const { data: usersData } = await supabase.from('users').select('id, name, department').in('id', userIds);
          
          const combined = requests.map(req => ({
            ...req,
            user: usersData?.find(u => u.id === req.user_id) || null
          }));
          setPendingApprovals(combined);
        } else {
          setPendingApprovals([]);
        }
      };
      fetchApprovals();

      if (activeTab === 'shifts' || activeTab === 'home') {
        fetchMyShifts();
      }

      if (activeTab === 'requests') {
        const fetchLeaveTypes = async () => {
          const { data } = await supabase
            .from('leave_types')
            .select('*')
            .eq('tenant_id', user.tenant_id)
            .order('created_at', { ascending: true });
          
          if (data && data.length > 0) {
            setLeaveTypes(data);
            if (leaveType === '有給休暇（全休）' && !data.find(d => d.name === leaveType)) {
              setLeaveType(data[0].name);
            }
          }
        };
        fetchLeaveTypes();
        fetchMyRequests();
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, activeTab, shiftMonth]);

  const handleApprovalAction = async (requestId: string, status: '承認' | '却下') => {
    try {
      const targetReq = pendingApprovals.find(r => r.id === requestId);

      const { error } = await supabase
        .from('leave_requests')
        .update({ status })
        .eq('id', requestId);
        
      if (error) {
        console.error('Error updating request status:', error);
        alert('ステータスの更新に失敗しました: ' + error.message);
        return;
      }

      // 打刻修正の承認ならattendance_recordsを更新
      if (status === '承認' && targetReq && targetReq.type === '打刻修正' && targetReq.reason) {
        const punchTypeMatch = targetReq.reason.match(/【修正区分:\s*([^】]+)】/);
        const punchTimeMatch = targetReq.reason.match(/【修正時刻:\s*([^】]+)】/);
        const breakMatch = targetReq.reason.match(/【休憩時間:\s*(\d+)分】/);
        const pType = punchTypeMatch ? punchTypeMatch[1].trim() : '';
        const pTime = punchTimeMatch ? punchTimeMatch[1].trim() : '';
        const pBreak = breakMatch ? parseInt(breakMatch[1], 10) : null;

        if (pType && pTime && user?.tenant_id) {
          const targetDate = targetReq.start_date;
          const { data: existRec } = await supabase
            .from('attendance_records')
            .select('*')
            .eq('tenant_id', user.tenant_id)
            .eq('user_id', targetReq.user_id)
            .eq('date', targetDate)
            .maybeSingle();

          if (existRec) {
            const updatePayload: any = {};
            if (pType === '出勤') updatePayload.check_in_time = pTime;
            if (pType === '退勤') {
              updatePayload.check_out_time = pTime;
              updatePayload.status = '退勤済';
            }
            if (pBreak !== null) updatePayload.break_minutes = pBreak;
            await supabase
              .from('attendance_records')
              .update(updatePayload)
              .eq('id', existRec.id);
          } else {
            const insertPayload: any = {
              tenant_id: user.tenant_id,
              user_id: targetReq.user_id,
              date: targetDate,
              status: pType === '退勤' ? '退勤済' : '勤務中'
            };
            if (pType === '出勤') insertPayload.check_in_time = pTime;
            if (pType === '退勤') insertPayload.check_out_time = pTime;
            if (pBreak !== null) insertPayload.break_minutes = pBreak;

            await supabase
              .from('attendance_records')
              .insert(insertPayload);
          }
        }
      }

      // シフト希望の承認なら shifts テーブルへ確定シフトを自動一括投入！
      if (status === '承認' && targetReq && targetReq.type === 'シフト希望' && targetReq.reason) {
        try {
          const shiftDataMatch = targetReq.reason.match(/【シフトデータ:\s*(\[.+\])】/s);
          if (shiftDataMatch) {
            const shiftList = JSON.parse(shiftDataMatch[1]);
            for (const item of shiftList) {
              const isHoli = Boolean(item.isHoliday);
              await supabase.from('shifts').upsert({
                tenant_id: targetReq.tenant_id || user?.tenant_id,
                user_id: targetReq.user_id,
                work_date: item.date,
                start_time: isHoli ? '00:00:00' : (item.startTime ? `${item.startTime}:00` : '09:00:00'),
                end_time: isHoli ? '00:00:00' : (item.endTime ? `${item.endTime}:00` : '18:00:00'),
                break_minutes: isHoli ? 0 : 60,
                color: isHoli ? '#94a3b8' : '#3b82f6'
              }, { onConflict: 'user_id,work_date' });
            }
          }
        } catch (e) {
          console.warn('Shift sync on approve error:', e);
        }
      }
      
      // Update local state
      setPendingApprovals(prev => prev.filter(r => r.id !== requestId));
      alert(`${status}しました。${status === '承認' && targetReq?.type === 'シフト希望' ? '\n確定したシフトが部下の月間カレンダーに即時反映されました！' : ''}`);
    } catch (err: any) {
      alert('エラーが発生しました: ' + err.message);
    }
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !user.tenant_id) return;

    if (!startDate) {
      alert(t('alertEnterStartDate'));
      return;
    }

    if (leaveType !== '打刻修正') {
      if (!endDate) {
        alert(t('alertEnterEndDate'));
        return;
      }
      if (startDate > endDate) {
        alert(t('alertDateOrderError'));
        return;
      }
    }

    // 🛡️ 有給休暇申請時の残日数チェック（有休残0日での申請を物理遮断）
    if (leaveType.includes('有給')) {
      const totalBalance = (Number(user.paid_leave_balance) || 0) + (Number(user.paid_leave_carryover) || 0);
      const remainingDays = Math.max(0, totalBalance - (userTotalTakenLeaveDays || 0));
      if (remainingDays <= 0) {
        alert(t('alertNoPaidLeave'));
        return;
      }
    }
    
    setIsSubmittingLeave(true);
    try {
      // 🔒 勤怠締めロックチェック（締め済みの過去月への打刻修正・休暇申請を防止）
      if (startDate) {
        const targetYearMonth = startDate.substring(0, 7);
        let isClosed = false;
        try {
          const raw = localStorage.getItem(`attendance_closing_${user.tenant_id}_${targetYearMonth}`);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed.isClosed) isClosed = true;
          }
        } catch {}

        if (!isClosed) {
          const { data: closingData } = await supabase
            .from('attendance_monthly_closings')
            .select('status')
            .eq('tenant_id', user.tenant_id)
            .eq('year_month', targetYearMonth)
            .maybeSingle();
          if (closingData && closingData.status === 'closed') {
            isClosed = true;
          }
        }

        if (isClosed) {
          alert(t('alertMonthClosed', { ym: targetYearMonth }));
          setIsSubmittingLeave(false);
          return;
        }
      }

      const reasonWithAttachment = (leaveType === '打刻修正'
        ? `【修正区分: ${punchType}】【修正時刻: ${punchTime}】${punchBreakMins !== '' ? `【休憩時間: ${punchBreakMins}分】` : ''}\n${leaveReason}`
        : leaveReason) + (compressedFile ? `\n【添付ファイル: ${compressedFile.name}】` : '');

      if (compressedFile?.dataUrl) {
        try {
          localStorage.setItem(
            `leave_attachment_${user.tenant_id}_${user.id}_${startDate}`,
            JSON.stringify({ name: compressedFile.name, dataUrl: compressedFile.dataUrl })
          );
          await supabase.from('employee_document_submissions').insert({
            tenant_id: user.tenant_id,
            user_id: user.id,
            document_type: 'leave_attachment',
            title: `${leaveType} 添付書類 (${startDate})`,
            data: { start_date: startDate, leave_type: leaveType },
            attachment_data: compressedFile.dataUrl,
            attachment_filename: compressedFile.name,
            status: 'submitted'
          });
        } catch {
          // 添付サブテーブル保存失敗時も申請本体は続行
        }
      }

      const baseInsertPayload: any = {
        tenant_id: user.tenant_id,
        user_id: user.id,
        approver_id: user.approver_id,
        start_date: startDate,
        end_date: leaveType === '打刻修正' ? startDate : endDate,
        type: leaveType,
        reason: reasonWithAttachment,
        status: '申請中'
      };

      const { error } = await supabase.from('leave_requests').insert(baseInsertPayload);
      if (error) throw error;
      
      alert(t('alertReqSubmitted'));
      
      // Reset form
      setLeaveType('有給休暇（全休）');
      setStartDate('');
      setEndDate('');
      setLeaveReason('');
      setActiveTab('home');
      setCompressedFile(null);
    } catch (err: any) {
      console.error('Leave Request Error:', err);
      alert(t('alertReqSubmitError') + (err.message || JSON.stringify(err)));
    } finally {
      setIsSubmittingLeave(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = (ev) => {
        setCompressedFile({
          name: file.name,
          originalSize: (file.size / 1024).toFixed(1) + ' KB',
          compressedSize: (file.size / 1024).toFixed(1) + ' KB (非画像のため圧縮なし)',
          dataUrl: (ev.target?.result as string) || undefined
        });
      };
      return;
    }

    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target?.result as string;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_WIDTH = 1200;
        const MAX_HEIGHT = 1200;
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > MAX_WIDTH) {
            height *= MAX_WIDTH / width;
            width = MAX_WIDTH;
          }
        } else {
          if (height > MAX_HEIGHT) {
            width *= MAX_HEIGHT / height;
            height = MAX_HEIGHT;
          }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
        canvas.toBlob((blob) => {
          if (blob) {
            setCompressedFile({
              name: file.name,
              originalSize: (file.size / 1024).toFixed(1) + ' KB',
              compressedSize: (blob.size / 1024).toFixed(1) + ' KB (圧縮完了)',
              dataUrl
            });
          }
        }, 'image/jpeg', 0.7);
      };
    };
  };

  // 📍 出勤打刻処理（スマートフォン打刻時はGPS位置情報を取得・不正打刻防止）
  const handlePunchIn = async () => {
    if (!user || isPunching) return;

    // 💡 すでに退勤済またはレコードが存在する場合の確認
    if (status === '退勤済' || currentRecord?.check_out_time) {
      const confirmReset = window.confirm(
        t('confirmRePunchIn', {
          in: currentRecord?.check_in_time?.substring(0, 5) || '--:--',
          out: currentRecord?.check_out_time?.substring(0, 5) || '--:--',
        })
      );
      if (!confirmReset) return;
    }

    setIsPunching(true);

    let gpsData: { latitude: number; longitude: number; accuracy: number } | null = null;
    let gpsFallbackNote = '';
    const deviceType = isMobile ? 'mobile' : 'pc';

    // 📱 スマートフォンの場合はGPS位置情報の取得を試行（取得失敗時はフェイルセーフ確認）
    if (isMobile) {
      setGpsStatusText(t('gpsFetching'));
      try {
        gpsData = await getGpsPosition();
      } catch (err: any) {
        const proceedWithoutGps = window.confirm(
          t('confirmProceedNoGpsIn', { msg: err.message || t('gpsErrorDefault') })
        );
        if (!proceedWithoutGps) {
          setIsPunching(false);
          setGpsStatusText(null);
          setGpsErrorModal({
            isOpen: true,
            message: err.message || t('gpsErrorDefault')
          });
          return;
        }
        gpsFallbackNote = '[位置情報未取得]';
      }
    }

    setGpsStatusText(t('punchInSaving'));
    const today = new Date().toLocaleDateString('en-CA');
    const now = new Date().toLocaleTimeString('en-GB'); // HH:mm:ss

    // GPSカラム付きペイロード
    const fullPayload: any = {
      user_id: user.id,
      tenant_id: user.tenant_id,
      date: today,
      check_in_time: now,
      check_out_time: null,
      status: '勤務中',
      check_in_device: deviceType,
      check_out_device: null
    };

    if (gpsData) {
      fullPayload.check_in_lat = gpsData.latitude;
      fullPayload.check_in_lng = gpsData.longitude;
      fullPayload.check_in_accuracy = gpsData.accuracy;
    } else if (gpsFallbackNote) {
      fullPayload.note = currentRecord?.note
        ? (currentRecord.note.includes(gpsFallbackNote) ? currentRecord.note : `${currentRecord.note} ${gpsFallbackNote}`)
        : gpsFallbackNote;
    }

    try {
      let insertedData: any = null;

      // 既存レコードが存在する場合は update、なければ insert
      if (currentRecord?.id) {
        const { data: upData, error: upError } = await supabase
          .from('attendance_records')
          .update(fullPayload)
          .eq('id', currentRecord.id)
          .select()
          .maybeSingle();

        if (upError) {
          console.warn('Update fallback:', upError.message);
          const { data: fbUp, error: fbUpErr } = await supabase
            .from('attendance_records')
            .update({
              check_in_time: now,
              check_out_time: null,
              status: '勤務中'
            })
            .eq('id', currentRecord.id)
            .select()
            .single();
          if (fbUpErr) throw fbUpErr;
          insertedData = fbUp;
        } else {
          insertedData = upData;
        }
      } else {
        const { data, error } = await supabase
          .from('attendance_records')
          .insert(fullPayload)
          .select()
          .single();

        if (error) {
          console.warn('GPS columns insert fallback:', error.message);
          const fallbackPayload = {
            user_id: user.id,
            tenant_id: user.tenant_id,
            date: today,
            check_in_time: now,
            status: '勤務中'
          };
          const { data: fbData, error: fbError } = await supabase
            .from('attendance_records')
            .insert(fallbackPayload)
            .select()
            .single();

          if (fbError) throw fbError;
          insertedData = fbData;
        } else {
          insertedData = data;
        }
      }

      setCurrentRecord(insertedData);
      setStatus('勤務中');

      let successMsg = t('alertPunchInSuccess');
      if (gpsData) {
        successMsg += t('alertGpsRecorded', { acc: gpsData.accuracy });
      }
      alert(successMsg);
    } catch (err: any) {
      alert(t('alertPunchInError') + (err.message || err));
    } finally {
      setIsPunching(false);
      setGpsStatusText(null);
    }
  };

  // ↩️ 退勤を取り消して勤務中に戻す
  const handleUndoPunchOut = async () => {
    if (!user || !currentRecord || isPunching) return;
    if (!window.confirm(t('confirmUndoOut'))) return;

    setIsPunching(true);
    try {
      const { data, error } = await supabase
        .from('attendance_records')
        .update({
          check_out_time: null,
          status: '勤務中',
          check_out_lat: null,
          check_out_lng: null,
          check_out_device: null
        })
        .eq('id', currentRecord.id)
        .eq('user_id', user.id)
        .select()
        .single();

      if (error) {
        const { data: fbData, error: fbErr } = await supabase
          .from('attendance_records')
          .update({
            check_out_time: null,
            status: '勤務中'
          })
          .eq('id', currentRecord.id)
          .select()
          .single();
        if (fbErr) throw fbErr;
        setCurrentRecord(fbData);
      } else {
        setCurrentRecord(data);
      }

      setStatus('勤務中');
      alert(t('alertUndoOutDone'));
    } catch (err: any) {
      alert(t('alertUndoOutError') + (err.message || err));
    } finally {
      setIsPunching(false);
    }
  };

  // 🔄 本日の打刻データを完全にリセットして未出勤に戻す
  const handleResetTodayRecord = async () => {
    if (!user || !currentRecord || isPunching) return;
    if (!window.confirm(t('confirmResetToday'))) return;

    setIsPunching(true);
    try {
      let delQuery = supabase
        .from('attendance_records')
        .delete()
        .eq('id', currentRecord.id)
        .eq('user_id', user.id);
      if (user.tenant_id) {
        delQuery = delQuery.eq('tenant_id', user.tenant_id);
      }
      const { error } = await delQuery;

      if (error) throw error;

      setStatus('未出勤');
      setCurrentRecord(null);
      alert(t('alertResetTodayDone'));
    } catch (err: any) {
      alert(t('alertResetTodayError') + (err.message || err));
    } finally {
      setIsPunching(false);
    }
  };

  // ↩️ 出勤を取り消して未出勤に戻す
  const handleUndoPunchIn = async () => {
    if (!user || !currentRecord || isPunching) return;
    if (!window.confirm(t('confirmUndoIn'))) return;

    setIsPunching(true);
    try {
      let delQuery = supabase
        .from('attendance_records')
        .delete()
        .eq('id', currentRecord.id)
        .eq('user_id', user.id);
      if (user.tenant_id) {
        delQuery = delQuery.eq('tenant_id', user.tenant_id);
      }
      const { error } = await delQuery;

      if (error) throw error;

      setStatus('未出勤');
      setCurrentRecord(null);
      alert(t('alertUndoInDone'));
    } catch (err: any) {
      alert(t('alertUndoInError') + (err.message || err));
    } finally {
      setIsPunching(false);
    }
  };

  // 📍 退勤打刻処理（スマートフォン打刻時はGPS位置情報を取得・不正打刻防止）
  const handlePunchOut = async () => {
    if (!user || !currentRecord || isPunching) return;
    setIsPunching(true);

    let gpsData: { latitude: number; longitude: number; accuracy: number } | null = null;
    let gpsFallbackNote = '';
    const deviceType = isMobile ? 'mobile' : 'pc';

    // 📱 スマートフォンの場合はGPS位置情報の取得を試行（取得失敗時はフェイルセーフ確認）
    if (isMobile) {
      setGpsStatusText(t('gpsFetching'));
      try {
        gpsData = await getGpsPosition();
      } catch (err: any) {
        const proceedWithoutGps = window.confirm(
          t('confirmProceedNoGpsOut', { msg: err.message || t('gpsErrorDefault') })
        );
        if (!proceedWithoutGps) {
          setIsPunching(false);
          setGpsStatusText(null);
          setGpsErrorModal({
            isOpen: true,
            message: err.message || t('gpsErrorDefault')
          });
          return;
        }
        gpsFallbackNote = '[位置情報未取得]';
      }
    }

    setGpsStatusText(t('punchOutSaving'));
    const now = new Date().toLocaleTimeString('en-GB');

    const updatePayload: any = {
      check_out_time: now,
      status: '退勤済',
      check_out_device: deviceType
    };

    if (gpsData) {
      updatePayload.check_out_lat = gpsData.latitude;
      updatePayload.check_out_lng = gpsData.longitude;
      updatePayload.check_out_accuracy = gpsData.accuracy;
    } else if (gpsFallbackNote) {
      updatePayload.note = currentRecord?.note
        ? (currentRecord.note.includes(gpsFallbackNote) ? currentRecord.note : `${currentRecord.note} ${gpsFallbackNote}`)
        : gpsFallbackNote;
    }

    try {
      let updatedData: any = null;
      const { data, error } = await supabase
        .from('attendance_records')
        .update(updatePayload)
        .eq('id', currentRecord.id)
        .select()
        .single();

      if (error) {
        // カラム未追加時の安全フォールバック
        console.warn('GPS columns update fallback:', error.message);
        const { data: fbData, error: fbError } = await supabase
          .from('attendance_records')
          .update({
            check_out_time: now,
            status: '退勤済'
          })
          .eq('id', currentRecord.id)
          .select()
          .single();

        if (fbError) throw fbError;
        updatedData = fbData;
      } else {
        updatedData = data;
      }

      setCurrentRecord(updatedData);
      setStatus('退勤済');

      let successMsg = t('alertPunchOutSuccess');
      if (gpsData) {
        successMsg += t('alertGpsRecorded', { acc: gpsData.accuracy });
      }
      alert(successMsg);
    } catch (err: any) {
      alert(t('alertPunchOutError') + (err.message || err));
    } finally {
      setIsPunching(false);
      setGpsStatusText(null);
    }
  };

  // ブラウザタブのタイトルを動的に更新
  useEffect(() => {
    const titles: Record<string, string> = {
      home: `${t('navHome')} | みんなの らくまる労務`,
      attendance: `${t('navAttendance')} | みんなの らくまる労務`,
      shifts: `${t('navShifts')} | みんなの らくまる労務`,
      payslips: `${t('navPayslips')} | みんなの らくまる労務`,
      requests: `${t('navRequests')} | みんなの らくまる労務`,
      approvals: `${t('navApprovals')} | みんなの らくまる労務`,
      rules_ai: `🤖 ${t('navRulesAi')} | みんなの らくまる労務`
    };
    document.title = titles[activeTab] || 'みんなの らくまる労務';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, lang]);

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col md:flex-row overflow-x-hidden print:block print:h-auto print:overflow-visible">
      {/* Sidebar */}
      <div className="w-full md:w-64 bg-slate-800 text-white flex flex-col shrink-0 print:hidden">
        <div className="px-4 py-3 md:p-4 text-base md:text-xl font-bold border-b border-slate-700 truncate">
          {user ? `${user.name}${t('honorificSuffix')}` : t('loading')}
        </div>
        <nav className="flex-1 p-2.5 md:p-4 flex md:flex-col gap-1.5 md:gap-2 overflow-x-auto">
          <button 
            onClick={() => setActiveTab('home')}
            className={`flex items-center w-auto md:w-full px-3 py-2 rounded-lg text-xs md:text-sm transition-colors whitespace-nowrap shrink-0 ${activeTab === 'home' ? 'bg-slate-600 font-bold' : 'hover:bg-slate-700'}`}
          >
            <Clock className="mr-2 md:mr-3 h-4 w-4 md:h-5 md:w-5 shrink-0" />
            {t('navHome')}
          </button>
          <button 
            onClick={() => setActiveTab('attendance')}
            className={`flex items-center w-auto md:w-full px-3 py-2 rounded-lg text-xs md:text-sm transition-colors whitespace-nowrap shrink-0 ${activeTab === 'attendance' ? 'bg-slate-600 font-bold' : 'hover:bg-slate-700'}`}
          >
            <Calendar className="mr-2 md:mr-3 h-4 w-4 md:h-5 md:w-5 text-blue-400 shrink-0" />
            {t('navAttendance')}
          </button>
          <button 
            onClick={() => {
              setActiveTab('shifts');
              fetchMyShifts();
            }}
            className={`flex items-center w-auto md:w-full px-3 py-2 rounded-lg text-xs md:text-sm transition-colors whitespace-nowrap shrink-0 ${activeTab === 'shifts' ? 'bg-indigo-600 font-bold text-white shadow-sm' : 'hover:bg-slate-700 text-indigo-200'}`}
          >
            <Calendar className="mr-2 md:mr-3 h-4 w-4 md:h-5 md:w-5 text-indigo-400 shrink-0" />
            {t('navShifts')}
          </button>

          <button 
            onClick={() => setActiveTab('payslips')}
            className={`flex items-center w-auto md:w-full px-3 py-2 rounded-lg text-xs md:text-sm transition-colors whitespace-nowrap shrink-0 ${activeTab === 'payslips' ? 'bg-emerald-700 font-bold text-white shadow-sm' : 'hover:bg-slate-700 text-emerald-300'}`}
          >
            <FileText className="mr-2 md:mr-3 h-4 w-4 md:h-5 md:w-5 text-emerald-400 shrink-0" />
            {t('navPayslips')}
          </button>

          <button 
            onClick={() => setActiveTab('requests')}
            className={`flex items-center w-auto md:w-full px-3 py-2 rounded-lg text-xs md:text-sm transition-colors whitespace-nowrap shrink-0 ${activeTab === 'requests' ? 'bg-slate-600 font-bold' : 'hover:bg-slate-700'}`}
          >
            <FileText className="mr-2 md:mr-3 h-4 w-4 md:h-5 md:w-5 shrink-0" />
            {t('navRequests')}
          </button>
          <button 
            onClick={() => setActiveTab('approvals')}
            className={`flex items-center w-auto md:w-full px-3 py-2 rounded-lg text-xs md:text-sm transition-colors whitespace-nowrap shrink-0 gap-2 ${activeTab === 'approvals' ? 'bg-slate-600 font-bold' : 'hover:bg-slate-700'}`}
          >
            <UserCheck className="h-4 w-4 md:h-5 md:w-5 shrink-0" />
            <span>{t('navApprovals')}</span>
            <span className="md:ml-auto bg-red-500 text-[10px] md:text-xs py-0.5 px-2 rounded-full">{pendingApprovals.length}</span>
          </button>

          <button 
            onClick={() => setActiveTab('rules_ai')}
            className={`flex items-center w-auto md:w-full px-3 py-2 rounded-lg text-xs md:text-sm transition-colors whitespace-nowrap shrink-0 ${activeTab === 'rules_ai' ? 'bg-gradient-to-r from-blue-600 to-indigo-600 font-bold text-white shadow-sm' : 'hover:bg-slate-700 text-blue-200'}`}
          >
            <Bot className="mr-2 md:mr-3 h-4 w-4 md:h-5 md:w-5 text-cyan-300 animate-pulse shrink-0" />
            {t('navRulesAi')}
          </button>
          
          {user?.role === 'admin' && (
            <button 
              onClick={() => navigate('/kintai/admin')}
              className="flex items-center w-auto md:w-full px-3 py-2 md:mt-4 rounded-lg text-xs md:text-sm transition-colors whitespace-nowrap shrink-0 text-blue-300 hover:bg-slate-700"
            >
              <Settings className="mr-2 md:mr-3 h-4 w-4 md:h-5 md:w-5 shrink-0" />
              {t('navAdmin')}
            </button>
          )}
        </nav>
        <div className="p-4 border-t border-slate-700 hidden md:block">
          <button 
            onClick={async () => {
              await supabase.auth.signOut();
              navigate('/');
            }}
            className="flex items-center w-full p-2 hover:bg-slate-700 rounded transition-colors"
          >
            <LogOut className="mr-3 h-5 w-5 shrink-0" />
            {t('logout')}
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 min-w-0 overflow-x-hidden overflow-y-auto relative flex flex-col print:h-auto print:overflow-visible">
        {/* Top App Bar (全システム統一 + 多言語切替) */}
        <header className="bg-white/90 backdrop-blur-md border-b border-slate-200 px-2.5 sm:px-6 py-2.5 flex items-center justify-between gap-1.5 sm:gap-2 sticky top-0 z-30 shadow-xs print:hidden">
          <div className="flex items-center space-x-1.5 sm:space-x-3 min-w-0">
            <button
              onClick={() => navigate('/portal')}
              className="p-1.5 sm:p-2 hover:bg-slate-100 rounded-xl text-slate-600 transition flex items-center gap-1 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
              title={t('portalTitle')}
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">{t('portal')}</span>
            </button>
            <div className="h-4 w-px bg-slate-200 hidden sm:block" />
            <div className="text-xs font-bold text-slate-500 truncate hidden sm:block">
              {t('appTitle')}
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-2.5 shrink-0">
            {/* 🌐 ワンタップ7言語切替セレクタ */}
            <div className="relative flex items-center bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-xl px-2 py-1 transition shadow-2xs max-w-[130px] sm:max-w-none">
              <Globe className="w-3.5 h-3.5 text-indigo-600 shrink-0 mr-1" />
              <select
                aria-label={t('langLabel')}
                value={lang}
                onChange={(e) => handleChangeLang(e.target.value as AttendanceLang)}
                className="bg-transparent text-xs font-bold text-indigo-900 focus:outline-none cursor-pointer pr-0.5 w-full truncate"
              >
                {ATTENDANCE_LANG_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.flag} {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              onClick={() => setIsHelpOpen(true)}
              className="bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 px-2 sm:px-3.5 py-1.5 rounded-xl flex items-center space-x-1 transition font-bold text-xs shadow-xs cursor-pointer whitespace-nowrap shrink-0"
              title={t('helpGuide')}
            >
              <span className="text-sm">❓</span>
              <span className="hidden sm:inline">{t('helpGuide')}</span>
            </button>
            <AppSwitcher currentApp="kintai" role={user?.role === 'admin' ? 'admin' : 'user'} />
            <button
              onClick={async () => {
                await supabase.auth.signOut();
                navigate('/');
              }}
              className="p-1.5 sm:p-2 rounded-full hover:bg-rose-50 text-slate-400 hover:text-rose-600 transition cursor-pointer shrink-0"
              title={t('logout')}
            >
              <LogOut className="w-5 h-5" />
            </button>
          </div>
        </header>

        <div className="p-4 md:p-8 flex-1 print:p-0 print:h-auto print:overflow-visible">
          <div className="max-w-4xl mx-auto space-y-6">
          
          {activeTab === 'home' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Clock Widget */}
              <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6 flex flex-col items-center justify-center relative">
                {/* 端末打刻モードバッジ */}
                {isMobile ? (
                  <div className="mb-3 px-3 py-1 bg-indigo-50 border border-indigo-200 rounded-full flex items-center gap-1.5 text-xs text-indigo-900 font-bold shadow-2xs text-center">
                    <Smartphone className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    <span>{t('mobileModeBadge')}</span>
                  </div>
                ) : (
                  <div className="mb-3 px-3 py-1 bg-slate-100 border border-slate-200 rounded-full flex items-center gap-1.5 text-xs text-slate-600 font-bold">
                    <Laptop className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span>{t('pcModeBadge')}</span>
                  </div>
                )}

                <h2 className="text-gray-500 font-medium mb-1">{t('currentTime')}</h2>
                <div className="text-4xl sm:text-5xl font-bold text-gray-800 tracking-wider mb-5 tabular-nums">
                  {currentTime.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </div>

                {/* GPS取得中インジケータ */}
                {isPunching && gpsStatusText && (
                  <div className="w-full mb-3 p-2.5 bg-blue-50 border border-blue-200 rounded-xl flex items-center justify-center gap-2 text-xs font-bold text-blue-900 animate-pulse shadow-xs">
                    <Loader2 className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
                    <span>{gpsStatusText}</span>
                  </div>
                )}
                
                {customPolicy.kiosk_only_punch ? (
                  <div className="w-full p-4 bg-indigo-50 border-2 border-indigo-200 rounded-2xl text-center space-y-1.5">
                    <div className="text-sm font-black text-indigo-900 flex items-center justify-center gap-1.5">
                      <span>🏢</span>
                      <span>{t('kioskOnlyTitle')}</span>
                    </div>
                    <p className="text-xs text-indigo-800 leading-relaxed font-medium">
                      {t('kioskOnlyDesc')}
                    </p>
                    <p className="text-[11px] text-indigo-600/90">
                      {t('kioskOnlySub')}
                    </p>
                  </div>
                ) : (
                <div className="flex w-full gap-3 sm:gap-4">
                  <button 
                    onClick={handlePunchIn} 
                    disabled={status === '勤務中' || isPunching}
                    className={`flex-1 py-3.5 px-2 rounded-xl font-black text-base sm:text-lg transition flex items-center justify-center gap-1.5 cursor-pointer shadow-md ${
                      status === '退勤済'
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-200 ring-2 ring-emerald-300'
                        : 'bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40 disabled:cursor-not-allowed shadow-blue-200'
                    }`}
                  >
                    {isPunching && status !== '勤務中' ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : status === '退勤済' ? (
                      t('rePunchIn')
                    ) : (
                      t('punchIn')
                    )}
                  </button>
                  <button 
                    onClick={handlePunchOut} 
                    disabled={status !== '勤務中' || isPunching}
                    className="flex-1 bg-orange-500 text-white py-3.5 px-2 rounded-xl font-black text-base sm:text-lg hover:bg-orange-600 disabled:opacity-40 transition flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed shadow-md shadow-orange-200"
                  >
                    {isPunching && status === '勤務中' ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      t('punchOut')
                    )}
                  </button>
                </div>
                )}
                
                <div className="mt-4 flex flex-col space-y-3 items-center text-sm text-gray-600 w-full">
                  <div className="flex items-center flex-wrap justify-center gap-2">
                    <span>{t('currentStatus')}</span>
                    <span className={`px-3 py-1 rounded-full font-bold whitespace-nowrap ${
                      status === '未出勤' ? 'bg-gray-100 text-gray-600' :
                      status === '勤務中' ? 'bg-blue-100 text-blue-700' :
                      'bg-orange-100 text-orange-700'
                    }`}>
                      {translateAttendanceStatus(status, lang)}
                    </span>
                  </div>
                  {(currentRecord?.check_in_time || currentRecord?.check_out_time) && (
                    <div className="flex space-x-6 bg-gray-50 px-4 py-3 rounded-xl border border-gray-200 w-full justify-center">
                      {currentRecord?.check_in_time && (
                        <div className="flex flex-col items-center">
                          <span className="text-xs text-gray-500 font-medium">{t('checkInTime')}</span>
                          <span className="font-black text-gray-900 text-lg">{currentRecord.check_in_time.substring(0, 5)}</span>
                          {currentRecord?.check_in_lat && currentRecord?.check_in_lng ? (
                            <a
                              href={`https://www.google.com/maps?q=${currentRecord.check_in_lat},${currentRecord.check_in_lng}`}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1 inline-flex items-center gap-1 text-[11px] text-blue-600 hover:text-blue-800 font-bold bg-blue-50 hover:bg-blue-100 px-2 py-0.5 rounded-md border border-blue-200 transition whitespace-nowrap"
                            >
                              <MapPin className="w-3 h-3 text-blue-600 shrink-0" />
                              <span>{t('gpsCheck')}</span>
                              <ExternalLink className="w-2.5 h-2.5 text-blue-400" />
                            </a>
                          ) : currentRecord?.check_in_device === 'pc' ? (
                            <span className="text-[10px] text-slate-400 font-medium mt-0.5">{t('pcPunch')}</span>
                          ) : null}
                        </div>
                      )}
                      {currentRecord?.check_out_time && (
                        <div className="flex flex-col items-center border-l pl-6 border-gray-300">
                          <span className="text-xs text-gray-500 font-medium">{t('checkOutTime')}</span>
                          <span className="font-black text-gray-900 text-lg">{currentRecord.check_out_time.substring(0, 5)}</span>
                          {currentRecord?.check_out_lat && currentRecord?.check_out_lng ? (
                            <a
                              href={`https://www.google.com/maps?q=${currentRecord.check_out_lat},${currentRecord.check_out_lng}`}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1 inline-flex items-center gap-1 text-[11px] text-orange-600 hover:text-orange-800 font-bold bg-orange-50 hover:bg-orange-100 px-2 py-0.5 rounded-md border border-orange-200 transition whitespace-nowrap"
                            >
                              <MapPin className="w-3 h-3 text-orange-600 shrink-0" />
                              <span>{t('gpsCheck')}</span>
                              <ExternalLink className="w-2.5 h-2.5 text-orange-400" />
                            </a>
                          ) : currentRecord?.check_out_device === 'pc' ? (
                            <span className="text-[10px] text-slate-400 font-medium mt-0.5">{t('pcPunch')}</span>
                          ) : null}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 誤打刻・テスト打刻レスキューバー */}
                  {status === '退勤済' && !customPolicy.kiosk_only_punch && !customPolicy.hide_self_punch_undo && (
                    <div className="mt-2 p-3 bg-amber-50/90 border border-amber-200 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-2.5 w-full shadow-2xs">
                      <span className="text-xs text-amber-900 font-bold flex items-center gap-1">
                        <span>💡</span>
                        <span>{t('rescueLabel')}</span>
                      </span>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={handleUndoPunchOut}
                          disabled={isPunching}
                          className="text-xs text-indigo-700 hover:text-indigo-900 font-bold bg-white hover:bg-indigo-50 px-3 py-1.5 rounded-lg border border-indigo-200 transition flex items-center gap-1 cursor-pointer shadow-2xs whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                          <span>{t('undoPunchOut')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleResetTodayRecord}
                          disabled={isPunching}
                          className="text-xs text-slate-600 hover:text-slate-900 font-bold bg-white hover:bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-300 transition flex items-center gap-1 cursor-pointer shadow-2xs whitespace-nowrap"
                        >
                          <span>🔄</span>
                          <span>{t('resetToday')}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {status === '勤務中' && !customPolicy.kiosk_only_punch && !customPolicy.hide_self_punch_undo && (
                    <div className="mt-1 flex items-center justify-center w-full">
                      <button
                        type="button"
                        onClick={handleUndoPunchIn}
                        disabled={isPunching}
                        className="text-xs text-slate-400 hover:text-rose-600 font-medium hover:underline transition flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3 shrink-0" />
                        <span>{t('undoPunchIn')}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Leave Balance / Today Shift */}
              <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
                <h2 className="text-lg font-medium text-gray-800 mb-4 border-b pb-2">
                  {customPolicy.hide_paid_leave_balance ? t('todayShiftTitle') : t('leaveBalanceTitle')}
                </h2>
                
                <div className="space-y-4">
                  {!customPolicy.hide_paid_leave_balance && (
                    <>
                  <div className="flex justify-between items-center gap-2 bg-blue-50 p-3 rounded-xl border border-blue-100">
                    <span className="font-bold text-blue-900 text-sm">{t('leaveGrantedThisYear')}</span>
                    <div className="inline-flex items-baseline gap-1 whitespace-nowrap shrink-0">
                      <span className="text-2xl font-black text-blue-700">{user?.paid_leave_balance || 0}</span>
                      <span className="text-xs font-bold text-blue-600">{t('unitDay')}</span>
                    </div>
                  </div>
                  <div className="flex justify-between items-center gap-2 bg-gray-50 p-3 rounded-xl border border-gray-200">
                    <span className="font-bold text-gray-700 text-sm">{t('leaveCarryover')}</span>
                    <div className="inline-flex items-baseline gap-1 whitespace-nowrap shrink-0">
                      <span className="text-xl font-black text-gray-700">{user?.paid_leave_carryover || 0}</span>
                      <span className="text-xs font-bold text-gray-500">{t('unitDay')}</span>
                    </div>
                  </div>
                  <div className="flex justify-between items-center gap-2 bg-amber-50 p-3 rounded-xl border border-amber-200">
                    <span className="font-bold text-amber-900 text-sm">{t('leaveTaken')}</span>
                    <div className="inline-flex items-baseline gap-1 whitespace-nowrap shrink-0">
                      <span className="text-xl font-black text-amber-800">{userTotalTakenLeaveDays}</span>
                      <span className="text-xs font-bold text-amber-700">{t('unitDay')}</span>
                    </div>
                  </div>
                  <div className="flex justify-between items-center gap-2 bg-emerald-50/60 p-3.5 rounded-xl border border-emerald-200">
                    <span className="font-black text-emerald-950 text-sm">{t('leaveRemaining')}</span>
                    <div className="inline-flex items-baseline gap-1 whitespace-nowrap shrink-0">
                      <span className="text-2xl font-black text-emerald-700">
                        {Math.max(0, ((user?.paid_leave_balance || 0) + (user?.paid_leave_carryover || 0)) - userTotalTakenLeaveDays)}
                      </span>
                      <span className="text-xs font-bold text-emerald-600">{t('unitDay')}</span>
                    </div>
                  </div>
                  <div className="flex justify-between items-center gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                    <span className="font-bold text-slate-700 text-sm">{t('compLeaveAvailable')}</span>
                    <div className="inline-flex items-baseline gap-1 whitespace-nowrap shrink-0">
                      <span className="text-xl font-black text-slate-700">0</span>
                      <span className="text-xs font-bold text-slate-500">{t('unitDay')}</span>
                    </div>
                  </div>
                    </>
                  )}

                  {/* 本日の確定シフト予定 */}
                  <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-bold text-xs shadow-xs shrink-0">
                        🗓️
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-indigo-900">{t('todayShiftTitle')}</div>
                        <div className="text-xs font-black text-indigo-950 mt-0.5">
                          {todayShift ? (
                            todayShift.is_holiday ? (
                              <span className="text-slate-600 bg-slate-200 px-2 py-0.5 rounded-md font-bold">{t('shiftHoliday')}</span>
                            ) : (
                              <span className="text-indigo-700 font-mono text-sm font-bold">
                                {todayShift.start_time ? `${todayShift.start_time.substring(0, 5)} 〜 ${todayShift.end_time?.substring(0, 5) || ''}` : t('shiftTimeTbd')} {t('shiftWorkTag')}
                              </span>
                            )
                          ) : (
                            <span className="text-gray-500 font-normal">{t('normalCalendarWork')}</span>
                          )}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        setActiveTab('shifts');
                        fetchMyShifts();
                      }}
                      className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 underline cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {t('shiftCheckLink')}
                    </button>
                  </div>
                  
                  {!customPolicy.hide_paid_leave_balance && (
                  <div className="mt-4 p-3 bg-yellow-50 border border-yellow-200 rounded-md flex items-start">
                    <CheckCircle className="text-yellow-600 w-5 h-5 mr-2 mt-0.5 flex-shrink-0" />
                    <p className="text-sm text-yellow-800">
                      {t('annualObligationPrefix')}{' '}
                      <strong>{userTakenLeaveDays} {t('unitDay')}</strong>{' '}
                      {t('annualObligationTakenSuffix')}{' '}
                      {userTakenLeaveDays < 5 && (
                        <span>
                          {t('annualObligationRemainPrefix')}{' '}
                          <strong>{5 - userTakenLeaveDays} {t('unitDay')}</strong>{' '}
                          {t('annualObligationRemainSuffix')}
                        </span>
                      )}
                      {userTakenLeaveDays >= 5 && (
                        <span className="text-green-700 font-bold ml-1">{t('annualObligationCleared')}</span>
                      )}
                    </p>
                  </div>
                  )}
                </div>
              </div>

              {/* Monthly Attendance Quick Summary Card */}
              <div className="md:col-span-2 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-xl shadow-md p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-6 border border-slate-700">
                <div>
                  <div className="flex items-center space-x-2 text-indigo-300 text-sm font-semibold mb-1">
                    <Calendar className="w-4 h-4 shrink-0" />
                    <span>{t('monthlySummarySub', { ym: `${viewMonth.getFullYear()}/${viewMonth.getMonth() + 1}` })}</span>
                  </div>
                  <h3 className="text-2xl font-bold text-white tracking-wide">
                    {t('monthlySummaryTitle')}
                  </h3>
                  <div className="flex flex-wrap gap-4 mt-4">
                    <div className="bg-white/10 backdrop-blur-sm px-4 py-2.5 rounded-lg border border-white/10">
                      <span className="text-xs text-indigo-200 block">{t('workingDays')}</span>
                      <span className="text-xl font-bold text-white">
                        {monthlyRecords.filter(r => r.check_in_time).length}
                        <span className="text-xs font-normal ml-1">{t('unitDay')}</span>
                      </span>
                    </div>
                    <div className="bg-white/10 backdrop-blur-sm px-4 py-2.5 rounded-lg border border-white/10">
                      <span className="text-xs text-indigo-200 block">{t('totalWorkHours')}</span>
                      <span className="text-xl font-bold text-emerald-300">
                        {(() => {
                          let mins = 0;
                          monthlyRecords.forEach(r => {
                            if (r.check_in_time && r.check_out_time) {
                              const [inH, inM] = r.check_in_time.split(':').map(Number);
                              const [outH, outM] = r.check_out_time.split(':').map(Number);
                              let inTotal = inH * 60 + inM;
                              let outTotal = outH * 60 + outM;
                              if (outTotal < inTotal) outTotal += 24 * 60; // 🛡️ 日跨ぎ夜勤（22:00〜翌06:00等）救済正規化
                              const total = Math.max(0, outTotal - inTotal);
                              let breakM = r.break_minutes !== undefined && r.break_minutes !== null 
                                ? Number(r.break_minutes) 
                                : (total >= 480 ? 60 : (total >= 360 ? 45 : 0));
                              mins += Math.max(0, total - breakM);
                            }
                          });
                          return `${Math.floor(mins / 60)}h ${mins % 60}m`;
                        })()}
                      </span>
                    </div>
                    <div className="bg-white/10 backdrop-blur-sm px-4 py-2.5 rounded-lg border border-white/10">
                      <span className="text-xs text-indigo-200 block">{t('totalOvertime')}</span>
                      <span className="text-xl font-bold text-amber-300">
                        {(() => {
                          let otMins = 0;
                          monthlyRecords.forEach(r => {
                            if (r.check_in_time && r.check_out_time) {
                              const [inH, inM] = r.check_in_time.split(':').map(Number);
                              const [outH, outM] = r.check_out_time.split(':').map(Number);
                              let inTotal = inH * 60 + inM;
                              let outTotal = outH * 60 + outM;
                              if (outTotal < inTotal) outTotal += 24 * 60; // 🛡️ 日跨ぎ夜勤救済正規化
                              const total = Math.max(0, outTotal - inTotal);
                              let breakM = r.break_minutes !== undefined && r.break_minutes !== null 
                                ? Number(r.break_minutes) 
                                : (total >= 480 ? 60 : (total >= 360 ? 45 : 0));
                              const work = Math.max(0, total - breakM);
                              otMins += Math.max(0, work - 480);
                            }
                          });
                          return `${Math.floor(otMins / 60)}h ${otMins % 60}m`;
                        })()}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-2 w-full md:w-auto">
                  <button 
                    onClick={() => {
                      setActiveTab('shifts');
                      fetchMyShifts();
                    }}
                    className="bg-indigo-600 hover:bg-indigo-500 text-white font-black px-4 sm:px-6 py-3 rounded-xl shadow-lg hover:shadow-indigo-500/50 transition-all flex items-center justify-center gap-2 text-xs sm:text-sm text-center whitespace-normal sm:whitespace-nowrap cursor-pointer"
                  >
                    <Calendar className="w-5 h-5 shrink-0" />
                    <span>{t('quickShiftBtn')}</span>
                  </button>
                  <button 
                    onClick={() => setActiveTab('attendance')}
                    className="bg-white/15 hover:bg-white/25 text-white font-bold px-4 py-2.5 rounded-lg transition-all flex items-center justify-center gap-2 text-xs text-center whitespace-normal sm:whitespace-nowrap cursor-pointer"
                  >
                    <Calendar className="w-4 h-4 text-blue-300 shrink-0" />
                    <span>{t('quickAttendanceBtn')}</span>
                  </button>
                  <button 
                    onClick={() => setActiveTab('requests')}
                    className="bg-white/15 hover:bg-white/25 text-white font-medium px-4 py-2 rounded-lg transition-all flex items-center justify-center gap-2 text-xs text-center whitespace-normal sm:whitespace-nowrap cursor-pointer"
                  >
                    <FileText className="w-4 h-4 shrink-0" />
                    <span>{t('quickRequestBtn')}</span>
                  </button>
                  <button 
                    onClick={() => setActiveTab('payslips')}
                    className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-4 py-2 rounded-lg transition-all flex items-center justify-center gap-2 text-xs text-center whitespace-normal sm:whitespace-nowrap cursor-pointer shadow-md"
                  >
                    <FileText className="w-4 h-4 text-emerald-200 shrink-0" />
                    <span>{t('quickPayslipBtn')}</span>
                  </button>
                  <button 
                    onClick={() => setActiveTab('rules_ai')}
                    className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold px-4 py-2 rounded-lg transition-all flex items-center justify-center gap-2 text-xs text-center whitespace-normal sm:whitespace-nowrap cursor-pointer shadow-md"
                  >
                    <Bot className="w-4 h-4 text-cyan-300 shrink-0" />
                    <span>{t('quickRulesAiBtn')}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'attendance' && (
            <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6 print:p-0 print:border-none print:shadow-none">
              {/* Print-only Header */}
              <div className="hidden print:block mb-4 text-center">
                <h1 className="text-2xl font-bold">{user?.name}様 勤怠実績（{viewMonth.getFullYear()}年{viewMonth.getMonth() + 1}月）</h1>
              </div>
                {/* --- 事前計算ロジック --- */}
                {(() => {
                  const daysInMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0).getDate();
                  let totalDays = 0;
                  let totalActualMins = 0;
                  let totalOvertimeMins = 0;

                  const rows = Array.from({ length: daysInMonth }).map((_, i) => {
                    const day = i + 1;
                    const date = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), day);
                    const dayOfWeekStr = getAttendanceWeekdaysShort(lang)[date.getDay()];
                    const searchDateStr = `${date.getFullYear()}-${(date.getMonth() + 1).toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
                    const mockDateStr = `${date.getFullYear()}-${date.getMonth() + 1}-${day}`;
                    
                    const record = monthlyRecords.find(r => r.date === searchDateStr);
                    
                    // 確定シフトとの連動（シフト公休を優先判定）
                    const confirmedShift = myShifts.find(s => s.work_date === searchDateStr);
                    const isShiftOff = confirmedShift ? confirmedShift.is_holiday : undefined;
                    const isCompanyHoliday = isShiftOff !== undefined ? isShiftOff : companyHolidays.has(mockDateStr);
                    const isTodayOrPast = date <= new Date();
                    
                    let trClass = "";
                    let rawInTime = record?.check_in_time ? record.check_in_time.substring(0, 5) : "";
                    let rawOutTime = record?.check_out_time ? record.check_out_time.substring(0, 5) : "";
                    let note = record?.note || "";
                    let isWorkingDay = false;
                    let isPaidLeave = false;

                    if (isCompanyHoliday && !record) {
                      trClass = "bg-gray-50";
                      rawInTime = "-";
                      rawOutTime = "-";
                      note = confirmedShift?.is_holiday ? t('noteShiftOff') : t('noteOff');
                    } else if (record) {
                      isWorkingDay = true;
                      if (confirmedShift && !confirmedShift.is_holiday && !note) {
                        note = `Shift(${confirmedShift.start_time?.substring(0, 5)}〜${confirmedShift.end_time?.substring(0, 5)})`;
                      }
                    } else if (isTodayOrPast && !isCompanyHoliday) {
                      rawInTime = "-";
                      rawOutTime = "-";
                      note = t('noteMissingPunch');
                      trClass = "bg-red-50 text-red-600";
                    }

                    let actualMins = 0;
                    let overtimeMins = 0;
                    let breakMins = record?.break_minutes != null ? Number(record.break_minutes) : 0;
                    let roundedIn = rawInTime;
                    let roundedOut = rawOutTime;

                    if (isWorkingDay && rawInTime && rawOutTime) {
                      const parseMins = (t: string) => {
                        const [h, m] = t.split(':').map(Number);
                        return h * 60 + m;
                      };
                      let inM = parseMins(rawInTime);
                      let outM = parseMins(rawOutTime);

                      if (roundingUnit > 1) {
                        const inRem = inM % roundingUnit;
                        if (inRem > 0) inM += (roundingUnit - inRem);
                        const outRem = outM % roundingUnit;
                        if (outRem > 0) outM -= outRem;
                      }

                      roundedIn = `${Math.floor(inM / 60).toString().padStart(2, '0')}:${(inM % 60).toString().padStart(2, '0')}`;
                      roundedOut = `${Math.floor(outM / 60).toString().padStart(2, '0')}:${(outM % 60).toString().padStart(2, '0')}`;

                      const totalMins = Math.max(0, outM - inM);
                      if (record?.break_minutes !== undefined && record?.break_minutes !== null) {
                        breakMins = Number(record.break_minutes);
                      } else {
                        if (totalMins >= 8 * 60) breakMins = 60;
                        else if (totalMins >= 6 * 60) breakMins = 45;
                        else breakMins = 0;
                      }

                      actualMins = Math.max(0, totalMins - breakMins);
                      overtimeMins = Math.max(0, actualMins - 8 * 60);

                      totalDays += 1;
                      totalActualMins += actualMins;
                      totalOvertimeMins += overtimeMins;
                    }

                    const formatHM = (mins: number) => {
                      if (mins === 0) return '-';
                      const h = Math.floor(mins / 60);
                      const m = mins % 60;
                      return `${h}h${m > 0 ? ` ${m}m` : ''}`;
                    };

                    return {
                      day, date, dayOfWeekStr, trClass, isPaidLeave,
                      rawInTime, rawOutTime, roundedIn, roundedOut, note,
                      breakMins,
                      breakMinsStr: isWorkingDay && rawInTime !== '-' ? `${breakMins}m` : '-',
                      actualStr: formatHM(actualMins), overtimeStr: formatHM(overtimeMins),
                      overtimeMins
                    };
                  });

                  const handleExportCSV = () => {
                    const headers = ['日付', '曜日', '出勤時間', '退勤時間', '休憩時間', '実働時間', '残業時間', '備考'];
                    const csvRows = rows.map(r => [
                      `${r.date.getFullYear()}/${r.date.getMonth() + 1}/${r.day}`,
                      r.dayOfWeekStr,
                      r.roundedIn !== '-' ? r.roundedIn : '',
                      r.roundedOut !== '-' ? r.roundedOut : '',
                      r.breakMinsStr !== '-' ? r.breakMinsStr : '',
                      r.actualStr !== '-' ? r.actualStr : '',
                      r.overtimeStr !== '-' ? r.overtimeStr : '',
                      r.note
                    ]);
                    const bom = new Uint8Array([0xEF, 0xBB, 0xBF]);
                    const csvContent = [headers.join(','), ...csvRows.map(e => e.map(field => `"${field}"`).join(','))].join('\n');
                    const blob = new Blob([bom, csvContent], { type: 'text/csv;charset=utf-8;' });
                    const link = document.createElement('a');
                    link.href = URL.createObjectURL(blob);
                    link.download = `勤怠実績_${viewMonth.getFullYear()}年${viewMonth.getMonth() + 1}月.csv`;
                    link.click();
                  };

                  return (
                    <>
                      <div className="flex flex-col md:flex-row justify-between items-center mb-4 border-b pb-4 gap-4 print:hidden">
                        <div className="flex items-center space-x-4">
                          <h2 className="text-lg font-medium text-gray-800">{t('monthlyAttendanceTitle')}</h2>
                          <div className="flex items-center bg-gray-100 rounded-md">
                            <button 
                              onClick={() => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1))}
                              className="p-2 hover:bg-gray-200 rounded-l-md transition"
                            >
                              <ChevronLeft className="w-5 h-5 text-gray-600" />
                            </button>
                            <span className="px-4 font-bold text-gray-700 min-w-[120px] text-center">
                              {viewMonth.getFullYear()}/{String(viewMonth.getMonth() + 1).padStart(2, '0')}
                            </span>
                            <button 
                              onClick={() => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1))}
                              className="p-2 hover:bg-gray-200 rounded-r-md transition"
                            >
                              <ChevronRight className="w-5 h-5 text-gray-600" />
                            </button>
                          </div>
                        </div>
                        <div className="flex flex-col items-end space-y-2 mt-4 md:mt-0 print:hidden">
                          <div className="flex space-x-2">
                            <button onClick={() => window.print()} className="text-sm bg-gray-600 hover:bg-gray-700 text-white px-4 py-1.5 rounded shadow-sm flex items-center transition cursor-pointer whitespace-nowrap shrink-0">
                              <FileText className="w-4 h-4 mr-1 shrink-0" />
                              <span>{t('pdfPrint')}</span>
                            </button>
                            <button onClick={handleExportCSV} className="text-sm bg-green-600 hover:bg-green-700 text-white px-4 py-1.5 rounded shadow-sm flex items-center transition cursor-pointer whitespace-nowrap shrink-0">
                              <FileText className="w-4 h-4 mr-1 shrink-0" />
                              <span>{t('csvExport')}</span>
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-2 text-sm">
                            <span className="bg-gray-100 px-3 py-1 rounded border border-gray-200 whitespace-nowrap">
                            {t('summaryWorkLabel')} <span className="font-bold">{totalDays}</span> {t('unitDay')}
                          </span>
                          <span className="bg-blue-50 text-blue-800 px-3 py-1 rounded border border-blue-200 whitespace-nowrap">
                            {t('summaryActualLabel')} <span className="font-bold">{Math.floor(totalActualMins/60)}</span> {t('unitHour')} <span className="font-bold">{totalActualMins%60}</span> {t('unitMin')}
                          </span>
                          <span className="bg-red-50 text-red-800 px-3 py-1 rounded border border-red-200 whitespace-nowrap">
                            {t('summaryOvertimeLabel')} <span className="font-bold">{Math.floor(totalOvertimeMins/60)}</span> {t('unitHour')} <span className="font-bold">{totalOvertimeMins%60}</span> {t('unitMin')}
                            </span>
                          </div>
                        </div>
                      </div>
                    
                    <div className="overflow-x-auto print:overflow-visible">
                      <table className="min-w-full divide-y divide-gray-200 print:text-[11px]">
                        <thead>
                          <tr>
                            <th className="px-3 py-3 print:py-1.5 bg-gray-50 text-left text-xs font-medium text-gray-500 uppercase whitespace-nowrap">{t('colDate')}</th>
                            <th className="px-3 py-3 print:py-1.5 bg-gray-50 text-left text-xs font-medium text-gray-500 uppercase whitespace-nowrap">{t('colIn')}</th>
                            <th className="px-3 py-3 print:py-1.5 bg-gray-50 text-left text-xs font-medium text-gray-500 uppercase whitespace-nowrap">{t('colOut')}</th>
                            <th className="px-3 py-3 print:py-1.5 bg-gray-50 text-right text-xs font-medium text-gray-500 uppercase whitespace-nowrap">{t('colBreak')}</th>
                            <th className="px-3 py-3 print:py-1.5 bg-gray-50 text-right text-xs font-medium text-gray-500 uppercase whitespace-nowrap">{t('colActual')}</th>
                            <th className="px-3 py-3 print:py-1.5 bg-gray-50 text-right text-xs font-medium text-gray-500 uppercase whitespace-nowrap">{t('colOvertime')}</th>
                            <th className="px-3 py-3 print:py-1.5 bg-gray-50 text-left text-xs font-medium text-gray-500 uppercase whitespace-nowrap">{t('colNote')}</th>
                            <th className="px-3 py-3 print:py-1.5 bg-gray-50 text-right text-xs font-medium text-gray-500 uppercase print:hidden whitespace-nowrap">{t('colAction')}</th>
                          </tr>
                        </thead>
                        <tbody className="bg-white divide-y divide-gray-200">
                          {rows.map((r) => (
                            <tr key={r.day} className={r.trClass}>
                              <td className={`px-3 py-2 print:py-1.5 whitespace-nowrap text-sm print:text-[11px] ${r.isPaidLeave ? '' : 'text-gray-900'} ${r.date.getDay() === 0 ? 'text-red-500' : r.date.getDay() === 6 ? 'text-blue-500' : ''}`}>
                                {(viewMonth.getMonth() + 1).toString().padStart(2, '0')}/{r.day.toString().padStart(2, '0')} ({r.dayOfWeekStr})
                              </td>
                              <td className="px-3 py-2 print:py-1.5 whitespace-nowrap text-sm print:text-[11px] text-gray-900">
                                {r.roundedIn}
                                {r.rawInTime && r.rawInTime !== r.roundedIn && r.rawInTime !== '-' && (
                                  <span className="ml-2 text-xs print:text-[9px] text-gray-400">({r.rawInTime})</span>
                                )}
                              </td>
                              <td className="px-3 py-2 print:py-1.5 whitespace-nowrap text-sm print:text-[11px] text-gray-900">
                                {r.roundedOut}
                                {r.rawOutTime && r.rawOutTime !== r.roundedOut && r.rawOutTime !== '-' && (
                                  <span className="ml-2 text-xs print:text-[9px] text-gray-400">({r.rawOutTime})</span>
                                )}
                              </td>
                              <td className="px-3 py-2 print:py-1.5 whitespace-nowrap text-sm print:text-[11px] text-right font-mono text-gray-500">
                                {r.breakMinsStr}
                              </td>
                              <td className="px-3 py-2 print:py-1.5 whitespace-nowrap text-sm print:text-[11px] text-right font-medium text-gray-700">
                                {r.actualStr}
                              </td>
                              <td className={`px-3 py-2 print:py-1.5 whitespace-nowrap text-sm print:text-[11px] text-right font-medium ${r.overtimeMins > 0 ? 'text-red-600' : 'text-gray-500'}`}>
                                {r.overtimeStr}
                              </td>
                              <td className="px-3 py-2 print:py-1.5 whitespace-nowrap text-sm print:text-[11px] text-gray-500">{r.note}</td>
                              <td className="px-3 py-2 print:py-1.5 whitespace-nowrap text-sm text-right print:hidden">
                                <button 
                                  onClick={() => {
                                    const y = r.date.getFullYear();
                                    const m = String(r.date.getMonth() + 1).padStart(2, '0');
                                    const d = String(r.date.getDate()).padStart(2, '0');
                                    const ds = `${y}-${m}-${d}`;
                                    setLeaveType('打刻修正');
                                    setStartDate(ds);
                                    setEndDate(ds);
                                    if (r.rawInTime && r.rawInTime !== '-' && (!r.rawOutTime || r.rawOutTime === '-')) {
                                      setPunchType('退勤');
                                      setPunchTime('18:00');
                                    } else if (r.rawInTime && r.rawInTime !== '-') {
                                      setPunchType('出勤');
                                      setPunchTime(r.rawInTime.substring(0, 5));
                                    } else if (r.rawOutTime && r.rawOutTime !== '-') {
                                      setPunchType('退勤');
                                      setPunchTime(r.rawOutTime.substring(0, 5));
                                    }
                                    setPunchBreakMins((r.breakMins !== undefined && r.breakMins !== null ? r.breakMins : 60).toString());
                                    setActiveTab('requests');
                                  }}
                                  className="text-blue-600 hover:text-blue-900 bg-blue-50 hover:bg-blue-100 px-2 py-1 rounded transition text-xs border border-blue-200 font-bold whitespace-nowrap"
                                >
                                  {t('btnApply')}
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                );
              })()}
            </div>
          )}

          {activeTab === 'shifts' && (
            <div className="space-y-6 animate-in fade-in">
              {/* シフト希望提出＆確定シフト表示 ヘッダーカード */}
              <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-5 sm:p-6">
                
                {/* 最上部タイトル ＆ 月切替 ＆ 提出ボタン */}
                <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 border-b border-gray-100 pb-5">
                  <div>
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <span className="bg-indigo-100 text-indigo-800 text-[11px] font-bold px-2.5 py-0.5 rounded-full whitespace-nowrap">
                        {t('shiftBadge')}
                      </span>
                      <span className="text-xs text-gray-500 font-medium">{t('shiftFlow')}</span>
                    </div>
                    <h2 className="text-xl sm:text-2xl font-black text-gray-900 flex items-center gap-2">
                      <Calendar className="w-6 h-6 text-indigo-600 shrink-0" />
                      {t('shiftPageTitle')}
                    </h2>
                  </div>

                  {/* 月切り替え ＆ 提出ボタン */}
                  <div className="flex flex-wrap items-center gap-3 self-end lg:self-auto">
                    <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
                      <button
                        type="button"
                        onClick={() => {
                          const [y, m] = shiftMonth.split('-').map(Number);
                          const prev = new Date(y, m - 2, 1);
                          const prevStr = `${prev.getFullYear()}-${(prev.getMonth() + 1).toString().padStart(2, '0')}`;
                          setShiftMonth(prevStr);
                        }}
                        className="px-2.5 py-1 text-xs font-bold text-gray-700 hover:bg-white rounded-lg transition cursor-pointer whitespace-nowrap"
                      >
                        {t('prevMonth')}
                      </button>
                      <input
                        type="month"
                        value={shiftMonth}
                        onChange={(e) => {
                          setShiftMonth(e.target.value);
                        }}
                        className="border-none bg-transparent px-2 py-1 text-xs font-black text-slate-800 text-center focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const [y, m] = shiftMonth.split('-').map(Number);
                          const next = new Date(y, m, 1);
                          const nextStr = `${next.getFullYear()}-${(next.getMonth() + 1).toString().padStart(2, '0')}`;
                          setShiftMonth(nextStr);
                        }}
                        className="px-2.5 py-1 text-xs font-bold text-gray-700 hover:bg-white rounded-lg transition cursor-pointer whitespace-nowrap"
                      >
                        {t('nextMonth')}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleSubmitShiftRequests}
                      disabled={isSubmittingShift}
                      className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-xl text-xs font-black shadow-md transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <CheckCircle className="w-4 h-4 shrink-0" />
                      {isSubmittingShift ? t('submittingShift') : t('submitShiftTop')}
                    </button>
                  </div>
                </div>

                {/* シフトステータスバナー（確定済み・申請中インジケーター） */}
                {(() => {
                  const confirmedCount = myShifts.length;
                  const confirmedWorkCount = myShifts.filter(s => !s.is_holiday).length;
                  const confirmedHoliCount = myShifts.filter(s => s.is_holiday).length;
                  const pendingReq = myRecentRequests.find(r => r.type === 'シフト希望' && r.status === '申請中' && r.start_date?.startsWith(shiftMonth));

                  if (confirmedCount > 0) {
                    return (
                      <div className="my-3 bg-gradient-to-r from-emerald-500/15 via-teal-500/10 to-indigo-500/15 border-2 border-emerald-400 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-xl bg-emerald-500 text-white flex items-center justify-center font-black shadow-sm shrink-0">
                            ✓
                          </div>
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="bg-emerald-600 text-white text-[10px] font-black px-2 py-0.5 rounded-full whitespace-nowrap">
                                {t('shiftConfirmedBadge')}
                              </span>
                              <h4 className="text-sm font-black text-slate-900">
                                {t('shiftConfirmedTitle', { ym: shiftMonth })}
                              </h4>
                            </div>
                            <p className="text-xs text-slate-600 mt-0.5">
                              {t('shiftConfirmedDetail', { work: confirmedWorkCount, off: confirmedHoliCount })}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  if (pendingReq) {
                    return (
                      <div className="my-3 bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 flex items-center gap-3 shadow-xs">
                        <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center font-black shadow-sm shrink-0">
                          ⏳
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="bg-amber-500 text-white text-[10px] font-black px-2 py-0.5 rounded-full whitespace-nowrap">
                              {t('shiftPendingBadge')}
                            </span>
                            <h4 className="text-sm font-black text-amber-950">
                              {t('shiftPendingTitle', { ym: shiftMonth })}
                            </h4>
                          </div>
                          <p className="text-xs text-amber-800 mt-0.5">
                            {t('shiftPendingDesc')}
                          </p>
                        </div>
                      </div>
                    );
                  }

                  return null;
                })()}

                {/* クイック一括設定バー（管理者の会社カレンダー設定に完全連動） */}
                <div className="my-4 p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-800 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                      {t('bulkSettingLabel')}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const [y, m] = shiftMonth.split('-').map(Number);
                        const daysCount = new Date(y, m, 0).getDate();
                        const nextMap: Record<string, { type: 'working' | 'off'; startTime: string; endTime: string }> = {};
                        for (let d = 1; d <= daysCount; d++) {
                          const dateStr = `${shiftMonth}-${d.toString().padStart(2, '0')}`;
                          const mockDateStr = `${y}-${m}-${d}`;
                          const isHoliday = companyHolidays.has(mockDateStr);
                          if (!isHoliday) {
                            nextMap[dateStr] = { type: 'working', startTime: '09:00', endTime: '18:00' };
                          }
                        }
                        setShiftRequestsMap(prev => ({ ...prev, ...nextMap }));
                      }}
                      className="bg-white hover:bg-indigo-50 text-indigo-900 border border-indigo-200 px-3 py-1 rounded-lg font-bold transition cursor-pointer shadow-2xs"
                    >
                      {t('bulkWorkBtn')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const [y, m] = shiftMonth.split('-').map(Number);
                        const daysCount = new Date(y, m, 0).getDate();
                        const nextMap: Record<string, { type: 'working' | 'off'; startTime: string; endTime: string }> = {};
                        for (let d = 1; d <= daysCount; d++) {
                          const dateStr = `${shiftMonth}-${d.toString().padStart(2, '0')}`;
                          const mockDateStr = `${y}-${m}-${d}`;
                          const isHoliday = companyHolidays.has(mockDateStr);
                          if (isHoliday) {
                            nextMap[dateStr] = { type: 'off', startTime: '', endTime: '' };
                          }
                        }
                        setShiftRequestsMap(prev => ({ ...prev, ...nextMap }));
                      }}
                      className="bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 px-3 py-1 rounded-lg font-bold transition cursor-pointer shadow-2xs"
                    >
                      {t('bulkOffBtn')}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-[11px]">
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-full bg-indigo-600 inline-block" />
                      {t('legendConfirmed')}
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-full bg-blue-500 inline-block" />
                      {t('legendWorkReq')}
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-400 inline-block" />
                      {t('legendOffReq')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShiftRequestsMap({})}
                      className="text-gray-400 hover:text-rose-600 underline ml-2 cursor-pointer"
                    >
                      {t('clearInput')}
                    </button>
                  </div>
                </div>

                {/* 7列 本格月間カレンダーグリッド（スマホ横スクロール対応） */}
                <div className="md:hidden text-[11px] text-slate-500 font-bold mb-1.5 flex items-center justify-end gap-1">
                  <span>↔️</span>
                  <span>横にスワイプして全曜日を表示できます</span>
                </div>
                <div className="border border-gray-200 rounded-2xl overflow-x-auto shadow-xs bg-gray-100">
                  <div className="min-w-[660px]">
                  {/* 曜日ヘッダー（日〜土） */}
                  <div className="grid grid-cols-7 bg-slate-800 text-white text-center text-xs font-bold py-2.5 tracking-wider">
                    {getAttendanceWeekdaysHeader(lang).map((w, idx) => (
                      <div key={idx} className={idx === 0 ? 'text-rose-300' : idx === 6 ? 'text-cyan-300' : ''}>
                        {w}
                      </div>
                    ))}
                  </div>

                  {/* カレンダー日付セル */}
                  <div className="grid grid-cols-7 gap-px bg-gray-200">
                    {(() => {
                      const [y, m] = shiftMonth.split('-').map(Number);
                      const daysCount = new Date(y, m, 0).getDate();
                      const firstDayOfWeek = new Date(y, m - 1, 1).getDay(); // 0: 日 〜 6: 土
                      const cells = [];

                      // 1. 月初のオフセット空セル
                      for (let i = 0; i < firstDayOfWeek; i++) {
                        cells.push(
                          <div key={`empty-${i}`} className="bg-gray-50/70 min-h-[110px] p-2 select-none" />
                        );
                      }

                      // 2. 当月の各日セル
                      for (let d = 1; d <= daysCount; d++) {
                        const dayStr = d.toString().padStart(2, '0');
                        const dateStr = `${shiftMonth}-${dayStr}`;
                        const dayOfWeek = new Date(y, m - 1, d).getDay();
                        const isSunday = dayOfWeek === 0;
                        const isSaturday = dayOfWeek === 6;
                        const mockDateStr = `${y}-${m}-${d}`;
                        const isCompanyHoliday = companyHolidays.has(mockDateStr);

                        // 確定シフト
                        const confirmed = myShifts.find(s => s.work_date === dateStr);
                        // 編集中の希望
                        const req = shiftRequestsMap[dateStr];

                        cells.push(
                          <div
                            key={dateStr}
                            className={`min-h-[110px] sm:min-h-[120px] p-2 sm:p-2.5 transition flex flex-col justify-between ${
                              confirmed
                                ? (confirmed.is_holiday ? 'bg-slate-100' : 'bg-indigo-50/80')
                                : (req
                                    ? (req.type === 'working' ? 'bg-blue-50/90 ring-1 ring-blue-300' : 'bg-rose-50/90 ring-1 ring-rose-300')
                                    : (isCompanyHoliday ? 'bg-slate-50/80 hover:bg-slate-100' : 'bg-white hover:bg-slate-50/80'))
                            }`}
                          >
                            {/* 上部: 日付番号 ＆ ステータスバッジ */}
                            <div className="flex justify-between items-start">
                              <div className="flex items-center gap-1">
                                <span className={`text-xs sm:text-sm font-black ${isSunday ? 'text-rose-600' : isSaturday ? 'text-blue-600' : 'text-slate-800'}`}>
                                  {d}
                                </span>
                                {isCompanyHoliday && (
                                  <span className="text-[9px] font-bold text-slate-500 bg-slate-200/80 px-1 py-0.2 rounded">
                                    会社休
                                  </span>
                                )}
                              </div>

                              {confirmed ? (
                                <span className={`text-[9px] sm:text-[10px] font-black px-1.5 py-0.5 rounded-md ${
                                  confirmed.is_holiday ? 'bg-slate-300 text-slate-700' : 'bg-indigo-600 text-white shadow-2xs'
                                }`}>
                                  {confirmed.is_holiday ? t('badgeOff') : t('badgeConfirmed')}
                                </span>
                              ) : req ? (
                                <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md ${
                                  req.type === 'working' ? 'bg-blue-600 text-white' : 'bg-rose-600 text-white'
                                }`}>
                                  {req.type === 'working' ? t('badgeWorkReq') : t('badgeOffReq')}
                                </span>
                              ) : (
                                <span className="text-[9px] text-gray-300">{t('badgeUnset')}</span>
                              )}
                            </div>

                            {/* 中央: 確定シフト内容 または 希望入力フォーム */}
                            <div className="my-1">
                              {confirmed ? (
                                <div className="text-center py-1">
                                  {confirmed.is_holiday ? (
                                    <span className="text-xs font-bold text-slate-500 block">{t('cellHolidayLabel')}</span>
                                  ) : (
                                    <div className="text-xs font-mono font-black text-indigo-950 bg-white/90 py-1 px-1 rounded border border-indigo-200 shadow-2xs flex flex-col items-center gap-0.5">
                                      {confirmed.role && (
                                        <span className="text-[9px] font-sans font-bold bg-indigo-100 text-indigo-700 px-1 py-0.2 rounded">
                                          {confirmed.role}
                                        </span>
                                      )}
                                      <span>
                                        {confirmed.start_time ? `${confirmed.start_time.substring(0, 5)} 〜 ${confirmed.end_time?.substring(0, 5) || ''}` : t('shiftTimeTbd')}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <div className="space-y-1">
                                  {/* 出勤・休み 切替ボタン */}
                                  <div className="grid grid-cols-2 gap-1">
                                    <button
                                      type="button"
                                      onClick={() => setShiftRequestsMap(prev => ({
                                        ...prev,
                                        [dateStr]: { type: 'working', startTime: prev[dateStr]?.startTime || '09:00', endTime: prev[dateStr]?.endTime || '18:00' }
                                      }))}
                                      className={`py-0.5 rounded text-[10px] font-bold transition cursor-pointer ${
                                        req?.type === 'working' ? 'bg-blue-600 text-white shadow-xs' : 'bg-gray-100 hover:bg-gray-200 text-gray-700'
                                      }`}
                                    >
                                      {t('btnWorkShort')}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setShiftRequestsMap(prev => ({
                                        ...prev,
                                        [dateStr]: { type: 'off', startTime: '', endTime: '' }
                                      }))}
                                      className={`py-0.5 rounded text-[10px] font-bold transition cursor-pointer ${
                                        req?.type === 'off' ? 'bg-rose-600 text-white shadow-xs' : 'bg-gray-100 hover:bg-gray-200 text-gray-700'
                                      }`}
                                    >
                                      {t('btnOffShort')}
                                    </button>
                                  </div>

                                  {/* 出勤時間入力 */}
                                  {req?.type === 'working' && (
                                    <div className="flex items-center gap-0.5 text-[9px] font-mono mt-0.5">
                                      <input
                                        type="time"
                                        value={req.startTime}
                                        onChange={(e) => setShiftRequestsMap(prev => ({
                                          ...prev,
                                          [dateStr]: { ...req, startTime: e.target.value }
                                        }))}
                                        className="w-1/2 p-0.5 border border-gray-300 rounded text-center bg-white"
                                      />
                                      <span>-</span>
                                      <input
                                        type="time"
                                        value={req.endTime}
                                        onChange={(e) => setShiftRequestsMap(prev => ({
                                          ...prev,
                                          [dateStr]: { ...req, endTime: e.target.value }
                                        }))}
                                        className="w-1/2 p-0.5 border border-gray-300 rounded text-center bg-white"
                                      />
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* 下部クリアボタン */}
                            {!confirmed && req && (
                              <button
                                type="button"
                                onClick={() => setShiftRequestsMap(prev => {
                                  const copy = { ...prev };
                                  delete copy[dateStr];
                                  return copy;
                                })}
                                className="text-[9px] text-gray-400 hover:text-rose-500 text-right cursor-pointer"
                              >
                                {t('btnCancelShort')}
                              </button>
                            )}
                          </div>
                        );
                      }

                      return cells;
                    })()}
                  </div>
                  </div>
                </div>

                {/* 最下部 一括提出 ＆ 取下げボタン */}
                <div className="flex flex-wrap justify-between items-center gap-3 mt-6 pt-4 border-t border-gray-100">
                  <p className="text-xs text-gray-500">
                    {t('shiftBottomNote')}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {Object.keys(shiftRequestsMap).length > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (!confirm(t('confirmWithdrawShift', { ym: shiftMonth }))) return;
                          try {
                            const [y, m] = shiftMonth.split('-');
                            const yNum = parseInt(y, 10);
                            const mNum = parseInt(m, 10);
                            const lastDay = new Date(yNum, mNum, 0).getDate();
                            const startOfMonthStr = `${y}-${m}-01`;
                            const endOfMonthStr = `${y}-${m}-${String(lastDay).padStart(2, '0')}`;
                            let deleteReqQuery = supabase
                              .from('leave_requests')
                              .delete()
                              .eq('user_id', user!.id)
                              .eq('type', 'シフト希望')
                              .gte('start_date', startOfMonthStr)
                              .lte('start_date', endOfMonthStr);
                            if (user?.tenant_id) {
                              deleteReqQuery = deleteReqQuery.eq('tenant_id', user.tenant_id);
                              await supabase
                                .from('advanced_shift_requests')
                                .delete()
                                .eq('tenant_id', user.tenant_id)
                                .eq('user_id', user.id)
                                .gte('target_date', startOfMonthStr)
                                .lte('target_date', endOfMonthStr);
                            }
                            await deleteReqQuery;
                            setShiftRequestsMap({});
                            alert(t('alertWithdrawShiftDone'));
                            fetchMyRequests();
                            fetchMyShifts();
                          } catch (e: any) {
                            alert(t('alertWithdrawShiftError') + e.message);
                          }
                        }}
                        className="bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 px-4 py-3 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-4 h-4 text-rose-600 shrink-0" />
                        {t('withdrawShiftBtn')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleSubmitShiftRequests}
                      disabled={isSubmittingShift}
                      className="bg-indigo-600 hover:bg-indigo-700 text-white px-8 py-3 rounded-xl text-sm font-black shadow-md transition flex items-center gap-2 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <CheckCircle className="w-5 h-5 shrink-0" />
                      {isSubmittingShift ? t('submittingShort') : t('submitShiftBottom')}
                    </button>
                  </div>
                </div>

              </div>
            </div>
          )}

          {activeTab === 'requests' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Left Form (2 cols) */}
              <div className="lg:col-span-2 bg-white rounded-xl shadow-sm border border-gray-200 p-6">
                <div className="flex items-center space-x-2 border-b pb-4 mb-6">
                  <FileText className="w-5 h-5 text-blue-600 shrink-0" />
                  <h2 className="text-lg font-bold text-gray-800">{t('reqFormTitle')}</h2>
                </div>

                <form className="space-y-6" onSubmit={handleApply}>
                  <div>
                    <label className="block text-sm font-bold text-gray-700 mb-1">{t('reqTypeLabel')}</label>
                    <select 
                      value={leaveType}
                      onChange={(e) => setLeaveType(e.target.value)}
                      className="block w-full pl-3 pr-10 py-2.5 text-base border-gray-300 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm rounded-lg border bg-white"
                    >
                      {leaveTypes.map(lt => (
                        <option key={lt.id} value={lt.name}>{translateLeaveType(lt.name, lang)}</option>
                      ))}
                      {leaveTypes.length === 0 && (
                        <>
                          <option value="有給休暇（全休）">{translateLeaveType('有給休暇（全休）', lang)}</option>
                          <option value="有給休暇（午前半休）">{translateLeaveType('有給休暇（午前半休）', lang)}</option>
                          <option value="有給休暇（午後半休）">{translateLeaveType('有給休暇（午後半休）', lang)}</option>
                          <option value="代休（全休）">{translateLeaveType('代休（全休）', lang)}</option>
                          <option value="代休（午前半休）">{translateLeaveType('代休（午前半休）', lang)}</option>
                          <option value="代休（午後半休）">{translateLeaveType('代休（午後半休）', lang)}</option>
                          <option value="特別休暇（慶弔など）">{translateLeaveType('特別休暇（慶弔など）', lang)}</option>
                          <option value="休職申請（私傷病・産休・育休）">{translateLeaveType('休職申請（私傷病・産休・育休）', lang)}</option>
                          <option value="復職申請">{translateLeaveType('復職申請', lang)}</option>
                        </>
                      )}
                      <option value="打刻修正">{translateLeaveType('打刻修正', lang)}</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-bold text-gray-700 mb-1">{leaveType === '打刻修正' ? t('reqTargetDate') : t('reqStartDate')}</label>
                      <input 
                        type="date" 
                        required 
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        className="block w-full px-3 py-2.5 border border-gray-300 rounded-lg shadow-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm" 
                      />
                    </div>
                    {leaveType === '打刻修正' ? (
                      <div className="flex space-x-2">
                        <div className="w-2/5">
                          <label className="block text-sm font-bold text-gray-700 mb-1">{t('reqPunchKind')}</label>
                          <select 
                            value={punchType}
                            onChange={(e) => setPunchType(e.target.value)}
                            className="block w-full px-2 py-2.5 border border-gray-300 rounded-lg shadow-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm bg-white"
                          >
                            <option value="出勤">{t('punchIn')}</option>
                            <option value="退勤">{t('punchOut')}</option>
                          </select>
                        </div>
                        <div className="w-3/5">
                          <label className="block text-sm font-bold text-gray-700 mb-1">{t('reqCorrectTime')}</label>
                          <input 
                            type="time" 
                            required 
                            value={punchTime}
                            onChange={(e) => setPunchTime(e.target.value)}
                            className="block w-full px-3 py-2.5 border border-gray-300 rounded-lg shadow-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm" 
                          />
                        </div>
                      </div>
                    ) : (
                      <div>
                        <label className="block text-sm font-bold text-gray-700 mb-1">{t('reqEndDate')}</label>
                        <input 
                          type="date" 
                          required 
                          value={endDate}
                          onChange={(e) => setEndDate(e.target.value)}
                          className="block w-full px-3 py-2.5 border border-gray-300 rounded-lg shadow-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm" 
                        />
                      </div>
                    )}
                  </div>

                  {leaveType === '打刻修正' && (
                    <div className="bg-blue-50/60 p-3 rounded-lg border border-blue-100">
                      <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                        <label className="text-sm font-bold text-gray-700">{t('reqBreakLabel')}</label>
                        <span className="text-xs text-blue-600">{t('reqBreakHint')}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input 
                          type="number" 
                          min="0"
                          max="360"
                          step="5"
                          value={punchBreakMins}
                          onChange={(e) => setPunchBreakMins(e.target.value)}
                          className="block w-24 px-3 py-2 border border-gray-300 rounded-lg shadow-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm bg-white" 
                          placeholder="60"
                        />
                        <span className="text-sm text-gray-600 font-medium">{t('unitMin')}</span>
                        <div className="flex items-center space-x-1 ml-1">
                          {['0', '45', '60', '90'].map(mins => (
                            <button
                              key={mins}
                              type="button"
                              onClick={() => setPunchBreakMins(mins)}
                              className={`px-2 py-1 text-xs font-semibold rounded border transition whitespace-nowrap ${punchBreakMins === mins ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'}`}
                            >
                              {mins}{t('unitMin')}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-sm font-bold text-gray-700 mb-1">{t('reqReasonLabel')}</label>
                    <textarea 
                      rows={3} 
                      required 
                      value={leaveReason}
                      onChange={(e) => setLeaveReason(e.target.value)}
                      className="block w-full px-3 py-2 border border-gray-300 rounded-lg shadow-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 sm:text-sm" 
                      placeholder={t('reqReasonPlaceholder')}
                    ></textarea>
                  </div>

                  <div>
                    <label className="block text-sm font-bold text-gray-700 mb-1">{t('reqAttachLabel')}</label>
                    <div className="mt-1 flex justify-center px-6 pt-5 pb-6 border-2 border-gray-300 border-dashed rounded-lg hover:bg-gray-50 transition cursor-pointer">
                      <div className="space-y-1 text-center">
                        <svg className="mx-auto h-12 w-12 text-gray-400" stroke="currentColor" fill="none" viewBox="0 0 48 48" aria-hidden="true">
                          <path d="M28 8H12a4 4 0 00-4 4v20m32-12v8m0 0v8a4 4 0 01-4 4H12a4 4 0 01-4-4v-4m32-4l-3.172-3.172a4 4 0 00-5.656 0L28 28M8 32l9.172-9.172a4 4 0 015.656 0L28 28m0 0l4 4m4-24h8m-4-4v8m-12 4h.02" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                        <div className="flex flex-wrap text-sm text-gray-600 justify-center">
                          <label htmlFor="file-upload" className="relative cursor-pointer bg-white rounded-md font-medium text-blue-600 hover:text-blue-500 focus-within:outline-none focus-within:ring-2 focus-within:ring-offset-2 focus-within:ring-blue-500">
                            <span>{t('reqSelectFile')}</span>
                            <input id="file-upload" name="file-upload" type="file" accept="image/*,.pdf" className="sr-only" onChange={handleFileUpload} />
                          </label>
                          <p className="pl-1">{t('reqOrDragDrop')}</p>
                        </div>
                        <p className="text-xs text-gray-500">{t('reqFileHint')}</p>
                      </div>
                    </div>
                    {compressedFile && (
                      <div className="mt-2 text-sm text-green-700 bg-green-50 p-3 rounded-lg border border-green-200 shadow-sm">
                        <p className="font-medium text-green-800 flex items-center">
                          <CheckCircle className="w-4 h-4 mr-1 shrink-0" />
                          {t('reqFileDone')}
                        </p>
                        <p className="mt-1 ml-5 text-gray-600 text-xs">{t('reqFileName')} {compressedFile.name}</p>
                        <p className="mt-0.5 ml-5 text-xs">{t('reqFileSize')} {compressedFile.originalSize} ➔ <span className="font-bold text-green-800">{compressedFile.compressedSize}</span></p>
                      </div>
                    )}
                  </div>

                  <button 
                    type="submit" 
                    disabled={isSubmittingLeave} 
                    className="w-full flex justify-center py-3 px-4 border border-transparent rounded-lg shadow-md text-base font-bold text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50 transition cursor-pointer"
                  >
                    {isSubmittingLeave ? t('reqSubmitting') : t('reqSubmitBtn')}
                  </button>
                </form>
              </div>

              {/* Right Side Column (Info & Recent History) */}
              <div className="space-y-6">
                {/* Leave Balance Quick Card */}
                {!customPolicy.hide_paid_leave_balance && (
                <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
                  <h3 className="text-sm font-bold text-gray-800 border-b pb-2 mb-3">{t('reqSideBalanceTitle')}</h3>
                  <div className="space-y-2.5">
                    <div className="flex justify-between items-center gap-2 bg-blue-50/70 p-2.5 rounded-lg border border-blue-100">
                      <span className="text-xs font-bold text-blue-900">{t('reqSideGranted')}</span>
                      <div className="inline-flex items-baseline gap-1 whitespace-nowrap shrink-0">
                        <span className="text-base font-black text-blue-700">{user?.paid_leave_balance || 0}</span>
                        <span className="text-xs font-bold text-blue-600">{t('unitDay')}</span>
                      </div>
                    </div>
                    <div className="flex justify-between items-center gap-2 bg-gray-50 p-2.5 rounded-lg border border-gray-100">
                      <span className="text-xs font-bold text-gray-700">{t('reqSideCarryover')}</span>
                      <div className="inline-flex items-baseline gap-1 whitespace-nowrap shrink-0">
                        <span className="text-base font-black text-gray-700">{user?.paid_leave_carryover || 0}</span>
                        <span className="text-xs font-bold text-gray-500">{t('unitDay')}</span>
                      </div>
                    </div>
                    <div className="flex justify-between items-center gap-2 bg-amber-50/70 p-2.5 rounded-lg border border-amber-100">
                      <span className="text-xs font-bold text-amber-900">{t('reqSideTaken')}</span>
                      <div className="inline-flex items-baseline gap-1 whitespace-nowrap shrink-0">
                        <span className="text-base font-black text-amber-700">{userTotalTakenLeaveDays}</span>
                        <span className="text-xs font-bold text-amber-600">{t('unitDay')}</span>
                      </div>
                    </div>
                    <div className="flex justify-between items-center gap-2 bg-emerald-50/60 p-2.5 rounded-lg border border-emerald-200">
                      <span className="text-xs font-black text-emerald-950">{t('reqSideRemaining')}</span>
                      <div className="inline-flex items-baseline gap-1 whitespace-nowrap shrink-0">
                        <span className="text-lg font-black text-emerald-700">
                          {Math.max(0, ((user?.paid_leave_balance || 0) + (user?.paid_leave_carryover || 0)) - userTotalTakenLeaveDays)}
                        </span>
                        <span className="text-xs font-bold text-emerald-600">{t('unitDay')}</span>
                      </div>
                    </div>
                  </div>
                </div>
                )}

                {/* Recent My Requests Card */}
                <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
                  <h3 className="text-sm font-bold text-gray-800 border-b pb-2 mb-3">{t('reqHistoryTitle')}</h3>
                  {myRecentRequests.length === 0 ? (
                    <p className="text-xs text-gray-400 py-4 text-center">{t('reqHistoryEmpty')}</p>
                  ) : (
                    <div className="space-y-3">
                      {myRecentRequests.map((req) => {
                        let badgeClass = "bg-yellow-100 text-yellow-800 border-yellow-200";
                        if (req.status === '承認') badgeClass = "bg-green-100 text-green-800 border-green-200";
                        else if (req.status === '却下') badgeClass = "bg-red-100 text-red-800 border-red-200";

                        return (
                          <div key={req.id} className="p-3 rounded-lg border border-gray-100 bg-gray-50/50 hover:bg-gray-50 transition text-xs">
                            <div className="flex justify-between items-center gap-2 mb-1">
                              <span className="font-bold text-gray-800 truncate">{translateLeaveType(req.type, lang)}</span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${badgeClass}`}>
                                  {translateRequestStatus(req.status, lang)}
                                </span>
                                {req.status === '申請中' && (
                                  <button
                                    onClick={() => handleCancelRequest(req.id, req.type)}
                                    className="text-[10px] text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 px-2 py-0.5 rounded-md font-bold transition cursor-pointer whitespace-nowrap"
                                  >
                                    {t('reqWithdrawBtn')}
                                  </button>
                                )}
                              </div>
                            </div>
                            <p className="text-gray-500 text-[11px]">
                              {req.start_date} {req.start_date !== req.end_date ? `～ ${req.end_date}` : ''}
                            </p>
                            {req.reason && (
                              <p className="text-gray-400 text-[11px] mt-1 line-clamp-1 truncate">
                                {t('reqReasonPrefix')} {req.reason.split('【シフトデータ')[0].trim()}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'approvals' && (
            <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden">
              <div className="p-4 border-b border-gray-200">
                <h2 className="text-lg font-medium">{t('approvalsTitle')}</h2>
              </div>
              <div className="p-4">
                {pendingApprovals.length === 0 ? (
                  <p className="text-gray-500 text-sm">{t('approvalsEmpty')}</p>
                ) : (
                  <ul className="divide-y divide-gray-200">
                    {pendingApprovals.map((req) => {
                      const isShiftReq = req.type === 'シフト希望';
                      const shiftSummaryMatch = isShiftReq ? req.reason?.match(/【([^】]+シフト希望提出[^】]*)】/) : null;
                      const summaryTitle = shiftSummaryMatch ? shiftSummaryMatch[1] : translateLeaveType(req.type, lang);
                      
                      return (
                        <li key={req.id} className="py-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-4 rounded-xl border border-gray-100 shadow-2xs hover:border-gray-200 transition mb-3">
                          <div className="space-y-1 max-w-xl">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={`px-2.5 py-0.5 rounded-full text-xs font-black whitespace-nowrap ${isShiftReq ? 'bg-indigo-100 text-indigo-800 border border-indigo-200' : 'bg-blue-100 text-blue-800'}`}>
                                {isShiftReq ? `🗓️ ${translateLeaveType('シフト希望', lang)}` : translateLeaveType(req.type, lang)}
                              </span>
                              <p className="text-sm font-bold text-gray-900">
                                {req.user?.name || '---'} ({req.user?.department || t('approvalsDeptUnset')})
                              </p>
                            </div>

                            <p className="text-xs font-bold text-slate-700">
                              {summaryTitle} ({t('approvalsPeriod')} {req.start_date} ～ {req.end_date})
                            </p>

                            {isShiftReq ? (
                              <details className="text-xs text-gray-600 bg-slate-50 p-2.5 rounded-lg border border-slate-200 mt-1 cursor-pointer">
                                <summary className="font-bold text-indigo-700 hover:text-indigo-900 select-none">
                                  {t('approvalsShiftDetail')}
                                </summary>
                                <div className="mt-2 text-[11px] font-mono whitespace-pre-wrap max-h-48 overflow-y-auto bg-white p-2 rounded border border-gray-200">
                                  {req.reason?.split('【シフトデータ')[0] || req.reason}
                                </div>
                              </details>
                            ) : (
                              <p className="text-xs text-gray-500 whitespace-pre-wrap">{t('reqReasonPrefix')} {req.reason || t('approvalsNoReason')}</p>
                            )}
                          </div>

                          <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                            <button
                              onClick={() => handleApprovalAction(req.id, '承認')}
                              className="flex items-center text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl shadow-sm transition cursor-pointer whitespace-nowrap"
                            >
                              <CheckCircle className="w-4 h-4 mr-1 shrink-0" />
                              {isShiftReq ? t('approvalsApproveShift') : t('approvalsApprove')}
                            </button>
                            <button
                              onClick={() => handleApprovalAction(req.id, '却下')}
                              className="flex items-center text-xs font-bold bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 px-3 py-2 rounded-xl transition cursor-pointer whitespace-nowrap"
                            >
                              <XCircle className="w-4 h-4 mr-1 shrink-0" />
                              {t('approvalsReject')}
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}

          {activeTab === 'rules_ai' && (
            <RulesAiAssistant tenantId={user?.tenant_id} userName={user?.name} />
          )}

          {activeTab === 'payslips' && user && (
            <UserPayslipView userId={user.id} userName={user.name} tenantId={user.tenant_id} />
          )}

        </div>
      </div>
    </div>
    
    {/* 📍 GPS位置情報エラー・不正打刻防止モーダル */}
    {gpsErrorModal?.isOpen && (
      <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-in fade-in">
        <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden border border-slate-200">
          <div className="p-5 bg-gradient-to-r from-rose-600 to-red-600 text-white flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                <MapPin className="w-5 h-5 text-white" />
              </div>
              <h3 className="font-black text-base">{t('gpsModalTitle')}</h3>
            </div>
            <button
              onClick={() => setGpsErrorModal(null)}
              className="text-white/80 hover:text-white cursor-pointer"
            >
              <XCircle className="w-6 h-6" />
            </button>
          </div>

          <div className="p-6 space-y-4 text-xs text-slate-700">
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-950 font-medium whitespace-pre-wrap leading-relaxed">
              {gpsErrorModal.message}
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5">
              <div className="font-black text-slate-900 text-xs flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                <span>{t('gpsModalGuideTitle')}</span>
              </div>
              <ul className="space-y-1.5 list-disc list-inside text-slate-600 font-medium text-[11px] leading-relaxed">
                <li>{t('gpsModalIphone')}</li>
                <li>{t('gpsModalAndroid')}</li>
                <li>{t('gpsModalReload')}</li>
              </ul>
            </div>

            <div className="text-[11px] text-slate-500">
              {t('gpsModalNote')}
            </div>

            <button
              type="button"
              onClick={() => setGpsErrorModal(null)}
              className="w-full py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-black text-xs transition shadow-md cursor-pointer"
            >
              {t('close')}
            </button>
          </div>
        </div>
      </div>
    )}

    {/* ❓ 使い方ガイドモーダル */}
    <HelpGuideModal 
      screenKey="attendance_user" 
      isOpen={isHelpOpen} 
      onClose={() => setIsHelpOpen(false)} 
    />
  </div>
  );
};

export default UserDashboard;
