import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { 
  DollarSign, ChevronLeft, ChevronRight,
  Edit3, CheckCircle2, Lock, Unlock, Printer, 
  Users, Sparkles, Loader2, X, FileSpreadsheet,
  Settings as SettingsIcon, Download, UserCheck, CreditCard, Building2, Save,
  ChevronDown, ChevronUp, Clock, Calendar, TrendingUp, MapPin, LayoutGrid, List, RotateCcw,
  ShieldCheck, Gift, Edit, Trash2, MessageSquare, Copy, AlertCircle
} from 'lucide-react';
import { OfficialPayslipDoc } from './OfficialPayslipDoc';
import { BonusPaymentReportModal } from './BonusPaymentReportModal';
import { MonthlyRevisionReportModal } from './MonthlyRevisionReportModal';
import { 
  detectMonthlyRevisionCandidates, 
  type MonthlyRevisionCandidate 
} from '../lib/monthlyRevisionEngine';
import { MonthlyRevisionDocMasterInspector } from './MonthlyRevisionDocMasterInspector';
import { 
  calculatePayroll, 
  type EmployeePayrollProfile, 
  type AttendanceSummary, 
  type PayrollSettings 
} from '../lib/payrollEngine';
import { PREFECTURES, getPrefectureRate, extractPrefectureCodeFromAddress, isNursingInsuranceApplicable, EMPLOYMENT_INSURANCE_RATES_R8 } from '../lib/socialInsurance';
import { 
  getLaborContractTemplateFromStorage, 
  saveLaborContractTemplateToStorage, 
  formatPayrollScheduleToText, 
  parsePayrollScheduleFromText 
} from '../lib/laborContractTemplate';
import {
  type AttendanceRoundingRules,
  DEFAULT_ROUNDING_RULES,
  fetchAttendanceRoundingRulesFromDb,
  calculateDailyAttendanceDetails,
  timeToMinutes
} from '../lib/attendanceRounding';
import {
  type LineIntegrationConfig,
  getTenantLineConfig,
  fetchTenantLineConfigFromDb,
  fetchStaffLineLinkMapFromDb,
  formatSingleStaffPayslipShareText,
  sendStaffPayslipLineMessages
} from '../lib/lineMessaging';
import { LineLinkModal } from './LineLinkModal';
import { PayrollAdvancedToolsPanel } from './PayrollAdvancedToolsPanel';
import { calculateUsedPaidLeaveDaysInPeriod } from '../lib/paidLeaveCalculation';

interface PayslipManagementProps {
  tenantId: string | null;
}

export interface Payslip {
  id?: string;
  tenant_id: string;
  user_id: string;
  year_month: string;
  payment_date: string;
  salary_type?: 'monthly' | 'hourly' | 'daily';
  
  work_days: number;
  actual_hours: number;
  overtime_hours: number;
  midnight_hours?: number;
  holiday_hours?: number;
  paid_leave_days: number;
  paid_leave_remaining?: number;
  absence_days: number;
  late_early_hours?: number;

  base_salary: number;
  hourly_wage?: number;
  overtime_allowance: number;
  midnight_allowance?: number;
  holiday_allowance?: number;
  position_allowance: number;
  qualification_allowance?: number;
  commuting_allowance: number;
  housing_allowance: number;
  family_allowance?: number;
  special_allowance: number;
  paid_leave_allowance?: number;
  prorated_applied?: boolean;
  proration_note?: string;
  custom_earnings?: Record<string, number>;
  custom_deductions?: Record<string, number>;
  absence_deduction?: number;
  late_early_deduction?: number;
  total_earnings: number;

  health_insurance: number;
  nursing_insurance: number;
  pension_insurance: number;
  employment_insurance: number;
  income_tax: number;
  resident_tax: number;
  other_deductions: number;
  total_deductions: number;

  net_salary: number;
  note: string;
  pdf_data_base64?: string;
  status: 'draft' | 'published';
  user?: any;
}

export const PayslipManagement: React.FC<PayslipManagementProps> = ({ tenantId }) => {
  const navigate = useNavigate();
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [employees, setEmployees] = useState<any[]>([]);
  const [payrollProfiles, setPayrollProfiles] = useState<Record<string, EmployeePayrollProfile>>({});
  const [payrollSettings, setPayrollSettings] = useState<PayrollSettings>({
    closing_day: 'end_of_month',
    payment_month: 'current',
    payment_day: '25',
    prefecture_code: '25', // デフォルト: 25 滋賀県
    employment_insurance_business_type: 'general',
    employment_insurance_rate: 0.005, // 令和8年度 一般: 5/1,000 (0.5%)
    employment_insurance_employer_rate: 0.0085, // 令和8年度 一般: 8.5/1,000 (0.85%)
    health_insurance_rate: 0.0494, // 滋賀県 9.88% の折半 4.94%
    nursing_insurance_rate: 0.008,
    pension_insurance_rate: 0.0915,
    rounding_method: 'floor'
  });
  const [roundingRules, setRoundingRules] = useState<AttendanceRoundingRules>(DEFAULT_ROUNDING_RULES);
  const [workSchedulePatterns, setWorkSchedulePatterns] = useState<any[]>([]);
  const [onboardingProfilesMap, setOnboardingProfilesMap] = useState<Record<string, any>>({});
  const [payslips, setPayslips] = useState<Payslip[]>([]);
  const [isMonthCalculated, setIsMonthCalculated] = useState(false);
  const [isInsuranceBarOpen, setIsInsuranceBarOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [tenantInfo, setTenantInfo] = useState<any>(null);

  // 🎌 日本の国民の祝日判定ヘルパー（内閣府公表基準・春分/秋分・ハッピーマンデー・振替休日対応）
  const isJapanesePublicHoliday = (dateStr: string): boolean => {
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!y || !m || !d) return false;

    const checkSingleDayHoliday = (year: number, month: number, day: number): boolean => {
      // 固定祝日
      if (month === 1 && day === 1) return true; // 元日
      if (month === 2 && day === 11) return true; // 建国記念の日
      if (month === 2 && day === 23 && year >= 2020) return true; // 天皇誕生日
      if (month === 4 && day === 29) return true; // 昭和の日
      if (month === 5 && (day === 3 || day === 4 || day === 5)) return true; // 憲法記念日・みどりの日・こどもの日
      if (month === 8 && day === 11 && year >= 2016) return true; // 山の日
      if (month === 11 && (day === 3 || day === 23)) return true; // 文化の日・勤労感謝の日

      // 春分の日・秋分の日（国立天文台略算式）
      const vernalEquinox = Math.floor(20.8431 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
      const autumnalEquinox = Math.floor(23.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
      if (month === 3 && day === vernalEquinox) return true;
      if (month === 9 && day === autumnalEquinox) return true;

      // ハッピーマンデー（第2月曜: 1月成人の日、10月スポーツの日 / 第3月曜: 7月海の日、9月敬老の日）
      const dt = new Date(year, month - 1, day);
      if (dt.getDay() === 1) {
        const nthMonday = Math.floor((day - 1) / 7) + 1;
        if ((month === 1 || month === 10) && nthMonday === 2) return true;
        if ((month === 7 || month === 9) && nthMonday === 3) return true;
      }
      return false;
    };

    if (checkSingleDayHoliday(y, m, d)) return true;

    // 振替休日判定（祝日が日曜日の場合、以降の最初の平日が振替休日）
    const curDate = new Date(y, m - 1, d);
    if (curDate.getDay() !== 0) {
      const checkPrev = new Date(y, m - 1, d);
      while (true) {
        checkPrev.setDate(checkPrev.getDate() - 1);
        const py = checkPrev.getFullYear();
        const pm = checkPrev.getMonth() + 1;
        const pd = checkPrev.getDate();
        if (checkSingleDayHoliday(py, pm, pd)) {
          if (checkPrev.getDay() === 0) return true;
        } else {
          break;
        }
      }
    }

    return false;
  };

  // 🕒 所定労働時間（始業・終業・休憩）の統一解決ヘルパー
  // 優先順位: ①当日の確定シフト ➔ ②個人の労働条件マスタ(employee_onboarding_profiles) ➔ ③所属部署の就業パターン(work_schedule_patterns) ➔ ④デフォルト(09:00〜18:00, 休憩60分)
  const resolveScheduledWorkTime = (
    user: any,
    dayShift: any,
    onbProfile: any,
    patterns: any[] = workSchedulePatterns
  ): { startTime: string; endTime: string; breakMinutes: number } => {
    const isWorkingShift = dayShift &&
      !dayShift.is_holiday &&
      dayShift.shift_type !== 'holiday' &&
      dayShift.shift_type !== 'off' &&
      dayShift.start_time &&
      dayShift.end_time &&
      !(dayShift.start_time.startsWith('00:00') && dayShift.end_time.startsWith('00:00'));

    // ① 当日の確定シフト
    if (isWorkingShift) {
      const sTime = String(dayShift.start_time).slice(0, 5);
      const eTime = String(dayShift.end_time).slice(0, 5);
      const bMins = dayShift.break_minutes ?? dayShift.break_time_minutes ?? onbProfile?.break_time_minutes ?? onbProfile?.break_minutes ?? 60;
      return { startTime: sTime, endTime: eTime, breakMinutes: Number(bMins) };
    }

    // ② 個人の労働条件マスタ (employee_onboarding_profiles)
    const onbStart = onbProfile?.start_time || onbProfile?.work_start_time;
    const onbEnd = onbProfile?.end_time || onbProfile?.work_end_time;
    if (onbStart && onbEnd) {
      const bMins = onbProfile?.break_time_minutes ?? onbProfile?.break_minutes ?? 60;
      return {
        startTime: String(onbStart).slice(0, 5),
        endTime: String(onbEnd).slice(0, 5),
        breakMinutes: Number(bMins)
      };
    }

    // ③ 所属部署の就業パターン (work_schedule_patterns)
    if (Array.isArray(patterns) && patterns.length > 0) {
      const dept = user?.department || onbProfile?.department;
      const matchedPattern =
        (dept ? patterns.find(p => p.target_department && p.target_department === dept) : null) ||
        patterns.find(p => !p.target_department) ||
        patterns[0];

      if (matchedPattern?.start_time && matchedPattern?.end_time) {
        return {
          startTime: String(matchedPattern.start_time).slice(0, 5),
          endTime: String(matchedPattern.end_time).slice(0, 5),
          breakMinutes: Number(matchedPattern.break_minutes ?? 60)
        };
      }
    }

    // ④ デフォルト
    return { startTime: '09:00', endTime: '18:00', breakMinutes: 60 };
  };

  // 📅 カレンダー・シフト連動の自動欠勤判定ヘルパー
  const calculateAutoDetectedAbsenceDays = (params: {
    startDateStr: string;
    endDateStr: string;
    isMonthly: boolean;
    realWorkDays: number;
    empAttendanceRecords: any[];
    empLeaveRequests: any[];
    empShifts: any[];
    joinDate?: string | null;
    resignationDate?: string | null;
    manualAbsenceDays?: number | null;
    companyCalendarSettings?: any;
  }): number => {
    const {
      startDateStr,
      endDateStr,
      isMonthly,
      realWorkDays,
      empAttendanceRecords,
      empLeaveRequests,
      empShifts,
      joinDate,
      resignationDate,
      manualAbsenceDays,
      companyCalendarSettings
    } = params;

    // 却下以外の有効な申請（承認済み or ステータス未設定）
    const activeLeaveReqs = (empLeaveRequests || []).filter(r =>
      r.status === '承認' || !r.status || r.status === 'approved'
    );

    // 明示的な「欠勤」申請の抽出
    const explicitAbsenceReqs = activeLeaveReqs.filter(r =>
      String(r.type || '').includes('欠勤') || String(r.leave_type || '').includes('欠勤')
    );

    // 有給・特別休暇等の承認済み休暇申請（欠勤・シフト希望・打刻修正を除く）
    const approvedNonAbsenceLeaves = activeLeaveReqs.filter(r => {
      const t = String(r.type || '');
      const lt = String(r.leave_type || '');
      return !t.includes('欠勤') && !lt.includes('欠勤') && t !== 'シフト希望' && t !== '打刻修正';
    });

    // ルール2: 打刻0件・休暇0件の月給社員の保護（タイムカード未運用・管理職・導入初月とみなし自動欠勤0日）
    if (isMonthly && realWorkDays === 0 && approvedNonAbsenceLeaves.length === 0) {
      if (explicitAbsenceReqs.length > 0) {
        let explicitDays = 0;
        explicitAbsenceReqs.forEach(req => {
          const s = new Date(req.start_date);
          const e = new Date(req.end_date || req.start_date);
          if (!isNaN(s.getTime()) && !isNaN(e.getTime())) {
            const cur = new Date(s);
            while (cur <= e) {
              const dStr = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`;
              if (dStr >= startDateStr && dStr <= endDateStr) explicitDays += 1;
              cur.setDate(cur.getDate() + 1);
            }
          } else {
            explicitDays += 1;
          }
        });
        return explicitDays;
      }
      // 管理者が手動で 1〜19日 等の欠勤日数を明示入力済みの場合はその値を維持（旧バグの自動20日は除外）
      if (typeof manualAbsenceDays === 'number' && manualAbsenceDays > 0 && manualAbsenceDays < 20) {
        return manualAbsenceDays;
      }
      return 0;
    }

    // 今日の日付（ローカル日付 YYYY-MM-DD）
    const nowLocal = new Date();
    const todayStr = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(nowLocal.getDate()).padStart(2, '0')}`;

    // その社員の確定出勤シフト（休日以外のシフト）
    const workingShifts = (empShifts || []).filter(s => {
      const isHoli = Boolean(
        s.is_holiday ||
        s.shift_type === 'holiday' ||
        s.shift_type === 'off' ||
        !s.start_time ||
        !s.end_time ||
        (String(s.start_time).startsWith('00:00') && String(s.end_time).startsWith('00:00'))
      );
      return !isHoli;
    });
    const hasRegisteredWorkingShifts = workingShifts.length > 0;
    const workingShiftDateSet = new Set(workingShifts.map(s => s.date || s.target_date || s.work_date));

    // 会社指定休日のセット
    const companySpecificHolidays = new Set<string>(
      Array.isArray(companyCalendarSettings?.company_holidays)
        ? companyCalendarSettings.company_holidays
        : Array.isArray(companyCalendarSettings?.custom_holidays)
        ? companyCalendarSettings.custom_holidays
        : []
    );

    // 出勤打刻がある日のセット
    const attendedDateSet = new Set(
      (empAttendanceRecords || [])
        .filter(r => Boolean(r.check_in_time || r.check_out_time))
        .map(r => r.date)
    );

    let autoDetectedAbsenceDays = 0;
    const [sY, sM, sD] = startDateStr.split('-').map(Number);
    const [eY, eM, eD] = endDateStr.split('-').map(Number);
    const cur = new Date(sY, sM - 1, sD);
    const endObj = new Date(eY, eM - 1, eD);

    while (cur <= endObj) {
      const dateStr = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`;

      // 入社前・退職後の日付は除外
      if (joinDate && dateStr < joinDate.slice(0, 10)) {
        cur.setDate(cur.getDate() + 1);
        continue;
      }
      if (resignationDate && dateStr > resignationDate.slice(0, 10)) {
        cur.setDate(cur.getDate() + 1);
        continue;
      }

      // 明示的な欠勤申請がその日にあるかチェック
      const hasExplicitAbsence = explicitAbsenceReqs.some(req => {
        const rs = req.start_date;
        const re = req.end_date || req.start_date;
        return rs <= dateStr && re >= dateStr;
      });

      if (hasExplicitAbsence) {
        autoDetectedAbsenceDays += 1;
        cur.setDate(cur.getDate() + 1);
        continue;
      }

      // ルール1: 今日より後の未来日は絶対に自動欠勤カウントしない
      if (dateStr > todayStr) {
        cur.setDate(cur.getDate() + 1);
        continue;
      }

      // ルール3: 勤務予定日の判定
      let isScheduledWorkDay = false;
      if (hasRegisteredWorkingShifts) {
        // 確定シフトが1件以上登録されている場合は、確定シフトが入っている日を勤務予定日とする
        isScheduledWorkDay = workingShiftDateSet.has(dateStr);
      } else if (isMonthly) {
        // 確定シフト未登録の月給社員は、会社の営業日（土日・日本の祝日・会社指定休日を除いた平日）を勤務予定日とする
        const dayOfWeek = cur.getDay();
        const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
        const isNationalHoliday = isJapanesePublicHoliday(dateStr);
        const isCompanyHoliday = companySpecificHolidays.has(dateStr);
        isScheduledWorkDay = !isWeekend && !isNationalHoliday && !isCompanyHoliday;
      }

      if (isScheduledWorkDay) {
        // ルール4: 出勤打刻が無く、かつ承認済みの有給・特別休暇等の申請も無い日をカウント
        const hasAttended = attendedDateSet.has(dateStr);
        const hasApprovedLeave = approvedNonAbsenceLeaves.some(req => {
          const rs = req.start_date;
          const re = req.end_date || req.start_date;
          return rs <= dateStr && re >= dateStr;
        });

        if (!hasAttended && !hasApprovedLeave) {
          autoDetectedAbsenceDays += 1;
        }
      }

      cur.setDate(cur.getDate() + 1);
    }

    return autoDetectedAbsenceDays;
  };

  // モーダル State
  const [profileModal, setProfileModal] = useState<{
    isOpen: boolean;
    user: any | null;
    profile: EmployeePayrollProfile;
  }>({
    isOpen: false,
    user: null,
    profile: getInitialProfile('', '')
  });

  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [bonusReportModalOpen, setBonusReportModalOpen] = useState(false);
  const [monthlyRevisionModalOpen, setMonthlyRevisionModalOpen] = useState(false);
  const [showMonthlyRevisionInspectorModal, setShowMonthlyRevisionInspectorModal] = useState(false);
  const [monthlyRevisionEligibleCandidates, setMonthlyRevisionEligibleCandidates] = useState<MonthlyRevisionCandidate[]>([]);
  const [allRecentPayslips, setAllRecentPayslips] = useState<Payslip[]>([]);

  const [editModal, setEditModal] = useState<{
    isOpen: boolean;
    data: Payslip;
  }>({
    isOpen: false,
    data: getInitialPayslipData('', '')
  });

  const [previewModal, setPreviewModal] = useState<{
    isOpen: boolean;
    payslip: Payslip | null;
  }>({
    isOpen: false,
    payslip: null
  });

  // 📱 公式LINE通知 & 個別手動配信 & ワンタイムPIN連携 State
  const [lineConfig, setLineConfig] = useState<LineIntegrationConfig>(() => getTenantLineConfig(tenantId));
  const [lineLinkMap, setLineLinkMap] = useState<Record<string, boolean>>({});
  const [dbLineLinkDetails, setDbLineLinkDetails] = useState<Record<string, { isLinked: boolean; lineDisplayName?: string; lineUserId?: string; lineLinkPin?: string }>>({});
  const [lineLinkModalState, setLineLinkModalState] = useState<{
    isOpen: boolean;
    userId: string;
    userName: string;
  }>({
    isOpen: false,
    userId: '',
    userName: ''
  });
  const [isSendingLine, setIsSendingLine] = useState(false);
  const [copyToast, setCopyToast] = useState<string | null>(null);
  const [manualShareModal, setManualShareModal] = useState<{
    isOpen: boolean;
    selectedUserId: string;
  }>({
    isOpen: false,
    selectedUserId: ''
  });

  // 🔒 月次勤怠締め確定State（勤怠管理とSSOTリアルタイム連動）
  const [attendanceClosingInfo, setAttendanceClosingInfo] = useState<{
    isClosed: boolean;
    closedAt: string | null;
    closedByName: string | null;
    notes: string;
  }>({
    isClosed: false,
    closedAt: null,
    closedByName: null,
    notes: ''
  });
  const [isProcessingAttendanceClosing, setIsProcessingAttendanceClosing] = useState(false);

  // 📋 未承認の休暇・打刻修正申請State
  const [pendingLeaveRequests, setPendingLeaveRequests] = useState<any[]>([]);
  const [isPendingRequestsModalOpen, setIsPendingRequestsModalOpen] = useState(false);
  const [isProcessingApproval, setIsProcessingApproval] = useState(false);

  // 🚨 勤怠打刻エラー・漏れリストState（誰の何日が漏れているか）
  const [attendanceErrors, setAttendanceErrors] = useState<{
    id?: string;
    userId: string;
    userName: string;
    date: string;
    dayOfWeekStr: string;
    errorType: '退勤打刻漏れ' | '出勤打刻漏れ';
    checkIn: string;
    checkOut: string;
    breakMinutes: number;
    note: string;
  }[]>([]);
  const [isAttendanceErrorsModalOpen, setIsAttendanceErrorsModalOpen] = useState(false);

  // 📅 勤怠出勤簿・タイムカード詳細モーダルState
  const [attendanceSheetModal, setAttendanceSheetModal] = useState<{
    isOpen: boolean;
    user: any | null;
    payslip: Payslip | null;
    records: any[];
    requests: any[];
    shifts: any[];
    loading: boolean;
  }>({
    isOpen: false,
    user: null,
    payslip: null,
    records: [],
    requests: [],
    shifts: [],
    loading: false
  });

  // 🕒 出勤簿内 打刻個別編集モーダルState
  const [attEditModal, setAttEditModal] = useState<{
    isOpen: boolean;
    userId: string;
    userName: string;
    date: string;
    dayOfWeekStr: string;
    recordId?: string | null;
    checkIn: string;
    checkOut: string;
    breakMinutes: number;
    note: string;
    errorType?: string;
    originalCheckIn?: string;
    originalCheckOut?: string;
  }>({
    isOpen: false,
    userId: '',
    userName: '',
    date: '',
    dayOfWeekStr: '',
    recordId: null,
    checkIn: '',
    checkOut: '',
    breakMinutes: 60,
    note: '',
    errorType: undefined,
    originalCheckIn: '',
    originalCheckOut: ''
  });

  // 勤怠・給与の内訳詳細アコーディオン展開中のユーザーID
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);

  // 表示モード（'table': 給与一覧表（初期表示） / 'card': 詳細カード）
  const [viewMode, setViewMode] = useState<'card' | 'table'>('table');

  const updateLocalStorageBackup = (payload: any) => {
    if (!payload.tenant_id) return;
    const localKey = `mf_payslips_${payload.tenant_id}`;
    const existingLocalStr = localStorage.getItem(localKey);
    let localList: any[] = [];
    if (existingLocalStr) {
      try { localList = JSON.parse(existingLocalStr); } catch { /* ignore */ }
    }
    localList = localList.filter(p => !(p.user_id === payload.user_id && p.year_month === payload.year_month));
    localList.push(payload);
    // savePayslipSafe (supabase.from('payslips')) 保存完了後のテナント別同期キャッシュ
    localStorage.setItem(localKey, JSON.stringify(localList));
  };

  const sanitizePayslipPayload = (payload: any) => {
    return {
      tenant_id: payload.tenant_id,
      user_id: payload.user_id,
      year_month: payload.year_month,
      payment_date: payload.payment_date || `${payload.year_month}-25`,
      salary_type: payload.salary_type || 'monthly',
      work_days: Number(payload.work_days || 0),
      actual_hours: Number(payload.actual_hours || 0),
      overtime_hours: Number(payload.overtime_hours || 0),
      midnight_hours: Number(payload.midnight_hours || 0),
      holiday_hours: Number(payload.holiday_hours || 0),
      paid_leave_days: Number(payload.paid_leave_days || 0),
      paid_leave_remaining: payload.paid_leave_remaining !== undefined && payload.paid_leave_remaining !== null
        ? Number(payload.paid_leave_remaining)
        : undefined,
      absence_days: Number(payload.absence_days || 0),
      late_early_hours: Number(payload.late_early_hours || 0),
      base_salary: Math.round(payload.base_salary || 0),
      hourly_wage: Math.round(payload.hourly_wage || 0),
      overtime_allowance: Math.round(payload.overtime_allowance || 0),
      midnight_allowance: Math.round(payload.midnight_allowance || 0),
      holiday_allowance: Math.round(payload.holiday_allowance || 0),
      position_allowance: Math.round(payload.position_allowance || 0),
      qualification_allowance: Math.round(payload.qualification_allowance || 0),
      housing_allowance: Math.round(payload.housing_allowance || 0),
      family_allowance: Math.round(payload.family_allowance || 0),
      commuting_allowance: Math.round(payload.commuting_allowance || 0),
      special_allowance: Math.round(payload.special_allowance || 0),
      paid_leave_allowance: Math.round(payload.paid_leave_allowance || 0),
      prorated_applied: Boolean(payload.prorated_applied),
      custom_earnings: payload.custom_earnings || {},
      custom_deductions: payload.custom_deductions || {},
      absence_deduction: Math.round(payload.absence_deduction || 0),
      late_early_deduction: Math.round(payload.late_early_deduction || 0),
      total_earnings: Math.round(payload.total_earnings || 0),
      health_insurance: Math.round(payload.health_insurance || 0),
      nursing_insurance: Math.round(payload.nursing_insurance || 0),
      pension_insurance: Math.round(payload.pension_insurance || 0),
      employment_insurance: Math.round(payload.employment_insurance || 0),
      income_tax: Math.round(payload.income_tax || 0),
      resident_tax: Math.round(payload.resident_tax || 0),
      other_deductions: Math.round(payload.other_deductions || 0),
      total_deductions: Math.round(payload.total_deductions || 0),
      net_salary: Math.round(payload.net_salary || 0),
      note: payload.note || '今月も勤務お疲れ様でした。',
      status: payload.status || 'draft',
      updated_at: new Date().toISOString()
    };
  };

  // 400エラー（UNIQUE制約不足や旧カラムスキーマ）を完全防護するセーフ保存
  const savePayslipSafe = async (rawPayload: any) => {
    const fullPayload = sanitizePayslipPayload(rawPayload);
    // 旧スキーマ対応用（新カラムを除外したペイロード）
    const { 
      salary_type: _salary_type, 
      hourly_wage: _hourly_wage, 
      paid_leave_remaining: _paid_leave_remaining,
      paid_leave_allowance: _paid_leave_allowance,
      prorated_applied: _prorated_applied,
      custom_earnings: _custom_earnings,
      custom_deductions: _custom_deductions,
      absence_deduction: _absence_deduction, 
      late_early_deduction: _late_early_deduction, 
      special_allowance: _special_allowance, 
      position_allowance: _position_allowance, 
      qualification_allowance: _qualification_allowance, 
      housing_allowance: _housing_allowance, 
      family_allowance: _family_allowance, 
      ...legacyPayload 
    } = fullPayload as any;

    try {
      // 1. まず完全版で upsert を試行
      const { error: upsertErr } = await supabase
        .from('payslips')
        .upsert(fullPayload, { onConflict: 'tenant_id,user_id,year_month' });

      if (!upsertErr) {
        updateLocalStorageBackup(fullPayload);
        return true;
      }

      // 2. UNIQUE制約未設定等の場合は、完全版 (fullPayload) のまま既存レコードの select + update / insert を試行
      const { data: existRow } = await supabase
        .from('payslips')
        .select('id')
        .eq('tenant_id', fullPayload.tenant_id)
        .eq('user_id', fullPayload.user_id)
        .eq('year_month', fullPayload.year_month)
        .maybeSingle();

      if (existRow?.id) {
        const { error: fullUpdateErr } = await supabase
          .from('payslips')
          .update(fullPayload)
          .eq('id', existRow.id);
        if (!fullUpdateErr) {
          updateLocalStorageBackup(fullPayload);
          return true;
        }
      } else {
        const { error: fullInsertErr } = await supabase
          .from('payslips')
          .insert([fullPayload]);
        if (!fullInsertErr) {
          updateLocalStorageBackup(fullPayload);
          return true;
        }
      }

      // 3. カラム未存在エラー（旧DBスキーマ環境）の場合のみ、レガシー対応版でフォールバック保存
      if (existRow?.id) {
        const { error: updateErr } = await supabase
          .from('payslips')
          .update(legacyPayload)
          .eq('id', existRow.id);
        if (updateErr) {
          console.warn('Payslip update fallback error:', updateErr.message);
          updateLocalStorageBackup(fullPayload);
          return false;
        }
      } else {
        const { error: insertErr } = await supabase
          .from('payslips')
          .insert([legacyPayload]);
        if (insertErr) {
          console.warn('Payslip insert fallback error:', insertErr.message);
          updateLocalStorageBackup(fullPayload);
          return false;
        }
      }

      updateLocalStorageBackup(fullPayload);
      return true;
    } catch (e) {
      console.warn('savePayslipSafe exception:', e);
      updateLocalStorageBackup(fullPayload);
      return false;
    }
  };

  // 明細個別編集モーダル内：入力した日数・時間から金額・保険・税金を0秒自動再計算
  const handleAutoRecalcInEditModal = () => {
    const d = editModal.data;
    const prof = payrollProfiles[d.user_id] || getInitialProfile(tenantId || '', d.user_id);
    const activePref = payrollSettings.prefecture_code || tenantInfo?.prefecture_code || '25';
    const [yStr, mStr] = (d.year_month || currentYearMonth).split('-');
    const calc = calculatePayroll(
      {
        ...prof,
        salary_type: prof.salary_type || d.salary_type || 'monthly',
        hourly_wage: prof.hourly_wage || d.hourly_wage || 0,
        special_allowance: Number(d.special_allowance || 0),
        custom_earnings: d.custom_earnings || {},
        custom_deductions: d.custom_deductions || {}
      },
      {
        work_days: Number(d.work_days || 0),
        actual_hours: Number(d.actual_hours || 0),
        overtime_hours: Number(d.overtime_hours || 0),
        midnight_hours: Number(d.midnight_hours || 0),
        holiday_hours: Number(d.holiday_hours || 0),
        paid_leave_days: Number(d.paid_leave_days || 0),
        absence_days: Number(d.absence_days || 0),
        late_early_hours: Number(d.late_early_hours || 0)
      },
      {
        ...payrollSettings,
        prefecture_code: activePref,
        target_year: parseInt(yStr, 10) || currentMonth.getFullYear(),
        target_month: parseInt(mStr, 10) || (currentMonth.getMonth() + 1),
        year_month: d.year_month || currentYearMonth
      }
    );

    setEditModal(prev => ({
      ...prev,
      data: {
        ...prev.data,
        ...calc,
        special_allowance: Number(d.special_allowance || 0),
        paid_leave_remaining: prev.data.paid_leave_remaining
      }
    }));
  };

  // 明細の個別編集保存
  const handleSaveEditedPayslip = async (data: Payslip) => {
    if (!tenantId) return;
    setIsSaving(true);
    try {
      const customEarnTotal = Object.values(data.custom_earnings || {}).reduce((s, v) => s + (Number(v) || 0), 0);
      const totalEarnings = Math.max(0, 
        (data.base_salary || 0) + 
        (data.paid_leave_allowance || 0) +
        (data.overtime_allowance || 0) + 
        (data.midnight_allowance || 0) + 
        (data.holiday_allowance || 0) + 
        (data.position_allowance || 0) + 
        (data.qualification_allowance || 0) + 
        (data.housing_allowance || 0) + 
        (data.family_allowance || 0) + 
        (data.commuting_allowance || 0) + 
        (data.special_allowance || 0) +
        customEarnTotal - 
        (data.absence_deduction || 0) - 
        (data.late_early_deduction || 0)
      );

      const totalDeductions = (
        (data.health_insurance || 0) + 
        (data.nursing_insurance || 0) + 
        (data.pension_insurance || 0) + 
        (data.employment_insurance || 0) + 
        (data.income_tax || 0) + 
        (data.resident_tax || 0) + 
        (data.other_deductions || 0)
      );

      const netSalary = Math.max(0, totalEarnings - totalDeductions);

      const payload = {
        ...data,
        tenant_id: tenantId,
        total_earnings: totalEarnings,
        total_deductions: totalDeductions,
        net_salary: netSalary,
        updated_at: new Date().toISOString()
      };

      await savePayslipSafe(payload);

      alert('給与明細の変更を保存しました！');
      setEditModal(prev => ({ ...prev, isOpen: false }));
      await fetchData();
    } catch (err: any) {
      console.error('Save edited payslip error:', err);
      alert('保存に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  function getInitialProfile(tId: string, uId: string): EmployeePayrollProfile {
    return {
      tenant_id: tId,
      user_id: uId,
      salary_type: 'monthly',
      base_salary: 0,
      hourly_wage: 0,
      position_allowance: 0,
      qualification_allowance: 0,
      housing_allowance: 0,
      family_allowance: 0,
      commuting_type: 'monthly',
      commuting_daily_amount: 0,
      commuting_allowance: 0,
      commuting_taxable: false,
      fixed_overtime_hours: 0,
      fixed_overtime_allowance: 0,
      dependents_count: 0,
      birth_date: '',
      health_insurance_enabled: true,
      health_standard_monthly_remuneration: null,
      nursing_insurance_enabled: null,
      pension_insurance_enabled: true,
      pension_standard_monthly_remuneration: null,
      employment_insurance_enabled: true,
      resident_tax_monthly: 0,
      tax_bracket: 'kou',
      bank_name: '',
      branch_name: '',
      account_type: 'ordinary',
      account_number: '',
      account_holder: ''
    };
  }

  function getInitialPayslipData(userId: string, targetMonth: string): Payslip {
    const defaultPayDate = `${targetMonth}-25`;
    return {
      tenant_id: tenantId || '',
      user_id: userId,
      year_month: targetMonth,
      payment_date: defaultPayDate,
      salary_type: 'monthly',
      work_days: 0,
      actual_hours: 0,
      overtime_hours: 0,
      midnight_hours: 0,
      holiday_hours: 0,
      paid_leave_days: 0,
      absence_days: 0,
      late_early_hours: 0,
      base_salary: 0,
      overtime_allowance: 0,
      midnight_allowance: 0,
      holiday_allowance: 0,
      position_allowance: 0,
      qualification_allowance: 0,
      commuting_allowance: 0,
      housing_allowance: 0,
      family_allowance: 0,
      special_allowance: 0,
      absence_deduction: 0,
      late_early_deduction: 0,
      total_earnings: 0,
      health_insurance: 0,
      nursing_insurance: 0,
      pension_insurance: 0,
      employment_insurance: 0,
      income_tax: 0,
      resident_tax: 0,
      other_deductions: 0,
      total_deductions: 0,
      net_salary: 0,
      note: '今月も勤務お疲れ様でした。',
      status: 'draft'
    };
  }

  const currentYearMonth = `${currentMonth.getFullYear()}-${(currentMonth.getMonth() + 1).toString().padStart(2, '0')}`;

  const fetchData = async () => {
    if (!tenantId) return;
    setIsLoading(true);
    try {
      // 1. 会社情報取得 (tenants & LocalStorage SSOT)
      const { data: tData } = await supabase.from('tenants').select('*').eq('id', tenantId).maybeSingle();
      
      let companyAddress = tData?.address || '';
      if (!companyAddress) {
        try {
          const rawLocal = localStorage.getItem(`company_basic_settings_${tenantId}`) || 
                           localStorage.getItem(`company_settings_${tenantId}`);
          if (rawLocal) {
            const parsed = JSON.parse(rawLocal);
            companyAddress = parsed.address || '';
          }
        } catch {}
      }

      // 住所から都道府県コード（滋賀県 = '25' 等）をスマート自動検出！
      const detectedPrefCode = extractPrefectureCodeFromAddress(companyAddress) || 
                               (companyAddress?.includes('滋賀') ? '25' : null) || 
                               '13'; // デフォルト東京都
      setTenantInfo({ ...tData, address: companyAddress || '', prefecture_code: detectedPrefCode });

      // 2. 給与基本設定取得
      const { data: setRow } = await supabase.from('payroll_settings').select('*').eq('tenant_id', tenantId).maybeSingle();
      
      // 旧デフォルトの '13' (東京) が残っている場合でも、会社住所が滋賀県なら '25' (滋賀県) を優先適用！
      let activePrefCode = setRow?.prefecture_code;
      if (!activePrefCode || activePrefCode === '13') {
        activePrefCode = detectedPrefCode || '25';
      }
      const prefRateData = getPrefectureRate(activePrefCode);

      // 労働契約書テンプレートとのSSOT連動
      const contractTpl = getLaborContractTemplateFromStorage(tenantId);
      const parsedFromContract = parsePayrollScheduleFromText(
        contractTpl.closing_day_text || '毎月末日', 
        contractTpl.payment_day_text || '当月25日（金融機関振込）'
      );

      const resolvedDeductionSettings =
        setRow?.deduction_settings ||
        tData?.payroll_common_settings?.deduction_settings ||
        undefined;
      const resolvedCustomItems =
        setRow?.custom_payroll_items ||
        tData?.payroll_common_settings?.custom_payroll_items ||
        [];
      const resolvedZenginSettings =
        setRow?.zengin_settings ||
        tData?.payroll_common_settings?.zengin_settings ||
        undefined;

      if (setRow) {
        setPayrollSettings({
          closing_day: setRow.closing_day || parsedFromContract.closing_day || 'end_of_month',
          payment_month: setRow.payment_month || parsedFromContract.payment_month || 'current',
          payment_day: setRow.payment_day || parsedFromContract.payment_day || '25',
          prefecture_code: activePrefCode,
          employment_insurance_rate: setRow.employment_insurance_rate ?? 0.006,
          health_insurance_rate: Number((prefRateData.healthRate / 2).toFixed(5)),
          nursing_insurance_rate: setRow.nursing_insurance_rate ?? 0.008,
          pension_insurance_rate: setRow.pension_insurance_rate ?? 0.0915,
          rounding_method: setRow.rounding_method || 'floor',
          deduction_settings: resolvedDeductionSettings,
          custom_payroll_items: resolvedCustomItems,
          zengin_settings: resolvedZenginSettings
        });
      } else {
        setPayrollSettings(prev => ({
          ...prev,
          closing_day: parsedFromContract.closing_day || 'end_of_month',
          payment_month: parsedFromContract.payment_month || 'current',
          payment_day: parsedFromContract.payment_day || '25',
          prefecture_code: activePrefCode,
          health_insurance_rate: Number((prefRateData.healthRate / 2).toFixed(5)),
          deduction_settings: resolvedDeductionSettings,
          custom_payroll_items: resolvedCustomItems,
          zengin_settings: resolvedZenginSettings
        }));
      }

      // ⚙️ 現場即応 打刻丸めルールの取得（実DB SSOT対応）
      const loadedRules = await fetchAttendanceRoundingRulesFromDb(tenantId);
      setRoundingRules(loadedRules);

      // 📱 LINE通知設定 & 実DBスタッフ連携状態を同期取得（SSOT）
      try {
        const lineCfg = await fetchTenantLineConfigFromDb(tenantId);
        if (lineCfg) setLineConfig(lineCfg);
        const dbLinkDetails = await fetchStaffLineLinkMapFromDb(tenantId);
        setDbLineLinkDetails(dbLinkDetails);
        const boolMap: Record<string, boolean> = {};
        Object.entries(dbLinkDetails).forEach(([uid, info]) => {
          boolMap[uid] = info.isLinked;
        });
        setLineLinkMap(boolMap);
      } catch (lineErr) {
        console.warn('LINE config fetch error:', lineErr);
      }

      // 3. 従業員一覧取得
      const { data: uData } = await supabase
        .from('users')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('name');
      const usersList = uData || [];
      setEmployees(usersList);

      // 4. 【大元マスタ SSOT】入退社労務プロファイル取得 (employee_onboarding_profiles) & 勤務時間パターン取得 (work_schedule_patterns)
      let onbList: any[] = [];
      try {
        const { data: oData } = await supabase
          .from('employee_onboarding_profiles')
          .select('*')
          .eq('tenant_id', tenantId);
        onbList = oData || [];
      } catch (e) {
        console.warn('employee_onboarding_profiles fetch error:', e);
      }
      const onbMap = new Map(onbList.map(o => [o.user_id, o]));
      const onbObjMap: Record<string, any> = {};
      onbList.forEach(o => { if (o.user_id) onbObjMap[o.user_id] = o; });
      setOnboardingProfilesMap(onbObjMap);

      let loadedPatterns: any[] = [];
      try {
        const { data: patData } = await supabase
          .from('work_schedule_patterns')
          .select('*')
          .eq('tenant_id', tenantId);
        loadedPatterns = patData || [];
        setWorkSchedulePatterns(loadedPatterns);
      } catch (e) {
        console.warn('work_schedule_patterns fetch error:', e);
      }

      // 5. 従業員給与プロファイル取得 (employee_payroll_profiles)
      let profList: any[] = [];
      try {
        const { data: profData } = await supabase
          .from('employee_payroll_profiles')
          .select('*')
          .eq('tenant_id', tenantId);
        profList = profData || [];
      } catch (e) {
        console.warn('employee_payroll_profiles fetch error:', e);
      }
      const payMap = new Map(profList.map(p => [p.user_id, p]));

      // 5.5 【大元提出書類 SSOT】扶養控除等申告書等の取得 (employee_document_submissions)
      let subList: any[] = [];
      try {
        const { data: sData } = await supabase
          .from('employee_document_submissions')
          .select('*')
          .eq('tenant_id', tenantId);
        subList = sData || [];
      } catch (e) {
        console.warn('employee_document_submissions fetch error:', e);
      }
      const userSubMap = new Map<string, any[]>();
      const nameSubMap = new Map<string, any[]>();
      subList.forEach(s => {
        if (s.user_id) {
          if (!userSubMap.has(s.user_id)) userSubMap.set(s.user_id, []);
          userSubMap.get(s.user_id)!.push(s);
        }
        const sName = (s.data?.name || s.user_name || '').replace(/\s+/g, '');
        if (sName) {
          if (!nameSubMap.has(sName)) nameSubMap.set(sName, []);
          nameSubMap.get(sName)!.push(s);
        }
      });
      
      const profileMap: Record<string, EmployeePayrollProfile> = {};

      // 大元労務マスタ（SSOT）を起点として各従業員の給与プロファイルを完全構築！
      usersList.forEach(u => {
        const onb: any = onbMap.get(u.id);
        const pay: any = payMap.get(u.id);

        let localBackup: any = null;
        try {
          const raw = localStorage.getItem(`employee_master_backup_${u.id}`);
          if (raw) localBackup = JSON.parse(raw);
        } catch {}

        const bDate = onb?.birth_date || u.birth_date || pay?.birth_date || localBackup?.birth_date || '';
        const jDate = onb?.join_date || u.join_date || localBackup?.join_date || pay?.join_date || '';
        const rDate = onb?.resignation_date || u.resignation_date || localBackup?.resignation_date || pay?.resignation_date || '';
        
        // 提出書類からの扶養親族数の自動抽出（大元SSOT: ユーザーID ＋ 氏名完全照合）
        const cleanUName = (u.name || '').replace(/\s+/g, '');
        const uSubs = userSubMap.get(u.id) || [];
        const nSubs = nameSubMap.get(cleanUName) || [];
        const combinedSubs = [...uSubs, ...nSubs];
        const depSub = combinedSubs.find(s => s.document_type === 'dependents_form' || s.document_type === 'tax_withholding');
        const depDoc = depSub?.data || {};
        const subDepCount = depDoc.dependents_count !== undefined 
          ? Number(depDoc.dependents_count) 
          : (Array.isArray(depDoc.dependents) ? depDoc.dependents.length : undefined);
        // 扶養親族数の解決（SSOT絶対原則：大元労務マスタ > 提出書類 > ローカルバックアップ > 給与マスタ > 0）
        const resolvedDepCount = (onb?.dependents_count !== undefined && onb?.dependents_count !== null)
          ? Number(onb.dependents_count)
          : (subDepCount !== undefined 
              ? Number(subDepCount) 
              : ((localBackup?.dependents_count !== undefined && localBackup?.dependents_count !== null)
                  ? Number(localBackup.dependents_count)
                  : (pay?.dependents_count ?? 0)));
        const resolvedHasSpouse = onb?.has_spouse ?? localBackup?.has_spouse ?? pay?.has_spouse ?? false;

        // 最新の給与プロファイル（ローカルストレージ改定データを含む）
        let localPayProfile: any = null;
        try {
          const rawPay = localStorage.getItem(`payroll_profiles_${tenantId}`);
          if (rawPay) {
            const parsedPay = JSON.parse(rawPay);
            localPayProfile = parsedPay[u.id];
          }
        } catch {}

        // 給与形態：給与マスタ > 労務マスタ > バックアップ > 雇用形態判定
        const salType = pay?.salary_type || localPayProfile?.salary_type || onb?.salary_type || localBackup?.salary_type || (u.employment_type === 'part-time' ? 'hourly' : 'monthly');
        // 基本給：給与マスタ（最新改定） > ローカル給与 > 労務マスタ > バックアップ > 0
        const bSalary = pay?.base_salary ?? localPayProfile?.base_salary ?? onb?.base_salary ?? localBackup?.base_salary ?? 0;
        // 時給：給与マスタ > ローカル給与 > 労務マスタ > バックアップ > 0
        const hWage = pay?.hourly_wage ?? localPayProfile?.hourly_wage ?? onb?.hourly_wage ?? localBackup?.hourly_wage ?? 0;
        // 役職手当
        const posAllow = pay?.position_allowance ?? localPayProfile?.position_allowance ?? onb?.position_allowance ?? localBackup?.position_allowance ?? 0;
        // 資格手当
        const qualAllow = pay?.qualification_allowance ?? localPayProfile?.qualification_allowance ?? onb?.qualification_allowance ?? localBackup?.qualification_allowance ?? 0;
        // 住宅手当
        const houseAllow = pay?.housing_allowance ?? localPayProfile?.housing_allowance ?? onb?.housing_allowance ?? localBackup?.housing_allowance ?? 0;
        // 家族手当
        const famAllow = pay?.family_allowance ?? localPayProfile?.family_allowance ?? onb?.family_allowance ?? localBackup?.family_allowance ?? 0;
        // 通勤手当支給区分（月額定期 / 1日実費 / 支給なし）
        const comType: 'monthly' | 'daily' | 'none' = pay?.commuting_type || localPayProfile?.commuting_type || onb?.commuting_type || localBackup?.commuting_type || (salType === 'hourly' ? 'daily' : 'monthly');
        // 1日あたりの往復交通費（実費）
        const comDailyAmount = pay?.commuting_daily_amount ?? localPayProfile?.commuting_daily_amount ?? onb?.commuting_daily_amount ?? localBackup?.commuting_daily_amount ?? 0;
        // 通勤手当（月額定期代）
        const comAllow = pay?.commuting_allowance ?? localPayProfile?.commuting_allowance ?? onb?.commuting_allowance ?? localBackup?.commuting_allowance ?? 0;

        // 銀行口座情報（SSOT: バックアップ > 労務マスタ > 給与マスタ）
        const bName = localBackup?.bank_name || onb?.bank_name || pay?.bank_name || '';
        const brName = localBackup?.branch_name || onb?.branch_name || pay?.branch_name || '';
        const accType = localBackup?.account_type || onb?.account_type || pay?.account_type || 'ordinary';
        const accNum = localBackup?.account_number || onb?.account_number || pay?.account_number || '';
        const accHolder = localBackup?.account_holder || onb?.account_holder || pay?.account_holder || u.name || '';

        profileMap[u.id] = {
          tenant_id: tenantId,
          user_id: u.id,
          salary_type: salType,
          base_salary: bSalary,
          hourly_wage: hWage,
          position_allowance: posAllow,
          qualification_allowance: qualAllow,
          housing_allowance: houseAllow,
          family_allowance: famAllow,
          commuting_type: comType,
          commuting_daily_amount: comDailyAmount,
          commuting_allowance: comAllow,
          commuting_taxable: pay?.commuting_taxable ?? false,
          fixed_overtime_hours: pay?.fixed_overtime_hours ?? 0,
          fixed_overtime_allowance: pay?.fixed_overtime_allowance ?? 0,
          dependents_count: resolvedDepCount,
          has_spouse: resolvedHasSpouse,
          birth_date: bDate,
          join_date: jDate || null,
          resignation_date: rDate || null,
          health_insurance_enabled: onb?.health_insurance_joined ?? pay?.health_insurance_enabled ?? localBackup?.health_insurance_joined ?? true,
          health_standard_monthly_remuneration: pay?.health_standard_monthly_remuneration ?? onb?.health_standard_monthly_remuneration ?? localPayProfile?.health_standard_monthly_remuneration ?? localBackup?.health_standard_monthly_remuneration ?? null,
          nursing_insurance_enabled: pay?.nursing_insurance_enabled ?? null,
          pension_insurance_enabled: onb?.pension_insurance_joined ?? pay?.pension_insurance_enabled ?? localBackup?.pension_insurance_joined ?? true,
          pension_standard_monthly_remuneration: pay?.pension_standard_monthly_remuneration ?? onb?.pension_standard_monthly_remuneration ?? localPayProfile?.pension_standard_monthly_remuneration ?? localBackup?.pension_standard_monthly_remuneration ?? null,
          employment_insurance_enabled: onb?.employment_insurance_joined ?? pay?.employment_insurance_enabled ?? localBackup?.employment_insurance_joined ?? true,
          resident_tax_monthly: pay?.resident_tax_monthly ?? onb?.resident_tax_monthly ?? localBackup?.resident_tax_monthly ?? 0,
          resident_tax_details: pay?.resident_tax_details ?? onb?.resident_tax_details ?? localBackup?.resident_tax_details ?? {},
          tax_bracket: pay?.tax_bracket || localPayProfile?.tax_bracket || localBackup?.tax_bracket || 'kou',
          scheduled_daily_hours: Number(pay?.scheduled_daily_hours ?? localPayProfile?.scheduled_daily_hours ?? onb?.scheduled_daily_hours ?? localBackup?.scheduled_daily_hours ?? 8) || 8,
          bank_name: bName,
          branch_name: brName,
          account_type: accType,
          account_number: accNum,
          account_holder: accHolder
        };
      });
      setPayrollProfiles(profileMap);

      // 5. 当月の給与明細取得
      let combinedPayslips: any[] = [];

      try {
        const { data: pData, error: pErr } = await supabase
          .from('payslips')
          .select('*')
          .eq('tenant_id', tenantId)
          .eq('year_month', currentYearMonth);
        if (!pErr && pData) {
          combinedPayslips = [...pData];
        }
      } catch (dbErr) {
        console.warn('Supabase payslips fetch:', dbErr);
      }

      // LocalStorage からのマージ（オフライン/バックアップ対応）
      const localKey = `mf_payslips_${tenantId}`;
      const storedLocal = localStorage.getItem(localKey);
      if (storedLocal) {
        try {
          const parsedLocal: any[] = JSON.parse(storedLocal);
          const monthLocal = parsedLocal.filter(p => p.year_month === currentYearMonth);
          monthLocal.forEach(lp => {
            if (!combinedPayslips.some(cp => cp.user_id === lp.user_id && cp.year_month === lp.year_month)) {
              combinedPayslips.push(lp);
            }
          });
        } catch (e) {
          console.error('LocalStorage parse error:', e);
        }
      }

      setIsMonthCalculated(combinedPayslips.length > 0);

      // 締め日設定に基づく当月の集計期間算出
      const targetYear = currentMonth.getFullYear();
      const targetMonth = currentMonth.getMonth() + 1;
      let monthStartDate = `${targetYear}-${targetMonth.toString().padStart(2, '0')}-01`;
      let monthEndDate = new Date(targetYear, targetMonth, 0).toISOString().split('T')[0];

      if (setRow?.closing_day === '20' || payrollSettings.closing_day === '20') {
        const prevM = targetMonth === 1 ? 12 : targetMonth - 1;
        const prevY = targetMonth === 1 ? targetYear - 1 : targetYear;
        monthStartDate = `${prevY}-${prevM.toString().padStart(2, '0')}-21`;
        monthEndDate = `${targetYear}-${targetMonth.toString().padStart(2, '0')}-20`;
      } else if (setRow?.closing_day === '25' || payrollSettings.closing_day === '25') {
        const prevM = targetMonth === 1 ? 12 : targetMonth - 1;
        const prevY = targetMonth === 1 ? targetYear - 1 : targetYear;
        monthStartDate = `${prevY}-${prevM.toString().padStart(2, '0')}-26`;
        monthEndDate = `${targetYear}-${targetMonth.toString().padStart(2, '0')}-25`;
      }

      // 当月の実際の打刻データ取得 (attendance_records)
      let attRecords: any[] = [];
      try {
        const { data: aData } = await supabase
          .from('attendance_records')
          .select('*')
          .eq('tenant_id', tenantId)
          .gte('date', monthStartDate)
          .lte('date', monthEndDate);
        if (aData) attRecords = aData;
      } catch (aErr) {
        console.warn('attendance_records fetch error:', aErr);
      }

      // 有給申請データ取得 (leave_requests: 全期間・残日数算出用 ＆ 当月分・勤怠集計用)
      let allLeaveReqs: any[] = [];
      try {
        const { data: lData } = await supabase
          .from('leave_requests')
          .select('*')
          .eq('tenant_id', tenantId)
          .neq('type', 'シフト希望')
          .neq('type', '打刻修正');
        if (lData) allLeaveReqs = lData;
      } catch (lErr) {
        console.warn('leave_requests fetch error:', lErr);
      }
      // 期間またぎ連休申請も正確に捕捉
      const leaveReqs = allLeaveReqs.filter(r => 
        (r.end_date || r.start_date) >= monthStartDate && r.start_date <= monthEndDate
      );

      // 当月のシフト予定データ取得 (advanced_shifts と shifts の両方を取得してマージ)
      let shiftsList: any[] = [];
      try {
        const [advRes, legRes] = await Promise.all([
          supabase
            .from('advanced_shifts')
            .select('*')
            .eq('tenant_id', tenantId)
            .gte('target_date', monthStartDate)
            .lte('target_date', monthEndDate),
          supabase
            .from('shifts')
            .select('*')
            .eq('tenant_id', tenantId)
            .gte('work_date', monthStartDate)
            .lte('work_date', monthEndDate)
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
        shiftsList = Array.from(mergedMap.values());
      } catch (sErr) {
        console.warn('shifts fetch error:', sErr);
      }

      // 🔒 勤怠締めステータス取得 (attendance_monthly_closings)
      let closeInfo = { isClosed: false, closedAt: null as string | null, closedByName: null as string | null, notes: '' };
      const ymStr = `${targetYear}-${String(targetMonth).padStart(2, '0')}`;
      try {
        const { data: cData } = await supabase.from('attendance_monthly_closings')
          .select('*')
          .eq('tenant_id', tenantId)
          .eq('year_month', ymStr)
          .maybeSingle();

        if (cData && cData.status === 'closed') {
          const closedUser = usersList.find(u => u.id === cData.closed_by);
          closeInfo = {
            isClosed: true,
            closedAt: cData.closed_at,
            closedByName: closedUser?.name || '全社管理者',
            notes: cData.notes || ''
          };
          localStorage.setItem(`attendance_closing_${tenantId}_${ymStr}`, JSON.stringify(closeInfo));
        } else if (cData && cData.status === 'open') {
          localStorage.removeItem(`attendance_closing_${tenantId}_${ymStr}`);
        } else {
          const raw = localStorage.getItem(`attendance_closing_${tenantId}_${ymStr}`);
          if (raw) closeInfo = JSON.parse(raw);
        }
      } catch (cErr) {
        console.warn('attendance_monthly_closings fetch error:', cErr);
      }
      setAttendanceClosingInfo(closeInfo);

      // 📋 当月対象の未承認申請取得 (leave_requests: status === '申請中' & type !== 'シフト希望')
      try {
        const { data: pReqs } = await supabase
          .from('leave_requests')
          .select('*')
          .eq('tenant_id', tenantId)
          .eq('status', '申請中')
          .neq('type', 'シフト希望')
          .gte('start_date', monthStartDate)
          .lte('start_date', monthEndDate);
        setPendingLeaveRequests(pReqs || []);
      } catch (pErr) {
        console.warn('pending leave requests fetch error:', pErr);
      }

      // 🚨 打刻エラー（未退勤・未出勤）の自動検出（誰のどの日が漏れているか）
      const dayNames = ['日', '月', '火', '水', '木', '金', '土'];
      const errorsList: any[] = [];
      attRecords.forEach(r => {
        const emp = usersList.find(u => u.id === r.user_id);
        const uName = emp?.name || '従業員';
        const dObj = new Date(r.date);
        const dayOfWeekStr = isNaN(dObj.getTime()) ? '' : dayNames[dObj.getDay()];

        if (r.check_in_time && !r.check_out_time) {
          errorsList.push({
            id: r.id,
            userId: r.user_id,
            userName: uName,
            date: r.date,
            dayOfWeekStr,
            errorType: '退勤打刻漏れ',
            checkIn: r.check_in_time.slice(0, 5),
            checkOut: '',
            breakMinutes: r.break_minutes || 60,
            note: r.note || ''
          });
        } else if (!r.check_in_time && r.check_out_time) {
          errorsList.push({
            id: r.id,
            userId: r.user_id,
            userName: uName,
            date: r.date,
            dayOfWeekStr,
            errorType: '出勤打刻漏れ',
            checkIn: '',
            checkOut: r.check_out_time.slice(0, 5),
            breakMinutes: r.break_minutes || 60,
            note: r.note || ''
          });
        }
      });
      errorsList.sort((a, b) => b.date.localeCompare(a.date));
      setAttendanceErrors(errorsList);

      // 6. 各従業員の給与明細を大元労務マスタ（SSOT）に基づいて完全最新化
      const prefRateDataLatest = getPrefectureRate(activePrefCode);
      const latestPayrollSettings: any = {
        prefecture_code: activePrefCode,
        employment_insurance_rate: setRow?.employment_insurance_rate || payrollSettings.employment_insurance_rate || prefRateDataLatest.employmentRate || 0.006,
        health_insurance_rate: Number((prefRateDataLatest.healthRate / 2).toFixed(5)),
        nursing_insurance_rate: setRow?.nursing_insurance_rate ?? 0.008,
        pension_insurance_rate: setRow?.pension_insurance_rate ?? 0.0915,
        rounding_method: setRow?.rounding_method || 'floor',
        deduction_settings: resolvedDeductionSettings,
        custom_payroll_items: resolvedCustomItems,
        zengin_settings: resolvedZenginSettings,
        target_month: currentMonth.getMonth() + 1,
        target_year: currentMonth.getFullYear(),
        year_month: currentYearMonth
      };

      const finalPayslips = usersList.map(u => {
        const prof = profileMap[u.id];
        const existingSlip = combinedPayslips.find(cp => cp.user_id === u.id);
        const onbProfile = onbMap.get(u.id);

        // 実際の勤怠打刻（attendance_records）の集計
        const empAtt = attRecords.filter(r => r.user_id === u.id);
        const empReqs = leaveReqs.filter(r => 
          r.user_id === u.id && 
          (r.status === '承認' || !r.status || r.status === 'approved') &&
          (r.type?.includes('有給') || r.type?.includes('年休') || r.leave_type?.includes('有給') || r.reason?.includes('有給'))
        );

        let realWorkDays = 0;
        let realActualMins = 0;
        let realOvertimeMins = 0;
        let realMidnightMins = 0;
        let realHolidayHours = 0;
        let realLateEarlyMins = 0;

        if (empAtt.length > 0) {
          realWorkDays = empAtt.filter(r => r.check_in_time).length;
          empAtt.forEach(r => {
            if (r.check_in_time && r.check_out_time) {
              const dayShift = shiftsList.find(s => s.user_id === u.id && s.date === r.date);
              const resolvedSched = resolveScheduledWorkTime(u, dayShift, onbProfile, loadedPatterns);
              const schedStart = resolvedSched.startTime;
              const schedEnd = resolvedSched.endTime;

              // 現場即応 打刻丸めエンジンによる高精度集計（出勤簿と完全一致）
              const details = calculateDailyAttendanceDetails(
                r.check_in_time,
                r.check_out_time,
                r.break_minutes,
                schedStart,
                schedEnd,
                resolvedSched.breakMinutes,
                roundingRules
              );

              // 🛡️ 休日労働判定（労基法第35条・第37条第1項準拠）
              const recDate = new Date(r.date);
              const isSunday = !isNaN(recDate.getTime()) && recDate.getDay() === 0;
              const isHoliday = Boolean(
                r.is_holiday || 
                r.status === '休日出勤' || 
                r.status?.includes('休日') ||
                dayShift?.is_holiday ||
                dayShift?.shift_type === 'holiday' ||
                (!dayShift && isSunday)
              );

              if (isHoliday) {
                // 法定休日労働: 実労働時間は休日労働時間として集計（1.35倍割増手当対象）
                realHolidayHours += Number((details.actualWorkMinutes / 60).toFixed(2));
                realActualMins += details.actualWorkMinutes;
              } else {
                realActualMins += details.actualWorkMinutes;
                if (r.overtime_minutes && r.overtime_minutes > 0) {
                  realOvertimeMins += r.overtime_minutes;
                } else {
                  realOvertimeMins += details.overtimeMinutes;
                }

                // 遅刻・早退集計（猶予バッファ考慮・平日所定労働のみ対象）
                if (details.isLate) {
                  const inM = timeToMinutes(r.check_in_time);
                  const sM = timeToMinutes(schedStart);
                  if (inM !== null && sM !== null && inM > sM) {
                    realLateEarlyMins += (inM - sM);
                  }
                }
                if (details.isEarlyLeave) {
                  const outM = timeToMinutes(r.check_out_time);
                  const eM = timeToMinutes(schedEnd);
                  if (outM !== null && eM !== null && outM < eM) {
                    realLateEarlyMins += (eM - outM);
                  }
                }
              }

              // 深夜時間（22:00〜翌5:00）: 丸め補正後の出退勤時刻を基準に集計
              if (details.roundedCheckIn && details.roundedCheckOut) {
                const rIn = timeToMinutes(details.roundedCheckIn) || 0;
                let rOut = timeToMinutes(details.roundedCheckOut) || 0;
                if (rOut < rIn) rOut += 24 * 60;
                for (let m = rIn; m < rOut; m++) {
                  const h = Math.floor(m / 60) % 24;
                  if (h >= 22 || h < 5) realMidnightMins++;
                }
              }
            }
          });
        }

        const realActualHours = realActualMins > 0 ? Number((realActualMins / 60).toFixed(1)) : 0;
        const realOvertimeHours = realOvertimeMins > 0 ? Number((realOvertimeMins / 60).toFixed(1)) : 0;
        const realMidnightHours = realMidnightMins > 0 ? Number((realMidnightMins / 60).toFixed(1)) : 0;
        const realLateEarlyHours = realLateEarlyMins > 0 ? Number((realLateEarlyMins / 60).toFixed(1)) : 0;
        const realHolidayHoursVal = Number(realHolidayHours.toFixed(1));
        const realPaidLeaveDays = calculateUsedPaidLeaveDaysInPeriod(empReqs, monthStartDate, monthEndDate);

        // 有給残日数（今年度付与分 + 前年度繰越分 - 累計消化日数【有給台帳と100%完全一致】）
        const userAllReqs = allLeaveReqs.filter(r => r.user_id === u.id);
        const userTotalUsed = calculateUsedPaidLeaveDaysInPeriod(userAllReqs);

        const curBal = Number(u.paid_leave_balance || 0);
        const carryBal = Number(u.paid_leave_carryover || 0);
        const hasLeaveData = (u.paid_leave_balance !== undefined && u.paid_leave_balance !== null) || 
                             (u.paid_leave_carryover !== undefined && u.paid_leave_carryover !== null);
        const userTotalGranted = hasLeaveData ? (curBal + carryBal) : 0;
        const userTotalLeaveBal = Math.max(0, userTotalGranted - userTotalUsed);

        // 🛡️ 1. 確定公開済み（status === 'published'）の明細は確定SSOTとして保護し、勝手に再計算上書きしない
        if (existingSlip && existingSlip.status === 'published') {
          return {
            ...existingSlip,
            tenant_id: tenantId,
            user_id: u.id,
            year_month: currentYearMonth,
            salary_type: existingSlip.salary_type || prof?.salary_type || 'monthly',
            hourly_wage: existingSlip.hourly_wage ?? prof?.hourly_wage ?? 0,
            paid_leave_remaining: existingSlip.paid_leave_remaining !== undefined && existingSlip.paid_leave_remaining !== null
              ? Number(existingSlip.paid_leave_remaining)
              : userTotalLeaveBal,
            user: u
          };
        }

        // 🛡️ 2. タイムカード打刻が0件のとき、既に「一括入力」や「個別編集」で保存済みの日数・時間があれば先祖返り（0リセット）を遮断して引き継ぐ
        const hasRealPunches = empAtt.length > 0;
        const hasSavedManualAttendance = !hasRealPunches && existingSlip && (
          Number(existingSlip.work_days || 0) > 0 ||
          Number(existingSlip.actual_hours || 0) > 0 ||
          Number(existingSlip.overtime_hours || 0) > 0 ||
          Number(existingSlip.midnight_hours || 0) > 0 ||
          Number(existingSlip.holiday_hours || 0) > 0 ||
          Number(existingSlip.paid_leave_days || 0) > 0 ||
          Number(existingSlip.late_early_hours || 0) > 0
        );

        const isMonthlyProf = prof?.salary_type === 'monthly' || (!prof?.salary_type && u.employment_type !== 'part-time');
        const effectiveWorkDays = hasSavedManualAttendance ? Number(existingSlip.work_days || 0) : realWorkDays;
        const effectiveActualHours = hasSavedManualAttendance ? Number(existingSlip.actual_hours || 0) : realActualHours;
        const effectiveOvertimeHours = hasSavedManualAttendance ? Number(existingSlip.overtime_hours || 0) : realOvertimeHours;
        const effectiveMidnightHours = hasSavedManualAttendance ? Number(existingSlip.midnight_hours || 0) : realMidnightHours;
        const effectiveHolidayHours = hasSavedManualAttendance ? Number(existingSlip.holiday_hours || 0) : realHolidayHoursVal;
        const effectiveLeaveDays = hasSavedManualAttendance
          ? (Number(existingSlip.paid_leave_days || 0) || realPaidLeaveDays)
          : realPaidLeaveDays;
        const effectiveLateEarlyHours = hasSavedManualAttendance ? Number(existingSlip.late_early_hours || 0) : realLateEarlyHours;

        const autoDetectedAbsenceDays = calculateAutoDetectedAbsenceDays({
          startDateStr: monthStartDate,
          endDateStr: monthEndDate,
          isMonthly: isMonthlyProf,
          realWorkDays: effectiveWorkDays,
          empAttendanceRecords: empAtt,
          empLeaveRequests: leaveReqs.filter(r => r.user_id === u.id),
          empShifts: shiftsList.filter(s => s.user_id === u.id),
          joinDate: prof?.join_date || u.join_date || onbProfile?.join_date,
          resignationDate: prof?.resignation_date || u.resignation_date || onbProfile?.resignation_date,
          manualAbsenceDays: existingSlip?.absence_days,
          companyCalendarSettings: tData?.work_calendar_settings
        });
        const defaultAbsenceDays = existingSlip?.absence_days !== undefined && existingSlip?.absence_days !== null
          ? Number(existingSlip.absence_days)
          : autoDetectedAbsenceDays;

        const attSummary: AttendanceSummary = {
          work_days: effectiveWorkDays,
          actual_hours: effectiveActualHours,
          overtime_hours: effectiveOvertimeHours,
          midnight_hours: effectiveMidnightHours,
          holiday_hours: effectiveHolidayHours,
          paid_leave_days: effectiveLeaveDays,
          absence_days: defaultAbsenceDays,
          late_early_hours: effectiveLateEarlyHours
        };

        // 保存済みカスタム支給・控除・特別手当を引き継いで最新給与計算を実行
        const savedSpecialAllowance = Number(existingSlip?.special_allowance || 0);
        const savedCustomEarnings = existingSlip?.custom_earnings || prof?.custom_earnings || {};
        const savedCustomDeductions = existingSlip?.custom_deductions || prof?.custom_deductions || {};

        const calculated = calculatePayroll(
          {
            ...prof,
            special_allowance: savedSpecialAllowance,
            custom_earnings: savedCustomEarnings,
            custom_deductions: savedCustomDeductions
          },
          attSummary,
          latestPayrollSettings
        );

        // 個別編集されたその他控除・住民税（保存済みがあれば）を反映して差引支給額を調整
        const savedCustomDedSum = Object.values(savedCustomDeductions).reduce((s: number, v: any) => s + (Number(v) || 0), 0);
        const savedOtherDeductions = existingSlip?.other_deductions !== undefined && existingSlip?.other_deductions !== null
          ? Math.max(Number(existingSlip.other_deductions), savedCustomDedSum)
          : (calculated.other_deductions || 0);
        const savedResidentTax = existingSlip && existingSlip.id && !String(existingSlip.id).startsWith('draft_') && existingSlip.resident_tax !== undefined && existingSlip.resident_tax !== null && calculated.total_earnings > 0
          ? Number(existingSlip.resident_tax)
          : (calculated.resident_tax || 0);

        const adjustedTotalEarnings = Math.max(0, calculated.total_earnings || 0);
        const adjustedTotalDeductions = adjustedTotalEarnings === 0
          ? savedOtherDeductions
          : (
              (calculated.health_insurance || 0) +
              (calculated.nursing_insurance || 0) +
              (calculated.pension_insurance || 0) +
              (calculated.employment_insurance || 0) +
              (calculated.income_tax || 0) +
              savedResidentTax +
              savedOtherDeductions
            );
        const adjustedNetSalary = Math.max(0, adjustedTotalEarnings - adjustedTotalDeductions);

        return {
          id: existingSlip?.id || `draft_${u.id}_${currentYearMonth}`,
          tenant_id: tenantId,
          user_id: u.id,
          year_month: currentYearMonth,
          payment_date: existingSlip?.payment_date || `${currentYearMonth}-25`,
          paid_leave_remaining: existingSlip?.paid_leave_remaining !== undefined && existingSlip?.paid_leave_remaining !== null 
            ? Number(existingSlip.paid_leave_remaining) 
            : userTotalLeaveBal,
          ...calculated,
          special_allowance: savedSpecialAllowance,
          resident_tax: savedResidentTax,
          other_deductions: savedOtherDeductions,
          custom_earnings: savedCustomEarnings,
          custom_deductions: savedCustomDeductions,
          total_earnings: adjustedTotalEarnings,
          total_deductions: adjustedTotalDeductions,
          net_salary: adjustedNetSalary,
          note: existingSlip?.note || '今月も勤務お疲れ様でした。',
          status: existingSlip?.status || 'draft',
          user: u
        };
      });

      setPayslips(finalPayslips);

      // 過去確定給与明細から随時改定（月変）自動判定を実行
      try {
        const { data: recentSlips } = await supabase
          .from('payslips')
          .select('*')
          .eq('tenant_id', tenantId)
          .order('year_month', { ascending: false })
          .limit(300);

        const slipsForDetection: Payslip[] = (recentSlips && recentSlips.length > 0)
          ? recentSlips
          : finalPayslips;

        setAllRecentPayslips(slipsForDetection);

        const detected = detectMonthlyRevisionCandidates({
          revisionYearMonth: currentYearMonth,
          employees: usersList,
          payrollProfiles: profileMap,
          allPayslips: slipsForDetection
        });
        const eligible = detected.filter(c => c.isEligible);
        setMonthlyRevisionEligibleCandidates(eligible);
      } catch (mrErr) {
        console.warn('Monthly revision detection error:', mrErr);
      }
    } catch (e) {
      console.error('Error fetching payslips:', e);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, currentMonth]);

  // 前月・次月・今月切り替え
  const handlePrevMonth = () => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1));
  const handleNextMonth = () => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));
  const handleCurrentMonth = () => setCurrentMonth(new Date());

  // 勤怠実績から当月の給与を一括自動計算
  const handleAutoGenerateFromAttendance = async () => {
    if (!tenantId || employees.length === 0) return;

    setIsSaving(true);
    try {
      // 締め日設定に基づく集計期間算出
      const year = currentMonth.getFullYear();
      const month = currentMonth.getMonth() + 1;
      let startDate = `${year}-${month.toString().padStart(2, '0')}-01`;
      let endDate = new Date(year, month, 0).toISOString().split('T')[0];

      if (payrollSettings.closing_day === '20') {
        const prevM = month === 1 ? 12 : month - 1;
        const prevY = month === 1 ? year - 1 : year;
        startDate = `${prevY}-${prevM.toString().padStart(2, '0')}-21`;
        endDate = `${year}-${month.toString().padStart(2, '0')}-20`;
      } else if (payrollSettings.closing_day === '25') {
        const prevM = month === 1 ? 12 : month - 1;
        const prevY = month === 1 ? year - 1 : year;
        startDate = `${prevY}-${prevM.toString().padStart(2, '0')}-26`;
        endDate = `${year}-${month.toString().padStart(2, '0')}-25`;
      }

      // 1. 当月の打刻データ取得 (attendance_records)
      const { data: attData } = await supabase
        .from('attendance_records')
        .select('*')
        .eq('tenant_id', tenantId)
        .gte('date', startDate)
        .lte('date', endDate);

      // 2. 当月の確定シフトデータ取得 (advanced_shifts と shifts の両方をマージ取得)
      const [advShiftRes, legShiftRes] = await Promise.all([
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
          .lte('work_date', endDate)
      ]);
      const advShifts = (advShiftRes.data || []).map((s: any) => ({
        ...s,
        date: s.date || s.target_date,
        work_date: s.date || s.target_date
      }));
      const legShifts = (legShiftRes.data || []).map((s: any) => ({
        ...s,
        date: s.work_date || s.date,
        work_date: s.work_date || s.date
      }));
      const shiftMap = new Map<string, any>();
      legShifts.forEach((s: any) => {
        if (s.user_id && s.date) shiftMap.set(`${s.user_id}_${s.date}`, s);
      });
      advShifts.forEach((s: any) => {
        if (s.user_id && s.date) shiftMap.set(`${s.user_id}_${s.date}`, s);
      });

      // 3. 有給申請データ取得 (leave_requests: 全期間・残日数算出用 ＆ 当月分・勤怠集計用)
      const { data: reqData } = await supabase
        .from('leave_requests')
        .select('*')
        .eq('tenant_id', tenantId)
        .neq('type', 'シフト希望')
        .neq('type', '打刻修正');

      const records = attData || [];
      const shifts = Array.from(shiftMap.values());
      const allRequests = reqData || [];
      const requests = allRequests.filter(r => (r.end_date || r.start_date) >= startDate && r.start_date <= endDate);

      const activePrefecture = payrollSettings.prefecture_code || tenantInfo?.prefecture_code || '25';

      for (const emp of employees) {
        const empRecords = records.filter(r => r.user_id === emp.id);
        const empShifts = shifts.filter(s => s.user_id === emp.id);
        const empOnb = onboardingProfilesMap[emp.id];

        let workDays = 0;
        let actualMins = 0;
        let overtimeMins = 0;
        let midnightMins = 0;
        let holidayHours = 0;
        let lateEarlyMins = 0;

        if (empRecords.length > 0) {
          // ① 打刻実績データが存在する場合
          workDays = empRecords.filter(r => r.check_in_time).length;
          empRecords.forEach(r => {
            if (r.check_in_time && r.check_out_time) {
              const dayShift = empShifts.find(s => s.date === r.date);
              const resolvedSched = resolveScheduledWorkTime(emp, dayShift, empOnb, workSchedulePatterns);
              const schedStart = resolvedSched.startTime;
              const schedEnd = resolvedSched.endTime;

              // 現場即応 打刻丸めエンジンによる高精度集計（出勤簿と完全一致）
              const details = calculateDailyAttendanceDetails(
                r.check_in_time,
                r.check_out_time,
                r.break_minutes,
                schedStart,
                schedEnd,
                resolvedSched.breakMinutes,
                roundingRules
              );

              // 🛡️ 休日労働判定（労基法第35条・第37条第1項準拠）
              const recDate = new Date(r.date);
              const isSunday = !isNaN(recDate.getTime()) && recDate.getDay() === 0;
              const isHoliday = Boolean(
                r.is_holiday || 
                r.status === '休日出勤' || 
                r.status?.includes('休日') ||
                dayShift?.is_holiday ||
                dayShift?.shift_type === 'holiday' ||
                (!dayShift && isSunday)
              );

              if (isHoliday) {
                holidayHours += Number((details.actualWorkMinutes / 60).toFixed(2));
                actualMins += details.actualWorkMinutes;
              } else {
                actualMins += details.actualWorkMinutes;
                if (r.overtime_minutes && r.overtime_minutes > 0) {
                  overtimeMins += r.overtime_minutes;
                } else {
                  overtimeMins += details.overtimeMinutes;
                }

                // 遅刻・早退集計（猶予バッファ考慮・平日所定労働のみ対象）
                if (details.isLate) {
                  const inM = timeToMinutes(r.check_in_time);
                  const sM = timeToMinutes(schedStart);
                  if (inM !== null && sM !== null && inM > sM) {
                    lateEarlyMins += (inM - sM);
                  }
                }
                if (details.isEarlyLeave) {
                  const outM = timeToMinutes(r.check_out_time);
                  const eM = timeToMinutes(schedEnd);
                  if (outM !== null && eM !== null && outM < eM) {
                    lateEarlyMins += (eM - outM);
                  }
                }
              }

              // 深夜時間（22:00〜翌5:00）: 丸め補正後の出退勤時刻を基準に集計
              if (details.roundedCheckIn && details.roundedCheckOut) {
                const rIn = timeToMinutes(details.roundedCheckIn) || 0;
                let rOut = timeToMinutes(details.roundedCheckOut) || 0;
                if (rOut < rIn) rOut += 24 * 60;
                for (let m = rIn; m < rOut; m++) {
                  const h = Math.floor(m / 60) % 24;
                  if (h >= 22 || h < 5) midnightMins++;
                }
              }
            }
          });
        } else if (empShifts.length > 0) {
          // ② 打刻がまだないが確定シフトが存在する場合
          workDays = empShifts.filter(s => !s.is_holiday && s.shift_type !== 'holiday' && s.start_time && s.end_time).length;
          empShifts.forEach(s => {
            if (s.start_time && s.end_time && !s.is_holiday && s.shift_type !== 'holiday') {
              const [inH, inM] = s.start_time.split(':').map(Number);
              const [outH, outM] = s.end_time.split(':').map(Number);
              let inTotal = inH * 60 + inM;
              let outTotal = outH * 60 + outM;
              if (outTotal < inTotal) outTotal += 24 * 60;

              const total = Math.max(0, outTotal - inTotal);
              // 労基法第34条準拠（6時間超で45分、8時間超で60分）
              const breakM = total > 480 ? 60 : (total > 360 ? 45 : 0);
              const work = Math.max(0, total - breakM);
              actualMins += work;
              overtimeMins += Math.max(0, work - 480);

              // 🌙 シフト予定からの深夜時間集計（22:00〜翌05:00・労基法第37条4項）
              let shiftNightMins = 0;
              for (let m = inTotal; m < outTotal; m++) {
                const h = Math.floor(m / 60) % 24;
                if (h >= 22 || h < 5) shiftNightMins++;
              }
              if (breakM > 0 && total > 0 && shiftNightMins > 0) {
                const nightRatio = shiftNightMins / total;
                shiftNightMins = Math.max(0, Math.round(shiftNightMins - breakM * nightRatio));
              }
              midnightMins += shiftNightMins;
            }
          });
        }


        // 有給休暇日数集計（複数日申請や半休0.5日も正確に算出）
        const empRequests = requests.filter(r => 
          r.user_id === emp.id && 
          (r.status === '承認' || !r.status || r.status === 'approved') &&
          (r.type?.includes('有給') || r.type?.includes('年休') || r.leave_type?.includes('有給') || r.reason?.includes('有給'))
        );
        const paidLeaveDays = calculateUsedPaidLeaveDaysInPeriod(empRequests, startDate, endDate);

        // 従業員の給与マスタプロファイル
        const existingProf = payrollProfiles[emp.id];
        
        let localBackup: any = null;
        try {
          const raw = localStorage.getItem(`employee_master_backup_${emp.id}`);
          if (raw) localBackup = JSON.parse(raw);
        } catch {}

        const empBirthDate = existingProf?.birth_date || emp.birth_date || localBackup?.birth_date || null;
        const empJoinDate = existingProf?.join_date || emp.join_date || localBackup?.join_date || null;
        const empResignationDate = existingProf?.resignation_date || emp.resignation_date || localBackup?.resignation_date || null;

        const existingSlipForEmp = payslips.find(p => p.user_id === emp.id);
        const hasPunchesOrShifts = empRecords.length > 0 || empShifts.length > 0;
        const preserveManualAtt = !hasPunchesOrShifts && existingSlipForEmp && (
          Number(existingSlipForEmp.work_days || 0) > 0 ||
          Number(existingSlipForEmp.actual_hours || 0) > 0
        );

        const profile: EmployeePayrollProfile = {
          tenant_id: tenantId,
          user_id: emp.id,
          salary_type: existingProf?.salary_type || ((emp.employment_type === 'part-time' || emp.role?.includes('パート')) ? 'hourly' : 'monthly'),
          base_salary: existingProf?.base_salary ?? 0,
          hourly_wage: existingProf?.hourly_wage ?? 0,
          position_allowance: existingProf?.position_allowance ?? 0,
          qualification_allowance: existingProf?.qualification_allowance ?? 0,
          housing_allowance: existingProf?.housing_allowance ?? 0,
          family_allowance: existingProf?.family_allowance ?? 0,
          special_allowance: Number(existingSlipForEmp?.special_allowance || 0),
          commuting_type: existingProf?.commuting_type || 'monthly',
          commuting_daily_amount: existingProf?.commuting_daily_amount ?? 0,
          commuting_allowance: existingProf?.commuting_allowance ?? 0,
          commuting_taxable: existingProf?.commuting_taxable ?? false,
          fixed_overtime_hours: existingProf?.fixed_overtime_hours ?? 0,
          fixed_overtime_allowance: existingProf?.fixed_overtime_allowance ?? 0,
          dependents_count: existingProf?.dependents_count ?? 0,
          has_spouse: existingProf?.has_spouse ?? false,
          birth_date: empBirthDate,
          join_date: empJoinDate,
          resignation_date: empResignationDate,
          health_insurance_enabled: existingProf?.health_insurance_enabled ?? true,
          health_standard_monthly_remuneration: existingProf?.health_standard_monthly_remuneration ?? null,
          nursing_insurance_enabled: existingProf?.nursing_insurance_enabled,
          pension_insurance_enabled: existingProf?.pension_insurance_enabled ?? true,
          pension_standard_monthly_remuneration: existingProf?.pension_standard_monthly_remuneration ?? null,
          employment_insurance_enabled: existingProf?.employment_insurance_enabled ?? true,
          resident_tax_monthly: existingProf?.resident_tax_monthly ?? 0,
          resident_tax_details: existingProf?.resident_tax_details ?? {},
          tax_bracket: existingProf?.tax_bracket || 'kou',
          scheduled_daily_hours: existingProf?.scheduled_daily_hours ?? 8,
          custom_earnings: existingSlipForEmp?.custom_earnings || existingProf?.custom_earnings || {},
          custom_deductions: existingSlipForEmp?.custom_deductions || existingProf?.custom_deductions || {}
        };

        const isMonthlyEmp = profile.salary_type === 'monthly';
        const finalWorkDays = preserveManualAtt ? Number(existingSlipForEmp!.work_days || 0) : workDays;
        const finalActualHours = preserveManualAtt
          ? Number(existingSlipForEmp!.actual_hours || 0)
          : (actualMins > 0 ? Number((actualMins / 60).toFixed(1)) : 0);
        const finalOvertimeHours = preserveManualAtt
          ? Number(existingSlipForEmp!.overtime_hours || 0)
          : Number((overtimeMins / 60).toFixed(1));
        const finalMidnightHours = preserveManualAtt
          ? Number(existingSlipForEmp!.midnight_hours || 0)
          : Number((midnightMins / 60).toFixed(1));
        const finalHolidayHours = preserveManualAtt
          ? Number(existingSlipForEmp!.holiday_hours || 0)
          : Number(holidayHours.toFixed(1));
        const finalPaidLeaveDays = preserveManualAtt
          ? (Number(existingSlipForEmp!.paid_leave_days || 0) || paidLeaveDays)
          : paidLeaveDays;

        const empAllPeriodReqs = requests.filter(r => r.user_id === emp.id);
        const autoAbsenceDays = calculateAutoDetectedAbsenceDays({
          startDateStr: startDate,
          endDateStr: endDate,
          isMonthly: isMonthlyEmp,
          realWorkDays: finalWorkDays,
          empAttendanceRecords: empRecords,
          empLeaveRequests: empAllPeriodReqs,
          empShifts: empShifts,
          joinDate: empJoinDate,
          resignationDate: empResignationDate,
          manualAbsenceDays: existingSlipForEmp?.absence_days,
          companyCalendarSettings: tenantInfo?.work_calendar_settings
        });

        // 実打刻データを100%忠実に反映（打刻・シフト0件で手入力済みの場合は手入力日数・時間を保護）
        const attSummary: AttendanceSummary = {
          work_days: finalWorkDays,
          actual_hours: finalActualHours,
          overtime_hours: finalOvertimeHours,
          midnight_hours: finalMidnightHours,
          holiday_hours: finalHolidayHours,
          paid_leave_days: finalPaidLeaveDays,
          absence_days: autoAbsenceDays,
          late_early_hours: lateEarlyMins > 0 ? Number((lateEarlyMins / 60).toFixed(1)) : 0
        };

        // 給与計算エンジンの実行（都道府県・生年月日・社保料率・税金・住民税月別完全自動連動）
        const calculated = calculatePayroll(profile, attSummary, {
          ...payrollSettings,
          prefecture_code: activePrefecture,
          target_month: currentMonth.getMonth() + 1,
          target_year: currentMonth.getFullYear(),
          year_month: currentYearMonth
        });

        const paymentDayStr = payrollSettings.payment_day === 'end_of_month' ? '28' : String(payrollSettings.payment_day);
        const empAllRequests = allRequests.filter(r => r.user_id === emp.id);
        const empTotalUsed = calculateUsedPaidLeaveDaysInPeriod(empAllRequests);
        const curBalEmp = Number(emp.paid_leave_balance || 0);
        const carryBalEmp = Number(emp.paid_leave_carryover || 0);
        const hasEmpLeave = (emp.paid_leave_balance !== undefined && emp.paid_leave_balance !== null) || 
                            (emp.paid_leave_carryover !== undefined && emp.paid_leave_carryover !== null);
        const empTotalGranted = hasEmpLeave ? (curBalEmp + carryBalEmp) : 0;
        const empTotalLeaveBal = Math.max(0, empTotalGranted - empTotalUsed);

        const payload: any = {
          tenant_id: tenantId,
          user_id: emp.id,
          year_month: currentYearMonth,
          payment_date: `${currentYearMonth}-${paymentDayStr.padStart(2, '0')}`,
          paid_leave_remaining: empTotalLeaveBal,
          ...calculated,
          note: '今月も勤務お疲れ様でした。',
          status: 'draft',
          updated_at: new Date().toISOString()
        };

        await savePayslipSafe(payload);
      }

      await fetchData();
    } catch (err: any) {
      console.error('Auto generate error:', err);
      alert('給与自動計算中にエラーが発生しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 🔒 給与画面からの月次勤怠締め確定ロック実行
  const handleCloseAttendance = async () => {
    if (!tenantId) return;
    const yearMonth = `${currentMonth.getFullYear()}-${String(currentMonth.getMonth() + 1).padStart(2, '0')}`;

    // 🚨 1. 打刻エラー（未退勤・未出勤）チェック
    if (attendanceErrors.length > 0) {
      const proceed = confirm(
        `🚨 退勤打刻漏れなどの打刻エラーが ${attendanceErrors.length} 件残っています。\n\n` +
        `（打刻が漏れたまま勤怠を締めると、残業代や勤務時間が正しく計算されません）\n\n` +
        `「キャンセル」を押すと、漏れている従業員と日付を確認して今すぐ修正できます。\nこのまま締め確定ロックを実行しますか？`
      );
      if (!proceed) {
        setIsAttendanceErrorsModalOpen(true);
        return;
      }
    }

    // 📋 2. 未承認申請（有給休暇・打刻修正）チェック
    if (pendingLeaveRequests.length > 0) {
      const proceed = confirm(
        `⚠️ 未承認の申請（有給休暇・打刻修正等）が ${pendingLeaveRequests.length} 件残っています。\n\n` +
        `未承認のまま勤怠締めを実行すると、有給手当や残業時間の計算に影響する可能性があります。\n\n` +
        `「キャンセル」を押すと未承認申請の一覧を確認・承認できます。\nこのまま締め確定ロックを実行しますか？`
      );
      if (!proceed) {
        setIsPendingRequestsModalOpen(true);
        return;
      }
    }

    if (attendanceErrors.length === 0 && pendingLeaveRequests.length === 0) {
      if (!confirm(`【${yearMonth}度】の勤怠締め処理（確定ロック）を実行しますか？\n\n・確定後は従業員の打刻修正や申請がロックされます。\n・確定した勤怠実績データをもとに、給与の一括自動計算へ安全に進めます。`)) {
        return;
      }
    }

    setIsProcessingAttendanceClosing(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const closedAt = new Date().toISOString();
      const currentUserName = employees.find(u => u.id === user?.id)?.name || '全社管理者';

      const closingPayload = {
        tenant_id: tenantId,
        year_month: yearMonth,
        status: 'closed',
        closed_at: closedAt,
        closed_by: user?.id || null,
        notes: `${yearMonth} 給与計算画面より勤怠締め確定実行`
      };

      try {
        await supabase.from('attendance_monthly_closings')
          .upsert(closingPayload, { onConflict: 'tenant_id,year_month' });
      } catch (dbErr) {
        console.warn('attendance_monthly_closings upsert fallback:', dbErr);
      }

      const info = {
        isClosed: true,
        closedAt,
        closedByName: currentUserName,
        notes: closingPayload.notes
      };
      setAttendanceClosingInfo(info);
      localStorage.setItem(`attendance_closing_${tenantId}_${yearMonth}`, JSON.stringify(info));

      alert(`🔒 【${yearMonth}度】の勤怠締め確定ロックを完了しました！\n\n続けて「⚡ 勤怠から一括自動計算」を実行して給与を試算してください。`);
      await fetchData();
    } catch (err: any) {
      console.error('Close attendance error:', err);
      alert('勤怠締め処理に失敗しました: ' + err.message);
    } finally {
      setIsProcessingAttendanceClosing(false);
    }
  };

  // 🔓 給与画面からの月次勤怠締めロック解除
  const handleReopenAttendance = async () => {
    if (!tenantId) return;
    const yearMonth = `${currentMonth.getFullYear()}-${String(currentMonth.getMonth() + 1).padStart(2, '0')}`;

    if (!confirm(`【${yearMonth}度】の勤怠締めロックを解除しますか？\n\n・解除すると、再度打刻修正や申請の受付・編集が可能になります。`)) {
      return;
    }

    setIsProcessingAttendanceClosing(true);
    try {
      try {
        await supabase
          .from('attendance_monthly_closings')
          .update({ status: 'open', notes: `${yearMonth} 給与計算画面より勤怠締め解除` })
          .eq('tenant_id', tenantId)
          .eq('year_month', yearMonth);
      } catch (dbErr) {
        console.warn('attendance_monthly_closings reopen fallback:', dbErr);
      }

      setAttendanceClosingInfo({ isClosed: false, closedAt: null, closedByName: null, notes: '' });
      localStorage.removeItem(`attendance_closing_${tenantId}_${yearMonth}`);

      alert(`🔓 【${yearMonth}度】の勤怠締めロックを解除しました。\n打刻修正や申請承認を行った後は、再度締め確定を行ってください。`);
      await fetchData();
    } catch (err: any) {
      alert('締め解除に失敗しました: ' + err.message);
    } finally {
      setIsProcessingAttendanceClosing(false);
    }
  };

  // 📋 未承認申請の承認処理
  const handleApprovePendingRequest = async (req: any) => {
    setIsProcessingApproval(true);
    try {
      const { error } = await supabase
        .from('leave_requests')
        .update({ status: '承認' })
        .eq('id', req.id)
        .eq('tenant_id', tenantId);

      if (error) throw error;

      // 打刻修正申請の場合、attendance_records に自動反映
      if (req.type === '打刻修正' && req.start_date) {
        const reasonText = req.reason || '';
        const punchTypeMatch = reasonText.match(/【修正区分:\s*([^】]+)】/);
        const punchTimeMatch = reasonText.match(/【修正時刻:\s*([^】]+)】/);
        const breakMatch = reasonText.match(/【休憩時間:\s*(\d+)分】/);

        const pType = punchTypeMatch ? punchTypeMatch[1].trim() : '';
        const pTime = punchTimeMatch ? punchTimeMatch[1].trim() : '';
        const breakMins = breakMatch ? parseInt(breakMatch[1], 10) : undefined;

        const updateData: any = {};
        if (pType.includes('出勤')) updateData.check_in_time = pTime;
        if (pType.includes('退勤')) updateData.check_out_time = pTime;
        if (breakMins !== undefined) updateData.break_minutes = breakMins;

        if (Object.keys(updateData).length > 0) {
          await supabase
            .from('attendance_records')
            .upsert({
              tenant_id: tenantId,
              user_id: req.user_id,
              date: req.start_date,
              ...updateData
            }, { onConflict: 'tenant_id,user_id,date' });
        }
      }

      setPendingLeaveRequests(prev => prev.filter(r => r.id !== req.id));
      alert(`🎉 ${req.user_name || '従業員'}さんの申請（${req.type}）を承認しました！`);
      await fetchData();
    } catch (e: any) {
      alert('承認処理に失敗しました: ' + e.message);
    } finally {
      setIsProcessingApproval(false);
    }
  };

  // 📋 未承認申請の却下処理
  const handleRejectPendingRequest = async (req: any) => {
    if (!confirm(`${req.user_name || '従業員'}さんの申請（${req.type}）を却下しますか？`)) return;
    setIsProcessingApproval(true);
    try {
      const { error } = await supabase
        .from('leave_requests')
        .update({ status: '却下' })
        .eq('id', req.id)
        .eq('tenant_id', tenantId);

      if (error) throw error;
      setPendingLeaveRequests(prev => prev.filter(r => r.id !== req.id));
      alert(`申請（${req.type}）を却下しました。`);
      await fetchData();
    } catch (e: any) {
      alert('却下処理に失敗しました: ' + e.message);
    } finally {
      setIsProcessingApproval(false);
    }
  };

  // 📋 未承認申請の一括承認処理
  const handleApproveAllPendingRequests = async () => {
    if (pendingLeaveRequests.length === 0) return;
    if (!confirm(`未承認の申請 ${pendingLeaveRequests.length} 件をすべて一括承認しますか？`)) return;

    setIsProcessingApproval(true);
    try {
      for (const req of pendingLeaveRequests) {
        await supabase
          .from('leave_requests')
          .update({ status: '承認' })
          .eq('id', req.id)
          .eq('tenant_id', tenantId);

        if (req.type === '打刻修正' && req.start_date) {
          const reasonText = req.reason || '';
          const punchTypeMatch = reasonText.match(/【修正区分:\s*([^】]+)】/);
          const punchTimeMatch = reasonText.match(/【修正時刻:\s*([^】]+)】/);
          const breakMatch = reasonText.match(/【休憩時間:\s*(\d+)分】/);

          const pType = punchTypeMatch ? punchTypeMatch[1].trim() : '';
          const pTime = punchTimeMatch ? punchTimeMatch[1].trim() : '';
          const breakMins = breakMatch ? parseInt(breakMatch[1], 10) : undefined;

          const updateData: any = {};
          if (pType.includes('出勤')) updateData.check_in_time = pTime;
          if (pType.includes('退勤')) updateData.check_out_time = pTime;
          if (breakMins !== undefined) updateData.break_minutes = breakMins;

          if (Object.keys(updateData).length > 0) {
            await supabase
              .from('attendance_records')
              .upsert({
                tenant_id: tenantId,
                user_id: req.user_id,
                date: req.start_date,
                ...updateData
              }, { onConflict: 'tenant_id,user_id,date' });
          }
        }
      }

      setPendingLeaveRequests([]);
      setIsPendingRequestsModalOpen(false);
      alert('🎉 すべての未承認申請を一括承認しました！');
      await fetchData();
    } catch (e: any) {
      alert('一括承認中にエラーが発生しました: ' + e.message);
    } finally {
      setIsProcessingApproval(false);
    }
  };

  // 🔄 大元マスタ・勤怠から単独社員の給与を即時再計算（SSOT完全準拠）
  const handleRecalculateSingle = async (userId: string, silent: boolean = false) => {
    if (!tenantId) return;
    if (!silent) setIsSaving(true);
    try {
      const emp = employees.find(e => e.id === userId);
      const existingSlip = payslips.find(p => p.user_id === userId);
      if (!emp) return;

      // 大元マスタ（DB & LocalStorageバックアップ）から最新プロファイルを取得
      let localBackup: any = null;
      try {
        const raw = localStorage.getItem(`employee_master_backup_${userId}`);
        if (raw) localBackup = JSON.parse(raw);
      } catch {}

      let dbPay: any = null;
      try {
        const { data } = await supabase.from('employee_payroll_profiles').select('*').eq('tenant_id', tenantId).eq('user_id', userId).maybeSingle();
        dbPay = data;
      } catch {}

      let dbOnb: any = null;
      try {
        const { data } = await supabase.from('employee_onboarding_profiles').select('*').eq('tenant_id', tenantId).eq('user_id', userId).maybeSingle();
        dbOnb = data;
      } catch {}

      // 提出書類（扶養控除申告書）からの扶養親族数の自動抽出（大元SSOT）
      let subDepCount: number | undefined = undefined;
      try {
        const { data: subData } = await supabase
          .from('employee_document_submissions')
          .select('*')
          .eq('tenant_id', tenantId);
        const cleanEmpName = (emp.name || '').replace(/\s+/g, '');
        const depSub = (subData || []).find((s: any) => {
          const isUserMatch = s.user_id === userId;
          const cleanSubName = (s.data?.name || s.user_name || '').replace(/\s+/g, '');
          const isNameMatch = !!(cleanEmpName && cleanSubName && cleanEmpName === cleanSubName);
          return (isUserMatch || isNameMatch) && (s.document_type === 'dependents_form' || s.document_type === 'tax_withholding');
        });
        if (depSub?.data) {
          const d = depSub.data;
          if (d.dependents_count !== undefined) subDepCount = Number(d.dependents_count);
          else if (Array.isArray(d.dependents)) subDepCount = d.dependents.length;
        }
      } catch {}

      const cachedProf = payrollProfiles[userId];
      // 扶養親族数の解決（SSOT絶対原則：大元労務マスタ > 提出書類 > ローカルバックアップ > 給与マスタ > 0）
      const resolvedDepCount = (dbOnb?.dependents_count !== undefined && dbOnb?.dependents_count !== null)
        ? Number(dbOnb.dependents_count)
        : (subDepCount !== undefined
            ? Number(subDepCount)
            : ((localBackup?.dependents_count !== undefined && localBackup?.dependents_count !== null)
                ? Number(localBackup.dependents_count)
                : (dbPay?.dependents_count ?? cachedProf?.dependents_count ?? 0)));
      const resolvedHasSpouse = dbOnb?.has_spouse ?? localBackup?.has_spouse ?? dbPay?.has_spouse ?? false;

      const resolvedProf: EmployeePayrollProfile = {
        tenant_id: tenantId,
        user_id: userId,
        salary_type: dbPay?.salary_type || dbOnb?.salary_type || localBackup?.salary_type || cachedProf?.salary_type || (emp.employment_type === 'part-time' ? 'hourly' : 'monthly'),
        base_salary: dbPay?.base_salary ?? dbOnb?.base_salary ?? localBackup?.base_salary ?? cachedProf?.base_salary ?? 0,
        hourly_wage: dbPay?.hourly_wage ?? dbOnb?.hourly_wage ?? localBackup?.hourly_wage ?? cachedProf?.hourly_wage ?? 0,
        position_allowance: dbPay?.position_allowance ?? dbOnb?.position_allowance ?? localBackup?.position_allowance ?? cachedProf?.position_allowance ?? 0,
        qualification_allowance: dbPay?.qualification_allowance ?? dbOnb?.qualification_allowance ?? localBackup?.qualification_allowance ?? cachedProf?.qualification_allowance ?? 0,
        housing_allowance: dbPay?.housing_allowance ?? dbOnb?.housing_allowance ?? localBackup?.housing_allowance ?? cachedProf?.housing_allowance ?? 0,
        family_allowance: dbPay?.family_allowance ?? dbOnb?.family_allowance ?? localBackup?.family_allowance ?? cachedProf?.family_allowance ?? 0,
        commuting_type: dbPay?.commuting_type || dbOnb?.commuting_type || localBackup?.commuting_type || cachedProf?.commuting_type || 'monthly',
        commuting_daily_amount: dbPay?.commuting_daily_amount ?? dbOnb?.commuting_daily_amount ?? localBackup?.commuting_daily_amount ?? cachedProf?.commuting_daily_amount ?? 0,
        commuting_allowance: dbPay?.commuting_allowance ?? dbOnb?.commuting_allowance ?? localBackup?.commuting_allowance ?? cachedProf?.commuting_allowance ?? 0,
        commuting_taxable: dbPay?.commuting_taxable ?? cachedProf?.commuting_taxable ?? false,
        fixed_overtime_hours: dbPay?.fixed_overtime_hours ?? cachedProf?.fixed_overtime_hours ?? 0,
        fixed_overtime_allowance: dbPay?.fixed_overtime_allowance ?? cachedProf?.fixed_overtime_allowance ?? 0,
        dependents_count: resolvedDepCount,
        has_spouse: resolvedHasSpouse,
        birth_date: dbPay?.birth_date || dbOnb?.birth_date || localBackup?.birth_date || emp.birth_date || cachedProf?.birth_date || null,
        join_date: dbPay?.join_date || dbOnb?.join_date || localBackup?.join_date || emp.join_date || cachedProf?.join_date || null,
        resignation_date: dbPay?.resignation_date || dbOnb?.resignation_date || localBackup?.resignation_date || emp.resignation_date || cachedProf?.resignation_date || null,
        health_insurance_enabled: dbOnb?.health_insurance_joined ?? dbPay?.health_insurance_enabled ?? localBackup?.health_insurance_joined ?? cachedProf?.health_insurance_enabled ?? true,
        health_standard_monthly_remuneration: dbPay?.health_standard_monthly_remuneration ?? dbOnb?.health_standard_monthly_remuneration ?? localBackup?.health_standard_monthly_remuneration ?? cachedProf?.health_standard_monthly_remuneration ?? null,
        nursing_insurance_enabled: dbPay?.nursing_insurance_enabled ?? cachedProf?.nursing_insurance_enabled ?? null,
        pension_insurance_enabled: dbOnb?.pension_insurance_joined ?? dbPay?.pension_insurance_enabled ?? localBackup?.pension_insurance_joined ?? cachedProf?.pension_insurance_enabled ?? true,
        pension_standard_monthly_remuneration: dbPay?.pension_standard_monthly_remuneration ?? dbOnb?.pension_standard_monthly_remuneration ?? localBackup?.pension_standard_monthly_remuneration ?? cachedProf?.pension_standard_monthly_remuneration ?? null,
        employment_insurance_enabled: dbOnb?.employment_insurance_joined ?? dbPay?.employment_insurance_enabled ?? localBackup?.employment_insurance_joined ?? cachedProf?.employment_insurance_enabled ?? true,
        resident_tax_monthly: dbPay?.resident_tax_monthly ?? dbOnb?.resident_tax_monthly ?? localBackup?.resident_tax_monthly ?? cachedProf?.resident_tax_monthly ?? 0,
        resident_tax_details: dbPay?.resident_tax_details ?? dbOnb?.resident_tax_details ?? localBackup?.resident_tax_details ?? cachedProf?.resident_tax_details ?? {},
        tax_bracket: dbPay?.tax_bracket || cachedProf?.tax_bracket || 'kou',
        scheduled_daily_hours: Number(dbPay?.scheduled_daily_hours ?? localBackup?.scheduled_daily_hours ?? cachedProf?.scheduled_daily_hours ?? 8) || 8,
        special_allowance: Number(existingSlip?.special_allowance || 0),
        custom_earnings: existingSlip?.custom_earnings || cachedProf?.custom_earnings || {},
        custom_deductions: existingSlip?.custom_deductions || cachedProf?.custom_deductions || {}
      };

      // 締め日設定に基づく当月の集計期間算出
      const targetYear = currentMonth.getFullYear();
      const targetMonth = currentMonth.getMonth() + 1;
      let monthStartDate = `${targetYear}-${targetMonth.toString().padStart(2, '0')}-01`;
      let monthEndDate = new Date(targetYear, targetMonth, 0).toISOString().split('T')[0];

      if (payrollSettings.closing_day === '20') {
        const prevM = targetMonth === 1 ? 12 : targetMonth - 1;
        const prevY = targetMonth === 1 ? targetYear - 1 : targetYear;
        monthStartDate = `${prevY}-${prevM.toString().padStart(2, '0')}-21`;
        monthEndDate = `${targetYear}-${targetMonth.toString().padStart(2, '0')}-20`;
      } else if (payrollSettings.closing_day === '25') {
        const prevM = targetMonth === 1 ? 12 : targetMonth - 1;
        const prevY = targetMonth === 1 ? targetYear - 1 : targetYear;
        monthStartDate = `${prevY}-${prevM.toString().padStart(2, '0')}-26`;
        monthEndDate = `${targetYear}-${targetMonth.toString().padStart(2, '0')}-25`;
      }

      // 当該社員の最新打刻データ (attendance_records) を取得
      const { data: userAttData } = await supabase
        .from('attendance_records')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('user_id', userId)
        .gte('date', monthStartDate)
        .lte('date', monthEndDate);

      // 当該社員の有給申請 (leave_requests: 全期間・残日数算出用 ＆ 当月分・勤怠集計用)
      const { data: userAllLeaveData } = await supabase
        .from('leave_requests')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('user_id', userId)
        .neq('type', 'シフト希望')
        .neq('type', '打刻修正');

      const userAllLeave = userAllLeaveData || [];
      const userLeaveData = userAllLeave.filter(r => (r.end_date || r.start_date) >= monthStartDate && r.start_date <= monthEndDate);

      // 当該社員のシフト予定 (advanced_shifts と shifts の両方をマージ取得)
      let userShiftData: any[] = [];
      try {
        const [advRes, legRes] = await Promise.all([
          supabase
            .from('advanced_shifts')
            .select('*')
            .eq('tenant_id', tenantId)
            .eq('user_id', userId)
            .gte('target_date', monthStartDate)
            .lte('target_date', monthEndDate),
          supabase
            .from('shifts')
            .select('*')
            .eq('tenant_id', tenantId)
            .eq('user_id', userId)
            .gte('work_date', monthStartDate)
            .lte('work_date', monthEndDate)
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
        const shiftMap = new Map<string, any>();
        legShifts.forEach((s: any) => {
          if (s.date) shiftMap.set(s.date, s);
        });
        advShifts.forEach((s: any) => {
          if (s.date) shiftMap.set(s.date, s);
        });
        userShiftData = Array.from(shiftMap.values());
      } catch {}

      const userAtt = userAttData || [];
      const userReqs = (userLeaveData || []).filter((r: any) => 
        (r.status === '承認' || !r.status || r.status === 'approved') &&
        (r.type?.includes('有給') || r.type?.includes('年休') || r.leave_type?.includes('有給') || r.reason?.includes('有給'))
      );

      let calcWorkDays = 0;
      let calcActualMins = 0;
      let calcOvertimeMins = 0;
      let calcMidnightMins = 0;
      let calcHolidayHours = 0;
      let calcLateEarlyMins = 0;

      if (userAtt.length > 0) {
        calcWorkDays = userAtt.filter((r: any) => r.check_in_time).length;
        userAtt.forEach((r: any) => {
          if (r.check_in_time && r.check_out_time) {
            const dayShift = (userShiftData || []).find((s: any) => s.date === r.date);
            const resolvedSched = resolveScheduledWorkTime(emp, dayShift, dbOnb, workSchedulePatterns);
            const schedStart = resolvedSched.startTime;
            const schedEnd = resolvedSched.endTime;

            // 現場即応 打刻丸めエンジンによる高精度集計（出勤簿と完全一致）
            const details = calculateDailyAttendanceDetails(
              r.check_in_time,
              r.check_out_time,
              r.break_minutes,
              schedStart,
              schedEnd,
              resolvedSched.breakMinutes,
              roundingRules
            );

            // 🛡️ 休日労働判定（労基法第35条・第37条第1項準拠）
            const recDate = new Date(r.date);
            const isSunday = !isNaN(recDate.getTime()) && recDate.getDay() === 0;
            const isHoliday = Boolean(
              r.is_holiday || 
              r.status === '休日出勤' || 
              r.status?.includes('休日') ||
              dayShift?.is_holiday ||
              dayShift?.shift_type === 'holiday' ||
              (!dayShift && isSunday)
            );

            if (isHoliday) {
              calcHolidayHours += Number((details.actualWorkMinutes / 60).toFixed(2));
              calcActualMins += details.actualWorkMinutes;
            } else {
              calcActualMins += details.actualWorkMinutes;
              if (r.overtime_minutes && r.overtime_minutes > 0) {
                calcOvertimeMins += r.overtime_minutes;
              } else {
                calcOvertimeMins += details.overtimeMinutes;
              }

              // 遅刻・早退集計（猶予バッファ考慮・平日所定労働のみ対象）
              if (details.isLate) {
                const inM = timeToMinutes(r.check_in_time);
                const sM = timeToMinutes(schedStart);
                if (inM !== null && sM !== null && inM > sM) {
                  calcLateEarlyMins += (inM - sM);
                }
              }
              if (details.isEarlyLeave) {
                const outM = timeToMinutes(r.check_out_time);
                const eM = timeToMinutes(schedEnd);
                if (outM !== null && eM !== null && outM < eM) {
                  calcLateEarlyMins += (eM - outM);
                }
              }
            }

            // 深夜時間（22:00〜翌5:00）: 丸め補正後の出退勤時刻を基準に集計
            if (details.roundedCheckIn && details.roundedCheckOut) {
              const rIn = timeToMinutes(details.roundedCheckIn) || 0;
              let rOut = timeToMinutes(details.roundedCheckOut) || 0;
              if (rOut < rIn) rOut += 24 * 60;
              for (let m = rIn; m < rOut; m++) {
                const h = Math.floor(m / 60) % 24;
                if (h >= 22 || h < 5) calcMidnightMins++;
              }
            }
          }
        });
      }

      const hasRealUserPunches = userAtt.length > 0;
      const keepManualUserAtt = !hasRealUserPunches && existingSlip && (
        Number(existingSlip.work_days || 0) > 0 ||
        Number(existingSlip.actual_hours || 0) > 0 ||
        Number(existingSlip.overtime_hours || 0) > 0 ||
        Number(existingSlip.paid_leave_days || 0) > 0
      );

      const calcActualHours = keepManualUserAtt
        ? Number(existingSlip!.actual_hours || 0)
        : (calcActualMins > 0 ? Number((calcActualMins / 60).toFixed(1)) : 0);
      const calcOvertimeHours = keepManualUserAtt
        ? Number(existingSlip!.overtime_hours || 0)
        : (calcOvertimeMins > 0 ? Number((calcOvertimeMins / 60).toFixed(1)) : 0);
      const calcMidnightHours = keepManualUserAtt
        ? Number(existingSlip!.midnight_hours || 0)
        : (calcMidnightMins > 0 ? Number((calcMidnightMins / 60).toFixed(1)) : 0);
      const calcLateEarlyHours = keepManualUserAtt
        ? Number(existingSlip!.late_early_hours || 0)
        : (calcLateEarlyMins > 0 ? Number((calcLateEarlyMins / 60).toFixed(1)) : 0);
      const calcPaidLeaveDays = keepManualUserAtt
        ? (Number(existingSlip!.paid_leave_days || 0) || calculateUsedPaidLeaveDaysInPeriod(userReqs, monthStartDate, monthEndDate))
        : calculateUsedPaidLeaveDaysInPeriod(userReqs, monthStartDate, monthEndDate);
      const finalSingleWorkDays = keepManualUserAtt ? Number(existingSlip!.work_days || 0) : calcWorkDays;
      const finalSingleHolidayHours = keepManualUserAtt
        ? Number(existingSlip!.holiday_hours || 0)
        : Number(calcHolidayHours.toFixed(1));

      const isMonthlyRes = resolvedProf.salary_type === 'monthly';
      const autoAbsenceDays = calculateAutoDetectedAbsenceDays({
        startDateStr: monthStartDate,
        endDateStr: monthEndDate,
        isMonthly: isMonthlyRes,
        realWorkDays: finalSingleWorkDays,
        empAttendanceRecords: userAtt,
        empLeaveRequests: userLeaveData,
        empShifts: userShiftData,
        joinDate: resolvedProf.join_date || dbOnb?.join_date,
        resignationDate: resolvedProf.resignation_date || dbOnb?.resignation_date,
        manualAbsenceDays: existingSlip?.absence_days,
        companyCalendarSettings: tenantInfo?.work_calendar_settings
      });

      const attSummary: AttendanceSummary = {
        work_days: finalSingleWorkDays,
        actual_hours: calcActualHours,
        overtime_hours: calcOvertimeHours,
        midnight_hours: calcMidnightHours,
        holiday_hours: finalSingleHolidayHours,
        paid_leave_days: calcPaidLeaveDays,
        absence_days: autoAbsenceDays,
        late_early_hours: calcLateEarlyHours
      };

      const activePrefecture = payrollSettings.prefecture_code || tenantInfo?.prefecture_code || '25';
      const calculated = calculatePayroll(resolvedProf, attSummary, {
        ...payrollSettings,
        prefecture_code: activePrefecture,
        target_month: currentMonth.getMonth() + 1,
        target_year: currentMonth.getFullYear(),
        year_month: currentYearMonth
      });

      const userTotalUsed = calculateUsedPaidLeaveDaysInPeriod(userAllLeave);
      const curBal = Number(emp?.paid_leave_balance || 0);
      const carryBal = Number(emp?.paid_leave_carryover || 0);
      const hasLeave = (emp?.paid_leave_balance !== undefined && emp?.paid_leave_balance !== null) ||
                       (emp?.paid_leave_carryover !== undefined && emp?.paid_leave_carryover !== null);
      const totalGranted = hasLeave ? (curBal + carryBal) : 0;
      const remainingLeaveDays = Math.max(0, totalGranted - userTotalUsed);

      const payload: any = {
        ...(existingSlip || {}),
        tenant_id: tenantId,
        user_id: userId,
        year_month: currentYearMonth,
        paid_leave_remaining: remainingLeaveDays,
        ...calculated,
        hourly_wage: resolvedProf.hourly_wage,
        status: existingSlip?.status || 'draft',
        updated_at: new Date().toISOString()
      };

      try {
        await supabase.from('employee_payroll_profiles').upsert({
          tenant_id: tenantId,
          user_id: userId,
          dependents_count: resolvedProf.dependents_count
        }, { onConflict: 'tenant_id,user_id' });
      } catch {}

      await savePayslipSafe(payload);
      if (!silent) {
        await fetchData();
        alert(`🎉 ${emp.name} さんの給与明細を最新の大元マスタ（標報・住民税・扶養${resolvedProf.dependents_count}名）に基づいて再計算しました！`);
      }
    } catch (err: any) {
      console.error(err);
      if (!silent) {
        alert('再計算に失敗しました: ' + err.message);
      } else {
        throw err;
      }
    } finally {
      if (!silent) setIsSaving(false);
    }
  };






  // 一括確定（Web公開）
  const handlePublishAll = async () => {
    if (payslips.length === 0) {
      alert('確定対象の給与明細データがありません。');
      return;
    }
    if (!confirm(`${currentYearMonth}度 の給与明細（全${payslips.length}件）を一括確定し、従業員へWeb公開しますか？`)) return;

    setIsSaving(true);
    try {
      // 画面上の全給与明細を確実に published として保存
      for (const slip of payslips) {
        const payload = {
          ...slip,
          tenant_id: tenantId,
          year_month: currentYearMonth,
          status: 'published' as const,
          updated_at: new Date().toISOString()
        };
        await savePayslipSafe(payload);
      }

      // Supabase 側の直接 update も実行
      try {
        await supabase
          .from('payslips')
          .update({ status: 'published', updated_at: new Date().toISOString() })
          .eq('tenant_id', tenantId)
          .eq('year_month', currentYearMonth);
      } catch {}

      alert('🎉 全員の給与明細を一括確定・公開しました！\n従業員のWeb給与明細画面へ即時反映されました。');
      await fetchData();
    } catch (err: any) {
      console.error('Publish error:', err);
      alert('公開処理に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 一括下書きに戻す（Web公開取下げ）
  const handleUnpublishAll = async () => {
    if (payslips.length === 0) return;
    if (!confirm(`${currentYearMonth}度 の給与明細を一括で「下書き」に戻し、従業員へのWeb公開を取下げますか？`)) return;

    setIsSaving(true);
    try {
      for (const slip of payslips) {
        const payload = {
          ...slip,
          tenant_id: tenantId,
          year_month: currentYearMonth,
          status: 'draft' as const,
          updated_at: new Date().toISOString()
        };
        await savePayslipSafe(payload);
      }

      try {
        await supabase
          .from('payslips')
          .update({ status: 'draft', updated_at: new Date().toISOString() })
          .eq('tenant_id', tenantId)
          .eq('year_month', currentYearMonth);
      } catch {}

      alert('🔄 全員の給与明細を「下書き」に戻しました。\n（従業員のWeb明細一覧からも非公開になりました）');
      await fetchData();
    } catch (err: any) {
      console.error('Unpublish error:', err);
      alert('下書き戻し処理に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 🔄 スタッフのLINE連携状態を実DBから最新同期
  const refreshLineLinkMap = async () => {
    if (!tenantId) return;
    try {
      const dbLinkDetails = await fetchStaffLineLinkMapFromDb(tenantId);
      setDbLineLinkDetails(dbLinkDetails);
      const boolMap: Record<string, boolean> = {};
      Object.entries(dbLinkDetails).forEach(([uid, info]) => {
        boolMap[uid] = info.isLinked;
      });
      setLineLinkMap(boolMap);
    } catch (e) {
      console.warn('refreshLineLinkMap err:', e);
    }
  };

  // 🟢 スタッフへLINE一括自動配信ハンドラー（公式LINE代行・自社公式アカウント）
  const handleSendPayslipLineBatch = async () => {
    if (!tenantId || payslips.length === 0) return;

    // 🛡️ 陸遜・顧客目線＆安全ロック：未確定の明細が1件でもある場合はLINE誤爆を物理遮断
    const unpublishedCount = payslips.filter(p => p.status !== 'published').length;
    if (unpublishedCount > 0) {
      alert(`⚠️ 【LINE誤送信防止ロック】\n\n現在、未確定の給与明細が ${unpublishedCount} 件あります。\n未確定の試算中データをスタッフへ誤爆送信することを防ぐため、必ず「全員の給与を一括確定」してからLINE通知を行ってください。`);
      return;
    }

    // LINE連携モードの確認
    if (lineConfig.mode === 'none') {
      // 手動モードの場合は手動共有モーダルを開く
      setManualShareModal({
        isOpen: true,
        selectedUserId: payslips[0]?.user_id || ''
      });
      return;
    }

    // 最新のDB連携情報を取得
    const currentDbLinkMap = await fetchStaffLineLinkMapFromDb(tenantId);
    setDbLineLinkDetails(currentDbLinkMap);

    const linkedStaffCount = payslips.filter(p => currentDbLinkMap[p.user_id]?.isLinked && currentDbLinkMap[p.user_id]?.lineUserId).length;
    const accountName = lineConfig.mode === 'rakumaru_official' 
      ? 'みんなのらくまる労務 公式LINE代行' 
      : (lineConfig.ownAccountName || '自社公式LINE');

    const confirmMsg = `【${currentYearMonth}度 Web給与明細 LINE一斉配信】\n\n` +
      `送信アカウント: ${accountName}\n` +
      `対象スタッフ: 全${payslips.length}名中、LINE連携済みの ${linkedStaffCount}名\n\n` +
      `※ プライバシー保護（覗き見防止）のため、金額面は直書きせず「セキュアWeb明細URL」が本番LINE PUSH送信されます。\n` +
      `※ 未連携のスタッフ（${payslips.length - linkedStaffCount}名）はスキップされます。\n\n` +
      `スタッフのLINEへ本番一斉配信を実行しますか？`;

    if (!confirm(confirmMsg)) return;

    setIsSendingLine(true);
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://kintai.kap-cocotte.com';
      const payslipItems = payslips.map(p => ({
        userId: p.user_id,
        userName: p.user?.name || 'スタッフ',
        yearMonth: currentYearMonth,
        paymentDate: p.payment_date,
        isLineLinked: !!(currentDbLinkMap[p.user_id]?.isLinked && currentDbLinkMap[p.user_id]?.lineUserId),
        payslipUrl: `${origin}/payslip?tid=${tenantId}&uid=${p.user_id}`
      }));

      const res = await sendStaffPayslipLineMessages(tenantId, payslipItems, tenantInfo?.name || tenantInfo?.company_name);

      alert(res.message);
      await refreshLineLinkMap();
    } catch (err: any) {
      console.error('Line send error:', err);
      alert('LINE一括送信処理中にエラーが発生しました: ' + err.message);
    } finally {
      setIsSendingLine(false);
    }
  };

  // 📋 スタッフ個別の給与明細LINE文面コピー
  const handleCopyIndividualPayslipLineText = (payslip: Payslip) => {
    const userName = payslip.user?.name || 'スタッフ';
    const text = formatSingleStaffPayslipShareText({
      staffName: userName,
      yearMonth: payslip.year_month || currentYearMonth,
      paymentDate: payslip.payment_date,
      companyName: tenantInfo?.name || tenantInfo?.company_name || '会社',
      tenantId: tenantId || '',
      userId: payslip.user_id
    });

    navigator.clipboard.writeText(text);
    setCopyToast(`📋 ${userName} 様のLINE送信用テキストをコピーしました！`);
    setTimeout(() => setCopyToast(null), 4000);
  };

  // 💬 スタッフ個別の給与明細を直接公式LINEへPush送信（または未連携時に案内）
  const [isSendingIndividualLine, setIsSendingIndividualLine] = useState<string | null>(null);

  const handleSendIndividualPayslipLineMessage = async (payslip: Payslip) => {
    const userId = payslip.user_id;
    const userName = payslip.user?.name || 'スタッフ';
    const linkDetail = dbLineLinkDetails[userId];
    const isLinked = !!(linkDetail?.isLinked && linkDetail?.lineUserId);

    if (isLinked) {
      // 🟢 連携済み：このスタッフの給与明細を公式LINEへPush送信
      setIsSendingIndividualLine(userId);
      try {
        const item = {
          payslipId: payslip.id,
          userId: userId,
          userName: userName,
          yearMonth: payslip.year_month || currentYearMonth,
          paymentDate: payslip.payment_date,
          grossPay: Number(payslip.total_earnings || payslip.base_salary || 0),
          netPay: Number(payslip.net_salary || 0),
          isLineLinked: true
        };
        const res = await sendStaffPayslipLineMessages(
          tenantId,
          [item],
          tenantInfo?.name || tenantInfo?.company_name || '会社'
        );
        if (res.success && (res.totalSent ?? 0) > 0) {
          setCopyToast(`🎉 ${userName} 様へ公式LINEより給与明細を送信しました！`);
        } else {
          setCopyToast(`⚠️ 送信結果: ${res.message}`);
        }
      } catch (err: any) {
        setCopyToast(`⚠️ 送信エラー: ${err.message || '通信に失敗しました'}`);
      } finally {
        setIsSendingIndividualLine(null);
        setTimeout(() => setCopyToast(null), 4000);
      }
    } else {
      // 📲 未連携：文面を自動コピーし、ワンタイムPINモーダルを開く
      handleCopyIndividualPayslipLineText(payslip);
      setLineLinkModalState({
        isOpen: true,
        userId: userId,
        userName: userName
      });
    }
  };

  // 個別の確定公開 / 下書きトグル
  const handleTogglePublishSingle = async (slip: Payslip) => {
    if (!tenantId) return;
    const newStatus = slip.status === 'published' ? 'draft' : 'published';
    const actionName = newStatus === 'published' ? '確定公開' : '下書きに戻す';
    
    if (!confirm(`【${slip.user?.name || '従業員'}】の給与明細を「${actionName}」にしますか？`)) return;

    setIsSaving(true);
    try {
      const payload = {
        ...slip,
        tenant_id: tenantId,
        year_month: currentYearMonth,
        status: newStatus,
        updated_at: new Date().toISOString()
      };
      await savePayslipSafe(payload);
      await fetchData();
    } catch (e: any) {
      console.error('Toggle single publish error:', e);
      alert('更新に失敗しました: ' + e.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 📅 勤怠出勤簿モーダルを開く
  const handleOpenAttendanceSheet = async (slip: Payslip) => {
    if (!tenantId || !slip.user_id) return;
    setAttendanceSheetModal({
      isOpen: true,
      user: slip.user,
      payslip: slip,
      records: [],
      requests: [],
      shifts: [],
      loading: true
    });

    try {
      const [yStr, mStr] = slip.year_month.split('-');
      const yNum = parseInt(yStr, 10);
      const mNum = parseInt(mStr, 10);
      const lastDay = new Date(yNum, mNum, 0).getDate();
      const startStr = `${yStr}-${mStr}-01`;
      const endStr = `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`;

      // 1. 打刻レコード取得
      const { data: recData } = await supabase
        .from('attendance_records')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('user_id', slip.user_id)
        .gte('date', startStr)
        .lte('date', endStr)
        .order('date', { ascending: true });

      // 2. 休暇・打刻修正申請取得
      const { data: reqData } = await supabase
        .from('leave_requests')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('user_id', slip.user_id)
        .or(`and(start_date.gte.${startStr},start_date.lte.${endStr}),and(end_date.gte.${startStr},end_date.lte.${endStr})`);

      // 3. 確定シフト取得 (advanced_shifts と shifts の両方をマージ取得)
      const [advShiftRes, legShiftRes] = await Promise.all([
        supabase
          .from('advanced_shifts')
          .select('*')
          .eq('tenant_id', tenantId)
          .eq('user_id', slip.user_id)
          .gte('target_date', startStr)
          .lte('target_date', endStr),
        supabase
          .from('shifts')
          .select('*')
          .eq('tenant_id', tenantId)
          .eq('user_id', slip.user_id)
          .gte('work_date', startStr)
          .lte('work_date', endStr)
      ]);
      const advShifts = (advShiftRes.data || []).map((s: any) => ({
        ...s,
        date: s.date || s.target_date,
        work_date: s.date || s.target_date
      }));
      const legShifts = (legShiftRes.data || []).map((s: any) => ({
        ...s,
        date: s.work_date || s.date,
        work_date: s.work_date || s.date
      }));
      const mergedShiftMap = new Map<string, any>();
      legShifts.forEach((s: any) => {
        if (s.work_date) mergedShiftMap.set(s.work_date, s);
      });
      advShifts.forEach((s: any) => {
        if (s.work_date) mergedShiftMap.set(s.work_date, s);
      });

      setAttendanceSheetModal(prev => ({
        ...prev,
        records: recData || [],
        requests: reqData || [],
        shifts: Array.from(mergedShiftMap.values()),
        loading: false
      }));
    } catch (e) {
      console.error('Fetch attendance sheet error:', e);
      setAttendanceSheetModal(prev => ({ ...prev, loading: false }));
    }
  };

  // 🕒 出勤簿モーダルから打刻個別編集を開く
  const handleOpenAttEdit = (dateStr: string, dayOfWeekStr: string, rec?: any) => {
    // 同日のシフトがあれば参考取得
    const shift = attendanceSheetModal.shifts.find(s => (s.work_date || s.date) === dateStr);
    const empUser = attendanceSheetModal.user;
    const empOnb = empUser?.id ? onboardingProfilesMap[empUser.id] : undefined;
    const resolvedSched = resolveScheduledWorkTime(empUser, shift, empOnb, workSchedulePatterns);
    const defaultCheckIn = resolvedSched.startTime;
    const defaultCheckOut = resolvedSched.endTime;

    setAttEditModal({
      isOpen: true,
      userId: attendanceSheetModal.user?.id || attendanceSheetModal.payslip?.user_id || '',
      userName: attendanceSheetModal.user?.name || '従業員',
      date: dateStr,
      dayOfWeekStr,
      recordId: rec?.id || null,
      checkIn: rec?.check_in_time ? rec.check_in_time.substring(0, 5) : defaultCheckIn,
      checkOut: rec?.check_out_time ? rec.check_out_time.substring(0, 5) : defaultCheckOut,
      breakMinutes: (rec?.break_minutes !== undefined && rec?.break_minutes !== null) ? Number(rec.break_minutes) : resolvedSched.breakMinutes,
      note: rec?.note || ''
    });
  };

  // 🕒 打刻レコードの保存（Upsert）＆給与即時自動再計算連動
  const handleSaveAttRecord = async () => {
    if (!tenantId || !attEditModal.userId || !attEditModal.date) {
      alert('会社または対象スタッフ情報が取得できません。');
      return;
    }

    // 🛡️ DB安全性チェック：出退勤逆転ガード
    if (attEditModal.checkIn && attEditModal.checkOut && attEditModal.checkOut < attEditModal.checkIn) {
      if (!confirm(`⚠️ 注意: 退勤時刻（${attEditModal.checkOut}）が出勤時刻（${attEditModal.checkIn}）より早い時刻になっています。\n\n日またぎ勤務（夜勤等）の場合はこのまま保存できますが、入力ミスの場合は「キャンセル」を押して修正してください。\n\nこのまま保存しますか？`)) {
        return;
      }
    }

    setIsSaving(true);
    try {
      let status = '退勤済';
      if (attEditModal.checkIn && !attEditModal.checkOut) {
        status = '勤務中';
      } else if (!attEditModal.checkIn && !attEditModal.checkOut) {
        status = '未打刻';
      }

      const attPayload: any = {
        tenant_id: tenantId,
        user_id: attEditModal.userId,
        date: attEditModal.date,
        check_in_time: attEditModal.checkIn ? (attEditModal.checkIn.length === 5 ? `${attEditModal.checkIn}:00` : attEditModal.checkIn) : null,
        check_out_time: attEditModal.checkOut ? (attEditModal.checkOut.length === 5 ? `${attEditModal.checkOut}:00` : attEditModal.checkOut) : null,
        break_minutes: Number(attEditModal.breakMinutes || 0),
        status,
        note: attEditModal.note || '管理者による出勤簿直接修正',
        updated_at: new Date().toISOString()
      };

      let targetId = attEditModal.recordId;
      if (!targetId) {
        const { data: existRow } = await supabase
          .from('attendance_records')
          .select('id')
          .eq('tenant_id', tenantId)
          .eq('user_id', attEditModal.userId)
          .eq('date', attEditModal.date)
          .maybeSingle();
        if (existRow?.id) {
          targetId = existRow.id;
        }
      }

      if (targetId) {
        attPayload.id = targetId;
        const { error: updErr } = await supabase
          .from('attendance_records')
          .update(attPayload)
          .eq('id', targetId)
          .eq('tenant_id', tenantId);
        if (updErr) throw updErr;
      } else {
        const { error: insErr } = await supabase
          .from('attendance_records')
          .insert(attPayload);
        if (insErr) throw insErr;
      }

      setAttEditModal(prev => ({ ...prev, isOpen: false }));

      // 1. 給与単独社員再計算（サイレント実行）
      await handleRecalculateSingle(attEditModal.userId, true);

      // 2. 画面全体の最新化
      await fetchData();

      // 3. 出勤簿モーダルを最新の給与データで再取得・更新
      const { data: latestSlip } = await supabase
        .from('payslips')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('user_id', attEditModal.userId)
        .eq('year_month', attendanceSheetModal.payslip?.year_month || currentYearMonth)
        .maybeSingle();

      const updatedSlip = latestSlip ? { ...latestSlip, user: attendanceSheetModal.user } : attendanceSheetModal.payslip;
      if (updatedSlip) {
        await handleOpenAttendanceSheet(updatedSlip);
      }

      alert(`✅ ${attEditModal.date} の勤怠打刻を更新し、給与明細を自動再計算しました！`);
    } catch (e: any) {
      console.error('Save attendance record error:', e);
      alert('打刻の保存に失敗しました: ' + e.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 🕒 打刻レコードの削除（未打刻に戻す）
  const handleDeleteAttRecord = async () => {
    if (!tenantId || !attEditModal.userId || !attEditModal.date) return;
    if (!confirm(`【${attEditModal.date}】の打刻データを削除し、未打刻に戻しますか？\n（給与明細の出勤日数や実働時間も自動で再計算されます）`)) return;

    setIsSaving(true);
    try {
      await supabase
        .from('attendance_records')
        .delete()
        .eq('tenant_id', tenantId)
        .eq('user_id', attEditModal.userId)
        .eq('date', attEditModal.date);

      setAttEditModal(prev => ({ ...prev, isOpen: false }));

      // 給与再計算 & 画面最新化
      await handleRecalculateSingle(attEditModal.userId, true);
      await fetchData();

      // 出勤簿モーダル再読込
      const { data: latestSlip } = await supabase
        .from('payslips')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('user_id', attEditModal.userId)
        .eq('year_month', attendanceSheetModal.payslip?.year_month || currentYearMonth)
        .maybeSingle();

      const updatedSlip = latestSlip ? { ...latestSlip, user: attendanceSheetModal.user } : attendanceSheetModal.payslip;
      if (updatedSlip) {
        await handleOpenAttendanceSheet(updatedSlip);
      }

      alert(`🗑️ ${attEditModal.date} の打刻データを削除し、給与明細を再計算しました。`);
    } catch (e: any) {
      console.error('Delete attendance record error:', e);
      alert('打刻の削除に失敗しました: ' + e.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 給与マスタプロファイル保存
  const handleSaveProfile = async (prof: EmployeePayrollProfile) => {
    if (!tenantId) return;
    setIsSaving(true);
    try {
      // 1. LocalStorage バックアップへのマージ保存（SSOT保護）
      let localMaster: any = {};
      try {
        const raw = localStorage.getItem(`employee_master_backup_${prof.user_id}`);
        if (raw) localMaster = JSON.parse(raw);
      } catch {}

      localMaster = {
        ...localMaster,
        birth_date: prof.birth_date !== undefined ? prof.birth_date : localMaster.birth_date,
        salary_type: prof.salary_type,
        base_salary: prof.base_salary,
        hourly_wage: prof.hourly_wage,
        position_allowance: prof.position_allowance,
        qualification_allowance: prof.qualification_allowance,
        housing_allowance: prof.housing_allowance,
        family_allowance: prof.family_allowance,
        commuting_type: prof.commuting_type,
        commuting_daily_amount: prof.commuting_daily_amount,
        commuting_allowance: prof.commuting_allowance,
        tax_bracket: prof.tax_bracket || 'kou',
        scheduled_daily_hours: Number(prof.scheduled_daily_hours) || 8,
        bank_name: prof.bank_name !== undefined ? prof.bank_name : (localMaster.bank_name || ''),
        branch_name: prof.branch_name !== undefined ? prof.branch_name : (localMaster.branch_name || ''),
        account_type: prof.account_type || localMaster.account_type || 'ordinary',
        account_number: prof.account_number !== undefined ? prof.account_number : (localMaster.account_number || ''),
        account_holder: prof.account_holder !== undefined ? prof.account_holder : (localMaster.account_holder || ''),
        dependents_count: prof.dependents_count,
        updated_at: new Date().toISOString()
      };
      try {
        // supabase.from('employee_payroll_profiles') への保存と同時にテナント従業員キャッシュを同期
        localStorage.setItem(`employee_master_backup_${prof.user_id}`, JSON.stringify(localMaster));
      } catch { /* ignore */ }

      // 2. employee_payroll_profiles への保存（実スキーマ検証済みカラムのみを抽出）
      try {
        const cleanPayrollProfile = {
          tenant_id: tenantId,
          user_id: prof.user_id,
          salary_type: prof.salary_type,
          base_salary: prof.base_salary,
          hourly_wage: prof.hourly_wage,
          position_allowance: prof.position_allowance,
          qualification_allowance: prof.qualification_allowance,
          housing_allowance: prof.housing_allowance,
          family_allowance: prof.family_allowance,
          commuting_allowance: prof.commuting_allowance,
          commuting_taxable: prof.commuting_taxable ?? false,
          fixed_overtime_hours: prof.fixed_overtime_hours || 0,
          fixed_overtime_allowance: prof.fixed_overtime_allowance || 0,
          dependents_count: prof.dependents_count || 0,
          health_insurance_enabled: prof.health_insurance_enabled ?? true,
          health_standard_monthly_remuneration: prof.health_standard_monthly_remuneration ?? null,
          nursing_insurance_enabled: prof.nursing_insurance_enabled ?? null,
          pension_insurance_enabled: prof.pension_insurance_enabled ?? true,
          pension_standard_monthly_remuneration: prof.pension_standard_monthly_remuneration ?? null,
          employment_insurance_enabled: prof.employment_insurance_enabled ?? true,
          resident_tax_monthly: prof.resident_tax_monthly || 0,
          resident_tax_details: prof.resident_tax_details || null,
          tax_bracket: prof.tax_bracket || 'kou',
          bank_name: prof.bank_name || '',
          branch_name: prof.branch_name || '',
          account_type: prof.account_type || 'ordinary',
          account_number: prof.account_number || '',
          account_holder: prof.account_holder || '',
          birth_date: prof.birth_date || null,
          name_kana: (prof as any).name_kana || null,
          updated_at: new Date().toISOString()
        };

        const { error } = await supabase
          .from('employee_payroll_profiles')
          .upsert(cleanPayrollProfile, { onConflict: 'tenant_id,user_id' });

        if (error) console.warn('Supabase payroll profile upsert error:', error.message);
      } catch (dbErr) {
        console.warn('Supabase payroll profile exception:', dbErr);
      }

      // 3. employee_onboarding_profiles にも給与・各種手当・口座情報・扶養情報を双方向SSOT同期
      try {
        const fullOnbUpdate = {
          salary_type: prof.salary_type,
          base_salary: prof.base_salary,
          hourly_wage: prof.hourly_wage,
          position_allowance: prof.position_allowance,
          qualification_allowance: prof.qualification_allowance,
          housing_allowance: prof.housing_allowance,
          family_allowance: prof.family_allowance,
          commuting_allowance: prof.commuting_allowance,
          birth_date: prof.birth_date || null,
          bank_name: prof.bank_name,
          branch_name: prof.branch_name,
          account_type: prof.account_type,
          account_number: prof.account_number,
          account_holder: prof.account_holder,
          updated_at: new Date().toISOString()
        };
        const { error: onbFullErr } = await supabase
          .from('employee_onboarding_profiles')
          .update(fullOnbUpdate)
          .eq('tenant_id', tenantId)
          .eq('user_id', prof.user_id);

        if (onbFullErr) {
          // 旧DBスキーマ用の最小カラムフォールバック
          await supabase
            .from('employee_onboarding_profiles')
            .update({
              commuting_allowance: prof.commuting_allowance,
              bank_name: prof.bank_name,
              branch_name: prof.branch_name,
              account_type: prof.account_type,
              account_number: prof.account_number,
              account_holder: prof.account_holder,
              updated_at: new Date().toISOString()
            })
            .eq('tenant_id', tenantId)
            .eq('user_id', prof.user_id);
        }
      } catch {}

      // 4. 時給設定がある場合は shift_employee_settings の base_wage にも自動同期（シフト画面とのSSOT統一）
      if (prof.hourly_wage && prof.hourly_wage > 0 && prof.user_id) {
        try {
          const { data: existShiftSetting } = await supabase
            .from('shift_employee_settings')
            .select('id')
            .eq('tenant_id', tenantId)
            .eq('user_id', prof.user_id)
            .maybeSingle();
          if (existShiftSetting?.id) {
            await supabase
              .from('shift_employee_settings')
              .update({ base_wage: prof.hourly_wage })
              .eq('id', existShiftSetting.id);
          }
        } catch {}
      }

      // 5. users テーブル側にも生年月日を安全に同期
      if (prof.birth_date && prof.user_id) {
        try {
          await supabase
            .from('users')
            .update({ birth_date: prof.birth_date })
            .eq('id', prof.user_id);
        } catch (uErr) {
          console.warn('users birth_date update:', uErr);
        }
      }

      alert('従業員の給与マスタ設定（生年月日・口座・社保・手当）を保存しました！');
      setProfileModal(prev => ({ ...prev, isOpen: false }));
      await fetchData();
    } catch (err: any) {
      console.error('Save profile error:', err);
      alert('給与設定の保存に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 会社給与基本設定の保存
  const handleSavePayrollSettings = async () => {
    if (!tenantId) return;
    setIsSaving(true);
    try {
      const { error } = await supabase
        .from('payroll_settings')
        .upsert({
          tenant_id: tenantId,
          ...payrollSettings,
          updated_at: new Date().toISOString()
        }, { onConflict: 'tenant_id' });

      if (error) throw error;

      // 労働契約書テンプレート（laborContractTemplate）側にもSSOT同期保存！
      const currentTpl = getLaborContractTemplateFromStorage(tenantId);
      const { closingDayText, paymentDayText } = formatPayrollScheduleToText(
        payrollSettings.closing_day,
        payrollSettings.payment_month,
        payrollSettings.payment_day
      );
      saveLaborContractTemplateToStorage(tenantId, {
        ...currentTpl,
        closing_day_text: closingDayText,
        payment_day_text: paymentDayText
      });

      alert('会社給与基本設定を保存しました！適用都道府県・保険料率および雇用契約書の締切日・支払日条文が完全同期されました。');
      setSettingsModalOpen(false);
      await fetchData();
    } catch (err: any) {
      console.error('Save settings error:', err);
      alert('設定保存に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 銀行振込用CSVエクスポート
  const handleExportBankTransferCsv = () => {
    if (payslips.length === 0) {
      alert('出力対象の給与データがありません。');
      return;
    }

    const escapeCsv = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const headers = ['従業員コード', '氏名', '銀行名', '支店名', '口座種別', '口座番号', '受取人名', '差引支給額(手取り振込額)'];
    const rows = payslips.map(p => {
      const prof = payrollProfiles[p.user_id];
      const name = p.user?.name || '';
      const bName = prof?.bank_name || '';
      const brName = prof?.branch_name || '';
      const accType = prof?.account_type === 'current' ? '当座' : '普通';
      const accNum = prof?.account_number || '';
      const accHolder = prof?.account_holder || name;
      const amount = p.net_salary || 0;

      return [
        p.user_id,
        name,
        bName,
        brName,
        accType,
        accNum,
        accHolder,
        amount
      ];
    });

    const csvContent = [headers, ...rows].map(row => row.map(escapeCsv).join(',')).join('\r\n');
    const blob = new Blob([new Uint8Array([0xEF, 0xBB, 0xBF]), csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `給与振込データ_${currentYearMonth}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // サマリー集計
  const totalGrossEarnings = payslips.reduce((sum, p) => sum + (p.total_earnings || 0), 0);
  const totalDeductionSum = payslips.reduce((sum, p) => sum + (p.total_deductions || 0), 0);
  const totalNetSalarySum = payslips.reduce((sum, p) => sum + (p.net_salary || 0), 0);
  const publishedCount = payslips.filter(p => p.status === 'published').length;

  return (
    <div className="space-y-6">
      {/* 上部ヘッダー・月度ナビゲーション */}
      <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-100 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-center space-x-3">
          <div className="w-12 h-12 bg-gradient-to-tr from-indigo-600 to-violet-600 rounded-2xl flex items-center justify-center text-white shadow-md shadow-indigo-100">
            <DollarSign className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-black text-slate-800 flex items-center gap-2">
              クラウド給与計算・明細管理
              <span className="text-xs bg-indigo-50 text-indigo-700 font-bold px-2.5 py-1 rounded-full border border-indigo-100">
                勤怠100%自動連動
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">打刻データからのワンクリック自動計算、割増手当・社保・税金控除、Web明細発行</p>
          </div>
        </div>

        {/* 年月セレクター */}
        <div className="flex items-center gap-2 bg-slate-50 p-1.5 rounded-2xl border border-slate-200">
          <button onClick={handlePrevMonth} className="p-2 hover:bg-white rounded-xl transition text-slate-600 hover:shadow-xs cursor-pointer">
            <ChevronLeft className="w-5 h-5" />
          </button>
          <span className="font-black text-slate-800 text-base px-3 min-w-[130px] text-center">
            {currentMonth.getFullYear()}年 {currentMonth.getMonth() + 1}月度
          </span>
          <button onClick={handleNextMonth} className="p-2 hover:bg-white rounded-xl transition text-slate-600 hover:shadow-xs cursor-pointer">
            <ChevronRight className="w-5 h-5" />
          </button>
          <button onClick={handleCurrentMonth} className="text-xs font-bold bg-white text-indigo-600 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-indigo-50 transition cursor-pointer">
            今月
          </button>
        </div>
      </div>

      {/* 🧭 今月の給与計算 業務フロー（迷わず進められる5ステップ統合ガイド） */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 shadow-sm border border-slate-200/90 space-y-4">
        {/* ヘッダー部：ステータス ＆ 大見出し ＆ 次の一手 */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <div className="flex items-center gap-2 mb-1.5 flex-wrap">
              <span className="text-xs font-black px-3 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 flex items-center gap-1.5">
                <span>🧭</span>
                毎月の給与計算 業務フロー
              </span>
              <span className="text-xs font-bold text-slate-500">
                {currentMonth.getFullYear()}年{currentMonth.getMonth() + 1}月度
              </span>
              <span className={`text-xs font-black px-2.5 py-0.5 rounded-full border ${
                publishedCount === employees.length && employees.length > 0
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : isMonthCalculated
                  ? 'bg-blue-50 text-blue-700 border-blue-200'
                  : 'bg-amber-50 text-amber-700 border-amber-200 animate-pulse'
              }`}>
                {publishedCount === employees.length && employees.length > 0
                  ? '🎉 全員確定・Web公開中'
                  : isMonthCalculated
                  ? `📝 計算完了！確認中（確定済: ${publishedCount}/${employees.length}名）`
                  : '⏳ 勤怠集計待ち（未計算）'}
              </span>
            </div>
            <h3 className="text-base sm:text-lg font-black text-slate-800 tracking-tight">
              {!isMonthCalculated
                ? 'タイムカード打刻から、全員の給与を一括自動計算してください'
                : (publishedCount < employees.length || payslips.some(p => p.status !== 'published'))
                ? '金額を確認し、問題なければ「全員の給与を一括確定」を押してください'
                : '全員の給与が確定しました。スタッフへLINE一括通知または振込CSVを出力できます'}
            </h3>
          </div>

          <div className="flex items-center gap-2 bg-slate-50 p-2.5 rounded-2xl border border-slate-200/80 shrink-0">
            <span className="text-xs font-bold text-slate-500">次の一手:</span>
            <span className="text-xs sm:text-sm font-black text-emerald-800 bg-white px-3 py-1.5 rounded-xl border border-emerald-200 shadow-2xs">
              {publishedCount === employees.length && employees.length > 0 && payslips.length > 0
                ? '👉 STEP 4「💬 LINE一括通知」または「振込CSV出力」'
                : !attendanceClosingInfo.isClosed
                ? '👉 STEP 1「🔒 勤怠を一括締め確定」を押す'
                : !isMonthCalculated
                ? '👉 STEP 2「⚡ 全員分を一括計算する」を押す'
                : (publishedCount < employees.length || payslips.some(p => p.status !== 'published'))
                ? '👉 STEP 3 金額確認後「✅ 全員を一括確定する」を押す'
                : '👉 STEP 4「💬 LINE一括通知」または「振込CSV出力」'}
            </span>
          </div>
        </div>

        {/* 4ステップ業務ナビゲーションカード（freee等標準フローに準拠した直観的4段階） */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
          {/* STEP 1：勤怠の確認・締め（給与画面内完結型コントロール） */}
          <div
            className={`p-3 rounded-2xl border flex flex-col justify-between text-left transition-all ${
              !attendanceClosingInfo.isClosed
                ? 'bg-amber-50/70 border-amber-300 ring-2 ring-amber-200/60 shadow-xs'
                : 'bg-emerald-50/50 border-emerald-200 hover:border-emerald-300'
            }`}
          >
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className={`font-black text-[10px] ${!attendanceClosingInfo.isClosed ? 'text-amber-800' : 'text-emerald-700'}`}>
                  STEP 1（締め日）
                </span>
                <span className={`text-[9px] font-black px-1.5 py-0.5 rounded-full ${
                  !attendanceClosingInfo.isClosed
                    ? 'bg-amber-200 text-amber-900 animate-pulse'
                    : 'bg-emerald-100 text-emerald-800'
                }`}>
                  {!attendanceClosingInfo.isClosed ? '⏳ 未締め' : '🔒 確定済'}
                </span>
              </div>
              <div className="font-bold text-slate-800 flex items-center gap-1">
                <span>{!attendanceClosingInfo.isClosed ? '⏰ 勤怠の確認・締め' : '✅ 勤怠締め完了'}</span>
              </div>
              <div className="mt-1.5 text-[10px] space-y-1">
                {attendanceErrors.length > 0 ? (
                  <button
                    onClick={() => setIsAttendanceErrorsModalOpen(true)}
                    className="text-rose-800 font-bold bg-rose-100 hover:bg-rose-200 px-1.5 py-0.5 rounded-lg flex items-center justify-between gap-1 transition cursor-pointer w-full text-left border border-rose-200 shadow-2xs"
                    title="誰のどの日が打刻漏れ（未退勤等）になっているか確認し、その場で修正します"
                  >
                    <span className="flex items-center gap-1 font-black">
                      <AlertCircle className="w-3.5 h-3.5 text-rose-600 animate-pulse shrink-0" />
                      打刻漏れ {attendanceErrors.length}件
                    </span>
                    <span className="underline text-[9px] font-black">直す ➔</span>
                  </button>
                ) : (
                  <div className="text-emerald-800 font-bold bg-emerald-100/70 px-1.5 py-0.5 rounded-lg flex items-center justify-between border border-emerald-200/80">
                    <span className="flex items-center gap-1 font-bold">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      打刻エラー 0件（正常）
                    </span>
                  </div>
                )}

                {pendingLeaveRequests.length > 0 ? (
                  <button
                    onClick={() => setIsPendingRequestsModalOpen(true)}
                    className="text-amber-800 font-bold bg-amber-100 hover:bg-amber-200 px-1.5 py-0.5 rounded-lg flex items-center justify-between gap-1 transition cursor-pointer w-full text-left border border-amber-200"
                    title="未承認の休暇・打刻修正申請を確認・承認します"
                  >
                    <span className="flex items-center gap-1 font-black">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      未承認申請 {pendingLeaveRequests.length}件
                    </span>
                    <span className="underline ml-auto text-[9px] font-black">確認 ➔</span>
                  </button>
                ) : (
                  <div className="text-emerald-800 font-bold bg-emerald-100/70 px-1.5 py-0.5 rounded-lg flex items-center justify-between border border-emerald-200/80">
                    <span className="flex items-center gap-1 font-bold">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      未承認申請 0件
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-2.5 pt-2 border-t border-slate-200/60 flex flex-col gap-1">
              {!attendanceClosingInfo.isClosed ? (
                <button
                  onClick={handleCloseAttendance}
                  disabled={isProcessingAttendanceClosing}
                  className="w-full bg-[#9A6B2F] hover:bg-[#7D5624] text-white font-bold text-[11px] py-1.5 px-2 rounded-xl transition shadow-xs flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                  title="勤怠実績を確定ロックして給与計算へ引き渡します"
                >
                  {isProcessingAttendanceClosing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Lock className="w-3.5 h-3.5" />}
                  <span>🔒 勤怠を一括締め確定</span>
                </button>
              ) : (
                <div className="flex items-center justify-between text-[10px] pt-0.5">
                  <span className="text-emerald-700 font-bold flex items-center gap-0.5">
                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                    ロック中
                  </span>
                  <button
                    onClick={handleReopenAttendance}
                    disabled={isProcessingAttendanceClosing}
                    className="text-slate-500 hover:text-rose-600 underline font-medium cursor-pointer transition"
                    title="打刻修正や申請変更が必要な場合にロックを解除します"
                  >
                    🔓 解除
                  </button>
                </div>
              )}
              <div className="flex items-center justify-between text-[9px] text-slate-400 pt-0.5">
                <button
                  onClick={() => {
                    const ym = `${currentMonth.getFullYear()}-${String(currentMonth.getMonth() + 1).padStart(2, '0')}`;
                    navigate(tenantId ? `/kintai/admin?tab=attendance&month=${ym}&tenant_id=${tenantId}` : `/kintai/admin?tab=attendance&month=${ym}`);
                  }}
                  className="hover:text-blue-600 underline cursor-pointer"
                  title="出勤簿画面を別タブで確認します"
                >
                  出勤簿一覧 ↗
                </button>
              </div>
            </div>
          </div>

          {/* STEP 2：給与計算 ＆ 一覧確認（統合） */}
          <div
            className={`p-3 rounded-2xl border flex flex-col justify-between text-left transition-all ${
              !isMonthCalculated
                ? 'bg-gradient-to-br from-indigo-50 to-blue-50 border-indigo-300 ring-2 ring-indigo-200 shadow-xs'
                : 'bg-blue-50/50 border-blue-200 hover:border-blue-300'
            }`}
          >
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className={`font-black text-[10px] ${!isMonthCalculated ? 'text-indigo-600' : 'text-slate-500'}`}>
                  STEP 2 {!isMonthCalculated ? '★今ここ！' : publishedCount === employees.length ? '（完了）' : '（計算済）'}
                </span>
                <span className={`text-[9px] font-black px-1.5 py-0.5 rounded-full ${
                  !isMonthCalculated ? 'bg-indigo-100 text-indigo-700' : 'bg-emerald-100 text-emerald-800'
                }`}>
                  {!isMonthCalculated ? '未計算 ⚡' : '算定済 ✓'}
                </span>
              </div>
              <div className={`font-bold flex items-center gap-1 ${!isMonthCalculated ? 'text-indigo-950 font-black' : 'text-slate-800'}`}>
                <span>{!isMonthCalculated ? '⚡ 勤怠から一括自動計算' : '📋 給与一覧 ＆ 手当確認'}</span>
              </div>
              <p className={`text-[10px] mt-1 ${!isMonthCalculated ? 'text-indigo-700 font-bold' : 'text-slate-500'}`}>
                {!isMonthCalculated 
                  ? '実打刻時間・割増手当・社保・所得税を一括自動算定' 
                  : `全${employees.length}名の算定完了。下の表で手当・控除を確認`}
              </p>
            </div>

            <div className="mt-2.5 pt-2 border-t border-slate-200/60 flex flex-col gap-1.5">
              {!isMonthCalculated ? (
                <button
                  onClick={handleAutoGenerateFromAttendance}
                  disabled={isSaving || employees.length === 0}
                  className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] py-1.5 px-2 rounded-xl transition shadow-xs flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                  title="タイムカード打刻から全員の給与を一括自動計算します"
                >
                  {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <span>⚡ 全員分を一括計算する ➔</span>}
                </button>
              ) : (
                <>
                  <button
                    onClick={() => {
                      const el = document.getElementById('payslip-table-section');
                      el?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="w-full bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 font-bold text-[11px] py-1.5 px-2 rounded-xl transition shadow-2xs flex items-center justify-center gap-1 cursor-pointer"
                    title="下の明細テーブルへ移動し、手当や特別控除を微調整します"
                  >
                    <span>📋 給与一覧表を見る ↓</span>
                  </button>
                  <div className="flex items-center justify-between text-[9px] text-slate-400 pt-0.5">
                    <span>打刻修正時：</span>
                    <button
                      onClick={handleAutoGenerateFromAttendance}
                      disabled={isSaving}
                      className="text-indigo-600 hover:text-indigo-800 underline font-bold cursor-pointer transition"
                      title="出勤簿の打刻を修正した後に、最新データで再計算します"
                    >
                      🔄 最新勤怠から再計算
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* STEP 3：一括確定・Web公開 */}
          <div
            className={`p-3 rounded-2xl border flex flex-col justify-between text-left transition-all ${
              publishedCount > 0 && publishedCount < employees.length 
                ? 'bg-amber-50/70 border-amber-300 ring-2 ring-amber-200 shadow-xs' 
                : publishedCount === employees.length && employees.length > 0
                  ? 'bg-emerald-50/50 border-emerald-200 hover:border-emerald-300'
                  : isMonthCalculated
                    ? 'bg-gradient-to-br from-indigo-50 to-blue-50 border-indigo-300 ring-2 ring-indigo-200 shadow-xs'
                    : 'bg-slate-50/80 border-slate-200'
            }`}
          >
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className={`font-black text-[10px] ${
                  publishedCount === employees.length && employees.length > 0
                    ? 'text-emerald-700'
                    : isMonthCalculated ? 'text-indigo-600' : 'text-slate-400'
                }`}>
                  STEP 3 {publishedCount === employees.length && employees.length > 0 ? '（確定済）' : isMonthCalculated ? '★今ここ！' : '（支給前）'}
                </span>
                <span className={`text-[9px] font-black px-1.5 py-0.5 rounded-full ${
                  publishedCount === employees.length && employees.length > 0
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-slate-200 text-slate-700'
                }`}>
                  {publishedCount === employees.length && employees.length > 0 ? '確定済 ✓' : '確定 🔒'}
                </span>
              </div>
              <div className="font-bold text-slate-800 flex items-center gap-1">
                <span>🔒 一括確定・Web公開</span>
              </div>
              <p className="text-[10px] text-slate-500 mt-1">社員のスマホマイページへ明細を即時公開</p>
            </div>

            <div className="mt-2.5 pt-2 border-t border-slate-200/60 flex flex-col gap-1">
              <button
                onClick={() => {
                  if (publishedCount === employees.length && employees.length > 0) {
                    handleUnpublishAll();
                  } else {
                    handlePublishAll();
                  }
                }}
                disabled={isSaving || payslips.length === 0}
                className={`w-full font-bold text-[11px] py-1.5 px-2 rounded-xl transition shadow-xs flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 ${
                  publishedCount === employees.length && employees.length > 0
                    ? 'bg-white hover:bg-rose-50 text-rose-600 border border-rose-200'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
                title={publishedCount === employees.length && employees.length > 0 ? 'クリックで確定を取り消し、下書きに戻します' : '全員の給与を一括確定してWeb公開します'}
              >
                {publishedCount === employees.length && employees.length > 0 ? (
                  <span>⬅ 下書きに戻す（確定取消）</span>
                ) : (
                  <span>✅ 全員一括確定する ➔</span>
                )}
              </button>
              <div className="text-[9px] text-slate-400 text-center pt-0.5">
                確定済: {publishedCount} / {employees.length}名
              </div>
            </div>
          </div>

          {/* STEP 4：振込CSV ＆ LINE通知 */}
          <div
            className={`p-3 rounded-2xl border flex flex-col justify-between text-left transition-all ${
              publishedCount === employees.length && employees.length > 0 
                ? 'bg-emerald-50/90 border-emerald-300 ring-2 ring-emerald-200 shadow-xs' 
                : 'bg-slate-50/80 border-slate-200'
            }`}
          >
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className={`font-black text-[10px] ${publishedCount === employees.length && employees.length > 0 ? 'text-emerald-700 font-black' : 'text-slate-400'}`}>
                  STEP 4（支給日）
                </span>
                <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
                  publishedCount === employees.length && employees.length > 0
                    ? 'bg-emerald-200 text-emerald-900 font-black'
                    : 'bg-slate-200 text-slate-700'
                }`}>
                  {publishedCount === employees.length && employees.length > 0 ? '通知・出力可能 💬' : '出力 📥'}
                </span>
              </div>
              <div className={`font-bold flex items-center gap-1 ${publishedCount === employees.length && employees.length > 0 ? 'text-emerald-950 font-black' : 'text-slate-800'}`}>
                <span>💬 LINE通知 ＆ 振込CSV</span>
              </div>
              <p className="text-[10px] text-slate-500 mt-1">スタッフへWeb明細LINE配信 ＆ 振込CSV</p>
            </div>

            <div className="mt-2.5 pt-2 border-t border-slate-200/60 flex flex-col gap-1.5">
              {/* 🌟 LINE一括通知ボタン（確定済みの主役） */}
              {lineConfig.mode !== 'none' ? (
                <button
                  onClick={handleSendPayslipLineBatch}
                  disabled={isSendingLine || payslips.length === 0 || publishedCount < employees.length}
                  className={`w-full font-black text-xs py-2 px-2.5 rounded-xl transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 active:scale-98 ${
                    publishedCount === employees.length && employees.length > 0
                      ? 'bg-[#06C755] hover:bg-[#05b34c] text-white shadow-md shadow-[#06C755]/20 animate-pulse'
                      : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                  }`}
                  title={publishedCount === employees.length && employees.length > 0 ? '連携済みスタッフ全員へWeb給与明細をLINE一括送信します' : '全員の給与が確定した後にLINE通知が可能になります'}
                >
                  {isSendingLine ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MessageSquare className="w-3.5 h-3.5 text-white" />}
                  <span>💬 Web給与明細をLINE一括送信 ➔</span>
                </button>
              ) : (
                <button
                  onClick={() => {
                    setManualShareModal({
                      isOpen: true,
                      selectedUserId: payslips[0]?.user_id || ''
                    });
                  }}
                  disabled={payslips.length === 0}
                  className="w-full bg-slate-700 hover:bg-slate-800 text-white font-bold text-[11px] py-1.5 px-2 rounded-xl transition shadow-xs flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                  title="手動で個人LINEへ送るためのテキストをコピーします"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-300" />
                  <span>📋 個人LINE用コピー ➔</span>
                </button>
              )}

              {/* 振込CSV出力ボタン */}
              <button
                onClick={handleExportBankTransferCsv}
                disabled={payslips.length === 0}
                className="w-full bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300/80 font-bold text-[11px] py-1.5 px-2 rounded-xl transition shadow-2xs flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                title="全銀協形式の振込CSVを出力し、ネットバンキングで一括振込を行います"
              >
                <Download className="w-3.5 h-3.5 text-emerald-700" />
                <span>📥 振込CSVダウンロード</span>
              </button>
              <div className="text-[9px] text-slate-400 text-center pt-0.5">
                全銀協フォーマット準拠
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 📍 適用社会保険料率バッジバー（スッキリ折りたたみ式） */}
      {(() => {
        const prefCode = payrollSettings.prefecture_code || tenantInfo?.prefecture_code || '13';
        const prefData = getPrefectureRate(prefCode);
        const bType = payrollSettings.employment_insurance_business_type || 'general';
        const eiSetting = EMPLOYMENT_INSURANCE_RATES_R8[bType];
        const activeEmpRate = payrollSettings.employment_insurance_rate !== undefined 
          ? payrollSettings.employment_insurance_rate 
          : eiSetting.workerRate;
        return (
          <div className="bg-slate-50 hover:bg-slate-100/70 border border-slate-200/80 rounded-2xl p-2.5 px-4 text-xs transition shadow-2xs">
            <div 
              className="flex items-center justify-between cursor-pointer select-none"
              onClick={() => setIsInsuranceBarOpen(!isInsuranceBarOpen)}
            >
              <div className="flex items-center gap-2">
                <span className="text-slate-400">⚙️</span>
                <span className="font-bold text-slate-700">適用社会保険料率:</span>
                <span className="font-black text-indigo-700 text-xs sm:text-sm">{prefData.name}</span>
                <span className="text-slate-500 text-[11px] hidden sm:inline font-mono">
                  （健保 {(prefData.healthRate * 100).toFixed(2)}% / 厚年 18.30% / 雇用 {(activeEmpRate * 100).toFixed(1)}%）
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-600 hover:text-indigo-800">
                <span>{isInsuranceBarOpen ? '詳細を閉じる ▲' : '詳細・料率設定を変更 ▼'}</span>
              </div>
            </div>

            {isInsuranceBarOpen && (
              <div className="mt-3 pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 animate-in fade-in duration-200">
                <div className="text-[11px] text-slate-600 font-mono leading-relaxed">
                  <span>健康保険: 折半 {(prefData.healthRate * 50).toFixed(3)}% ｜ 厚生年金: 18.30% ｜ 雇用保険: {eiSetting.name} ({(activeEmpRate * 100).toFixed(1)}%) ｜ 介護保険: 1.60%</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setBonusReportModalOpen(true)}
                    className="text-[11px] bg-gradient-to-r from-fuchsia-600 to-pink-600 hover:from-fuchsia-700 hover:to-pink-700 text-white font-black px-3 py-1.5 rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
                    title="日本年金機構公式様式コード2265に準拠した被保険者賞与支払届を作成・A4印刷"
                  >
                    <Gift className="w-3.5 h-3.5" />
                    🎁 賞与支払届（年金機構公式）
                  </button>

                  <button
                    type="button"
                    onClick={() => setMonthlyRevisionModalOpen(true)}
                    className="text-[11px] bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white font-black px-3 py-1.5 rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
                    title="日本年金機構公式様式コード2221に準拠した被保険者報酬月額変更届（随時改定）を作成・A4印刷"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    📋 月額変更届（様式2221）
                    {monthlyRevisionEligibleCandidates.length > 0 && (
                      <span className="bg-amber-400 text-slate-900 text-[10px] font-black px-1.5 py-0.2 rounded-full ml-0.5">
                        {monthlyRevisionEligibleCandidates.length}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setSettingsModalOpen(true)}
                    className="text-[11px] bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold px-3 py-1.5 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <SettingsIcon className="w-3.5 h-3.5 text-indigo-600" />
                    料率・事業設定を変更
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* ⚠️ 全社給与改定（昇給）検知アラートバナー（日給制の日数計算や入退社日割りによる誤検知を除外） */}
      {(() => {
        const revisedList = payslips.filter(slip => {
          if (slip.status === 'published' || slip.prorated_applied) return false;
          const prof = payrollProfiles[slip.user_id];
          const sType = prof?.salary_type || slip.salary_type || 'monthly';
          if (sType === 'hourly') {
            return (prof?.hourly_wage || 0) !== (slip.hourly_wage || 0);
          }
          if (sType === 'daily') {
            const masterDaily = prof?.base_salary || 0;
            const expectedBase = Math.round((slip.work_days || 0) * masterDaily);
            return (slip.work_days || 0) > 0 && expectedBase !== (slip.base_salary || 0);
          }
          return (prof?.base_salary || 0) !== (slip.base_salary || 0);
        });

        if (revisedList.length > 0) {
          return (
            <div className="bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 text-white rounded-3xl p-5 shadow-lg flex flex-col md:flex-row md:items-center md:justify-between gap-4 border border-amber-300">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center text-2xl shrink-0">
                  📢
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="font-black text-base tracking-tight">
                      給与改定（昇給）が検知された社員が {revisedList.length} 名 います！
                    </h4>
                    <span className="bg-white text-orange-600 text-[10px] font-black px-2 py-0.5 rounded-full">
                      最新マスタ反映待ち
                    </span>
                  </div>
                  <p className="text-xs text-amber-100 mt-0.5">
                    台帳で昇給された新給与（{revisedList.map(r => r.user?.name).slice(0, 3).join('、')}{revisedList.length > 3 ? ' 他' : ''}）が明細に未反映です。最新マスタで再計算を実行してください。
                  </p>
                </div>
              </div>
              <button
                onClick={handleAutoGenerateFromAttendance}
                className="px-5 py-2.5 bg-white text-orange-700 hover:bg-orange-50 rounded-2xl font-black text-xs transition shadow-md cursor-pointer shrink-0 flex items-center justify-center gap-2"
              >
                <Sparkles className="w-4 h-4 text-orange-600" />
                ⚡ 全員を最新マスタで一括再計算する
              </button>
            </div>
          );
        }
        return null;
      })()}

      {/* 📢 社保 随時改定（月変）常設モニタリングバー */}
      {monthlyRevisionEligibleCandidates.length > 0 ? (
        <div className="bg-gradient-to-r from-purple-50 via-indigo-50/60 to-purple-50/40 border-2 border-purple-300 rounded-3xl p-5 shadow-xs transition flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-purple-600 text-white flex items-center justify-center shrink-0 shadow-xs text-xl font-black">
              📋
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="bg-purple-600 text-white font-black text-xs px-2.5 py-0.5 rounded-full shadow-2xs">
                  要手続き
                </span>
                <h4 className="font-black text-base text-purple-950">
                  {currentYearMonth} 改定：月額変更届（月変）の対象候補が {monthlyRevisionEligibleCandidates.length} 名 検出されました
                </h4>
              </div>
              <p className="text-xs text-purple-800/90 mt-1 leading-relaxed">
                基本給などの固定的賃金変動から3ヶ月間の給与実績により、標準報酬月額が2等級以上変動する社員がいます。日本年金機構公式様式コード2221（月額変更届）の届出を行ってください。
              </p>
              <div className="flex flex-wrap gap-2 mt-2.5">
                {monthlyRevisionEligibleCandidates.map(c => (
                  <span key={c.userId} className="text-xs bg-white/95 border border-purple-200 text-purple-900 px-2.5 py-1 rounded-xl font-bold shadow-2xs flex items-center gap-1.5">
                    👤 {c.userName}
                    <span className="text-[10px] bg-purple-100 text-purple-700 px-1.5 py-0.2 rounded font-black">
                      {c.changeType} {c.healthGradeDiff > 0 ? `+${c.healthGradeDiff}` : c.healthGradeDiff}等級差
                    </span>
                  </span>
                ))}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setMonthlyRevisionModalOpen(true)}
            className="shrink-0 px-5 py-3 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 active:scale-95 text-white font-black text-xs sm:text-sm rounded-2xl shadow-md transition flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>📋 月額変更届（様式2221）を作成・印刷</span>
          </button>
        </div>
      ) : (
        <div className="bg-slate-50/90 hover:bg-slate-100/70 border border-slate-200/80 rounded-2xl px-4 py-2.5 shadow-2xs transition flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 text-sm">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div className="flex items-center gap-2 flex-wrap text-xs">
              <span className="bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full text-[10px] border border-emerald-200">
                月変チェック
              </span>
              <span className="font-bold text-slate-700">
                {currentYearMonth} 改定：月変（随時改定）の該当者はいません
              </span>
              <span className="text-slate-400 text-[11px] hidden md:inline">
                （固定的賃金変動に伴う2等級以上の差分なし・届出不要）
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMonthlyRevisionModalOpen(true)}
            className="text-xs font-bold text-slate-500 hover:text-purple-600 bg-white hover:bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200 shadow-2xs transition flex items-center gap-1.5 self-end sm:self-auto cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-slate-400" />
            <span>月変の詳細・履歴を確認</span>
          </button>
        </div>
      )}

      {/* 📢 未計算月ガイダンスバナー */}
      {!isMonthCalculated && (
        <div className="bg-gradient-to-r from-blue-600 via-indigo-600 to-indigo-700 text-white rounded-3xl p-5 shadow-lg flex flex-col md:flex-row md:items-center md:justify-between gap-4 border border-indigo-400">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center text-2xl shrink-0">
              ⚡
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h4 className="font-black text-base tracking-tight">
                  【{currentMonth.getFullYear()}年{currentMonth.getMonth() + 1}月度】の給与計算はまだ実行されていません
                </h4>
                <span className="bg-amber-300 text-indigo-950 text-[10px] font-black px-2.5 py-0.5 rounded-full shadow-2xs">
                  勤怠未集計（プレビュー表示中）
                </span>
              </div>
              <p className="text-xs text-indigo-100 mt-1 leading-relaxed">
                現在の表示金額は、基本給マスタに基づいた概算値です。出勤簿の打刻締め後、右の<strong>【⚡ 勤怠から一括自動計算】</strong>をクリックすると、実際のタイムカード打刻・残業時間・中途入社日を反映した正確な給与明細が一括生成されます。
              </p>
            </div>
          </div>
          <button
            onClick={handleAutoGenerateFromAttendance}
            disabled={isSaving || employees.length === 0}
            className="px-5 py-3 bg-white text-indigo-700 hover:bg-indigo-50 rounded-2xl font-black text-xs transition shadow-md cursor-pointer shrink-0 flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4 text-indigo-600" />}
            ⚡ 勤怠から一括自動計算を実行する
          </button>
        </div>
      )}

      {/* サマリーカード */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold">対象従業員数</span>
            <Users className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-black text-slate-800">{payslips.length}</span>
            <span className="text-xs text-slate-400 font-bold">/ 全{employees.length}名</span>
          </div>
          <div className="mt-2 text-[11px] text-slate-500 flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
            <span>確定公開済: {publishedCount}名</span>
            {!isMonthCalculated && (
              <span className="text-[10px] text-amber-600 font-bold bg-amber-50 px-1.5 py-0.2 rounded ml-1 border border-amber-200">
                勤怠未計算
              </span>
            )}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <span className="text-xs font-bold tracking-wider">総支給額 合計</span>
            <DollarSign className="w-4 h-4 text-[#3D7A68]" />
          </div>
          <div className="text-2xl font-black text-[#2E7D62] tracking-tight">
            ¥{totalGrossEarnings.toLocaleString()}
          </div>
          <div className="mt-2 text-[11px] text-slate-400 font-medium">
            {!isMonthCalculated ? '基本給マスタの概算プレビュー' : '基本給 + 各種割増 + 手当'}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <span className="text-xs font-bold tracking-wider">総控除額 合計</span>
            <Building2 className="w-4 h-4 text-[#B25E5E]" />
          </div>
          <div className="text-2xl font-black text-[#B25E5E] tracking-tight">
            ¥{totalDeductionSum.toLocaleString()}
          </div>
          <div className="mt-2 text-[11px] text-slate-400 font-medium">
            {!isMonthCalculated ? '概算控除（社保・税金）' : '社保 + 雇用保険 + 所得税 + 住民税'}
          </div>
        </div>

        {/* 差引支給額：上質で落ち着いたディープマットスレート */}
        <div className="bg-[#1E293B] rounded-2xl p-5 text-white shadow-sm border border-slate-700/60">
          <div className="flex items-center justify-between text-slate-300 mb-2">
            <span className="text-xs font-bold tracking-wider">差引支給額 (振込合計)</span>
            <CreditCard className="w-4 h-4 text-[#E2C37A]" />
          </div>
          <div className="text-2xl font-black text-white tracking-tight">
            ¥{totalNetSalarySum.toLocaleString()}
          </div>
          <div className="mt-2 text-[11px] text-slate-300 font-medium">
            {!isMonthCalculated ? '従業員手取り概算（勤怠未反映）' : '従業員手取り振込総額'}
          </div>
        </div>
      </div>

      {/* 🧭 業務フロー完全連動型・迷子ゼロ アクションツールバー（モダンくすみパレット仕様） */}
      <div className="bg-white rounded-3xl p-5 shadow-xs border border-slate-200/80 space-y-4">
        {/* 上段：現在のステップ状況とメインCTA（今押すべき1つの主役ボタン） */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className={`text-xs px-3 py-1 rounded-full font-bold flex items-center gap-1.5 transition ${
                publishedCount === employees.length && employees.length > 0 && payslips.length > 0
                  ? 'bg-[#EFF7F4] text-[#2B735A] border border-[#CDE5DC]'
                  : !attendanceClosingInfo.isClosed
                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                  : !isMonthCalculated 
                  ? 'bg-[#FDF6ED] text-[#9A6B2F] border border-[#F2DEBF]'
                  : (publishedCount < employees.length || payslips.some(p => p.status !== 'published'))
                  ? 'bg-[#F0F5FA] text-[#3E6B89] border border-[#D1E1EC]'
                  : 'bg-[#EFF7F4] text-[#2B735A] border border-[#CDE5DC]'
              }`}>
                {publishedCount === employees.length && employees.length > 0 && payslips.length > 0
                  ? '🎉 ステップ 4 / 4：全員確定完了（LINE通知・振込可能）'
                  : !attendanceClosingInfo.isClosed
                  ? '👣 ステップ 1 / 4：勤怠締め待ち'
                  : !isMonthCalculated 
                  ? '👣 ステップ 2 / 4：勤怠計算待ち'
                  : (publishedCount < employees.length || payslips.some(p => p.status !== 'published'))
                  ? `👣 ステップ 3 / 4：内容確認・確定待ち（確定済: ${publishedCount}/${employees.length}名）`
                  : '🎉 ステップ 4 / 4：全員確定完了（LINE通知・振込可能）'
                }
              </span>
              <span className="text-xs text-slate-400 font-medium hidden sm:inline">
                {publishedCount === employees.length && employees.length > 0 && payslips.length > 0
                  ? '※全員の給与が確定しました。スタッフへLINE一括通知できます'
                  : !attendanceClosingInfo.isClosed
                  ? '※打刻漏れや申請を確認し、勤怠を締め確定してください'
                  : !isMonthCalculated 
                  ? '※確定した勤怠データから当月の給与を一括試算してください'
                  : (publishedCount < employees.length || payslips.some(p => p.status !== 'published'))
                  ? '※金額を確認し、「全員の給与を一括確定」を押してください'
                  : '※全員の給与が確定しました。スタッフへLINE一括通知できます'
                }
              </span>
            </div>
            <h3 className="text-lg font-black text-slate-800 tracking-tight">
              {publishedCount === employees.length && employees.length > 0 && payslips.length > 0
                ? '【STEP 4】Web給与明細の発行通知（LINE一括送信）＆ 振込CSV'
                : !attendanceClosingInfo.isClosed
                ? '【STEP 1】打刻漏れ・申請を確認し、勤怠を締め確定（全社ロック）'
                : !isMonthCalculated 
                ? '【STEP 2】確定した勤怠データから全員の給与を一括自動計算'
                : (publishedCount < employees.length || payslips.some(p => p.status !== 'published'))
                ? '【STEP 3】給与一覧表で金額・手当を確認し、全従業員の明細を一括確定（Web公開）'
                : '【STEP 4】Web給与明細の発行通知（LINE一括送信）＆ 振込CSV'
              }
            </h3>
          </div>

          {/* 今押すべき主役ボタン（1つだけ強調表示・上質くすみマット調） */}
          <div className="flex items-center gap-2 flex-wrap">
            {publishedCount === employees.length && employees.length > 0 && payslips.length > 0 ? (
              // 🌟 STEP 4 主役ボタン群（全員確定済：LINE一括通知 ＋ 救済ボタン：確定を取り消して下書きに戻す）
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={handleUnpublishAll}
                  disabled={isSaving || payslips.length === 0}
                  className="bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs sm:text-sm px-4 py-3 rounded-2xl transition border border-rose-200 flex items-center gap-2 cursor-pointer shadow-xs disabled:opacity-50"
                  title="確定を取り消して下書きに戻し、従業員へのWeb公開を一時取下げて手当・控除の再修正ができるようにします"
                >
                  <RotateCcw className="w-4 h-4 text-rose-500" />
                  <span>⬅ 確定を取り消す（下書きに戻して修正）</span>
                </button>
                {lineConfig.mode !== 'none' ? (
                  <button
                    onClick={handleSendPayslipLineBatch}
                    disabled={isSendingLine || payslips.length === 0}
                    className="bg-[#25785C] hover:bg-[#1D604A] text-white font-bold text-sm px-6 py-3 rounded-2xl transition shadow-md shadow-[#25785C]/20 flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
                  >
                    {isSendingLine ? <Loader2 className="w-5 h-5 animate-spin" /> : <MessageSquare className="w-5 h-5 text-emerald-100" />}
                    <span className="text-base font-bold">🟢 スタッフ全員へLINE一括通知する</span>
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setManualShareModal({
                        isOpen: true,
                        selectedUserId: payslips[0]?.user_id || ''
                      });
                    }}
                    disabled={payslips.length === 0}
                    className="bg-[#334155] hover:bg-[#1E293B] text-white font-bold text-sm px-6 py-3 rounded-2xl transition shadow-md flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
                  >
                    <Copy className="w-5 h-5 text-slate-300" />
                    <span className="text-base font-bold">📋 個人LINE送信用テキスト（個別コピー）</span>
                  </button>
                )}
              </div>
            ) : !attendanceClosingInfo.isClosed ? (
              // 🌟 STEP 1 主役ボタン群（勤怠締め確定 ＆ 先行試算）
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={handleCloseAttendance}
                  disabled={isProcessingAttendanceClosing}
                  className="bg-[#9A6B2F] hover:bg-[#7D5624] text-white font-bold text-sm px-6 py-3 rounded-2xl transition shadow-md flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
                  title="当月の勤怠実績を確定ロックして給与計算へ引き渡します"
                >
                  {isProcessingAttendanceClosing ? <Loader2 className="w-5 h-5 animate-spin" /> : <Lock className="w-5 h-5 text-amber-200" />}
                  <span className="text-base font-bold">🔒 勤怠を一括締め確定する</span>
                </button>
                <button
                  onClick={handleAutoGenerateFromAttendance}
                  disabled={isSaving || employees.length === 0}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs sm:text-sm px-4 py-3 rounded-2xl transition border border-slate-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  title="勤怠締めを行わずに、現在の打刻データで給与を試算します"
                >
                  <Sparkles className="w-4 h-4 text-amber-600" />
                  <span>⚡ 締めずに試算実行</span>
                </button>
              </div>
            ) : !isMonthCalculated ? (
              // 🌟 STEP 2 主役ボタン（上質なスモーキーチャコール）
              <button
                onClick={handleAutoGenerateFromAttendance}
                disabled={isSaving || employees.length === 0}
                className="bg-[#334155] hover:bg-[#1E293B] text-white font-bold text-sm px-6 py-3 rounded-2xl transition shadow-md shadow-slate-900/10 flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
              >
                {isSaving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Sparkles className="w-5 h-5 text-[#F6D389]" />}
                <span className="text-base font-bold">⚡ 勤怠から一括自動計算を実行</span>
              </button>
            ) : (publishedCount < employees.length || payslips.some(p => p.status !== 'published')) ? (
              // 🌟 STEP 3 アクション群（一括確定が圧倒的主役 ＋ 打刻修正時用の控えめな再計算）
              <div className="flex items-center gap-2.5 flex-wrap">
                <button
                  onClick={handlePublishAll}
                  disabled={isSaving || payslips.length === 0}
                  className="bg-[#2E7D62] hover:bg-[#24634E] text-white font-bold text-sm px-6 py-3 rounded-2xl transition shadow-md shadow-[#2E7D62]/20 flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
                  title="金額を確認し、全従業員の給与明細を確定してWeb公開します"
                >
                  {isSaving ? <Loader2 className="w-5 h-5 animate-spin" /> : <CheckCircle2 className="w-5 h-5 text-emerald-200" />}
                  <span className="text-base font-bold">✅ 全員の給与を一括確定する（Web公開）</span>
                </button>
                <button
                  onClick={handleAutoGenerateFromAttendance}
                  disabled={isSaving || employees.length === 0}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 font-bold text-xs px-3.5 py-3 rounded-2xl transition border border-slate-200 flex items-center gap-1.5 cursor-pointer shadow-2xs disabled:opacity-50"
                  title="出勤簿で打刻を修正した場合にのみ押してください。最新データで給与を再集計します"
                >
                  {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4 text-slate-500" />}
                  <span>打刻修正後に再計算</span>
                </button>
              </div>
            ) : (
              // 🌟 STEP 4/5 アクション群（全員確定済：LINE一括通知 ＋ 救済ボタン：確定を取り消して下書きに戻す）
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={handleUnpublishAll}
                  disabled={isSaving || payslips.length === 0}
                  className="bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs sm:text-sm px-4 py-3 rounded-2xl transition border border-rose-200 flex items-center gap-2 cursor-pointer shadow-xs disabled:opacity-50"
                  title="確定を取り消して下書きに戻し、従業員へのWeb公開を一時取下げて手当・控除の再修正ができるようにします"
                >
                  <RotateCcw className="w-4 h-4 text-rose-500" />
                  <span>⬅ 確定を取り消す（下書きに戻して修正）</span>
                </button>
                {lineConfig.mode !== 'none' ? (
                  <button
                    onClick={handleSendPayslipLineBatch}
                    disabled={isSendingLine || payslips.length === 0}
                    className="bg-[#25785C] hover:bg-[#1D604A] text-white font-bold text-sm px-6 py-3 rounded-2xl transition shadow-md shadow-[#25785C]/20 flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
                  >
                    {isSendingLine ? <Loader2 className="w-5 h-5 animate-spin" /> : <MessageSquare className="w-5 h-5 text-emerald-100" />}
                    <span className="text-base font-bold">🟢 スタッフ全員へLINE一括通知する</span>
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setManualShareModal({
                        isOpen: true,
                        selectedUserId: payslips[0]?.user_id || ''
                      });
                    }}
                    disabled={payslips.length === 0}
                    className="bg-[#334155] hover:bg-[#1E293B] text-white font-bold text-sm px-6 py-3 rounded-2xl transition shadow-md flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
                  >
                    <Copy className="w-5 h-5 text-slate-300" />
                    <span className="text-base font-bold">📋 個人LINE送信用テキスト（個別コピー）</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* 下段：サブアクション（CSV出力・LINEロック安全バッジ・設定） */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            {/* 振込CSV出力 */}
            <button
              onClick={handleExportBankTransferCsv}
              disabled={payslips.length === 0}
              className="bg-slate-50 hover:bg-slate-100 text-slate-600 hover:text-slate-800 border border-slate-200/90 font-medium text-xs px-3.5 py-2 rounded-xl transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              <span>振込CSV出力</span>
            </button>

            {/* 🌟 確定済みの場合、サブアクションバーにも「💬 LINE一括通知」ボタンを配置 */}
            {publishedCount === employees.length && employees.length > 0 && (
              lineConfig.mode !== 'none' ? (
                <button
                  onClick={handleSendPayslipLineBatch}
                  disabled={isSendingLine || payslips.length === 0}
                  className="bg-[#25785C] hover:bg-[#1D604A] text-white font-bold text-xs px-3.5 py-2 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                  title="確定済みスタッフ全員へWeb給与明細をLINE一括通知します"
                >
                  {isSendingLine ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MessageSquare className="w-3.5 h-3.5 text-emerald-200" />}
                  <span>💬 LINE一括通知</span>
                </button>
              ) : (
                <button
                  onClick={() => {
                    setManualShareModal({
                      isOpen: true,
                      selectedUserId: payslips[0]?.user_id || ''
                    });
                  }}
                  disabled={payslips.length === 0}
                  className="bg-slate-700 hover:bg-slate-800 text-white font-bold text-xs px-3.5 py-2 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                  title="個人LINE送信用テキストをコピーします"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-300" />
                  <span>📋 LINE送信用コピー</span>
                </button>
              )
            )}

            {/* 未確定時のLINE誤爆防止 安全ロックバッジ（落ち着いたソフトアンバー） */}
            {(publishedCount < employees.length || payslips.some(p => p.status !== 'published')) && (
              <span className="text-xs bg-[#FDF9F2] text-[#8D6B35] border border-[#F2E5CE] px-3 py-1.5 rounded-xl font-medium flex items-center gap-1.5" title="未確定の明細がスタッフに誤送信されるのを防止するため、全員確定後にLINE通知が可能になります">
                <Lock className="w-3.5 h-3.5 text-[#B89248]" />
                <span>LINE通知ロック中（未確定あり）</span>
              </span>
            )}

            {/* 一括下書きに戻す（控えめなくすみテラコッタ） */}
            {publishedCount > 0 && (
              <button
                onClick={handleUnpublishAll}
                disabled={isSaving || payslips.length === 0}
                className="bg-[#FCF4F4] hover:bg-[#FBE8E8] text-[#A64B4B] border border-[#F5D5D5] font-medium text-xs px-3 py-2 rounded-xl transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                title="全員の給与明細を一度下書きに戻し、従業員へのWeb公開を取下げます"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#C26B6B]" />
                <span>下書きに戻す（公開取下げ）</span>
              </button>
            )}

          </div>

          {/* 右端：LINEプラン状況 ＆ 会社給与設定 */}
          <div className="flex items-center gap-2">
            {lineConfig.mode === 'rakumaru_official' ? (
              <span className="bg-[#EFF7F4] text-[#2B735A] border border-[#CDE5DC] px-2.5 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#3D7A68]"></span>
                公式LINE代行（自動配信）
              </span>
            ) : lineConfig.mode === 'own_official' ? (
              <span className="bg-[#F0F5FA] text-[#3E6B89] border border-[#D1E1EC] px-2.5 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#4A7A9E]"></span>
                自社公式LINE（自動配信）
              </span>
            ) : (
              <span className="bg-slate-100 text-slate-500 border border-slate-200/90 px-2.5 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5" title="公式LINEプラン契約でボタン1つの一斉自動配信が可能になります">
                <span className="w-2 h-2 rounded-full bg-slate-400"></span>
                手動通知モード（無料）
              </span>
            )}

            <button
              onClick={() => setSettingsModalOpen(true)}
              className="bg-slate-50 hover:bg-slate-100 text-slate-600 hover:text-slate-800 font-medium text-xs px-3 py-2 rounded-xl transition border border-slate-200/90 flex items-center gap-1.5 cursor-pointer"
            >
              <SettingsIcon className="w-3.5 h-3.5 text-slate-400" />
              会社給与設定
            </button>
          </div>
        </div>
      </div>

      {/* 💡 給与計算のやり直し・ステップ戻り方レスキューガイダンス */}
      <div className="bg-gradient-to-r from-sky-50 via-blue-50 to-indigo-50 border border-blue-200 rounded-3xl p-4 sm:p-5 shadow-xs">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-xs font-black text-sm">
            💡
          </div>
          <div className="flex-1">
            <h4 className="text-sm font-black text-slate-800 flex items-center gap-2">
              給与計算をやり直したい・前のステップに戻りたいときは？
              <span className="text-[10px] bg-blue-100 text-blue-800 font-bold px-2 py-0.5 rounded-full">
                安心レスキュー案内
              </span>
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-2.5 text-xs">
              <div className="bg-white p-3 rounded-xl border border-blue-100 shadow-2xs">
                <div className="font-bold text-slate-800 flex items-center gap-1.5 mb-1">
                  <span className="text-blue-600 font-black">①</span>
                  <span>打刻漏れや時間をその場で直したい</span>
                </div>
                <p className="text-slate-600 text-[11px] leading-relaxed">
                  下の各社員にある<strong>「📅 出勤簿（打刻修正）」</strong>を押せば、画面を移動せずその場で打刻を直接修正できます（保存すると給与も即座に自動再計算されます）。
                </p>
              </div>
              <div className="bg-white p-3 rounded-xl border border-blue-100 shadow-2xs">
                <div className="font-bold text-slate-800 flex items-center gap-1.5 mb-1">
                  <span className="text-blue-600 font-black">②</span>
                  <span>手当や控除、金額を手動修正したい</span>
                </div>
                <p className="text-slate-600 text-[11px] leading-relaxed">
                  各社員の<strong>「✏️ 個別編集」</strong>を押せば、特別手当や控除額、勤務時間を直接上書き修正できます。確定済みの場合は<strong>「⬅ 下書きに戻す」</strong>でいつでも再編集できます。
                </p>
              </div>
              <div className="bg-white p-3 rounded-xl border border-blue-100 shadow-2xs">
                <div className="font-bold text-slate-800 flex items-center gap-1.5 mb-1">
                  <span className="text-blue-600 font-black">③</span>
                  <span>修正後に全員一括で反映したい</span>
                </div>
                <p className="text-slate-600 text-[11px] leading-relaxed">
                  出勤簿やマスタを修正した後、上の<strong>「🔄 最新勤怠から再計算」</strong>を押せば、全員の最新打刻・保険料率で一括再計算されます。
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 給与台帳テーブル */}
      <div id="payslip-table-section" className="bg-white rounded-3xl shadow-sm border border-slate-100 overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-white">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-indigo-600" />
              <h3 className="font-black text-slate-800 text-base">
                {currentYearMonth}度 給与明細一覧
              </h3>
              <span className="text-xs text-slate-400 font-bold">（全{payslips.length}名）</span>
            </div>

            {/* 📊 全社合計クイックサマリー（流し見・検算用） */}
            <div className="hidden xl:flex items-center gap-2.5 text-xs bg-slate-50 border border-slate-200/80 px-3.5 py-1.5 rounded-xl font-medium">
              <span className="text-slate-400 font-bold">全社計:</span>
              <span className="text-slate-600">総支給 <strong className="font-mono text-slate-900 font-bold">¥{totalGrossEarnings.toLocaleString()}</strong></span>
              <span className="text-slate-300">|</span>
              <span className="text-slate-600">控除 <strong className="font-mono text-rose-600 font-bold">-¥{totalDeductionSum.toLocaleString()}</strong></span>
              <span className="text-slate-300">|</span>
              <span className="text-slate-600">差引振込手取り <strong className="font-mono text-indigo-700 font-black">¥{totalNetSalarySum.toLocaleString()}</strong></span>
            </div>
          </div>

          {/* 表示形式切り替えタブ */}
          <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
            <button
              onClick={() => setViewMode('table')}
              className={`text-xs font-bold px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'table' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>📋 給与一覧表</span>
            </button>
            <button
              onClick={() => setViewMode('card')}
              className={`text-xs font-bold px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'card' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>📑 詳細カード</span>
            </button>
          </div>
        </div>

        {/* 🚀 前月比較・異常値チェック・全銀FB・会計仕訳CSV・一括微調整 統合パネル */}
        {!isLoading && payslips.length > 0 && (
          <div className="px-4 pt-4">
            <PayrollAdvancedToolsPanel
              tenantId={tenantId}
              currentYearMonth={currentYearMonth}
              payslips={payslips}
              profilesMap={payrollProfiles}
              customItems={payrollSettings.custom_payroll_items || []}
              zenginSettings={payrollSettings.zengin_settings}
              payrollSettings={payrollSettings}
              onSavedRefresh={fetchData}
            />
          </div>
        )}

        {isLoading ? (
          <div className="py-20 flex flex-col items-center justify-center text-slate-400">
            <Loader2 className="w-8 h-8 animate-spin text-indigo-600 mb-2" />
            <span className="text-xs">給与データを読み込み中...</span>
          </div>
        ) : payslips.length === 0 ? (
          <div className="py-16 text-center text-slate-400">
            <DollarSign className="w-12 h-12 mx-auto text-slate-300 mb-3" />
            <p className="font-bold text-slate-600 text-sm">当月の給与データがまだありません</p>
            <p className="text-xs text-slate-400 mt-1 mb-4">「⚡ 勤怠から一括自動計算」ボタンを押すと、全員の給与を一瞬で自動試算します。</p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                onClick={handleAutoGenerateFromAttendance}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs px-5 py-2.5 rounded-xl transition cursor-pointer flex items-center gap-2 shadow-sm"
              >
                <Sparkles className="w-4 h-4 text-amber-300" />
                ⚡ タイムカード勤怠から一括自動計算する
              </button>
            </div>
          </div>
        ) : viewMode === 'card' ? (
          /* 📑 全詳細カード一覧（詳細を押さなくても常時全開！） */
          <div className="p-4 sm:p-6 space-y-6 bg-slate-50/60">
            {payslips.map(slip => {
              const prof = payrollProfiles[slip.user_id];
              const salType = prof?.salary_type || slip.salary_type || 'monthly';
              const isHourly = salType === 'hourly';
              const isDaily = salType === 'daily';

              return (
                <div key={slip.user_id} className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xs hover:shadow-md transition">
                  {/* 🚨 個別給与改定検知アラートバナー */}
                  {(() => {
                    if (slip.status === 'published' || slip.prorated_applied) return null;
                    const masterBase = isHourly
                      ? (prof?.hourly_wage || 0)
                      : isDaily
                      ? Math.round((slip.work_days || 0) * (prof?.base_salary || 0))
                      : (prof?.base_salary || 0);
                    const slipBase = isHourly ? (slip.hourly_wage || 0) : (slip.base_salary || 0);
                    if (isDaily && (slip.work_days || 0) === 0) return null;
                    const diff = masterBase - slipBase;
                    if (diff !== 0) {
                      return (
                        <div className="mb-4 bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-300 rounded-2xl p-3 px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
                          <div className="flex items-center gap-2.5">
                            <span className="text-xl">⚠️</span>
                            <div>
                              <div className="text-xs font-black text-amber-900 flex items-center gap-2 flex-wrap">
                                給与改定（昇給）が検知されました！
                                <span className="font-mono text-xs font-black text-emerald-800 bg-white px-2 py-0.5 rounded-lg border border-amber-200 shadow-2xs">
                                  現在明細: ¥{slipBase.toLocaleString()} ➔ 最新マスタ: ¥{masterBase.toLocaleString()} ({diff > 0 ? '+' : ''}¥{diff.toLocaleString()})
                                </span>
                              </div>
                              <p className="text-[11px] text-amber-700 mt-0.5">
                                この社員の給与明細に最新マスタの新基本給・新手当を反映して再計算できます。
                              </p>
                            </div>
                          </div>
                          <button
                            onClick={() => handleRecalculateSingle(slip.user_id)}
                            className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black shadow-xs transition flex items-center gap-1.5 cursor-pointer shrink-0 ml-auto sm:ml-0"
                          >
                            <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                            最新マスタで再計算
                          </button>
                        </div>
                      );
                    }
                    return null;
                  })()}

                  {/* カード上部: 社員基本情報 & 操作 */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-700 font-black text-lg flex items-center justify-center border border-indigo-100 shadow-2xs">
                        {(slip.user?.name || '員').substring(0, 1)}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-lg font-black text-slate-800">{slip.user?.name || '従業員'}</span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                            isHourly
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : isDaily
                              ? 'bg-purple-50 text-purple-700 border-purple-200'
                              : 'bg-blue-50 text-blue-700 border-blue-200'
                          }`}>
                            {isHourly
                              ? `時給制 (@¥${(prof?.hourly_wage ?? slip.hourly_wage ?? 0).toLocaleString()}/h)`
                              : isDaily
                              ? `日給制 (@¥${(prof?.base_salary ?? 0).toLocaleString()}/日)`
                              : '月給制'}
                          </span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                            slip.status === 'published' 
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200' 
                              : !isMonthCalculated
                                ? 'bg-amber-50 text-amber-700 border-amber-200 font-black'
                                : 'bg-slate-50 text-slate-600 border-slate-200'
                          }`}>
                            {slip.status === 'published' ? '公開確定済' : !isMonthCalculated ? '勤怠未計算 (プレビュー)' : '下書き'}
                          </span>
                          {/* 🎉 当月途中入社バッジ */}
                          {slip.user?.join_date && slip.user.join_date.startsWith(currentYearMonth) && (
                            <span className="text-[10px] font-black px-2 py-0.5 rounded-md border bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200 flex items-center gap-1 shadow-2xs">
                              🎉 当月途中入社（{slip.user.join_date.substring(5)}）
                            </span>
                          )}
                          {/* 📱 LINE連携状態バッジ（クリックでワンタイムPIN連携モーダル表示） */}
                          {dbLineLinkDetails[slip.user_id]?.isLinked || lineLinkMap[slip.user_id] ? (
                            <button
                              type="button"
                              onClick={() => setLineLinkModalState({
                                isOpen: true,
                                userId: slip.user_id,
                                userName: slip.user?.name || 'スタッフ'
                              })}
                              className="text-[10px] font-black px-2 py-0.5 rounded-md border bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100 flex items-center gap-1 shadow-2xs transition-colors cursor-pointer"
                              title="LINE連携情報・解除"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                              🟢 LINE連携済{dbLineLinkDetails[slip.user_id]?.lineDisplayName ? ` (${dbLineLinkDetails[slip.user_id].lineDisplayName})` : ''}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setLineLinkModalState({
                                isOpen: true,
                                userId: slip.user_id,
                                userName: slip.user?.name || 'スタッフ'
                              })}
                              className="text-[10px] font-bold px-2 py-0.5 rounded-md border bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100 flex items-center gap-1 shadow-2xs transition-colors cursor-pointer"
                              title="ワンタイム4桁PINを発行してLINE連携"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                              📲 LINE未連携（PIN連携）
                            </button>
                          )}
                        </div>
                        <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2.5 mt-1.5">
                          <span className="font-bold text-slate-600">{slip.user?.department || '一般社員'}</span>
                          <span>•</span>
                          <span>{slip.user?.join_date ? `${slip.user.join_date} 入社` : '社員'}</span>
                          {prof?.birth_date ? (() => {
                            const bDate = new Date(prof.birth_date);
                            const now = new Date();
                            let age = now.getFullYear() - bDate.getFullYear();
                            const mDiff = now.getMonth() - bDate.getMonth();
                            if (mDiff < 0 || (mDiff === 0 && now.getDate() < bDate.getDate())) age--;
                            const isNursing = isNursingInsuranceApplicable(prof.birth_date, new Date());
                            return (
                              <>
                                <span>•</span>
                                <span className="bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-md font-bold text-[11px] border border-indigo-100 flex items-center gap-1">
                                  🎂 {String(prof.birth_date).substring(0, 10)}生 ({age}歳 / {isNursing ? '🛡️介護保険対象' : '介護保険非対象'})
                                </span>
                              </>
                            );
                          })() : (
                            <>
                              <span>•</span>
                              <span className="text-slate-400 text-[11px]">生年月日未登録</span>
                            </>
                          )}
                          <span>•</span>
                          <span 
                            onClick={() => setProfileModal({ isOpen: true, user: slip.user, profile: prof || getInitialProfile(tenantId || '', slip.user_id) })}
                            className="bg-amber-50 hover:bg-amber-100 text-amber-900 px-2 py-0.5 rounded-lg font-bold text-[11px] border border-amber-200 flex items-center gap-1 cursor-pointer transition shadow-2xs"
                            title="従業員マスタ連動：クリックして扶養親族数や給与マスタを確認・変更"
                          >
                            👨‍👩‍👧 扶養: {prof?.dependents_count || 0}名{prof?.has_spouse ? ' (💍配偶者有)' : ''}
                            <span className="text-[9px] text-amber-700 bg-amber-100/70 px-1 py-0.2 rounded ml-0.5">マスタ連動</span>
                          </span>
                          {prof?.bank_name ? (
                            <span className="text-[11px] text-slate-500 font-mono bg-slate-100 px-2 py-0.5 rounded-lg">
                              🏦 {prof.bank_name} {prof.branch_name} ({prof.account_type === 'current' ? '当座' : '普通'} {prof.account_number})
                            </span>
                          ) : (
                            <span className="text-[11px] text-amber-600 bg-amber-50 px-2 py-0.5 rounded-lg border border-amber-200">
                              ⚠️ 口座未登録
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        onClick={() => handleTogglePublishSingle(slip)}
                        className={`text-xs font-bold px-3 py-2 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-2xs ${
                          slip.status === 'published'
                            ? 'bg-emerald-50 hover:bg-rose-50 text-emerald-700 hover:text-rose-700 border border-emerald-200 hover:border-rose-200'
                            : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm'
                        }`}
                        title={slip.status === 'published' ? 'クリックして下書きに戻す' : 'クリックして確定公開する'}
                      >
                        {slip.status === 'published' ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                        {slip.status === 'published' ? '公開中（下書きに戻す）' : '確定公開する'}
                      </button>

                      <button
                        onClick={() => handleRecalculateSingle(slip.user_id)}
                        disabled={isSaving}
                        className="text-xs font-bold text-emerald-700 hover:text-white bg-emerald-50 hover:bg-emerald-600 border border-emerald-200 px-3 py-2 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-2xs disabled:opacity-50"
                        title="大元労務マスタ（標準報酬月額・住民税特別徴収・扶養親族・各種手当）の最新値でこの社員の給与を即座に再計算します"
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-emerald-600 group-hover:text-white" />
                        🔄 再計算
                      </button>

                      <button
                        onClick={() => setProfileModal({ isOpen: true, user: slip.user, profile: prof || getInitialProfile(tenantId || '', slip.user_id) })}
                        className="text-xs font-bold text-slate-600 hover:text-indigo-600 bg-slate-50 hover:bg-indigo-50 border border-slate-200 px-3 py-2 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                      >
                        <UserCheck className="w-3.5 h-3.5 text-indigo-600" />
                        給与マスタ設定
                      </button>

                      <button
                        onClick={() => handleOpenAttendanceSheet(slip)}
                        className="text-xs font-bold text-blue-700 hover:text-white bg-blue-50 hover:bg-blue-600 border border-blue-200 px-3 py-2 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                        title="当月の日別出勤簿を開き、打刻漏れの修正や時間をその場で直せます（給与も自動再計算）"
                      >
                        <Calendar className="w-3.5 h-3.5 text-blue-600" />
                        出勤簿（打刻修正）
                      </button>

                      <button
                        onClick={() => setEditModal({ isOpen: true, data: { ...slip } })}
                        className="text-xs font-bold text-slate-600 hover:text-blue-600 bg-slate-50 hover:bg-blue-50 border border-slate-200 px-3 py-2 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-blue-600" />
                        個別編集
                      </button>
                      <button
                        onClick={() => setPreviewModal({ isOpen: true, payslip: slip })}
                        className="text-xs font-bold text-indigo-600 hover:text-white bg-indigo-50 hover:bg-indigo-600 border border-indigo-200 px-3.5 py-2 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        明細プレビュー / 印刷
                      </button>

                      {/* 💬 公式LINE直接送信 ＆ LINE文面コピー（スマートLINEボタン） */}
                      {dbLineLinkDetails[slip.user_id]?.isLinked ? (
                        <button
                          type="button"
                          onClick={() => handleSendIndividualPayslipLineMessage(slip)}
                          disabled={isSendingIndividualLine === slip.user_id}
                          className="text-xs font-black text-white bg-[#06C755] hover:bg-[#05b34c] px-3.5 py-2 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-98 disabled:opacity-50"
                          title="このスタッフの公式LINEへWeb給与明細を直接プッシュ送信します"
                        >
                          {isSendingIndividualLine === slip.user_id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <MessageSquare className="w-3.5 h-3.5 text-white" />
                          )}
                          <span>{isSendingIndividualLine === slip.user_id ? '送信中...' : '💬 LINEで明細送信'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleSendIndividualPayslipLineMessage(slip)}
                          className="text-xs font-bold text-emerald-800 hover:text-white bg-emerald-50 hover:bg-[#06C755] border border-emerald-300 px-3.5 py-2 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-98"
                          title="LINE未連携のため、案内文をコピーしワンタイムPIN画面を開きます"
                        >
                          <MessageSquare className="w-3.5 h-3.5 text-emerald-600 group-hover:text-white" />
                          <span>💬 LINE案内＆文面コピー</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* カード中央: 3カラム全詳細グリッド（常時展開） */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4">
                    {/* 1. 勤怠実績 */}
                    <div className="bg-blue-50/60 p-4 rounded-2xl border border-blue-200 space-y-2">
                      <div className="font-bold text-blue-900 flex items-center justify-between text-xs pb-2 border-b border-blue-200">
                        <span className="flex items-center gap-1.5">
                          <Clock className="w-4 h-4 text-blue-600" />
                          ① 勤怠・就業実績
                        </span>
                        <span className={`text-xs font-mono font-bold ${slip.work_days > 0 ? 'text-blue-700 font-black' : 'text-slate-500'}`}>
                          {slip.work_days > 0 ? `${slip.work_days}日 出勤` : '出勤 0日 (未打刻)'}
                        </span>
                      </div>
                      <div className="space-y-2 text-slate-700 text-xs pt-1">
                        <div className="flex justify-between">
                          <span className="text-slate-500">総実労働時間:</span>
                          <span className="font-bold font-mono text-slate-800">{slip.actual_hours} 時間</span>
                        </div>
                        <div className="flex justify-between items-center">
                          <span className="text-slate-500">普通残業時間:</span>
                          {slip.overtime_hours > 0 ? (
                            <span className="font-black font-mono text-rose-700 bg-rose-100 px-2 py-0.5 rounded-md border border-rose-200 text-xs">
                              {slip.overtime_hours} 時間
                            </span>
                          ) : (
                            <span className="text-slate-400 font-mono">0 時間</span>
                          )}
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">深夜労働時間:</span>
                          <span className="font-mono text-slate-800">{slip.midnight_hours || 0} 時間</span>
                        </div>
                        <div className="flex justify-between items-center">
                          <span className="text-slate-500">有給取得日数:</span>
                          {slip.paid_leave_days && slip.paid_leave_days > 0 ? (
                            <span className="font-black font-mono text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-md border border-emerald-200 text-xs">
                              {slip.paid_leave_days} 日
                            </span>
                          ) : (
                            <span className="text-slate-400 font-mono">0 日</span>
                          )}
                        </div>
                        <div className="flex justify-between items-center">
                          <span className="text-slate-500">欠勤日数:</span>
                          {slip.absence_days && slip.absence_days > 0 ? (
                            <span className="font-black font-mono text-rose-700 bg-rose-100 px-2 py-0.5 rounded-md border border-rose-200 text-xs">
                              {slip.absence_days} 日
                            </span>
                          ) : (
                            <span className="text-slate-400 font-mono">0 日</span>
                          )}
                        </div>
                        <div className="flex justify-between items-center">
                          <span className="text-slate-500">遅刻早退時間:</span>
                          {slip.late_early_hours && slip.late_early_hours > 0 ? (
                            <span className="font-black font-mono text-amber-700 bg-amber-100 px-2 py-0.5 rounded-md border border-amber-200 text-xs">
                              {slip.late_early_hours} 時間
                            </span>
                          ) : (
                            <span className="text-slate-400 font-mono">0 時間</span>
                          )}
                        </div>
                        <div className="flex justify-between items-center bg-blue-100/80 px-2.5 py-1.5 rounded-xl border border-blue-200 mt-2">
                          <span className="font-black text-blue-900 text-xs">🏖️ 有休残日数 (合計):</span>
                          <span className="font-black font-mono text-blue-950 text-xs bg-white px-2 py-0.5 rounded-md border border-blue-300">
                            {(slip.paid_leave_remaining !== undefined && slip.paid_leave_remaining !== null 
                              ? Number(slip.paid_leave_remaining) 
                              : (Number(slip.user?.paid_leave_balance || 0) + Number(slip.user?.paid_leave_carryover || 0))
                            ).toFixed(1)} 日
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* 2. 支給額明細 */}
                    <div className="bg-emerald-50/60 p-4 rounded-2xl border border-emerald-200 space-y-2">
                      <div className="font-bold text-emerald-900 flex items-center justify-between text-xs pb-2 border-b border-emerald-200">
                        <span className="flex items-center gap-1.5">
                          <DollarSign className="w-4 h-4 text-emerald-600" />
                          ② 支給額の計算内訳
                        </span>
                        <span className="text-xs text-emerald-800 font-black">¥{(slip.total_earnings || 0).toLocaleString()}</span>
                      </div>
                      <div className="space-y-2 text-slate-700 text-xs pt-1">
                        <div className="flex justify-between">
                          <span className="text-slate-500">
                            {isHourly
                              ? `基本給 (@¥${(prof?.hourly_wage ?? slip.hourly_wage ?? 0).toLocaleString()}×時間):`
                              : isDaily
                              ? `基本給 (@¥${(prof?.base_salary ?? 0).toLocaleString()}×${slip.work_days || 0}日):`
                              : '基本給:'}
                          </span>
                          <span className="font-bold font-mono text-slate-800">¥{(slip.base_salary || 0).toLocaleString()}</span>
                        </div>
                        {slip.paid_leave_allowance && slip.paid_leave_allowance > 0 ? (
                          <div className="flex justify-between items-center text-emerald-700">
                            <span className="text-slate-500">🌴 有給休暇手当:</span>
                            <span className="font-black font-mono text-emerald-700 text-xs">
                              ¥{slip.paid_leave_allowance.toLocaleString()}
                            </span>
                          </div>
                        ) : null}
                        <div className="flex justify-between items-center">
                          <span className="text-slate-500">残業手当 (割増):</span>
                          <span className={`font-black font-mono ${slip.overtime_allowance > 0 ? 'text-rose-600 text-xs' : 'text-slate-400'}`}>
                            ¥{(slip.overtime_allowance || 0).toLocaleString()}
                          </span>
                        </div>
                        {slip.midnight_allowance !== undefined && slip.midnight_allowance > 0 ? (
                          <div className="flex justify-between items-center text-purple-700">
                            <span className="text-slate-500 flex items-center gap-1">
                              <span>🌙 深夜割増手当:</span>
                            </span>
                            <span className="font-black font-mono text-purple-600 text-xs">
                              ¥{(slip.midnight_allowance || 0).toLocaleString()}
                            </span>
                          </div>
                        ) : null}
                        {slip.holiday_allowance !== undefined && slip.holiday_allowance > 0 ? (
                          <div className="flex justify-between items-center text-amber-700">
                            <span className="text-slate-500 flex items-center gap-1">
                              <span>🚩 休日割増手当:</span>
                            </span>
                            <span className="font-black font-mono text-amber-600 text-xs">
                              ¥{(slip.holiday_allowance || 0).toLocaleString()}
                            </span>
                          </div>
                        ) : null}
                        <div className="flex justify-between items-center">
                          <span className="text-slate-500">通勤手当 (非課税):</span>
                          <span className="font-mono text-slate-800">
                            ¥{(slip.commuting_allowance || 0).toLocaleString()}
                            {slip.work_days === 0 && (!slip.commuting_allowance || slip.commuting_allowance === 0) ? (
                              <span className="text-[10px] text-slate-400 font-sans ml-1">(未出勤不支給)</span>
                            ) : null}
                          </span>
                        </div>
                        {((slip.position_allowance || 0) + (slip.qualification_allowance || 0) + (slip.housing_allowance || 0) + (slip.family_allowance || 0)) > 0 ? (
                          <div className="flex justify-between text-blue-700">
                            <span className="text-slate-500">役職・資格・諸手当:</span>
                            <span className="font-mono">¥{((slip.position_allowance || 0) + (slip.qualification_allowance || 0) + (slip.housing_allowance || 0) + (slip.family_allowance || 0)).toLocaleString()}</span>
                          </div>
                        ) : null}
                        {slip.absence_deduction && slip.absence_deduction > 0 ? (
                          <div className="flex justify-between items-center text-rose-600 bg-rose-50 px-2 py-1 rounded-lg border border-rose-200 font-bold">
                            <span className="text-rose-700">欠勤控除:</span>
                            <span className="font-mono">-¥{slip.absence_deduction.toLocaleString()}</span>
                          </div>
                        ) : null}
                        {slip.late_early_deduction && slip.late_early_deduction > 0 ? (
                          <div className="flex justify-between items-center text-rose-600 bg-rose-50 px-2 py-1 rounded-lg border border-rose-200 font-bold">
                            <span className="text-rose-700">遅刻早退控除:</span>
                            <span className="font-mono">-¥{slip.late_early_deduction.toLocaleString()}</span>
                          </div>
                        ) : null}
                        <div className="border-t border-emerald-200 pt-1.5 flex justify-between font-black text-emerald-900 text-xs">
                          <span>総支給額（額面）:</span>
                          <span className="font-mono text-sm">¥{(slip.total_earnings || 0).toLocaleString()}</span>
                        </div>
                      </div>
                    </div>

                    {/* 3. 控除額明細 */}
                    <div className="bg-rose-50/60 p-4 rounded-2xl border border-rose-200 space-y-2">
                      <div className="font-bold text-rose-900 flex items-center justify-between text-xs pb-2 border-b border-rose-200">
                        <span className="flex items-center gap-1.5">
                          <TrendingUp className="w-4 h-4 text-rose-600" />
                          ③ 控除額の計算内訳
                        </span>
                        <span className="text-xs text-rose-800 font-black">-¥{(slip.total_deductions || 0).toLocaleString()}</span>
                      </div>
                      <div className="space-y-2 text-slate-700 text-xs pt-1">
                        <div className="flex justify-between">
                          <span className="text-slate-500">健康保険料:</span>
                          <span className="font-bold font-mono text-slate-800">¥{(slip.health_insurance || 0).toLocaleString()}</span>
                        </div>
                        {slip.nursing_insurance && slip.nursing_insurance > 0 ? (
                          <div className="flex justify-between text-purple-700">
                            <span className="text-slate-500">介護保険 (40〜64歳):</span>
                            <span className="font-mono">¥{slip.nursing_insurance.toLocaleString()}</span>
                          </div>
                        ) : null}
                        <div className="flex justify-between">
                          <span className="text-slate-500">厚生年金保険料:</span>
                          <span className="font-mono text-slate-800">¥{(slip.pension_insurance || 0).toLocaleString()}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">雇用保険料 ({payrollSettings.employment_insurance_rate ? (payrollSettings.employment_insurance_rate * 100).toFixed(1) : '0.5'}%):</span>
                          <span className="font-mono text-slate-800">¥{(slip.employment_insurance || 0).toLocaleString()}</span>
                        </div>
                        <div className="flex justify-between text-indigo-700 font-bold">
                          <span>
                            所得税 (源泉徴収)
                            <span className="text-[10px] text-indigo-500 font-normal ml-1">
                              [扶養: {prof?.dependents_count || 0}人{prof?.has_spouse ? ' + 💍配偶者' : ''}]
                            </span>
                            :
                          </span>
                          <span className="font-mono">¥{(slip.income_tax || 0).toLocaleString()}</span>
                        </div>
                        <div className="flex justify-between text-emerald-800 font-bold">
                          <span>住民税 (特別徴収):</span>
                          <span className="font-mono">¥{(slip.resident_tax || 0).toLocaleString()}</span>
                        </div>
                        <div className="border-t border-rose-200 pt-1.5 flex justify-between font-black text-rose-900 text-xs">
                          <span>控除合計額:</span>
                          <span className="font-mono text-sm">-¥{(slip.total_deductions || 0).toLocaleString()}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* カード下部: 手取り振込額バナー */}
                  <div className="mt-4 bg-gradient-to-r from-indigo-600 via-indigo-700 to-blue-700 text-white rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-md shadow-indigo-100">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                        <CreditCard className="w-5 h-5 text-amber-300" />
                      </div>
                      <div>
                        <div className="text-[11px] text-indigo-200 font-medium">差引支給額（従業員口座への実振込手取り額）</div>
                        <div className="text-xs font-bold text-white">
                          総支給 ¥{(slip.total_earnings || 0).toLocaleString()} − 控除 ¥{(slip.total_deductions || 0).toLocaleString()}
                        </div>
                      </div>
                    </div>
                    <div className="text-2xl font-black tracking-tight text-amber-300 font-mono">
                      ¥{(slip.net_salary || 0).toLocaleString()}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[1050px]">
              <thead>
                <tr className="bg-slate-50/90 text-[11px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-200">
                  <th className="py-2.5 px-4 w-[200px]">従業員名</th>
                  <th className="py-2.5 px-2.5 text-center w-[70px]">形態</th>
                  <th className="py-2.5 px-3 text-right w-[130px] whitespace-nowrap">📅 出勤 / 時間</th>
                  <th className="py-2.5 px-3 text-right w-[125px] whitespace-nowrap">基本給 / 単価</th>
                  <th className="py-2.5 px-3 text-right w-[95px]">各種手当</th>
                  <th className="py-2.5 px-3.5 text-right w-[115px] bg-slate-100/40">💰 総支給額</th>
                  <th className="py-2.5 px-3.5 text-right w-[105px]">📉 控除合計</th>
                  <th className="py-2.5 px-4 text-right w-[125px] bg-indigo-50/30">🎁 差引手取り額</th>
                  <th className="py-2.5 px-2.5 text-center w-[75px]">状態</th>
                  <th className="py-2.5 px-3 text-center w-[120px]">内訳 / 操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {payslips.map(slip => {
                  const prof = payrollProfiles[slip.user_id];
                  const salType = prof?.salary_type || slip.salary_type || 'monthly';
                  const isHourly = salType === 'hourly';
                  const isDaily = salType === 'daily';
                  const unitHourly = Number(prof?.hourly_wage ?? slip.hourly_wage ?? 0);
                  const unitDaily = Number(prof?.base_salary ?? 0);
                  const regHours = Math.max(0, Number(slip.actual_hours || 0) - Number(slip.overtime_hours || 0) - Number(slip.holiday_hours || 0));
                  const isExpanded = expandedUserId === slip.user_id;
                  const allowances = Math.max(0, (slip.total_earnings || 0) - (slip.base_salary || 0));

                  return (
                    <React.Fragment key={slip.user_id}>
                      <tr 
                        className={`transition cursor-pointer group ${
                          isExpanded 
                            ? 'bg-indigo-50/40 border-l-4 border-l-indigo-600' 
                            : 'hover:bg-indigo-50/30 even:bg-slate-50/40'
                        }`}
                        onClick={() => setExpandedUserId(isExpanded ? null : slip.user_id)}
                      >
                        {/* 1. 従業員名（シングルライン・スマート警告） */}
                        <td className="py-2.5 px-4 font-bold text-slate-800">
                          <div className="flex items-center gap-2">
                            <div className="w-6 h-6 rounded-lg bg-indigo-50 text-indigo-700 font-black flex items-center justify-center text-[11px] shrink-0 border border-indigo-100">
                              {(slip.user?.name || '員').substring(0, 1)}
                            </div>
                            <span className="font-bold text-slate-900 group-hover:text-indigo-600 transition truncate max-w-[110px]">
                              {slip.user?.name || '従業員'}
                            </span>
                            {/* 🚨 異常値・状況スマートバッジ */}
                            {slip.work_days === 0 && (
                              <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-amber-50 text-amber-700 border border-amber-200 shrink-0" title="出勤0日（未打刻）">
                                未打刻
                              </span>
                            )}
                            {slip.absence_deduction && slip.absence_deduction > 0 ? (
                              <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-rose-50 text-rose-700 border border-rose-200 shrink-0" title="欠勤控除あり">
                                欠控
                              </span>
                            ) : null}
                            {slip.user?.join_date && slip.user.join_date.startsWith(currentYearMonth) && (
                              <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-200 shrink-0">
                                入社
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 2. 給与形態 */}
                        <td className="py-2.5 px-2.5 text-center">
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md border whitespace-nowrap ${
                            isHourly
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : isDaily
                              ? 'bg-purple-50 text-purple-700 border-purple-200'
                              : 'bg-blue-50 text-blue-700 border-blue-200'
                          }`}>
                            {isHourly ? '時給' : isDaily ? '日給' : '月給'}
                          </span>
                        </td>

                        {/* 3. 出勤日数 / 実労働時間 / 残業 */}
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                          {slip.work_days > 0 || slip.actual_hours > 0 ? (
                            <div>
                              <div className="text-slate-800 font-bold">
                                {slip.work_days}日
                                {(isHourly || isDaily || slip.actual_hours > 0) && (
                                  <span className="text-indigo-700 ml-1">/ {slip.actual_hours}h</span>
                                )}
                              </div>
                              {(slip.overtime_hours > 0 || (slip.paid_leave_days || 0) > 0) && (
                                <div className="text-[10px] leading-tight mt-0.5 flex items-center justify-end gap-1">
                                  {slip.overtime_hours > 0 && (
                                    <span className="text-rose-600 font-bold">残{slip.overtime_hours}h</span>
                                  )}
                                  {(slip.paid_leave_days || 0) > 0 && (
                                    <span className="text-emerald-600 font-bold">有休{slip.paid_leave_days}日</span>
                                  )}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-amber-600 font-bold text-[11px]">
                              {isHourly ? '0日 / 0h' : '0日'}
                            </span>
                          )}
                        </td>

                        {/* 4. 基本給（時給・日給は単価×時間/日数の検算式を併記） */}
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 text-xs whitespace-nowrap">
                          <div className="font-bold text-slate-800">¥{(slip.base_salary || 0).toLocaleString()}</div>
                          {isHourly && (
                            <div className={`text-[10px] leading-tight mt-0.5 ${unitHourly <= 0 ? 'text-rose-600 font-black' : 'text-slate-400'}`}>
                              {unitHourly > 0 ? `@¥${unitHourly.toLocaleString()}×${Number(regHours.toFixed(2))}h` : '⚠️時給未設定'}
                            </div>
                          )}
                          {isDaily && (
                            <div className={`text-[10px] leading-tight mt-0.5 ${unitDaily <= 0 ? 'text-rose-600 font-black' : 'text-slate-400'}`}>
                              {unitDaily > 0 ? `@¥${unitDaily.toLocaleString()}×${slip.work_days || 0}日` : '⚠️日給未設定'}
                            </div>
                          )}
                        </td>

                        {/* 5. 各種手当 */}
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 text-xs">
                          {allowances > 0 ? `¥${allowances.toLocaleString()}` : <span className="text-slate-300">-</span>}
                        </td>

                        {/* 6. 総支給額 */}
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-bold text-slate-900 text-xs bg-slate-100/30">
                          ¥{(slip.total_earnings || 0).toLocaleString()}
                        </td>

                        {/* 7. 控除合計 */}
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-bold text-rose-600 text-xs">
                          -¥{(slip.total_deductions || 0).toLocaleString()}
                        </td>

                        {/* 8. 差引手取り額 */}
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-black text-sm text-indigo-700 bg-indigo-50/20">
                          ¥{(slip.net_salary || 0).toLocaleString()}
                        </td>

                        {/* 9. 状態 */}
                        <td className="py-2.5 px-2.5 text-center">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleTogglePublishSingle(slip);
                            }}
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border transition cursor-pointer flex items-center justify-center gap-0.5 mx-auto ${
                              slip.status === 'published'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-rose-50 hover:text-rose-700'
                                : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-emerald-50 hover:text-emerald-700'
                            }`}
                            title={slip.status === 'published' ? '下書きに戻す' : '確定公開する'}
                          >
                            {slip.status === 'published' ? <Lock className="w-2.5 h-2.5" /> : <Unlock className="w-2.5 h-2.5" />}
                            <span>{slip.status === 'published' ? '確定' : '下書き'}</span>
                          </button>
                        </td>

                        {/* 10. 内訳・アクション */}
                        <td className="py-2.5 px-3 text-center">
                          <div className="flex items-center justify-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => setExpandedUserId(isExpanded ? null : slip.user_id)}
                              className={`text-[11px] font-bold px-2 py-1 rounded-lg transition flex items-center gap-0.5 cursor-pointer ${
                                isExpanded
                                  ? 'bg-indigo-600 text-white shadow-2xs'
                                  : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/60'
                              }`}
                              title="勤怠・手当・控除の全内訳を展開"
                            >
                              <span>内訳</span>
                              {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                            </button>

                            <button
                              type="button"
                              onClick={() => setPreviewModal({ isOpen: true, payslip: slip })}
                              className="p-1 text-slate-400 hover:text-indigo-600 hover:bg-slate-100 rounded-md transition cursor-pointer"
                              title="明細書プレビュー・印刷"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => setEditModal({ isOpen: true, data: slip })}
                              className="p-1 text-slate-400 hover:text-blue-600 hover:bg-slate-100 rounded-md transition cursor-pointer"
                              title="金額の個別微調整"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* 📋 行展開: 勤怠・支給・控除の超詳細アコーディオン */}
                      {isExpanded && (
                        <tr className="bg-slate-50/90 border-b border-slate-200">
                          <td colSpan={10} className="p-4 sm:p-5">
                            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 space-y-4">
                              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                                <div className="flex items-center gap-2">
                                  <Clock className="w-4 h-4 text-indigo-600" />
                                  <span className="text-xs font-black text-slate-800">
                                    【{slip.user?.name || '従業員'}】の当月 勤怠実績 ＆ 給与控除・手取り計算明細
                                  </span>
                                  <span className="text-[11px] text-slate-400">
                                    （支給日: {slip.payment_date || `${currentYearMonth}-25`}）
                                  </span>
                                </div>

                                {/* 展開時アクションバー */}
                                <div className="flex items-center gap-2 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => setProfileModal({ isOpen: true, user: slip.user, profile: prof || getInitialProfile(tenantId || '', slip.user_id) })}
                                    className="text-xs font-bold text-slate-700 hover:text-indigo-600 bg-slate-50 hover:bg-indigo-50 border border-slate-200 px-3 py-1.5 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                                  >
                                    <UserCheck className="w-3.5 h-3.5 text-indigo-600" />
                                    <span>給与マスタ設定</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleOpenAttendanceSheet(slip)}
                                    className="text-xs font-bold text-blue-700 hover:text-white bg-blue-50 hover:bg-blue-600 border border-blue-200 px-3 py-1.5 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                                    title="当月の日別出勤簿を開き、打刻漏れの修正や時間をその場で直せます（給与自動再計算）"
                                  >
                                    <Calendar className="w-3.5 h-3.5 text-blue-600" />
                                    <span>出勤簿（打刻修正）</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleRecalculateSingle(slip.user_id)}
                                    disabled={isSaving}
                                    className="text-xs font-bold text-emerald-700 hover:text-white bg-emerald-50 hover:bg-emerald-600 border border-emerald-200 px-3 py-1.5 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-2xs disabled:opacity-50"
                                    title="大元マスタの最新情報で再計算"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5 text-emerald-600 group-hover:text-white" />
                                    <span>🔄 再計算</span>
                                  </button>

                                  {/* 💬 公式LINE直接送信 ＆ LINE文面コピー（スマートLINEボタン） */}
                                  {dbLineLinkDetails[slip.user_id]?.isLinked ? (
                                    <button
                                      type="button"
                                      onClick={() => handleSendIndividualPayslipLineMessage(slip)}
                                      disabled={isSendingIndividualLine === slip.user_id}
                                      className="text-xs font-black text-white bg-[#06C755] hover:bg-[#05b34c] px-3 py-1.5 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-98 disabled:opacity-50"
                                      title="このスタッフの公式LINEへWeb給与明細を直接プッシュ送信します"
                                    >
                                      {isSendingIndividualLine === slip.user_id ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <MessageSquare className="w-3.5 h-3.5 text-white" />
                                      )}
                                      <span>{isSendingIndividualLine === slip.user_id ? '送信中...' : '💬 LINEで明細送信'}</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleSendIndividualPayslipLineMessage(slip)}
                                      className="text-xs font-bold text-emerald-800 hover:text-white bg-emerald-50 hover:bg-[#06C755] border border-emerald-300 px-3 py-1.5 rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-98"
                                      title="LINE未連携のため、案内文をコピーしワンタイムPIN画面を開きます"
                                    >
                                      <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
                                      <span>💬 LINE案内＆コピー</span>
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                                {/* 1. 勤怠実績 */}
                                <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2">
                                  <div className="font-bold text-slate-700 flex items-center gap-1.5 text-[11px]">
                                    <Calendar className="w-3.5 h-3.5 text-blue-600" />
                                    ① 勤怠・就業実績
                                  </div>
                                  <div className="space-y-1.5 text-slate-600 pt-1 text-[11px]">
                                    <div className="flex justify-between">
                                      <span>出勤日数:</span>
                                      <span className="font-bold text-slate-800">{slip.work_days > 0 ? `${slip.work_days} 日` : '0 日 (未打刻)'}</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span>総労働時間:</span>
                                      <span className="font-bold text-slate-800">{slip.actual_hours} 時間</span>
                                    </div>
                                    <div className="flex justify-between text-rose-600 font-bold">
                                      <span>普通残業時間:</span>
                                      <span>{slip.overtime_hours} 時間</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span>深夜労働時間:</span>
                                      <span>{slip.midnight_hours || 0} 時間</span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span>休日労働時間:</span>
                                      <span>{slip.holiday_hours || 0} 時間</span>
                                    </div>
                                    <div className="flex justify-between text-emerald-600">
                                      <span>有給取得日数:</span>
                                      <span>{slip.paid_leave_days || 0} 日</span>
                                    </div>
                                    <div className="flex justify-between items-center text-slate-600">
                                      <span>欠勤日数:</span>
                                      {slip.absence_days && slip.absence_days > 0 ? (
                                        <span className="font-bold text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">
                                          {slip.absence_days} 日
                                        </span>
                                      ) : (
                                        <span className="text-slate-400">0 日</span>
                                      )}
                                    </div>
                                    <div className="flex justify-between items-center text-slate-600">
                                      <span>遅刻早退時間:</span>
                                      {slip.late_early_hours && slip.late_early_hours > 0 ? (
                                        <span className="font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                                          {slip.late_early_hours} 時間
                                        </span>
                                      ) : (
                                        <span className="text-slate-400">0 時間</span>
                                      )}
                                    </div>
                                    <div className="flex justify-between items-center bg-blue-100/70 p-1.5 rounded-lg border border-blue-200 text-blue-900 font-bold mt-1.5">
                                      <span>🏖️ 有休残日数 (合計):</span>
                                      <span className="font-mono font-black text-xs">
                                        {(slip.paid_leave_remaining !== undefined && slip.paid_leave_remaining !== null 
                                          ? Number(slip.paid_leave_remaining) 
                                          : (Number(slip.user?.paid_leave_balance || 0) + Number(slip.user?.paid_leave_carryover || 0))
                                        ).toFixed(1)} 日
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                {/* 2. 支給明細 */}
                                <div className="bg-emerald-50/40 p-3.5 rounded-xl border border-emerald-200 space-y-2">
                                  <div className="font-bold text-emerald-800 flex items-center gap-1.5 text-[11px]">
                                    <DollarSign className="w-3.5 h-3.5 text-emerald-600" />
                                    ② 支給額の計算内訳
                                  </div>
                                  <div className="space-y-1.5 text-slate-600 pt-1 text-[11px]">
                                    <div className="flex justify-between">
                                      <span>
                                        {isHourly
                                          ? `基本給 (@¥${unitHourly.toLocaleString()}×${Number(regHours.toFixed(2))}h):`
                                          : isDaily
                                          ? `基本給 (@¥${unitDaily.toLocaleString()}×${slip.work_days || 0}日):`
                                          : '基本給:'}
                                      </span>
                                      <span className="font-bold text-slate-800">¥{(slip.base_salary || 0).toLocaleString()}</span>
                                    </div>
                                    {slip.paid_leave_allowance && slip.paid_leave_allowance > 0 ? (
                                      <div className="flex justify-between text-emerald-700 font-bold">
                                        <span>🌴 有給休暇手当:</span>
                                        <span>¥{slip.paid_leave_allowance.toLocaleString()}</span>
                                      </div>
                                    ) : null}
                                    {slip.special_allowance && slip.special_allowance > 0 ? (
                                      <div className="flex justify-between text-indigo-700 font-bold">
                                        <span>特別手当:</span>
                                        <span>¥{slip.special_allowance.toLocaleString()}</span>
                                      </div>
                                    ) : null}
                                    <div className="flex justify-between text-rose-600 font-bold">
                                      <span>残業手当（時間外割増）:</span>
                                      <span>¥{(slip.overtime_allowance || 0).toLocaleString()}</span>
                                    </div>
                                    {slip.midnight_allowance && slip.midnight_allowance > 0 ? (
                                      <div className="flex justify-between text-purple-600">
                                        <span>深夜割増手当:</span>
                                        <span>¥{slip.midnight_allowance.toLocaleString()}</span>
                                      </div>
                                    ) : null}
                                    <div className="flex justify-between">
                                      <span>通勤手当（非課税）:</span>
                                      <span>¥{(slip.commuting_allowance || 0).toLocaleString()}</span>
                                    </div>
                                    {((slip.position_allowance || 0) + (slip.qualification_allowance || 0) + (slip.housing_allowance || 0) + (slip.family_allowance || 0)) > 0 ? (
                                      <div className="flex justify-between text-blue-600">
                                        <span>役職・資格・諸手当:</span>
                                        <span>¥{((slip.position_allowance || 0) + (slip.qualification_allowance || 0) + (slip.housing_allowance || 0) + (slip.family_allowance || 0)).toLocaleString()}</span>
                                      </div>
                                    ) : null}
                                    {slip.absence_deduction && slip.absence_deduction > 0 ? (
                                      <div className="flex justify-between text-rose-600 font-bold bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">
                                        <span>欠勤控除:</span>
                                        <span>-¥{slip.absence_deduction.toLocaleString()}</span>
                                      </div>
                                    ) : null}
                                    {slip.late_early_deduction && slip.late_early_deduction > 0 ? (
                                      <div className="flex justify-between text-rose-600 font-bold bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">
                                        <span>遅刻早退控除:</span>
                                        <span>-¥{slip.late_early_deduction.toLocaleString()}</span>
                                      </div>
                                    ) : null}
                                    <div className="border-t border-emerald-200 pt-1.5 mt-1 flex justify-between font-black text-emerald-700 text-xs">
                                      <span>総支給額（額面）:</span>
                                      <span>¥{(slip.total_earnings || 0).toLocaleString()}</span>
                                    </div>
                                  </div>
                                </div>

                                {/* 3. 控除明細 */}
                                <div className="bg-rose-50/40 p-3.5 rounded-xl border border-rose-200 space-y-2">
                                  <div className="font-bold text-rose-800 flex items-center gap-1.5 text-[11px]">
                                    <TrendingUp className="w-3.5 h-3.5 text-rose-600" />
                                    ③ 控除額の計算内訳
                                  </div>
                                  <div className="space-y-1 text-slate-600 pt-1 text-[11px]">
                                    {(() => {
                                      const pProf = payrollProfiles[slip.user_id];
                                      return (
                                        <>
                                          <div className="flex justify-between items-center">
                                            <span>
                                              健康保険料
                                              {pProf?.health_standard_monthly_remuneration ? (
                                                <span className="text-[10px] text-indigo-600 bg-indigo-50 border border-indigo-200 px-1.5 py-0.2 rounded-md ml-1.5 font-bold">
                                                  標報: ¥{pProf.health_standard_monthly_remuneration.toLocaleString()}
                                                </span>
                                              ) : pProf?.health_insurance_enabled ? (
                                                <span className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.2 rounded-md ml-1.5 font-bold">
                                                  標報未設定（控除0円）
                                                </span>
                                              ) : null}
                                              :
                                            </span>
                                            <span className="font-bold text-slate-800">¥{(slip.health_insurance || 0).toLocaleString()}</span>
                                          </div>
                                          {slip.nursing_insurance && slip.nursing_insurance > 0 ? (
                                            <div className="flex justify-between text-purple-600">
                                              <span>介護保険料（40〜64歳 0.8%）:</span>
                                              <span>¥{slip.nursing_insurance.toLocaleString()}</span>
                                            </div>
                                          ) : null}
                                          <div className="flex justify-between items-center">
                                            <span>
                                              厚生年金保険料 (9.15%)
                                              {pProf?.pension_standard_monthly_remuneration ? (
                                                <span className="text-[10px] text-indigo-600 bg-indigo-50 border border-indigo-200 px-1.5 py-0.2 rounded-md ml-1.5 font-bold">
                                                  標報: ¥{pProf.pension_standard_monthly_remuneration.toLocaleString()}
                                                </span>
                                              ) : pProf?.pension_insurance_enabled ? (
                                                <span className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.2 rounded-md ml-1.5 font-bold">
                                                  標報未設定（控除0円）
                                                </span>
                                              ) : null}
                                              :
                                            </span>
                                            <span className="font-bold text-slate-800">¥{(slip.pension_insurance || 0).toLocaleString()}</span>
                                          </div>
                                        </>
                                      );
                                    })()}
                                    <div className="flex justify-between">
                                      <span>雇用保険料（{payrollSettings.employment_insurance_rate ? (payrollSettings.employment_insurance_rate * 100).toFixed(1) : '0.5'}%）:</span>
                                      <span>¥{(slip.employment_insurance || 0).toLocaleString()}</span>
                                    </div>
                                    <div className="flex justify-between text-indigo-700 font-bold">
                                      <span>
                                        所得税（源泉徴収税額）
                                        {payrollProfiles[slip.user_id]?.dependents_count !== undefined && (
                                          <span className="text-[10px] text-indigo-500 font-normal ml-1">
                                            [扶養: {payrollProfiles[slip.user_id]?.dependents_count || 0}人{payrollProfiles[slip.user_id]?.has_spouse ? ' + 💍配偶者' : ''}]
                                          </span>
                                        )}
                                        :
                                      </span>
                                      <span>¥{(slip.income_tax || 0).toLocaleString()}</span>
                                    </div>
                                    {slip.resident_tax && slip.resident_tax > 0 ? (
                                      <div className="flex justify-between">
                                        <span>住民税（特別徴収）:</span>
                                        <span>¥{slip.resident_tax.toLocaleString()}</span>
                                      </div>
                                    ) : null}
                                    <div className="border-t border-rose-200 pt-1.5 mt-1 flex justify-between font-black text-rose-700 text-xs">
                                      <span>控除合計額:</span>
                                      <span>-¥{(slip.total_deductions || 0).toLocaleString()}</span>
                                    </div>
                                  </div>
                                </div>
                              </div>

                              {/* 差引手取り振込額バナー */}
                              <div className="bg-gradient-to-r from-indigo-600 to-blue-600 text-white rounded-xl p-3.5 flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                  <div className="w-7 h-7 rounded-lg bg-white/20 flex items-center justify-center">
                                    <CreditCard className="w-4 h-4" />
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-indigo-100 font-medium">差引支給額（従業員口座への実振込手取り額）</div>
                                    <div className="text-xs font-bold">総支給 ¥{(slip.total_earnings || 0).toLocaleString()} − 総控除 ¥{(slip.total_deductions || 0).toLocaleString()}</div>
                                  </div>
                                </div>
                                <div className="text-xl font-black tracking-tight text-amber-300">
                                  ¥{(slip.net_salary || 0).toLocaleString()}
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 従業員給与マスタ設定モーダル */}
      {profileModal.isOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-100 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
              <h3 className="font-bold text-slate-800 text-lg flex items-center gap-2">
                <UserCheck className="w-5 h-5 text-indigo-600" />
                {profileModal.user?.name || '従業員'} の給与マスタ設定
              </h3>
              <button onClick={() => setProfileModal(prev => ({ ...prev, isOpen: false }))} className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-2">
              {/* 給与形態・基本給・所定時間 */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1">給与形態</label>
                  <select
                    value={profileModal.profile.salary_type}
                    onChange={e => {
                      const nextType = e.target.value as 'monthly' | 'hourly' | 'daily';
                      setProfileModal({
                        ...profileModal,
                        profile: {
                          ...profileModal.profile,
                          salary_type: nextType,
                          commuting_type: nextType === 'hourly' || nextType === 'daily'
                            ? (profileModal.profile.commuting_type || 'daily')
                            : (profileModal.profile.commuting_type || 'monthly')
                        }
                      });
                    }}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800"
                  >
                    <option value="monthly">月給制（正社員・契約社員）</option>
                    <option value="hourly">時給制（パート・アルバイト）</option>
                    <option value="daily">日給制</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1">
                    {profileModal.profile.salary_type === 'hourly'
                      ? '時給単価 (円 / 時間)'
                      : profileModal.profile.salary_type === 'daily'
                      ? '日給単価 (円 / 日)'
                      : '基本給 (円 / 月)'}
                  </label>
                  <input
                    type="number"
                    value={profileModal.profile.salary_type === 'hourly' ? profileModal.profile.hourly_wage : profileModal.profile.base_salary}
                    onChange={e => {
                      const val = parseInt(e.target.value, 10) || 0;
                      setProfileModal({
                        ...profileModal,
                        profile: profileModal.profile.salary_type === 'hourly' 
                          ? { ...profileModal.profile, hourly_wage: val }
                          : { ...profileModal.profile, base_salary: val }
                      });
                    }}
                    placeholder={profileModal.profile.salary_type === 'hourly' ? '例: 1150' : profileModal.profile.salary_type === 'daily' ? '例: 10000' : '例: 250000'}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 font-mono"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-600 block mb-1">
                    1日の契約所定時間 (h)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="1"
                    max="12"
                    value={profileModal.profile.scheduled_daily_hours ?? 8}
                    onChange={e => setProfileModal({
                      ...profileModal,
                      profile: { ...profileModal.profile, scheduled_daily_hours: Math.max(1, parseFloat(e.target.value) || 8) }
                    })}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 font-mono"
                    title="時給パートの有給休暇手当（時給×1日所定時間）や日給制の残業時間単価の基準になります"
                  />
                  <span className="text-[10px] text-slate-400 block mt-0.5">
                    ※パート有休手当・日給残業の基準（通常8h / 短時間5〜6h等）
                  </span>
                </div>
              </div>

              {/* 🎂 生年月日・年齢・介護保険判定 */}
              <div className="bg-indigo-50/60 p-4 rounded-2xl border border-indigo-200 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="text-xs font-black text-indigo-900 flex items-center gap-1.5">
                      🎂 生年月日（西暦）
                    </label>
                    <span className="text-[10px] text-indigo-600 font-bold">※ 入退社労務書類管理システム（大元マスタ）と完全連動</span>
                  </div>
                  {profileModal.profile.birth_date ? (() => {
                    const bDate = new Date(profileModal.profile.birth_date);
                    const now = new Date();
                    let age = now.getFullYear() - bDate.getFullYear();
                    const mDiff = now.getMonth() - bDate.getMonth();
                    if (mDiff < 0 || (mDiff === 0 && now.getDate() < bDate.getDate())) age--;
                    const isNursing = isNursingInsuranceApplicable(profileModal.profile.birth_date, new Date());
                    return (
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-slate-700 bg-white px-2.5 py-0.5 rounded-lg border border-slate-200">
                          {age} 歳
                        </span>
                        <span className={`text-[10px] font-black px-2.5 py-0.5 rounded-lg border ${
                          isNursing ? 'bg-purple-100 text-purple-700 border-purple-300' : 'bg-slate-100 text-slate-500 border-slate-200'
                        }`}>
                          {isNursing ? '🛡️ 介護保険 第2号被保険者（40〜64歳：自動徴収）' : '介護保険 対象外'}
                        </span>
                      </div>
                    );
                  })() : (
                    <span className="text-[11px] text-slate-400">※生年月日を入力すると介護保険該当（40〜64歳）を自動判定します</span>
                  )}
                </div>
                <input
                  type="date"
                  value={profileModal.profile.birth_date ? String(profileModal.profile.birth_date).substring(0, 10) : ''}
                  onChange={e => {
                    const bVal = e.target.value;
                    const isNursing = isNursingInsuranceApplicable(bVal, new Date());
                    setProfileModal({
                      ...profileModal,
                      profile: { 
                        ...profileModal.profile, 
                        birth_date: bVal,
                        nursing_insurance_enabled: isNursing
                      }
                    });
                  }}
                  className="w-full bg-white border border-indigo-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800"
                />
              </div>

              {/* 手当設定 */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <h4 className="text-xs font-bold text-slate-700 mb-3">各種手当設定（月額）</h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="text-[11px] text-slate-500 block mb-1">役職手当</label>
                    <input
                      type="number"
                      value={profileModal.profile.position_allowance}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, position_allowance: parseInt(e.target.value, 10) || 0 }
                      })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500 block mb-1">資格・職能手当</label>
                    <input
                      type="number"
                      value={profileModal.profile.qualification_allowance}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, qualification_allowance: parseInt(e.target.value, 10) || 0 }
                      })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500 block mb-1">住宅手当</label>
                    <input
                      type="number"
                      value={profileModal.profile.housing_allowance}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, housing_allowance: parseInt(e.target.value, 10) || 0 }
                      })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500 block mb-1">家族・扶養手当</label>
                    <input
                      type="number"
                      value={profileModal.profile.family_allowance}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, family_allowance: parseInt(e.target.value, 10) || 0 }
                      })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <label className="text-[11px] text-slate-500 block mb-1">通勤手当 支給区分</label>
                    <select
                      value={profileModal.profile.commuting_type || (profileModal.profile.salary_type === 'hourly' ? 'daily' : 'monthly')}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, commuting_type: e.target.value as any }
                      })}
                      className="w-full bg-white border border-indigo-200 rounded-lg px-2 py-1.5 font-bold text-slate-800"
                    >
                      <option value="daily">🚗 1日往復実費 (出勤日数×日額)</option>
                      <option value="monthly">🚌 月額固定 (定期代)</option>
                      <option value="none">❌ 支給なし (0円)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500 block mb-1">
                      {profileModal.profile.commuting_type === 'daily' ? '1日あたり往復交通費 (円/日)' : '月額定期代 (円/月)'}
                    </label>
                    <input
                      type="number"
                      value={(profileModal.profile.commuting_type || (profileModal.profile.salary_type === 'hourly' ? 'daily' : 'monthly')) === 'daily'
                        ? (profileModal.profile.commuting_daily_amount ?? 0)
                        : (profileModal.profile.commuting_allowance ?? 0)}
                      onChange={e => {
                        const val = parseInt(e.target.value, 10) || 0;
                        const activeComType = profileModal.profile.commuting_type || (profileModal.profile.salary_type === 'hourly' ? 'daily' : 'monthly');
                        if (activeComType === 'daily') {
                          setProfileModal({
                            ...profileModal,
                            profile: { ...profileModal.profile, commuting_type: 'daily', commuting_daily_amount: val }
                          });
                        } else {
                          setProfileModal({
                            ...profileModal,
                            profile: { ...profileModal.profile, commuting_allowance: val }
                          });
                        }
                      }}
                      placeholder="例: 800"
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">
                      👨‍👩‍👧 扶養親族等の数 (人)
                      <span className="text-[10px] text-amber-600 font-normal ml-1">[労務マスタ連動]</span>
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="15"
                      value={profileModal.profile.dependents_count ?? 0}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, dependents_count: Math.max(0, parseInt(e.target.value, 10) || 0) }
                      })}
                      className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">
                      💍 源泉控除対象配偶者
                      <span className="text-[10px] text-amber-600 font-normal ml-1">[労務マスタ連動]</span>
                    </label>
                    <select
                      value={profileModal.profile.has_spouse ? 'true' : 'false'}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, has_spouse: e.target.value === 'true' }
                      })}
                      className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800 text-xs"
                    >
                      <option value="false">❌ なし (単身・対象外)</option>
                      <option value="true">💍 あり (配偶者控除・所得95万以下)</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* 社会保険・税金 */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h4 className="text-xs font-bold text-slate-700">社会保険・税金設定</h4>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] text-slate-400 font-bold">かんたんセット:</span>
                    <button
                      type="button"
                      onClick={() => setProfileModal({
                        ...profileModal,
                        profile: {
                          ...profileModal.profile,
                          health_insurance_enabled: true,
                          pension_insurance_enabled: true,
                          employment_insurance_enabled: true
                        }
                      })}
                      className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 cursor-pointer whitespace-nowrap"
                    >
                      正社員(フル加入)
                    </button>
                    <button
                      type="button"
                      onClick={() => setProfileModal({
                        ...profileModal,
                        profile: {
                          ...profileModal.profile,
                          health_insurance_enabled: false,
                          nursing_insurance_enabled: false,
                          pension_insurance_enabled: false,
                          employment_insurance_enabled: true
                        }
                      })}
                      className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 cursor-pointer whitespace-nowrap"
                    >
                      週20hパート(雇保のみ)
                    </button>
                    <button
                      type="button"
                      onClick={() => setProfileModal({
                        ...profileModal,
                        profile: {
                          ...profileModal.profile,
                          health_insurance_enabled: false,
                          nursing_insurance_enabled: false,
                          pension_insurance_enabled: false,
                          employment_insurance_enabled: false
                        }
                      })}
                      className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 cursor-pointer whitespace-nowrap"
                    >
                      扶養内・学生バイト(加入なし)
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs mb-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={profileModal.profile.health_insurance_enabled}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, health_insurance_enabled: e.target.checked }
                      })}
                      className="rounded text-indigo-600"
                    />
                    <span className="text-[11px] font-bold text-slate-700">健康保険</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!profileModal.profile.nursing_insurance_enabled}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, nursing_insurance_enabled: e.target.checked }
                      })}
                      className="rounded text-indigo-600"
                    />
                    <span className="text-[11px] font-bold text-slate-700">介護保険 (40歳~)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={profileModal.profile.pension_insurance_enabled}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, pension_insurance_enabled: e.target.checked }
                      })}
                      className="rounded text-indigo-600"
                    />
                    <span className="text-[11px] font-bold text-slate-700">厚生年金</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={profileModal.profile.employment_insurance_enabled}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, employment_insurance_enabled: e.target.checked }
                      })}
                      className="rounded text-indigo-600"
                    />
                    <span className="text-[11px] font-bold text-slate-700">雇用保険</span>
                  </label>
                </div>

                {/* 🏛️ 標準報酬月額（算定基礎届・決定通知書固定設定） */}
                <div className="bg-indigo-50/70 p-3 rounded-xl border border-indigo-200/80 mb-3 space-y-2">
                  <div className="text-[11px] font-black text-indigo-950 flex flex-wrap items-center justify-between gap-1">
                    <span>標準報酬月額（算定基礎届・決定通知書による固定設定）</span>
                    <span className="text-[10px] text-indigo-700 font-bold bg-indigo-100/70 px-2 py-0.5 rounded">※空欄時は0円（控除なし）。決定通知書の確定額を入力</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="text-[10px] font-bold text-slate-600 block mb-0.5">健康保険 標準報酬月額 (円)</label>
                      <input
                        type="number"
                        step="1000"
                        placeholder="例: 260000（空欄時は控除0円）"
                        value={profileModal.profile.health_standard_monthly_remuneration ?? ''}
                        onChange={e => setProfileModal({
                          ...profileModal,
                          profile: { 
                            ...profileModal.profile, 
                            health_standard_monthly_remuneration: e.target.value !== '' ? parseInt(e.target.value, 10) : null 
                          }
                        })}
                        className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-600 block mb-0.5">厚生年金 標準報酬月額 (円)</label>
                      <input
                        type="number"
                        step="1000"
                        placeholder="例: 260000（空欄時は控除0円）"
                        value={profileModal.profile.pension_standard_monthly_remuneration ?? ''}
                        onChange={e => setProfileModal({
                          ...profileModal,
                          profile: { 
                            ...profileModal.profile, 
                            pension_standard_monthly_remuneration: e.target.value !== '' ? parseInt(e.target.value, 10) : null 
                          }
                        })}
                        className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="text-[11px] text-slate-500 block mb-1">住民税 特別徴収月額 (円)</label>
                    <input
                      type="number"
                      value={profileModal.profile.resident_tax_monthly}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, resident_tax_monthly: parseInt(e.target.value, 10) || 0 }
                      })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500 block mb-1">税額表区分</label>
                    <select
                      value={profileModal.profile.tax_bracket}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, tax_bracket: e.target.value as any }
                      })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    >
                      <option value="kou">甲欄 (本業・扶養控除申告書あり)</option>
                      <option value="otsu">乙欄 (副業・掛け持ちバイト)</option>
                      <option value="hei">丙欄 (日雇い・短期アルバイト)</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* 振込先銀行口座 */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <h4 className="text-xs font-bold text-slate-700 mb-3 flex items-center gap-1.5">
                  <CreditCard className="w-3.5 h-3.5 text-indigo-600" />
                  振込先銀行口座情報
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">銀行名</label>
                    <input
                      type="text"
                      placeholder="例: 三井住友銀行"
                      value={profileModal.profile.bank_name || ''}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, bank_name: e.target.value }
                      })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">支店名</label>
                    <input
                      type="text"
                      placeholder="例: 新宿支店"
                      value={profileModal.profile.branch_name || ''}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, branch_name: e.target.value }
                      })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">口座番号</label>
                    <input
                      type="text"
                      placeholder="例: 1234567"
                      value={profileModal.profile.account_number || ''}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, account_number: e.target.value }
                      })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">口座名義人 (カナ)</label>
                    <input
                      type="text"
                      placeholder="例: ヤマダ タロウ"
                      value={profileModal.profile.account_holder || ''}
                      onChange={e => setProfileModal({
                        ...profileModal,
                        profile: { ...profileModal.profile, account_holder: e.target.value }
                      })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2 pt-4 border-t border-slate-100">
              <button
                onClick={() => setProfileModal(prev => ({ ...prev, isOpen: false }))}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                キャンセル
              </button>
              <button
                onClick={() => handleSaveProfile(profileModal.profile)}
                disabled={isSaving}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                給与マスタを保存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 会社給与基本設定モーダル */}
      {settingsModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-100">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
              <h3 className="font-bold text-slate-800 text-base flex items-center gap-2">
                <SettingsIcon className="w-5 h-5 text-indigo-600" />
                会社給与基本設定
              </h3>
              <button onClick={() => setSettingsModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              {/* 事業所所在地（都道府県） */}
              <div className="bg-indigo-50/60 p-3.5 rounded-2xl border border-indigo-200 space-y-1.5">
                <label className="text-xs font-black text-indigo-900 flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-indigo-600" />
                  事業所の所在地（都道府県・協会けんぽ管轄）
                </label>
                <p className="text-[10px] text-slate-500">
                  選択した都道府県の協会けんぽ公式料率が、全従業員の健康保険料計算に自動適用されます。
                </p>
                <select
                  value={payrollSettings.prefecture_code || tenantInfo?.prefecture_code || '13'}
                  onChange={e => {
                    const code = e.target.value;
                    const pref = getPrefectureRate(code);
                    setPayrollSettings({
                      ...payrollSettings,
                      prefecture_code: code,
                      health_insurance_rate: Number((pref.healthRate / 2).toFixed(5))
                    });
                  }}
                  className="w-full bg-white border border-indigo-300 rounded-xl px-3 py-2 font-bold text-slate-800 text-xs mt-1"
                >
                  {PREFECTURES.map(p => (
                    <option key={p.code} value={p.code}>
                      {p.name} （健康保険 全額 {(p.healthRate * 100).toFixed(2)}% / 折半 {(p.healthRate * 50).toFixed(3)}%）
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">締め日</label>
                  <select
                    value={payrollSettings.closing_day}
                    onChange={e => setPayrollSettings({ ...payrollSettings, closing_day: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold"
                  >
                    <option value="end_of_month">月末締め</option>
                    <option value="20">20日締め</option>
                    <option value="25">25日締め</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">支給日</label>
                  <select
                    value={payrollSettings.payment_day}
                    onChange={e => setPayrollSettings({ ...payrollSettings, payment_day: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold"
                  >
                    <option value="25">当月25日支給</option>
                    <option value="end_of_month">当月末日支給</option>
                    <option value="10">翌月10日支給</option>
                  </select>
                </div>
              </div>

              {/* 🛡️ 雇用保険料率設定（厚生労働省 令和8年度最新公式料率対応） */}
              <div className="bg-emerald-50/60 p-3.5 rounded-2xl border border-emerald-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    雇用保険 事業の種類 ＆ 保険料率設定
                  </label>
                  <span className="text-[9px] bg-emerald-100 text-emerald-800 font-bold px-1.5 py-0.5 rounded border border-emerald-300">
                    厚労省 令和8年度最新
                  </span>
                </div>
                <p className="text-[10px] text-slate-500">
                  貴社の事業の種類を選択してください。法令通りの労働者負担率・事業主負担率が自動設定されます。
                </p>

                <div className="space-y-1.5">
                  {(['general', 'agriculture', 'construction', 'custom'] as const).map(bType => {
                    const r = EMPLOYMENT_INSURANCE_RATES_R8[bType];
                    const isSelected = (payrollSettings.employment_insurance_business_type || 'general') === bType;
                    return (
                      <div
                        key={bType}
                        onClick={() => {
                          if (bType !== 'custom') {
                            setPayrollSettings({
                              ...payrollSettings,
                              employment_insurance_business_type: bType,
                              employment_insurance_rate: r.workerRate,
                              employment_insurance_employer_rate: r.employerRate
                            });
                          } else {
                            setPayrollSettings({
                              ...payrollSettings,
                              employment_insurance_business_type: 'custom'
                            });
                          }
                        }}
                        className={`p-2.5 rounded-xl border transition cursor-pointer flex items-center justify-between ${
                          isSelected
                            ? 'bg-white border-emerald-500 shadow-xs ring-1 ring-emerald-400'
                            : 'bg-white/60 hover:bg-white border-slate-200'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="radio"
                            name="ei_business_type"
                            checked={isSelected}
                            onChange={() => {}}
                            className="text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                          />
                          <div>
                            <div className="font-bold text-xs text-slate-800 flex items-center gap-1.5">
                              {r.name}
                              {bType === 'general' && <span className="text-[9px] text-slate-400 font-normal">（IT・サービス・小売・製造等）</span>}
                              {bType === 'agriculture' && <span className="text-[9px] text-slate-400 font-normal">（農業・林業・水産・清酒製造）</span>}
                              {bType === 'construction' && <span className="text-[9px] text-slate-400 font-normal">（土木・建築・工事全般）</span>}
                            </div>
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              労働者負担: <span className="font-bold font-mono text-emerald-700">{(r.workerRate * 1000).toFixed(1)}/1,000 ({(r.workerRate * 100).toFixed(1)}%)</span>
                              <span className="mx-1.5 text-slate-300">|</span>
                              事業主負担: <span className="font-bold font-mono text-slate-700">{(r.employerRate * 1000).toFixed(1)}/1,000</span>
                              <span className="mx-1.5 text-slate-300">|</span>
                              合計: <span className="font-mono text-slate-600">{(r.totalRate * 1000).toFixed(1)}/1,000</span>
                            </div>
                          </div>
                        </div>
                        {isSelected && (
                          <span className="text-[10px] bg-emerald-600 text-white font-bold px-2 py-0.5 rounded-md shrink-0">
                            選択中
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {payrollSettings.employment_insurance_business_type === 'custom' && (
                  <div className="p-2.5 bg-white rounded-xl border border-emerald-300 grid grid-cols-2 gap-2 mt-1">
                    <div>
                      <label className="text-[10px] text-slate-500 font-bold block mb-0.5">労働者負担率 (例: 0.005)</label>
                      <input
                        type="number"
                        step="0.0005"
                        value={payrollSettings.employment_insurance_rate}
                        onChange={e => setPayrollSettings({ ...payrollSettings, employment_insurance_rate: parseFloat(e.target.value) || 0.005 })}
                        className="w-full bg-slate-50 border border-slate-300 rounded px-2 py-1 font-bold text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-500 font-bold block mb-0.5">事業主負担率 (例: 0.0085)</label>
                      <input
                        type="number"
                        step="0.0005"
                        value={payrollSettings.employment_insurance_employer_rate || 0.0085}
                        onChange={e => setPayrollSettings({ ...payrollSettings, employment_insurance_employer_rate: parseFloat(e.target.value) || 0.0085 })}
                        className="w-full bg-slate-50 border border-slate-300 rounded px-2 py-1 font-bold text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 space-y-2.5">
                <h4 className="font-bold text-slate-700 text-xs">端数処理および任意上書き設定</h4>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">端数処理方法</label>
                    <select
                      value={payrollSettings.rounding_method}
                      onChange={e => setPayrollSettings({ ...payrollSettings, rounding_method: e.target.value as any })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 font-bold"
                    >
                      <option value="floor">50銭未満切捨（通常・標準）</option>
                      <option value="round">四捨五入</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">厚生年金保険料率 (本人負担)</label>
                    <input
                      type="number"
                      step="0.001"
                      value={payrollSettings.pension_insurance_rate}
                      onChange={e => setPayrollSettings({ ...payrollSettings, pension_insurance_rate: parseFloat(e.target.value) || 0.0915 })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1 font-bold"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2 pt-4 border-t border-slate-100">
              <button onClick={() => setSettingsModalOpen(false)} className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer">
                閉じる
              </button>
              <button onClick={handleSavePayrollSettings} className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm transition cursor-pointer">
                設定を保存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 📅 当月 勤怠出勤簿・タイムカード詳細モーダル */}
      {attendanceSheetModal.isOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto print:static print:p-0 print:m-0 print:bg-white print:overflow-visible">
          <div className="bg-white rounded-3xl max-w-4xl w-full p-6 shadow-2xl border border-slate-100 my-8 print:my-0 print:p-0 print:border-none print:shadow-none print:max-w-none print:w-full">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4 print:hidden">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
                  <Calendar className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 text-base">
                    出勤簿・タイムカード詳細（{attendanceSheetModal.user?.name || '従業員'} 殿）
                  </h3>
                  <p className="text-xs text-slate-400">
                    {attendanceSheetModal.payslip?.year_month}度 勤怠実績 ＆ 打刻データ照会
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setAttendanceSheetModal(prev => ({ ...prev, isOpen: false }))} 
                className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {attendanceSheetModal.loading ? (
              <div className="py-16 text-center text-slate-400">
                <Loader2 className="w-8 h-8 animate-spin mx-auto text-blue-600 mb-2" />
                <p className="text-xs font-bold">勤怠データを読み込み中...</p>
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                {/* 勤怠サマリーカード（打刻レコードから即時リアルタイム集計） */}
                {(() => {
                  const mRecords = attendanceSheetModal.records || [];
                  const mShifts = attendanceSheetModal.shifts || [];
                  const empUser = attendanceSheetModal.user;
                  const empOnb = empUser?.id ? onboardingProfilesMap[empUser.id] : undefined;
                  let mWorkDays = 0;
                  let mActualMins = 0;
                  let mOvertimeMins = 0;

                  mRecords.forEach(r => {
                    if (r.check_in_time) mWorkDays++;
                    if (r.check_in_time && r.check_out_time) {
                      const dayShift = mShifts.find((s: any) => (s.date || s.work_date) === r.date);
                      const resolvedSched = resolveScheduledWorkTime(empUser, dayShift, empOnb, workSchedulePatterns);

                      const details = calculateDailyAttendanceDetails(
                        r.check_in_time,
                        r.check_out_time,
                        r.break_minutes,
                        resolvedSched.startTime,
                        resolvedSched.endTime,
                        resolvedSched.breakMinutes,
                        roundingRules
                      );

                      mActualMins += details.actualWorkMinutes;
                      if (r.overtime_minutes && r.overtime_minutes > 0) {
                        mOvertimeMins += r.overtime_minutes;
                      } else {
                        mOvertimeMins += details.overtimeMinutes;
                      }
                    }
                  });

                  const displayWorkDays = mWorkDays;
                  const displayActualHours = Number((mActualMins / 60).toFixed(1));
                  const displayOvertimeHours = Number((mOvertimeMins / 60).toFixed(1));

                  return (
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                      <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                        <span className="text-[10px] text-slate-400 block font-bold">出勤日数</span>
                        <span className="text-base font-black text-slate-800 font-mono">
                          {displayWorkDays} <span className="text-xs font-normal">日</span>
                        </span>
                      </div>
                      <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                        <span className="text-[10px] text-slate-400 block font-bold">総実労働時間</span>
                        <span className="text-base font-black text-blue-600 font-mono">
                          {displayActualHours} <span className="text-xs font-normal">h</span>
                        </span>
                      </div>
                      <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                        <span className="text-[10px] text-slate-400 block font-bold">残業時間</span>
                        <span className="text-base font-black text-rose-600 font-mono">
                          {displayOvertimeHours} <span className="text-xs font-normal">h</span>
                        </span>
                      </div>
                      <div className="bg-white p-2.5 rounded-xl border border-slate-200">
                        <span className="text-[10px] text-slate-400 block font-bold">有休取得日数</span>
                        <span className="text-base font-black text-emerald-600 font-mono">
                          {attendanceSheetModal.payslip?.paid_leave_days ?? 0} <span className="text-xs font-normal">日</span>
                        </span>
                      </div>
                      <div className="bg-blue-50/80 p-2.5 rounded-xl border border-blue-200">
                        <span className="text-[10px] text-blue-800 block font-black">🏖️ 有休残日数 (合計)</span>
                        <span className="text-base font-black text-blue-950 font-mono">
                          {(attendanceSheetModal.payslip?.paid_leave_remaining !== undefined && attendanceSheetModal.payslip?.paid_leave_remaining !== null 
                            ? Number(attendanceSheetModal.payslip.paid_leave_remaining) 
                            : (Number(attendanceSheetModal.user?.paid_leave_balance || 0) + Number(attendanceSheetModal.user?.paid_leave_carryover || 0))
                          ).toFixed(1)} <span className="text-xs font-normal">日</span>
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {/* 日別出勤簿テーブル */}
                <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-xs max-h-[55vh] overflow-y-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-100 text-slate-700 font-bold sticky top-0 z-10 border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-3">日付</th>
                        <th className="py-2.5 px-2">シフト予定</th>
                        <th className="py-2.5 px-2 text-center">出勤打刻</th>
                        <th className="py-2.5 px-2 text-center">退勤打刻</th>
                        <th className="py-2.5 px-2 text-right">実働</th>
                        <th className="py-2.5 px-2 text-right">残業</th>
                        <th className="py-2.5 px-3">申請・状況</th>
                        <th className="py-2.5 px-3">備考</th>
                        <th className="py-2.5 px-3 text-center print:hidden">打刻修正</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(() => {
                        const ym = attendanceSheetModal.payslip?.year_month || currentYearMonth;
                        const [yStr, mStr] = ym.split('-');
                        const yNum = parseInt(yStr, 10);
                        const mNum = parseInt(mStr, 10);
                        const lastDay = new Date(yNum, mNum, 0).getDate();
                        const dayNames = ['日', '月', '火', '水', '木', '金', '土'];
                        const empUser = attendanceSheetModal.user;
                        const empOnb = empUser?.id ? onboardingProfilesMap[empUser.id] : undefined;
                        const rows = [];

                        for (let day = 1; day <= lastDay; day++) {
                          const dateStr = `${yStr}-${mStr}-${String(day).padStart(2, '0')}`;
                          const dObj = new Date(yNum, mNum - 1, day);
                          const dayOfWeek = dObj.getDay();
                          const isSat = dayOfWeek === 6;
                          const isSun = dayOfWeek === 0;

                          const rec = attendanceSheetModal.records.find(r => r.date === dateStr);
                          const req = attendanceSheetModal.requests.find(l => 
                            (l.start_date <= dateStr && (l.end_date ? l.end_date >= dateStr : l.start_date >= dateStr))
                          );
                          const shift = attendanceSheetModal.shifts.find(s => (s.work_date || s.date) === dateStr);

                          let actualStr = '-';
                          let overtimeStr = '-';

                          if (rec?.check_in_time && rec?.check_out_time) {
                            const resolvedSched = resolveScheduledWorkTime(empUser, shift, empOnb, workSchedulePatterns);
                            const details = calculateDailyAttendanceDetails(
                              rec.check_in_time,
                              rec.check_out_time,
                              rec.break_minutes,
                              resolvedSched.startTime,
                              resolvedSched.endTime,
                              resolvedSched.breakMinutes,
                              roundingRules
                            );
                            const workM = details.actualWorkMinutes;
                            const overM = (rec.overtime_minutes && rec.overtime_minutes > 0) ? rec.overtime_minutes : details.overtimeMinutes;
                            actualStr = `${(workM / 60).toFixed(1)}h`;
                            if (overM > 0) {
                              overtimeStr = `${(overM / 60).toFixed(1)}h`;
                            }
                          }

                          rows.push(
                            <tr key={dateStr} className={`hover:bg-slate-50 transition-colors ${
                              isSun ? 'bg-rose-50/40 text-rose-900' : isSat ? 'bg-blue-50/30 text-blue-900' : ''
                            }`}>
                              <td className="py-2 px-3 font-mono font-bold">
                                {day}日 <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                  isSun ? 'bg-rose-100 text-rose-700' : isSat ? 'bg-blue-100 text-blue-700' : 'text-slate-500'
                                }`}>
                                  ({dayNames[dayOfWeek]})
                                </span>
                              </td>
                              <td className="py-2 px-2 text-slate-500 font-mono text-[11px]">
                                {shift ? ((shift.is_holiday || shift.shift_type === 'holiday') ? <span className="text-slate-400">公休</span> : `${shift.start_time?.substring(0, 5)}〜${shift.end_time?.substring(0, 5)}`) : '-'}
                              </td>
                              <td className="py-2 px-2 text-center font-mono font-bold text-slate-800">
                                {rec?.check_in_time ? rec.check_in_time.substring(0, 5) : '-'}
                              </td>
                              <td className="py-2 px-2 text-center font-mono font-bold text-slate-800">
                                {rec?.check_out_time ? rec.check_out_time.substring(0, 5) : '-'}
                              </td>
                              <td className="py-2 px-2 text-right font-mono font-bold text-slate-900">
                                {actualStr}
                              </td>
                              <td className="py-2 px-2 text-right font-mono font-bold text-rose-600">
                                {overtimeStr}
                              </td>
                              <td className="py-2 px-3">
                                {req && (
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                    req.type?.includes('有給') ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'
                                  }`}>
                                    {req.type} ({req.status})
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-3 text-slate-500 text-[11px] truncate max-w-[150px]">
                                {rec?.note || req?.reason || ''}
                              </td>
                              <td className="py-2 px-3 text-center print:hidden whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => handleOpenAttEdit(dateStr, dayNames[dayOfWeek], rec)}
                                  className={`px-2.5 py-1 rounded-lg font-bold text-[11px] transition inline-flex items-center gap-1 cursor-pointer border shadow-2xs ${
                                    rec?.check_in_time 
                                      ? 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200' 
                                      : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200'
                                  }`}
                                >
                                  <Edit className="w-3 h-3" />
                                  {rec?.check_in_time ? '修正' : '打刻'}
                                </button>
                              </td>
                            </tr>
                          );
                        }
                        return rows;
                      })()}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="mt-6 flex justify-between items-center pt-4 border-t border-slate-100 print:hidden">
              <span className="text-xs text-slate-500 font-medium">
                💡 各日の「修正 / 打刻」ボタンから出退勤を直接編集できます。保存すると当月の給与が即座に自動再計算されます。
              </span>
              <div className="flex gap-2">
                <button
                  onClick={() => setAttendanceSheetModal(prev => ({ ...prev, isOpen: false }))}
                  className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                >
                  閉じる
                </button>
                <button
                  onClick={() => window.print()}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  出勤簿を印刷 / PDF保存
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 🕒 出勤簿内 打刻個別編集モーダル */}
      {attEditModal.isOpen && (() => {
        // エラー状態の動的判定
        const isCheckOutMissing = Boolean(
          attEditModal.errorType?.includes('退勤') || 
          (!attEditModal.checkOut && attEditModal.checkIn)
        );
        const isCheckInMissing = Boolean(
          attEditModal.errorType?.includes('出勤') || 
          (!attEditModal.checkIn && attEditModal.checkOut)
        );
        const isReverseTime = Boolean(
          attEditModal.checkIn && 
          attEditModal.checkOut && 
          attEditModal.checkOut < attEditModal.checkIn
        );

        // 出勤時刻から8時間後の計算（実働8h + 休憩1h = 9h後）
        const calc8HoursAfter = () => {
          if (!attEditModal.checkIn) return '18:00';
          const [h, m] = attEditModal.checkIn.split(':').map(Number);
          const endH = (h + 9) % 24;
          return `${String(endH).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}`;
        };

        return (
          <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs z-[60] flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-150 print:hidden">
            <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 my-8">
              {/* ヘッダー */}
              <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
                <div className="flex items-center gap-2.5">
                  <div className={`w-10 h-10 rounded-2xl flex items-center justify-center font-bold text-lg ${
                    isCheckOutMissing || isCheckInMissing || isReverseTime
                      ? 'bg-rose-50 text-rose-600'
                      : 'bg-indigo-50 text-indigo-600'
                  }`}>
                    {isCheckOutMissing || isCheckInMissing || isReverseTime ? '🚨' : <Clock className="w-5 h-5" />}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-black text-slate-800 text-base">
                        勤怠打刻の直接修正
                      </h3>
                      {attEditModal.errorType && (
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200">
                          {attEditModal.errorType}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 font-medium">
                      {attEditModal.userName} 殿（{attEditModal.date} {attEditModal.dayOfWeekStr}）
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAttEditModal(prev => ({ ...prev, isOpen: false }))}
                  className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full cursor-pointer transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* 🚨 状況別ガイダンスバナー（初心者目線・迷子ゼロ） */}
              {isReverseTime ? (
                <div className="mb-4 bg-amber-50 border-2 border-amber-300 rounded-2xl p-3.5 text-xs text-amber-950 flex items-start gap-2.5 shadow-2xs">
                  <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5 animate-pulse" />
                  <div>
                    <span className="font-black text-sm block text-amber-900">⚠️ 出退勤の時刻が逆転しています</span>
                    <p className="text-amber-800 mt-0.5 leading-relaxed">
                      退勤時刻（<strong>{attEditModal.checkOut}</strong>）が出勤時刻（<strong>{attEditModal.checkIn}</strong>）より早くなっています。日またぎ勤務（夜勤）でない場合は正しい退勤時刻を入力してください。
                    </p>
                  </div>
                </div>
              ) : isCheckOutMissing ? (
                <div className="mb-4 bg-rose-50 border-2 border-rose-300 rounded-2xl p-3.5 text-xs text-rose-950 flex items-start gap-2.5 shadow-2xs">
                  <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5 animate-pulse" />
                  <div>
                    <span className="font-black text-sm block text-rose-900">🚨 退勤打刻が漏れています</span>
                    <p className="text-rose-800 mt-0.5 leading-relaxed">
                      出勤（<strong>{attEditModal.checkIn || '記録あり'}</strong>）は記録されていますが、退勤時刻が空欄です。スタッフに確認した正しい退勤時刻を下の赤枠に入力してください。
                    </p>
                  </div>
                </div>
              ) : isCheckInMissing ? (
                <div className="mb-4 bg-rose-50 border-2 border-rose-300 rounded-2xl p-3.5 text-xs text-rose-950 flex items-start gap-2.5 shadow-2xs">
                  <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5 animate-pulse" />
                  <div>
                    <span className="font-black text-sm block text-rose-900">🚨 出勤打刻が漏れています</span>
                    <p className="text-rose-800 mt-0.5 leading-relaxed">
                      退勤（<strong>{attEditModal.checkOut || '記録あり'}</strong>）は記録されていますが、出勤時刻が空欄です。スタッフに確認した正しい出勤時刻を下の赤枠に入力してください。
                    </p>
                  </div>
                </div>
              ) : (
                <div className="mb-4 bg-indigo-50/70 border border-indigo-100 rounded-2xl p-3 text-xs text-indigo-900 flex items-start gap-2.5">
                  <Sparkles className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold block">勤怠打刻の編集 ＆ 給与自動再計算</span>
                    打刻時刻を修正して保存すると、出勤簿と当月の給与明細（出勤日数・実働・残業・控除）が1秒で自動再計算されます。
                  </div>
                </div>
              )}

              <div className="space-y-4 text-xs">
                {/* 出勤・退勤時刻入力 */}
                <div className="grid grid-cols-2 gap-3">
                  {/* 出勤時刻 */}
                  <div className={`p-3 rounded-2xl border transition-all ${
                    isCheckInMissing
                      ? 'bg-rose-50/40 border-rose-300 ring-2 ring-rose-200 shadow-2xs'
                      : 'bg-slate-50/60 border-slate-200'
                  }`}>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-slate-700 font-black flex items-center gap-1">
                        <span className={`w-2 h-2 rounded-full ${isCheckInMissing ? 'bg-rose-500 animate-pulse' : 'bg-emerald-500'}`}></span>
                        出勤時刻
                      </label>
                      {isCheckInMissing ? (
                        <span className="text-[10px] font-black text-rose-700 bg-rose-100 px-1.5 py-0.2 rounded-md animate-pulse">
                          ⚠️ 要入力
                        </span>
                      ) : attEditModal.checkIn ? (
                        <span className="text-[9px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.2 rounded-md">
                          打刻済 ✓
                        </span>
                      ) : null}
                    </div>
                    <input
                      type="time"
                      value={attEditModal.checkIn}
                      onChange={e => setAttEditModal(prev => ({ ...prev, checkIn: e.target.value }))}
                      className={`w-full px-3 py-2 rounded-xl font-mono font-black text-sm focus:outline-none transition ${
                        isCheckInMissing
                          ? 'bg-white border-2 border-rose-400 text-rose-950 focus:ring-2 focus:ring-rose-400 shadow-inner'
                          : 'bg-white border border-slate-300 text-slate-800 focus:ring-2 focus:ring-indigo-500'
                      }`}
                    />
                    {/* 出勤クイックボタン */}
                    <div className="flex items-center gap-1 mt-2">
                      <span className="text-[9px] text-slate-400 font-bold">セット:</span>
                      {['09:00', '10:00', '13:00'].map(t => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setAttEditModal(prev => ({ ...prev, checkIn: t }))}
                          className="px-1.5 py-0.5 bg-white hover:bg-indigo-50 text-indigo-700 border border-slate-200 hover:border-indigo-300 rounded-md text-[10px] font-mono font-bold transition cursor-pointer shadow-2xs"
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 退勤時刻 */}
                  <div className={`p-3 rounded-2xl border transition-all ${
                    isCheckOutMissing
                      ? 'bg-rose-50/40 border-rose-300 ring-2 ring-rose-200 shadow-2xs'
                      : 'bg-slate-50/60 border-slate-200'
                  }`}>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-slate-700 font-black flex items-center gap-1">
                        <span className={`w-2 h-2 rounded-full ${isCheckOutMissing ? 'bg-rose-500 animate-pulse' : 'bg-rose-500'}`}></span>
                        退勤時刻
                      </label>
                      {isCheckOutMissing ? (
                        <span className="text-[10px] font-black text-rose-700 bg-rose-100 px-1.5 py-0.2 rounded-md animate-pulse">
                          ⚠️ 要入力
                        </span>
                      ) : attEditModal.checkOut ? (
                        <span className="text-[9px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.2 rounded-md">
                          打刻済 ✓
                        </span>
                      ) : null}
                    </div>
                    <input
                      type="time"
                      value={attEditModal.checkOut}
                      onChange={e => setAttEditModal(prev => ({ ...prev, checkOut: e.target.value }))}
                      className={`w-full px-3 py-2 rounded-xl font-mono font-black text-sm focus:outline-none transition ${
                        isCheckOutMissing
                          ? 'bg-white border-2 border-rose-400 text-rose-950 focus:ring-2 focus:ring-rose-400 shadow-inner'
                          : 'bg-white border border-slate-300 text-slate-800 focus:ring-2 focus:ring-indigo-500'
                      }`}
                    />
                    {/* 退勤クイックボタン */}
                    <div className="flex items-center gap-1 mt-2 flex-wrap">
                      <span className="text-[9px] text-slate-400 font-bold">セット:</span>
                      {['18:00', '19:00', '22:00'].map(t => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setAttEditModal(prev => ({ ...prev, checkOut: t }))}
                          className="px-1.5 py-0.5 bg-white hover:bg-indigo-50 text-indigo-700 border border-slate-200 hover:border-indigo-300 rounded-md text-[10px] font-mono font-bold transition cursor-pointer shadow-2xs"
                        >
                          {t}
                        </button>
                      ))}
                      {attEditModal.checkIn && (
                        <button
                          type="button"
                          onClick={() => setAttEditModal(prev => ({ ...prev, checkOut: calc8HoursAfter() }))}
                          className="px-1.5 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-md text-[9px] font-bold transition cursor-pointer"
                          title="出勤時刻＋9時間（実働8h＋休憩1h）をセット"
                        >
                          実働8h({calc8HoursAfter()})
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* 休憩時間入力 ＆ クイックボタン */}
                <div>
                  <label className="block text-slate-600 font-bold mb-1.5">
                    休憩時間（分）
                  </label>
                  <div className="flex items-center gap-2 mb-2">
                    <input
                      type="number"
                      min="0"
                      step="15"
                      value={attEditModal.breakMinutes}
                      onChange={e => setAttEditModal(prev => ({ ...prev, breakMinutes: parseInt(e.target.value, 10) || 0 }))}
                      className="w-28 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-800 font-mono font-bold text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white transition"
                    />
                    <span className="text-slate-500 font-bold">分</span>
                    <div className="flex items-center gap-1.5 ml-auto">
                      {[0, 45, 60].map(mins => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => setAttEditModal(prev => ({ ...prev, breakMinutes: mins }))}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer border ${
                            attEditModal.breakMinutes === mins
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                          }`}
                        >
                          {mins}分
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 備考・修正理由 */}
                <div>
                  <label className="block text-slate-600 font-bold mb-1.5">
                    備考・修正理由
                  </label>
                  <input
                    type="text"
                    placeholder="例: 管理者による退勤漏れ修正、直行直帰など"
                    value={attEditModal.note}
                    onChange={e => setAttEditModal(prev => ({ ...prev, note: e.target.value }))}
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white transition"
                  />
                </div>
              </div>

              {/* フッターアクション */}
              <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between">
                {attEditModal.recordId ? (
                  <button
                    type="button"
                    onClick={handleDeleteAttRecord}
                    disabled={isSaving}
                    className="px-3 py-2 text-rose-600 hover:bg-rose-50 rounded-xl font-bold text-xs transition inline-flex items-center gap-1 cursor-pointer border border-rose-200 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    打刻削除
                  </button>
                ) : (
                  <div></div>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAttEditModal(prev => ({ ...prev, isOpen: false }))}
                    disabled={isSaving}
                    className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                  >
                    キャンセル
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveAttRecord}
                    disabled={isSaving}
                    className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-md shadow-indigo-100 transition inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    保存して給与再計算
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 公式A4給与明細プレビューモーダル */}
      {previewModal.isOpen && previewModal.payslip && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-4xl w-full p-6 shadow-2xl border border-slate-100 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
              <h3 className="font-bold text-slate-800 text-base flex items-center gap-2">
                <Printer className="w-5 h-5 text-indigo-600" />
                給与明細書 プレビュー・印刷（{previewModal.payslip.user?.name || '従業員'}）
              </h3>
              <button onClick={() => setPreviewModal({ isOpen: false, payslip: null })} className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="border border-slate-200 rounded-2xl overflow-hidden p-6 bg-slate-50/50">
              <OfficialPayslipDoc 
                payslip={previewModal.payslip} 
                tenantName={tenantInfo?.name} 
                companySealUrl={(tenantInfo as any)?.company_seal_url || (tenantInfo?.id ? localStorage.getItem(`company_seal_image_${tenantInfo.id}`) : null) || undefined}
              />
            </div>

            <div className="mt-6 flex justify-end gap-2 pt-4 border-t border-slate-100">
              <button onClick={() => setPreviewModal({ isOpen: false, payslip: null })} className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer">
                閉じる
              </button>
              <button onClick={() => window.print()} className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer">
                <Printer className="w-4 h-4" />
                A4印刷 / PDF保存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 明細個別編集モーダル */}
      {editModal.isOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 shadow-2xl border border-slate-100 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
              <h3 className="font-bold text-slate-800 text-base flex items-center gap-2">
                <Edit3 className="w-5 h-5 text-indigo-600" />
                給与明細の個別修正（{editModal.data.user?.name || '従業員'} - {editModal.data.year_month}度）
              </h3>
              <button onClick={() => setEditModal(prev => ({ ...prev, isOpen: false }))} className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-2 text-xs">
              {/* 勤怠項目 */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <div>
                    <h4 className="font-bold text-slate-700">① 勤怠実績の修正（日数・時間）</h4>
                    <p className="text-[11px] text-slate-500">
                      日数や時間を変更して右の「⚡ 日数・時間から金額を自動再計算」を押すと、時給×時間・残業代・日額交通費・税・保険が自動反映されます。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAutoRecalcInEditModal}
                    className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white font-black text-xs rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>⚡ 日数・時間から金額を自動再計算</span>
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">出勤日数 (日)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={editModal.data.work_days}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, work_days: parseFloat(e.target.value) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">総実労働時間 (h)</label>
                    <input
                      type="number"
                      step="0.25"
                      min="0"
                      value={editModal.data.actual_hours}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, actual_hours: parseFloat(e.target.value) || 0 } })}
                      className="w-full bg-white border border-amber-400 rounded-lg px-2.5 py-1.5 font-bold text-amber-950"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">うち残業時間 (h)</label>
                    <input
                      type="number"
                      step="0.25"
                      min="0"
                      value={editModal.data.overtime_hours}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, overtime_hours: parseFloat(e.target.value) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-rose-600"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">🌙 深夜労働 (h)</label>
                    <input
                      type="number"
                      step="0.25"
                      min="0"
                      value={editModal.data.midnight_hours ?? 0}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, midnight_hours: parseFloat(e.target.value) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-purple-600"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">🚩 休日労働 (h)</label>
                    <input
                      type="number"
                      step="0.25"
                      min="0"
                      value={editModal.data.holiday_hours ?? 0}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, holiday_hours: parseFloat(e.target.value) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-amber-600"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">有休取得 (日)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={editModal.data.paid_leave_days}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, paid_leave_days: parseFloat(e.target.value) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-emerald-600"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">欠勤日数 (日)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={editModal.data.absence_days ?? 0}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, absence_days: parseFloat(e.target.value) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-rose-600"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">遅刻早退 (h)</label>
                    <input
                      type="number"
                      step="0.25"
                      min="0"
                      value={editModal.data.late_early_hours ?? 0}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, late_early_hours: parseFloat(e.target.value) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-amber-700"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-blue-900 block mb-0.5">🏖️ 有休残 (日)</label>
                    <input
                      type="number"
                      step="0.5"
                      value={editModal.data.paid_leave_remaining ?? 10.0}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, paid_leave_remaining: parseFloat(e.target.value) || 0 } })}
                      className="w-full bg-blue-50 border border-blue-300 rounded-lg px-2.5 py-1.5 font-bold text-blue-950"
                    />
                  </div>
                </div>
              </div>

              {/* 支給項目 */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <h4 className="font-bold text-slate-700 mb-2">② 支給項目の修正 (円)</h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">基本給</label>
                    <input
                      type="number"
                      value={editModal.data.base_salary}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, base_salary: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-emerald-700 font-bold block mb-0.5">🌴 有給休暇手当 (時給/日給)</label>
                    <input
                      type="number"
                      value={editModal.data.paid_leave_allowance ?? 0}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, paid_leave_allowance: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-emerald-300 rounded-lg px-2.5 py-1.5 font-bold text-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">残業割増手当</label>
                    <input
                      type="number"
                      value={editModal.data.overtime_allowance}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, overtime_allowance: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-rose-600"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">🌙 深夜割増手当</label>
                    <input
                      type="number"
                      value={editModal.data.midnight_allowance ?? 0}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, midnight_allowance: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-purple-600"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">🚩 休日割増手当</label>
                    <input
                      type="number"
                      value={editModal.data.holiday_allowance ?? 0}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, holiday_allowance: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-amber-600"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">役職手当</label>
                    <input
                      type="number"
                      value={editModal.data.position_allowance}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, position_allowance: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">資格・職能手当</label>
                    <input
                      type="number"
                      value={editModal.data.qualification_allowance ?? 0}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, qualification_allowance: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">通勤手当 (非課税)</label>
                    <input
                      type="number"
                      value={editModal.data.commuting_allowance}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, commuting_allowance: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">住宅手当</label>
                    <input
                      type="number"
                      value={editModal.data.housing_allowance}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, housing_allowance: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">家族・扶養手当</label>
                    <input
                      type="number"
                      value={editModal.data.family_allowance ?? 0}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, family_allowance: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">特別手当 / 賞与</label>
                    <input
                      type="number"
                      value={editModal.data.special_allowance}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, special_allowance: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">欠勤控除</label>
                    <input
                      type="number"
                      value={editModal.data.absence_deduction ?? 0}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, absence_deduction: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-rose-600"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">遅刻早退控除</label>
                    <input
                      type="number"
                      value={editModal.data.late_early_deduction ?? 0}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, late_early_deduction: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-rose-600"
                    />
                  </div>
                </div>
              </div>

              {/* 控除項目 */}
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <h4 className="font-bold text-slate-700 mb-2">③ 控除項目の修正 (円)</h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">健康保険料</label>
                    <input
                      type="number"
                      value={editModal.data.health_insurance}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, health_insurance: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">介護保険料 (40〜64歳)</label>
                    <input
                      type="number"
                      value={editModal.data.nursing_insurance ?? 0}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, nursing_insurance: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-purple-700"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">厚生年金保険料</label>
                    <input
                      type="number"
                      value={editModal.data.pension_insurance}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, pension_insurance: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">雇用保険料</label>
                    <input
                      type="number"
                      value={editModal.data.employment_insurance}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, employment_insurance: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">所得税</label>
                    <input
                      type="number"
                      value={editModal.data.income_tax}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, income_tax: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">住民税</label>
                    <input
                      type="number"
                      value={editModal.data.resident_tax}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, resident_tax: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">その他控除</label>
                    <input
                      type="number"
                      value={editModal.data.other_deductions}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data, other_deductions: parseInt(e.target.value, 10) || 0 } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2 pt-4 border-t border-slate-100">
              <button
                onClick={() => setEditModal(prev => ({ ...prev, isOpen: false }))}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                キャンセル
              </button>
              <button
                onClick={() => handleSaveEditedPayslip(editModal.data)}
                disabled={isSaving}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <Save className="w-4 h-4" />
                変更を確定保存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🎁 日本年金機構公式 被保険者賞与支払届（様式コード2265）モーダル */}
      <BonusPaymentReportModal
        isOpen={bonusReportModalOpen}
        onClose={() => setBonusReportModalOpen(false)}
        tenantId={tenantId || ''}
        tenantInfo={tenantInfo}
        employees={employees}
        payrollProfiles={payrollProfiles}
        onSaveNoticeToCabinet={fileData => {
          if (!tenantId) return;
          try {
            const cabKey = `remuneration_docs_${tenantId}`;
            const cabRaw = localStorage.getItem(cabKey);
            const currentDocs = cabRaw ? JSON.parse(cabRaw) : [];
            const newDoc = {
              id: `bonus-report-${Date.now()}`,
              fiscal_year: fileData.fiscal_year,
              title: fileData.title,
              doc_type: 'nenkin_notice' as const,
              file_url: fileData.file_url,
              filename: fileData.filename,
              uploaded_at: new Date().toLocaleString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
              uploaded_by: '給与担当者',
              note: fileData.note
            };
            const nextDocs = [newDoc, ...currentDocs];
            localStorage.setItem(cabKey, JSON.stringify(nextDocs));
            (async () => {
              try {
                const { data: tRow } = await supabase.from('tenants').select('work_calendar_settings').eq('id', tenantId).maybeSingle();
                const prevWcs = ((tRow?.work_calendar_settings as Record<string, any>) || {});
                await supabase.from('tenants').update({
                  work_calendar_settings: { ...prevWcs, remuneration_docs: nextDocs }
                }).eq('id', tenantId);
              } catch {
                // cabinet db sync fallback
              }
            })();
          } catch (e) {
            console.warn('Save bonus to cabinet failed:', e);
          }
        }}
      />

      {/* 📋 日本年金機構公式 被保険者報酬月額変更届（様式コード2221）モーダル */}
      <MonthlyRevisionReportModal
        isOpen={monthlyRevisionModalOpen}
        onClose={() => setMonthlyRevisionModalOpen(false)}
        tenantId={tenantId || ''}
        tenantInfo={tenantInfo}
        employees={employees}
        payrollProfiles={payrollProfiles}
        payslips={allRecentPayslips.length > 0 ? allRecentPayslips : payslips}
        initialYearMonth={currentYearMonth}
        onOpenInspector={() => setShowMonthlyRevisionInspectorModal(true)}
      />

      {/* 🛠️ 被保険者報酬月額変更届（様式2221）印字座標インスペクターモーダル */}
      {showMonthlyRevisionInspectorModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-hidden animate-in fade-in duration-200">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-7xl h-[95vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 border-b border-slate-800 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-xl">🛠️</span>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    日本年金機構 被保険者報酬月額変更届（コード2221用紙）印字座標マスタ設定
                    <span className="text-[10px] bg-purple-500/20 text-purple-300 border border-purple-500/30 px-2 py-0.5 rounded-full font-mono">
                      FORM-2221-COORDINATES
                    </span>
                  </h3>
                  <p className="text-xs text-slate-400">
                    原本PDFの上に各項目の位置をミリ単位（0.1%刻み）で精密調整し、会社全社共通マスタとしてDB永続化します。
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMonthlyRevisionInspectorModal(false)}
                className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1"
              >
                ✕ 閉じる
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 bg-slate-950/50">
              <MonthlyRevisionDocMasterInspector />
            </div>
          </div>
        </div>
      )}

      {/* 📋 スタッフ給与明細 LINE手動送信用テキスト案内モーダル */}
      {manualShareModal.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white border border-slate-200 rounded-3xl max-w-2xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            {/* ヘッダー */}
            <div className="px-6 py-5 bg-gradient-to-r from-emerald-900 via-slate-900 to-indigo-950 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 font-black text-xl">
                  📋
                </div>
                <div>
                  <h3 className="text-base font-black flex items-center gap-2">
                    スタッフ給与明細 送信用テキスト（手動用）
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                      無料・手動運用
                    </span>
                  </h3>
                  <p className="text-xs text-slate-300">
                    対象スタッフの送信用テキストをコピーし、個人LINEやチャットツールへ貼り付けて送信できます
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setManualShareModal(prev => ({ ...prev, isOpen: false }))}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white flex items-center justify-center transition cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* コンテンツ */}
            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              {/* スタッフ選択タブ */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  送信対象スタッフを選択:
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {payslips.map(s => {
                    const isSelected = (manualShareModal.selectedUserId || payslips[0]?.user_id) === s.user_id;
                    return (
                      <button
                        key={s.user_id}
                        type="button"
                        onClick={() => setManualShareModal(prev => ({ ...prev, selectedUserId: s.user_id }))}
                        className={`px-3 py-1.5 rounded-xl font-bold transition cursor-pointer flex items-center gap-1.5 ${
                          isSelected
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                        }`}
                      >
                        <span>{s.user?.name || 'スタッフ'}</span>
                        {lineLinkMap[s.user_id] || s.user?.contact_line_id ? (
                          <span className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-white' : 'bg-emerald-500'}`}></span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 選択中スタッフのテキスト表示 */}
              {(() => {
                const targetSlip = payslips.find(s => s.user_id === (manualShareModal.selectedUserId || payslips[0]?.user_id)) || payslips[0];
                if (!targetSlip) return <p className="text-slate-400">対象スタッフがいません</p>;

                const userName = targetSlip.user?.name || 'スタッフ';
                const shareText = formatSingleStaffPayslipShareText({
                  staffName: userName,
                  yearMonth: targetSlip.year_month || currentYearMonth,
                  paymentDate: targetSlip.payment_date,
                  companyName: tenantInfo?.name || tenantInfo?.company_name || '会社',
                  tenantId: tenantId || '',
                  userId: targetSlip.user_id
                });

                return (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-800 text-xs">
                        【{userName} 様向け】LINE送信用メッセージ本文:
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(shareText);
                          setCopyToast(`📋 ${userName} 様のテキストをコピーしました！`);
                          setTimeout(() => setCopyToast(null), 4000);
                        }}
                        className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                      >
                        <Copy size={13} />
                        この文章をコピーする
                      </button>
                    </div>

                    <div className="bg-slate-900 text-slate-100 p-4 rounded-2xl font-mono text-[11px] leading-relaxed whitespace-pre-wrap border border-slate-800 shadow-inner">
                      {shareText}
                    </div>

                    {/* 💡 公式LINEプランへの案内カード */}
                    <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
                      <div className="flex items-start gap-2.5">
                        <span className="text-xl">💡</span>
                        <div>
                          <h5 className="font-black text-emerald-950 text-xs">
                            公式LINE通知プラン（月額3,000円〜）なら手動コピー不要！
                          </h5>
                          <p className="text-[11px] text-emerald-800 mt-0.5 leading-relaxed">
                            給与確定時に「一括自動配信」ボタンを1回押すだけで、全スタッフのLINEへWeb明細通知が瞬時に届きます。店長の個人LINEも一切不要です。
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setManualShareModal(prev => ({ ...prev, isOpen: false }));
                          setSettingsModalOpen(true);
                        }}
                        className="px-3 py-1.5 bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-black rounded-xl transition shadow-2xs text-[11px] shrink-0 cursor-pointer"
                      >
                        設定画面を開く ➔
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* フッター */}
            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
              <span className="text-[11px] text-slate-500">
                ※ 金額面は覗き見防止のため記載されていません。スタッフはURLから安全に閲覧できます。
              </span>
              <button
                type="button"
                onClick={() => setManualShareModal(prev => ({ ...prev, isOpen: false }))}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl transition cursor-pointer text-xs"
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 📋 未承認申請 確認・承認モーダル（給与画面内完結） */}
      {isPendingRequestsModalOpen && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs z-[60] flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-100 my-8">
            {/* ヘッダー */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center font-bold">
                  ⚠️
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 text-base">
                    未承認の申請一覧（当月対象: {pendingLeaveRequests.length}件）
                  </h3>
                  <p className="text-xs text-slate-400">
                    有給休暇や打刻修正の未承認申請です。承認すると出勤簿や給与へ自動反映されます。
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPendingRequestsModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* 申請一覧 */}
            <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
              {pendingLeaveRequests.length === 0 ? (
                <div className="py-12 text-center text-slate-400">
                  <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-400 mb-2" />
                  <p className="font-bold text-slate-600 text-sm">未承認の申請はありません</p>
                  <p className="text-xs text-slate-400 mt-1">すべての申請が処理済みです。安心して勤怠締めを行えます。</p>
                </div>
              ) : (
                pendingLeaveRequests.map(req => {
                  const emp = employees.find(e => e.id === req.user_id);
                  const applicantName = req.user_name || emp?.name || '従業員';

                  return (
                    <div key={req.id} className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-black text-slate-800 text-sm">{applicantName}</span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            req.type === '有給休暇' 
                              ? 'bg-blue-100 text-blue-800 border border-blue-200' 
                              : req.type === '打刻修正' 
                              ? 'bg-purple-100 text-purple-800 border border-purple-200'
                              : 'bg-slate-200 text-slate-700'
                          }`}>
                            {req.type || '申請'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600">
                          <span className="font-mono font-bold">{req.start_date}</span>
                          {req.end_date && req.end_date !== req.start_date && (
                            <span> 〜 <span className="font-mono font-bold">{req.end_date}</span></span>
                          )}
                        </div>
                        {req.reason && (
                          <p className="text-xs text-slate-500 bg-white p-2 rounded-xl border border-slate-200/60 mt-1">
                            {req.reason}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                        <button
                          type="button"
                          onClick={() => handleRejectPendingRequest(req)}
                          disabled={isProcessingApproval}
                          className="px-3 py-1.5 bg-white hover:bg-rose-50 text-rose-600 border border-slate-200 hover:border-rose-200 font-bold rounded-xl transition text-xs cursor-pointer disabled:opacity-50"
                        >
                          却下
                        </button>
                        <button
                          type="button"
                          onClick={() => handleApprovePendingRequest(req)}
                          disabled={isProcessingApproval}
                          className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-xs transition text-xs flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          {isProcessingApproval ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                          <span>承認する</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* フッター */}
            <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
              <div>
                {pendingLeaveRequests.length > 1 && (
                  <button
                    type="button"
                    onClick={handleApproveAllPendingRequests}
                    disabled={isProcessingApproval}
                    className="px-4 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold rounded-xl transition text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isProcessingApproval ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                    <span>全件を一括承認する</span>
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setIsPendingRequestsModalOpen(false)}
                className="px-5 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl transition cursor-pointer text-xs"
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🚨 打刻エラー・漏れ 確認＆即時修正モーダル（給与画面内完結） */}
      {isAttendanceErrorsModalOpen && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs z-[60] flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-100 my-8">
            {/* ヘッダー */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center font-bold">
                  🚨
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 text-base">
                    打刻漏れ・要確認一覧（当月対象: {attendanceErrors.length}件）
                  </h3>
                  <p className="text-xs text-slate-400">
                    出勤したまま退勤打刻がない等の不備です。修正してから給与計算を行うことで、正確な残業代や手取りが算出されます。
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAttendanceErrorsModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* エラー一覧 */}
            <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
              {attendanceErrors.length === 0 ? (
                <div className="py-12 text-center text-slate-400">
                  <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-400 mb-2" />
                  <p className="font-bold text-slate-600 text-sm">打刻漏れはありません</p>
                  <p className="text-xs text-slate-400 mt-1">全員の出退勤打刻が揃っています。安心して勤怠締めを行えます。</p>
                </div>
              ) : (
                attendanceErrors.map((err, idx) => (
                  <div key={err.id || `${err.userId}-${err.date}-${idx}`} className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-black text-slate-800 text-sm">{err.userName}</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200">
                          {err.errorType}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 flex items-center gap-2">
                        <span className="font-mono font-bold">{err.date} ({err.dayOfWeekStr})</span>
                        <span className="text-slate-300">|</span>
                        <span>出勤: <strong className="font-mono text-slate-800">{err.checkIn || '未打刻'}</strong></span>
                        <span className="text-slate-300">/</span>
                        <span>退勤: <strong className="font-mono text-rose-600">{err.checkOut || '未退勤 (漏れ)'}</strong></span>
                      </div>
                      {err.note && (
                        <p className="text-xs text-slate-500 bg-white p-2 rounded-xl border border-slate-200/60 mt-1">
                          {err.note}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setIsAttendanceErrorsModalOpen(false);
                          const isCheckOutMissing = !err.checkOut || err.errorType?.includes('退勤');
                          const isCheckInMissing = !err.checkIn || err.errorType?.includes('出勤');
                          setAttEditModal({
                            isOpen: true,
                            userId: err.userId,
                            userName: err.userName,
                            date: err.date,
                            dayOfWeekStr: err.dayOfWeekStr,
                            recordId: err.id || null,
                            checkIn: err.checkIn || '',
                            checkOut: err.checkOut || '',
                            breakMinutes: err.breakMinutes !== undefined && err.breakMinutes !== null ? Number(err.breakMinutes) : 60,
                            note: err.note || (isCheckOutMissing ? '管理者による退勤打刻漏れ修正' : isCheckInMissing ? '管理者による出勤打刻漏れ修正' : '管理者による打刻修正'),
                            errorType: err.errorType,
                            originalCheckIn: err.checkIn || '',
                            originalCheckOut: err.checkOut || ''
                          });
                        }}
                        className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-xs transition text-xs flex items-center gap-1.5 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>打刻を入力・修正 ➔</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* フッター */}
            <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
              <span className="text-[11px] text-slate-400">
                ※ 修正を保存すると出勤簿と勤怠集計が即座に最新化されます。
              </span>
              <button
                type="button"
                onClick={() => setIsAttendanceErrorsModalOpen(false)}
                className="px-5 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl transition cursor-pointer text-xs"
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}
      {/* 📱 スタッフ専用 ワンタイムPIN LINE公式アカウント自動連携モーダル */}
      <LineLinkModal
        isOpen={lineLinkModalState.isOpen}
        onClose={() => setLineLinkModalState(prev => ({ ...prev, isOpen: false }))}
        userId={lineLinkModalState.userId}
        userName={lineLinkModalState.userName}
        tenantId={tenantId}
        onLinkedSuccess={refreshLineLinkMap}
      />

      {copyToast && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-2.5 border border-slate-700 animate-in slide-in-from-bottom-5 duration-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-xs font-bold">{copyToast}</span>
        </div>
      )}
    </div>
  );
};
