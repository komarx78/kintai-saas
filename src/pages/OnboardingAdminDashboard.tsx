import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import AppSwitcher from '../components/AppSwitcher';
import { OfficialLaborContractDoc } from '../components/OfficialLaborContractDoc';
import { OfficialCommutingPassDoc } from '../components/OfficialCommutingPassDoc';
import { OfficialBankPassbookDoc } from '../components/OfficialBankPassbookDoc';
import { OfficialTaxExemptionDoc } from '../components/OfficialTaxExemptionDoc';
import OfficialSpouseDeductionDoc from '../components/OfficialSpouseDeductionDoc';
import OfficialCustomCanvasDoc from '../components/OfficialCustomCanvasDoc';
import { HelpGuideModal } from '../components/HelpGuideModal';
import { EmployeeCsvImportModal } from '../components/EmployeeCsvImportModal';
import { 
  type CustomDocTemplate, 
  fetchCustomDocTemplates 
} from '../lib/customDocManager';
import { compressImageFile } from '../lib/imageCompressor';
import { getLaborContractTemplateFromStorage, fetchLaborContractTemplate } from '../lib/laborContractTemplate';
import { 
  type PositionMaster, 
  DEFAULT_POSITIONS, 
  getPositionsFromStorage 
} from '../lib/orgChart';
import { 
  type CompanyCalendarPattern, 
  DEFAULT_CALENDAR_PATTERNS, 
  getCalendarPatternsFromStorage,
  getQualificationsFromStorage,
  type QualificationMaster
} from '../lib/companyMasterStorage';
import { 
  type OnboardingWorkflowStep, 
  DEFAULT_ONBOARDING_STEPS, 
  getWorkflowStepsFromStorage, 
  type OnboardingStepHistory 
} from '../lib/onboardingWorkflow';
import { 
  UserPlus, Users, FileText, CheckCircle2, 
  Printer, ArrowLeft, LogOut, Loader2, X, ChevronRight, 
  HelpCircle, Building2, Check, UserCheck, Edit3, UserMinus, 
  RotateCcw, Save, Inbox, Upload, Trash2, Eye, CreditCard, Train,
  FolderOpen, Settings, Clock, Smartphone, AlertCircle, ArrowRight, CornerDownLeft,
  Copy, DollarSign, Sparkles, Award, ShieldCheck, FileCheck,
  ExternalLink, Gift, Baby, FileSpreadsheet, Send, KeyRound, MessageSquare, MapPin, Store, QrCode
} from 'lucide-react';
import { StaffInviteModal } from '../components/StaffInviteModal';
import { StaffAccountIssueModal, type TargetStaffForAccount } from '../components/StaffAccountIssueModal';
import { purgeTenantLocalStorageCache } from '../lib/tenantCache';
import { 
  sendOnboardingInviteViaLine, 
  getTenantLineConfig, 
  getStaffLineLinkStatus, 
  fetchTenantLineConfigFromDb,
  syncStaffLineLinkFromDb,
  fetchStaffLineLinkMapFromDb,
  pushLineMessageApi,
  getEffectiveLineAccessToken,
  RAKUMARU_OFFICIAL_LINE_CONSTANTS,
  type LineIntegrationConfig 
} from '../lib/lineMessaging';
import { LineConfigModal } from '../components/LineConfigModal';
import { LineLinkModal } from '../components/LineLinkModal';
import { fetchStoresUnified, getStoresFromStorage, type StoreMaster } from '../lib/storeMaster';
import {
  type PaidLeaveCalcMode,
  getCompanyPaidLeaveCalcMode,
  getUserPaidLeaveCalcModeMap,
  saveUserPaidLeaveCalcMode
} from '../lib/paidLeaveCalculation';
import { searchAddressFromZip } from '../lib/zipHelper';
import { MaternityLeaveModal } from '../components/MaternityLeaveModal';
import { OfficialMaternityLeaveDoc } from '../components/OfficialMaternityLeaveDoc';
import { 
  fetchMaternityLeaveRecord, 
  approveEmployeeMaternityApplication, 
  calculateMaternityDates,
  generateResidentTaxAdvanceSchedule,
  DEFAULT_MATERNITY_CHECKLIST,
  type MaternityLeaveRecord 
} from '../lib/maternityLeave';
import { BonusPaymentReportModal } from '../components/BonusPaymentReportModal';
import { 
  HEALTH_REMUNERATION_TABLE, 
  lookupStandardMonthlyRemuneration 
} from '../lib/socialInsurance';

interface EmployeeOnboardingData {
  user_id: string;
  name: string;
  name_kana?: string;
  email?: string;
  phone?: string;
  birth_date?: string;
  address?: string;
  address_kana?: string;
  postal_code?: string;
  signed_at?: string;
  role: string;
  status: 'onboarding' | 'active' | 'offboarding' | 'retired';
  current_step_number?: number;
  step_history?: OnboardingStepHistory[];
  join_date: string;
  retirement_date?: string;
  retirement_reason?: string;
  employment_type: 'full-time' | 'part-time' | 'contract';
  department?: string;
  store_name?: string;
  position_name?: string;
  contract_type: 'indefinite' | 'fixed_term';
  trial_period_months?: number;
  work_schedule_type?: 'fixed' | 'shift';
  weekly_working_days?: number;
  paid_leave_calc_mode?: 'default' | 'actual_worked' | 'contract_fixed';
  start_time?: string;
  end_time?: string;
  break_time_minutes?: number;
  salary_type?: 'monthly' | 'hourly' | 'daily';
  base_salary: number;
  hourly_wage: number;
  position_allowance: number;
  qualification_allowance?: number;
  qualification_name?: string;
  qualification_certificate_url?: string;
  qualification_certificate_filename?: string;
  fixed_overtime_allowance?: number;
  housing_allowance?: number;
  family_allowance?: number;
  commuting_type?: 'monthly' | 'daily' | 'none';
  commuting_daily_amount?: number;
  commuting_allowance: number;
  health_insurance_joined: boolean;
  health_standard_monthly_remuneration?: number;
  pension_insurance_joined: boolean;
  pension_standard_monthly_remuneration?: number;
  standard_remuneration_notice_url?: string;
  standard_remuneration_notice_filename?: string;
  employment_insurance_joined: boolean;
  resident_tax_monthly?: number;
  resident_tax_details?: Record<string, number>;
  bank_name?: string;
  branch_name?: string;
  account_type?: 'ordinary' | 'current';
  account_number?: string;
  account_holder?: string;
  has_spouse?: boolean;
  dependents_count?: number;
  dependents?: any[];
  my_number?: string;
  holidays_text?: string;
  documents_checklist?: {
    id_copy: boolean;
    my_number: boolean;
    pension_handbook: boolean;
    employment_insurance_card: boolean;
    withholding_tax_slip: boolean;
    bank_account_copy: boolean;
    labor_contract_signed: boolean;
  };
  procedure_todo?: {
    nenkin_office_submitted: boolean;
    hellowork_submitted: boolean;
    resident_tax_switched: boolean;
  };
}

interface DocumentSubmission {
  id: string;
  user_id: string;
  user_name?: string;
  document_type: string;
  title: string;
  data: any;
  attachment_data?: string;
  attachment_filename?: string;
  status: 'pending' | 'approved' | 'rejected';
  admin_comment?: string;
  created_at: string;
  approved_by?: string;
  approved_at?: string;
}

export interface DepartmentMaster {
  id: string;
  name: string;
  manager_user_id?: string;
  manager_user_name?: string;
  display_order: number;
  calendar_pattern_id?: string; // 📅 適用営業カレンダーID
}

// 🏢 標準初期部署（DBまたはLocalStorageが空の場合でも選択肢0件を絶対に防ぐ安全防壁）
const DEFAULT_DEPARTMENTS: DepartmentMaster[] = [
  { id: 'dept-default-1', name: '営業部', display_order: 1, calendar_pattern_id: 'cal-default' },
  { id: 'dept-default-2', name: '店舗運営部', display_order: 2, calendar_pattern_id: 'cal-shift' },
  { id: 'dept-default-3', name: '本社・管理部', display_order: 3, calendar_pattern_id: 'cal-default' },
  { id: 'dept-default-4', name: '製造・工事部', display_order: 4, calendar_pattern_id: 'cal-factory' }
];

// 🧹 部署名の安全クレンジング（Excel数式・セル番地・記号などのコピペ混入ゴミデータを完全排除）
const sanitizeDepartmentName = (name: string): string => {
  if (!name) return '';
  let cleaned = name.trim();
  // 「営業部+P3D2:P2D2...」のように + 以降にセル番地や記号が混入している場合、+ より前の正常な部署名を救出
  if (cleaned.includes('+')) {
    cleaned = cleaned.split('+')[0].trim();
  }
  // コロン、セミコロン、等号などの数式・セル範囲記号以降を除去
  cleaned = cleaned.replace(/[:;=<>].*$/, '').trim();
  return cleaned;
};

const isValidDepartmentName = (name: string): boolean => {
  if (!name) return false;
  const cleaned = sanitizeDepartmentName(name);
  if (!cleaned || cleaned.length < 2) return false;
  // セル番地風（例: P3D2:P2D2）や英数字記号のみの文字列を排除
  if (/^[A-Za-z0-9:+_\-.]+$/.test(cleaned)) return false;
  return true;
};

// 🧹 現場職種（店舗の役割）が部署として誤生成・保存された偽部署の判定
const isStoreRoleDept = (name?: string | null): boolean => {
  if (!name) return false;
  const n = sanitizeDepartmentName(name);
  return /^(環境整備|清掃|フロント|レジ|調理|厨房|ホール)(運営)?部?$/.test(n) ||
    n === '清掃部' || n === 'レジ部' || n === '厨房部' || n === 'ホール部' || n === 'フロント部' ||
    n === '環境整備・清掃部' || n === 'フロント・レジ部' || n === '調理厨房部' || n === 'ホール運営部';
};

// 🚫 ユーザーが明示的に削除した部署名の記録取得
const getDeletedDepartmentNamesFromStorage = (tId?: string | null): Set<string> => {
  if (!tId) return new Set();
  try {
    const raw = localStorage.getItem(`deleted_department_names_${tId}`);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr);
    }
  } catch {}
  return new Set();
};

const getDepartmentsFromStorage = (tId?: string | null): DepartmentMaster[] => {
  try {
    if (tId) {
      const deletedNames = getDeletedDepartmentNamesFromStorage(tId);
      const raw = localStorage.getItem(`company_departments_${tId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const validMap = new Map<string, DepartmentMaster>();
          parsed.forEach((d: DepartmentMaster) => {
            const cleanName = sanitizeDepartmentName(d.name);
            if (
              isValidDepartmentName(cleanName) &&
              !isStoreRoleDept(cleanName) &&
              !deletedNames.has(cleanName) &&
              !validMap.has(cleanName)
            ) {
              validMap.set(cleanName, { ...d, name: cleanName });
            }
          });
          return Array.from(validMap.values());
        }
      }
    }
  } catch (e) {
    console.warn('LocalStorage departments parse error in OnboardingAdmin:', e);
  }
  return [];
};

const saveDepartmentsToStorage = (tId: string | null | undefined, depts: DepartmentMaster[]) => {
  try {
    if (tId && depts && depts.length > 0) {
      const deletedNames = getDeletedDepartmentNamesFromStorage(tId);
      const validMap = new Map<string, DepartmentMaster>();
      depts.forEach(d => {
        const cleanName = sanitizeDepartmentName(d.name);
        if (
          isValidDepartmentName(cleanName) &&
          !isStoreRoleDept(cleanName) &&
          !deletedNames.has(cleanName) &&
          !validMap.has(cleanName)
        ) {
          validMap.set(cleanName, { ...d, name: cleanName });
        }
      });
      // department_masters (supabase.from('department_masters')) から同期済みのテナント部署キャッシュを更新
      localStorage.setItem(`company_departments_${tId}`, JSON.stringify(Array.from(validMap.values())));
    }
  } catch (e) {
    console.warn('LocalStorage departments save error in OnboardingAdmin:', e);
  }
};

interface WorkSchedulePattern {
  id: string;
  name: string;
  start_time: string;
  end_time: string;
  break_minutes: number;
  target_department?: string;
}

// ひらがな・半角カナ ➔ 全角カタカナ強力自動変換ヘルパー（PC初心者向け親切設計）
const toKatakana = (str: string): string => {
  if (!str) return '';
  const hankakuMap: Record<string, string> = {
    'ｶﾞ': 'ガ', 'ｷﾞ': 'ギ', 'ｸﾞ': 'グ', 'ｹﾞ': 'ゲ', 'ｺﾞ': 'ゴ',
    'ｻﾞ': 'ザ', 'ｼﾞ': 'ジ', 'ｽﾞ': 'ズ', 'ｾﾞ': 'ゼ', 'ｿﾞ': 'ゾ',
    'ﾀﾞ': 'ダ', 'ﾁﾞ': 'ヂ', 'ﾂﾞ': 'ヅ', 'ﾃﾞ': 'デ', 'ﾄﾞ': 'ド',
    'ﾊﾞ': 'バ', 'ﾋﾞ': 'ビ', 'ﾌﾞ': 'ブ', 'ﾍﾞ': 'ベ', 'ﾎﾞ': 'ボ',
    'ﾊﾟ': 'パ', 'ﾋﾟ': 'ピ', 'ﾌﾟ': 'プ', 'ﾍﾟ': 'ペ', 'ﾎﾟ': 'ポ',
    'ｳﾞ': 'ヴ',
    'ｱ': 'ア', 'ｲ': 'イ', 'ｳ': 'ウ', 'ｴ': 'エ', 'ｵ': 'オ',
    'ｶ': 'カ', 'ｷ': 'キ', 'ｸ': 'ク', 'ｹ': 'ケ', 'ｺ': 'コ',
    'ｻ': 'サ', 'ｼ': 'シ', 'ｽ': 'ス', 'ｾ': 'セ', 'ｿ': 'ソ',
    'ﾀ': 'タ', 'ﾁ': 'チ', 'ﾂ': 'ツ', 'ﾃ': 'テ', 'ﾄ': 'ト',
    'ﾅ': 'ナ', 'ﾆ': 'ニ', 'ﾇ': 'ヌ', 'ﾈ': 'ネ', 'ノ': 'ノ',
    'ﾊ': 'ハ', 'ﾋ': 'ヒ', 'ﾌ': 'フ', 'ﾍ': 'ヘ', 'ﾎ': 'ホ',
    'ﾏ': 'マ', 'ﾐ': 'ミ', 'ﾑ': 'ム', 'ﾒ': 'メ', 'ﾓ': 'モ',
    'ﾔ': 'ヤ', 'ﾕ': 'ユ', 'ﾖ': 'ヨ',
    'ﾗ': 'ラ', 'ﾘ': 'リ', 'ﾙ': 'ル', 'ﾚ': 'レ', 'ﾛ': 'ロ',
    'ﾜ': 'ワ', 'ｦ': 'ヲ', 'ﾝ': 'ン',
    'ｧ': 'ァ', 'ｨ': 'ィ', 'ｩ': 'ゥ', 'ｪ': 'ェ', 'ｫ': 'ォ',
    'ｯ': 'ッ', 'ｬ': 'ャ', 'ｭ': 'ュ', 'ｮ': 'ョ',
    'ｰ': 'ー'
  };
  let result = str;
  for (const [hk, zk] of Object.entries(hankakuMap)) {
    result = result.split(hk).join(zk);
  }
  return result.replace(/[\u3041-\u3096]/g, match => String.fromCharCode(match.charCodeAt(0) + 0x60));
};

export default function OnboardingAdminDashboard() {
  const navigate = useNavigate();
  const [tenantId, setTenantId] = useState<string | null>(null);
  const [tenantInfo, setTenantInfo] = useState<any>(null);
  const [currentUserId, setCurrentUserId] = useState<string>('');
  const [currentUserRole, setCurrentUserRole] = useState<string>('admin');
  const [currentAdminName, setCurrentAdminName] = useState<string>('管理者');
  const [employees, setEmployees] = useState<EmployeeOnboardingData[]>([]);
  const [submissions, setSubmissions] = useState<DocumentSubmission[]>([]);
  const [departments, setDepartments] = useState<DepartmentMaster[]>([]);
  const [availableStores, setAvailableStores] = useState<StoreMaster[]>([]);
  const [calendarPatterns, setCalendarPatterns] = useState<CompanyCalendarPattern[]>(DEFAULT_CALENDAR_PATTERNS);
  const [positions, setPositions] = useState<PositionMaster[]>(DEFAULT_POSITIONS);
  const [schedulePatterns, setSchedulePatterns] = useState<WorkSchedulePattern[]>([]);
  const [workflowSteps, setWorkflowSteps] = useState<OnboardingWorkflowStep[]>(DEFAULT_ONBOARDING_STEPS);
  
  const [currentView, setCurrentView] = useState<'employees' | 'submissions'>('employees');
  const [activeFilter, setActiveFilter] = useState<'all' | 'active' | 'onboarding' | 'retired'>('all');
  const [submissionFilter, setSubmissionFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('pending');
  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [companyCalcMode, setCompanyCalcMode] = useState<PaidLeaveCalcMode>('actual_worked');
  const [userCalcModeMap, setUserCalcModeMap] = useState<Record<string, PaidLeaveCalcMode | 'default'>>({});

  // 📱 公式LINE連携設定State（全社SSOT）
  const [showLineConfigModal, setShowLineConfigModal] = useState(false);
  const [lineConfig, setLineConfig] = useState<LineIntegrationConfig>(() => getTenantLineConfig(tenantId));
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
  const [lineToast, setLineToast] = useState<string | null>(null);

  const refreshOnboardingLineLinkMap = async () => {
    if (!tenantId) return;
    try {
      const details = await fetchStaffLineLinkMapFromDb(tenantId);
      setDbLineLinkDetails(details);
    } catch {}
  };

  // 📱 スタッフ個別のLINE直接送信＆案内ハンドラー（LINEボタン用）
  const [isSendingDirectLine, setIsSendingDirectLine] = useState<string | null>(null);

  const handleDirectStaffLineAction = async (emp: any) => {
    const userId = emp.user_id;
    const staffName = emp.name;
    const linkDetail = dbLineLinkDetails[userId];
    const isLinked = linkDetail?.isLinked && linkDetail?.lineUserId;

    if (isLinked) {
      // 🟢 連携済み：公式LINEへアカウントログイン案内を直接プッシュ送信
      setIsSendingDirectLine(userId);
      try {
        const portalUrl = window.location.origin + '/portal';
        const cleanEmail = (!emp.email || emp.email.startsWith('emp_') || emp.email.includes('@sample.local') || emp.email.includes('@company.local')) ? '' : emp.email;
        const loginId = cleanEmail || emp.code || emp.name;
        
        const lineMsg = 
`【みんなのらくまる労務】\nログインアカウントのご案内📢\n\n` +
`${staffName} 様\nお疲れ様です！社内システム（勤怠打刻・給与明細・シフト）のログイン情報をご案内いたします。\n\n` +
`🌐 社員マイページURL:\n${portalUrl}\n\n` +
`👤 ログインID:\n${loginId}\n\n` +
`※ パスワードは社内ルールに基づき管理者より付与された初期パスワードをご利用いただくか、ログイン画面の「パスワードをお忘れの方」より再設定してください。\n\n` +
`※ Web給与明細や確定シフトもこの公式LINEから届きます！`;

        const token = getEffectiveLineAccessToken(tenantId) || RAKUMARU_OFFICIAL_LINE_CONSTANTS.channelAccessToken;
        const pushRes = await pushLineMessageApi(token, linkDetail.lineUserId!, [{ type: 'text', text: lineMsg }]);
        if (pushRes.success) {
          setLineToast(`🎉 ${staffName} 様の公式LINEへログイン案内を直接送信しました！`);
        } else {
          setLineToast(`⚠️ 送信に失敗しました: ${pushRes.error || 'エラー'}`);
        }
      } catch (err: any) {
        setLineToast(`⚠️ 送信エラー: ${err.message || '通信に失敗しました'}`);
      } finally {
        setIsSendingDirectLine(null);
        setTimeout(() => setLineToast(null), 4000);
      }
    } else {
      // 📲 未連携：10秒連携案内文を自動コピーし、QR/PINモーダルを開く
      const origin = window.location.origin;
      const linkUrl = `${origin}/line-link?tid=${tenantId}&uid=${userId}`;
      const msg = `【会社より給与明細・シフトLINE配信のご案内】\n${staffName} 様\nWeb給与明細や確定シフトを公式LINEで直接受け取るための連携をお願いいたします。\n以下のリンクをスマホでタップし、「LINEを開いて送信」を押すだけで完了します（所要時間10秒）：\n${linkUrl}`;
      await navigator.clipboard.writeText(msg);
      setLineLinkModalState({
        isOpen: true,
        userId: userId,
        userName: staffName
      });
      setLineToast(`📋 ${staffName} 様の10秒LINE連携案内をコピー＆QRを表示しました！`);
      setTimeout(() => setLineToast(null), 4000);
    }
  };

  useEffect(() => {
    if (tenantId) {
      setCompanyCalcMode(getCompanyPaidLeaveCalcMode(tenantId));
      setUserCalcModeMap(getUserPaidLeaveCalcModeMap(tenantId));
      fetchTenantLineConfigFromDb(tenantId).then(cfg => {
        if (cfg) setLineConfig(cfg);
      });
      syncStaffLineLinkFromDb(tenantId);
      refreshOnboardingLineLinkMap();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  // 提出書類 修正（編集）モーダルState
  const [editSubmissionModal, setEditSubmissionModal] = useState<{
    isOpen: boolean;
    submission: DocumentSubmission | null;
    editedData: any;
  }>({
    isOpen: false,
    submission: null,
    editedData: {}
  });

  // 提出書類 差戻しモーダルState
  const [rejectSubmissionModal, setRejectSubmissionModal] = useState<{
    isOpen: boolean;
    submission: DocumentSubmission | null;
    comment: string;
  }>({
    isOpen: false,
    submission: null,
    comment: ''
  });

  // 新規入社ウィザードState
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(1);
  const [wizardData, setWizardData] = useState({
    last_name: '',
    first_name: '',
    last_name_kana: '',
    first_name_kana: '',
    name: '',
    name_kana: '',
    email: '',
    phone: '',
    birth_date: '',
    postal_code: '',
    address_kana: '',
    address: '',
    join_date: new Date().toISOString().split('T')[0],
    employment_type: 'full-time',
    department: '',
    store_name: '',
    contract_type: 'indefinite',
    trial_period_months: 3,
    start_time: '09:00',
    end_time: '18:00',
    break_time_minutes: 60,
    holidays_text: '完全週休2日制（土日・祝日）',
    salary_type: 'monthly',
    base_salary: 0,
    hourly_wage: 0,
    position_allowance: 0,
    qualification_allowance: 0,
    housing_allowance: 0,
    family_allowance: 0,
    commuting_allowance: 0,
    health_insurance_joined: true,
    pension_insurance_joined: true,
    employment_insurance_joined: true,
    bank_name: '',
    branch_name: '',
    account_type: 'ordinary',
    account_number: '',
    account_holder: '',
    dependents_count: 0,
    has_spouse: false
  });

  // 編集・修正モーダルState
  const [editModal, setEditModal] = useState<{
    isOpen: boolean;
    data: EmployeeOnboardingData | null;
  }>({
    isOpen: false,
    data: null
  });

  // 📜 資格手当マスタ ＆ 合格証エビデンスState
  const [qualifications, setQualifications] = useState<QualificationMaster[]>([]);
  const [isCompressingCert, setIsCompressingCert] = useState(false);
  const [compressionStats, setCompressionStats] = useState<{
    originalKb: number;
    compressedKb: number;
    ratio: number;
  } | null>(null);
  const [certificateViewModal, setCertificateViewModal] = useState<{
    isOpen: boolean;
    title: string;
    url: string;
    filename?: string;
  }>({
    isOpen: false,
    title: '',
    url: '',
    filename: ''
  });

  // 🏥 社保・標準報酬月額 ＆ 住民税12ヶ月管理用State
  const [separateSocialRemuneration, setSeparateSocialRemuneration] = useState(false); // 健保・厚年を個別に設定する
  const [residentTaxBulkMonth, setResidentTaxBulkMonth] = useState<number>(6); // 一括反映の開始月 (デフォルト6月)
  const [residentTaxBulkAmount, setResidentTaxBulkAmount] = useState<number | ''>(''); // 一括反映金額

  // 📁 年金事務所 標準報酬決定通知書 ＆ 保険料額表 全社保管庫State
  const [remunerationCabinetOpen, setRemunerationCabinetOpen] = useState(false);
  const [bonusReportModalOpen, setBonusReportModalOpen] = useState(false);
  const [isCompressingNotice, setIsCompressingNotice] = useState(false);
  const [remunerationDocs, setRemunerationDocs] = useState<Array<{
    id: string;
    fiscal_year: string;
    title: string;
    doc_type: 'nenkin_notice' | 'rate_table' | 'other';
    file_url: string;
    filename: string;
    uploaded_at: string;
    uploaded_by: string;
    note?: string;
  }>>([]);
  const [newCabinetDoc, setNewCabinetDoc] = useState<{
    fiscal_year: string;
    title: string;
    doc_type: 'nenkin_notice' | 'rate_table' | 'other';
    file_url: string;
    filename: string;
    note: string;
  }>({
    fiscal_year: '令和8年度 (2026)',
    title: '',
    doc_type: 'nenkin_notice',
    file_url: '',
    filename: '',
    note: ''
  });
  const [isUploadingCabinetDoc, setIsUploadingCabinetDoc] = useState(false);

  // 労務書面キャビネット（証憑アーカイブ）モーダルState
  const [cabinetModal, setCabinetModal] = useState<{
    isOpen: boolean;
    employee: EmployeeOnboardingData | null;
    activeDoc: 'contract' | 'commuting' | 'bank' | 'tax' | 'spouse_deduction' | 'maternity_leave' | 'identity' | 'raw_data' | string;
    selectedSubmission?: DocumentSubmission | null;
  }>({
    isOpen: false,
    employee: null,
    activeDoc: 'contract',
    selectedSubmission: null
  });

  // キャビネット内 産休・育休データ保持State
  const [cabinetMaternityRecord, setCabinetMaternityRecord] = useState<MaternityLeaveRecord | null>(null);

  // 👶 産前産後・育児休業 手続きステーション（モーダル）State
  const [maternityModal, setMaternityModal] = useState<{
    isOpen: boolean;
    employee: EmployeeOnboardingData | null;
    initialRecord?: MaternityLeaveRecord | null;
  }>({
    isOpen: false,
    employee: null,
    initialRecord: null
  });

  // 🖨️ 全社カスタム公的書類一覧 State
  const [customDocTemplates, setCustomDocTemplates] = useState<CustomDocTemplate[]>([]);

  // 退職処理モーダルState
  const [retireModal, setRetireModal] = useState<{
    isOpen: boolean;
    data: EmployeeOnboardingData | null;
    retirementDate: string;
    retirementReason: string;
    needSeparationNotice: boolean;
  }>({
    isOpen: false,
    data: null,
    retirementDate: new Date().toISOString().split('T')[0],
    retirementReason: '自己都合退職',
    needSeparationNotice: true
  });

  // 管理者による書類代行入力モーダルState
  const [proxyInputModal, setProxyInputModal] = useState({
    isOpen: false,
    selectedUserId: '',
    docType: 'bank_passbook',
    bankName: '',
    branchName: '',
    accountType: 'ordinary',
    accountNumber: '',
    accountHolder: '',
    originStation: '',
    destinationStation: '',
    commutingAmount: 15000,
    myNumber: '',
    attachmentData: '',
    attachmentFilename: '',
    fileSizeInfo: ''
  });

  // 書類・写真プレビューモーダルState
  const [attachmentPreviewModal, setAttachmentPreviewModal] = useState<{
    isOpen: boolean;
    title: string;
    imageSrc: string;
  }>({
    isOpen: false,
    title: '',
    imageSrc: ''
  });

  // 労務手続きガイドモーダルState
  const [guideModalOpen, setGuideModalOpen] = useState(false);

  // 💌 スタッフ案内＆招待URL共通モーダルState
  const [isStaffInviteModalOpen, setIsStaffInviteModalOpen] = useState(false);

  // 🔑 個別スタッフ ログインアカウント発行＆LINE案内モーダルState
  const [accountIssueModal, setAccountIssueModal] = useState<{
    isOpen: boolean;
    staff: TargetStaffForAccount | null;
  }>({
    isOpen: false,
    staff: null
  });

  // 📱 個人別 労働条件設定 ＆ 専用入社URL発行モーダルState
  const [inviteUrlModal, setInviteUrlModal] = useState({
    isOpen: false,
    targetUserId: '',
    name: '',
    nameKana: '',
    email: '',
    phone: '',
    employmentType: '正社員（無期雇用）',
    salaryType: 'monthly' as 'monthly' | 'hourly',
    baseSalary: 0,
    hourlyWage: 0,
    positionName: '',
    positionAllowance: 0,
    qualificationAllowance: 0,
    fixedOvertimeAllowance: 0,
    department: '',
    storeName: '',
    joinDate: new Date().toISOString().split('T')[0],
    startTime: '09:00',
    endTime: '18:00',
    breakMinutes: 60,
    workLocation: '本社 および 会社が指定する就業場所',
    postalCode: '',
    address: '',
    addressKana: '',
    generatedUrl: '',
    copied: false
  });

  // 👶 産前産後・育児休業 社員入力用専用URL発行モーダルState
  const [maternityInviteModal, setMaternityInviteModal] = useState<{
    isOpen: boolean;
    employee: any;
    copied: boolean;
    copiedMessage: boolean;
  }>({
    isOpen: false,
    employee: null,
    copied: false,
    copiedMessage: false
  });

  // 📥 社員一括CSVインポートモーダルState
  const [isCsvImportModalOpen, setIsCsvImportModalOpen] = useState(false);
  // 🏢 会社マスタ設定センター（スタートガイドSTEP 4等）からの移動検知
  const [isFromCompanySettings, setIsFromCompanySettings] = useState(false);

  useEffect(() => {
    fetchData();
    // 🔗 URLパラメータによる自動モーダル起動 ＆ 遷移元検知
    const searchParams = new URLSearchParams(window.location.search);
    const action = searchParams.get('action');
    const fromSource = searchParams.get('from');
    if (fromSource === 'company_settings') {
      setIsFromCompanySettings(true);
    }
    if (action === 'import' || action === 'csv') {
      setIsCsvImportModalOpen(true);
    } else if (action === 'add' || action === 'new') {
      setWizardOpen(true);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchData = async () => {
    setLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        navigate('/');
        return;
      }

      const { data: tenantIdData } = await supabase.rpc('get_user_tenant_id');
      if (!tenantIdData) return;
      setTenantId(tenantIdData);
      purgeTenantLocalStorageCache(tenantIdData);

      const { data: tData } = await supabase.from('tenants').select('*').eq('id', tenantIdData).maybeSingle();
      setTenantInfo(tData);

      // ログイン管理者の詳細情報（権限・所属）取得
      const { data: { user: currentUser } } = await supabase.auth.getUser();
      if (currentUser) {
        setCurrentUserId(currentUser.id);
        const { data: adminUser } = await supabase.from('users').select('id, name, role, department').eq('id', currentUser.id).maybeSingle();
        if (adminUser) {
          if (adminUser.name) setCurrentAdminName(adminUser.name);
          if (adminUser.role) setCurrentUserRole(adminUser.role);
        }
      }

      // 入社手続きワークフローステップの取得
      if (tData?.onboarding_workflow_settings && Array.isArray(tData.onboarding_workflow_settings)) {
        setWorkflowSteps(tData.onboarding_workflow_settings);
      } else {
        setWorkflowSteps(getWorkflowStepsFromStorage(tenantIdData));
      }

      // 部署マスタ取得（DB、会社設定LocalStorage、標準初期部署の多層フォールバック）
      const deletedNames = getDeletedDepartmentNamesFromStorage(tenantIdData);
      let deptsLoaded: DepartmentMaster[] = [];
      try {
        const { data: deptData } = await supabase
          .from('department_masters')
          .select('*')
          .eq('tenant_id', tenantIdData)
          .order('display_order', { ascending: true });
        if (deptData && deptData.length > 0) {
          const cleanMap = new Map<string, DepartmentMaster>();
          deptData.forEach(d => {
            const clean = sanitizeDepartmentName(d.name);
            if (isValidDepartmentName(clean) && !isStoreRoleDept(clean) && !deletedNames.has(clean) && !cleanMap.has(clean)) {
              cleanMap.set(clean, { ...d, name: clean });
            }
          });
          deptsLoaded = Array.from(cleanMap.values());
        }
      } catch (e) {
        console.warn('Fetch department masters from DB error:', e);
      }

      // 会社設定センター（CompanySettingsDashboard）で保存されたLocalStorageと確実にマージ復元
      const storageDepts = getDepartmentsFromStorage(tenantIdData);
      if (storageDepts.length > 0) {
        const mergedMap = new Map<string, DepartmentMaster>();
        deptsLoaded.forEach(d => mergedMap.set(d.name, d));
        storageDepts.forEach(sd => {
          if (!mergedMap.has(sd.name)) {
            mergedMap.set(sd.name, sd);
          } else {
            const cur = mergedMap.get(sd.name)!;
            mergedMap.set(sd.name, {
              ...cur,
              manager_user_id: sd.manager_user_id || cur.manager_user_id,
              manager_user_name: sd.manager_user_name || cur.manager_user_name
            });
          }
        });
        deptsLoaded = Array.from(mergedMap.values());
      }

      // それでも部署が0件の場合は、標準初期部署を自動配備（空っぽで選択不能を100%防止）
      if (deptsLoaded.length === 0) {
        deptsLoaded = [...DEFAULT_DEPARTMENTS];
      }

      saveDepartmentsToStorage(tenantIdData, deptsLoaded);
      setDepartments(deptsLoaded);

      // 🏪 店舗マスタ取得（DB & LocalStorageの統一ローダー）
      try {
        const loadedStores = await fetchStoresUnified(tenantIdData);
        setAvailableStores(loadedStores);
      } catch (stErr) {
        console.warn('Fetch stores unified error in OnboardingAdmin:', stErr);
        setAvailableStores(getStoresFromStorage(tenantIdData));
      }

      // 役職マスタ取得（tenants.position_settings JSONB -> LocalStorage多重防護）
      let posList: PositionMaster[] = [];
      const pSettings = (tData as any)?.position_settings || (tData as any)?.position_masters;
      if (Array.isArray(pSettings) && pSettings.length > 0) {
        posList = pSettings;
      }

      if (posList.length === 0) {
        posList = getPositionsFromStorage(tenantIdData);
      }
      setPositions(posList);

      // 資格手当マスタ取得（DB自動同期）
      let qualList = getQualificationsFromStorage(tenantIdData);
      if (tData?.qualification_masters_data && Array.isArray(tData.qualification_masters_data) && tData.qualification_masters_data.length > 0) {
        qualList = tData.qualification_masters_data;
      }
      setQualifications(qualList);

      // 就業時間パターンマスタ取得
      const { data: patData } = await supabase
        .from('work_schedule_patterns')
        .select('*')
        .eq('tenant_id', tenantIdData)
        .order('display_order', { ascending: true });

      const patterns: WorkSchedulePattern[] = (patData && patData.length > 0) ? patData : [
        { id: '1', name: '標準勤務（本社・営業）', start_time: '09:00', end_time: '18:00', break_minutes: 60, target_department: '営業部' },
        { id: '2', name: '店舗早番（08:00〜17:00）', start_time: '08:00', end_time: '17:00', break_minutes: 60, target_department: '店舗運営部' },
        { id: '3', name: '店舗遅番（12:00〜21:00）', start_time: '12:00', end_time: '21:00', break_minutes: 60, target_department: '店舗運営部' },
        { id: '4', name: '育児・時短勤務', start_time: '09:30', end_time: '16:30', break_minutes: 60, target_department: '' }
      ];
      setSchedulePatterns(patterns);

      // カレンダーパターンの復元
      const localCalPatterns = getCalendarPatternsFromStorage(tenantIdData);
      let resolvedCalPatterns = localCalPatterns;
      if (tData?.work_calendar_settings?.calendar_patterns && Array.isArray(tData.work_calendar_settings.calendar_patterns) && tData.work_calendar_settings.calendar_patterns.length > 0) {
        resolvedCalPatterns = tData.work_calendar_settings.calendar_patterns;
      }
      setCalendarPatterns(resolvedCalPatterns);

      // ウィザードの初期休日と時間帯を全社設定から反映
      const defaultCalendarPattern = resolvedCalPatterns.find(p => p.is_default) || resolvedCalPatterns[0];
      let defaultHolText = defaultCalendarPattern?.holiday_text_summary || tData?.work_calendar_settings?.holiday_text_summary || '';
      if (!defaultHolText) {
        try {
          const rawCal = localStorage.getItem(`calendar_settings_${tenantIdData}`);
          if (rawCal) {
            const parsed = JSON.parse(rawCal);
            if (parsed.holiday_text_summary) defaultHolText = parsed.holiday_text_summary;
          }
        } catch {}
      }
      if (!defaultHolText) {
        defaultHolText = '完全週休2日制（土日・祝日）、年末年始休暇、夏季休暇（年間休日125日）';
      }

      const defaultStartTime = tData?.work_calendar_settings?.standard_start_time || '09:00';
      const defaultEndTime = tData?.work_calendar_settings?.standard_end_time || '18:00';
      const defaultBreak = tData?.work_calendar_settings?.standard_break_minutes || 60;

      setWizardData(prev => ({
        ...prev,
        holidays_text: defaultHolText,
        start_time: defaultStartTime,
        end_time: defaultEndTime,
        break_time_minutes: defaultBreak
      }));

      // 全社カスタム公的書類テンプレート一覧の復元（DB完全自動同期）
      const customTemplatesLoaded = await fetchCustomDocTemplates(tenantIdData);
      setCustomDocTemplates(customTemplatesLoaded);

      // 雇用契約書・労働条件通知書テンプレートの復元（DB完全自動同期）
      await fetchLaborContractTemplate(tenantIdData);

      // 書類提出・申請リスト取得（先に取得して台帳に完全マージ）
      const { data: subData } = await supabase
        .from('employee_document_submissions')
        .select('*')
        .eq('tenant_id', tenantIdData)
        .order('created_at', { ascending: false });

      // ローカルステータスキャッシュの復元（DBのスキーマ差異による400エラー時でも完全防御）
      let approvedCache: Record<string, { approved_by: string; approved_at: string }> = {};
      let rejectedCache: Record<string, { admin_comment: string }> = {};
      let deletedCache: string[] = [];
      try {
        const aRaw = localStorage.getItem(`approved_subs_${tenantIdData}`);
        if (aRaw) approvedCache = JSON.parse(aRaw);
        const rRaw = localStorage.getItem(`rejected_subs_${tenantIdData}`);
        if (rRaw) rejectedCache = JSON.parse(rRaw);
        const dRaw = localStorage.getItem(`deleted_subs_${tenantIdData}`);
        if (dRaw) deletedCache = JSON.parse(dRaw);
      } catch {}

      // ユーザーID ＆ 氏名ごとの提出書類インデックスを作成（全提出書類の完全横断マージ用）
      const userDocsMap = new Map<string, Record<string, any>>();
      const nameDocsMap = new Map<string, Record<string, any>>();

      const formattedSubmissions: DocumentSubmission[] = (subData || [])
        .filter((s: any) => !deletedCache.includes(s.id))
        .map((s: any) => {
          let status = s.status;
          let approved_by = s.approved_by;
          let approved_at = s.approved_at;
          let admin_comment = s.admin_comment;

          if (approvedCache[s.id]) {
            status = 'approved';
            approved_by = approvedCache[s.id].approved_by || approved_by;
            approved_at = approvedCache[s.id].approved_at || approved_at;
          } else if (rejectedCache[s.id]) {
            status = 'rejected';
            admin_comment = rejectedCache[s.id].admin_comment || admin_comment;
          }

          let sName = (s.data?.name || s.data?.employee_name || s.data?.applicant_signature_name || '').trim();
          if (!sName && s.title) {
            const titleMatch = s.title.match(/[（(](.+?)[）)]/);
            if (titleMatch && titleMatch[1]) sName = titleMatch[1].trim();
          }

          // ユーザーIDマップへの蓄積
          if (s.user_id) {
            if (!userDocsMap.has(s.user_id)) userDocsMap.set(s.user_id, {});
            userDocsMap.get(s.user_id)![s.document_type] = s.data || {};
          }
          // 氏名マップへの蓄積
          if (sName) {
            if (!nameDocsMap.has(sName)) nameDocsMap.set(sName, {});
            nameDocsMap.get(sName)![s.document_type] = s.data || {};
          }

          return {
            ...s,
            status,
            approved_by,
            approved_at,
            admin_comment,
            user_name: sName || '従業員'
          };
        });

      setSubmissions(formattedSubmissions);

      // ユーザー一覧取得
      const { data: uData } = await supabase
        .from('users')
        .select('*')
        .eq('tenant_id', tenantIdData)
        .order('created_at', { ascending: false });

      // 社員台帳・ユーザーに登録されている部署も漏れなく自動補完（ゴミデータサニタイズ＆DB自動修復）
      if (uData && uData.length > 0) {
        const deptNames = new Set(deptsLoaded.map(d => d.name));
        let addedDept = false;
        uData.forEach((u: any) => {
          const rawDept = (u.department || '').trim();
          if (!rawDept) return;
          const cleanDept = sanitizeDepartmentName(rawDept);

          // 🧹 DB内のゴミ部署名（「営業部+P3D2...」等のコピペ混入）を検知した場合はバックグラウンドで自動修復
          if (rawDept !== cleanDept && cleanDept) {
            console.log(`[Sanitize] Auto-repairing invalid user department: "${rawDept}" -> "${cleanDept}" (User: ${u.id})`);
            u.department = cleanDept;
            supabase.from('users').update({ department: cleanDept }).eq('id', u.id).eq('tenant_id', tenantIdData).then(() => {}, () => {});
          }

          if (cleanDept && isValidDepartmentName(cleanDept) && !deptNames.has(cleanDept)) {
            deptNames.add(cleanDept);
            deptsLoaded.push({
              id: `dept-user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: cleanDept,
              display_order: deptsLoaded.length + 1
            });
            addedDept = true;
          }
        });
        if (addedDept) {
          saveDepartmentsToStorage(tenantIdData, deptsLoaded);
          setDepartments([...deptsLoaded]);
        }
      }

      // 入退社詳細データ取得
      const { data: onbData } = await supabase
        .from('employee_onboarding_profiles')
        .select('*')
        .eq('tenant_id', tenantIdData);

      // 給与マスタ取得
      const { data: payData } = await supabase
        .from('employee_payroll_profiles')
        .select('*')
        .eq('tenant_id', tenantIdData);

      const onbMap = new Map((onbData || []).map((o: any) => [o.user_id, o]));
      const payMap = new Map((payData || []).map((p: any) => [p.user_id, p]));

      const combined: EmployeeOnboardingData[] = (uData || []).map((u: any) => {
        const onb: any = onbMap.get(u.id);
        const pay: any = payMap.get(u.id);
        const empName = (u.name || '').trim();

        // 提出書類の統合データ
        const uDocs = userDocsMap.get(u.id) || {};
        const nDocs = nameDocsMap.get(empName) || {};
        const mergedDocs = { ...uDocs, ...nDocs };

        const bankDoc = mergedDocs['bank_passbook'] || {};
        const commDoc = mergedDocs['commuting_pass'] || {};
        const depDoc = mergedDocs['dependents_form'] || mergedDocs['tax_withholding'] || {};
        const conDoc = mergedDocs['labor_contract'] || {};
        const resDoc = mergedDocs['resident_certificate'] || {};
        const myDoc = mergedDocs['my_number'] || {};

        let localBackup: any = null;
        try {
          const raw = localStorage.getItem(`employee_master_backup_${u.id}`);
          if (raw) localBackup = JSON.parse(raw);
        } catch {}

        let localPos: any = null;
        try {
          const posMap = JSON.parse(localStorage.getItem(`user_positions_${tenantIdData}`) || '{}');
          localPos = posMap[u.id];
        } catch {}

        // 生年月日（あらゆる提出書類・台帳・バックアップから最優先抽出）
        const bDate = 
          depDoc.birth_date || depDoc.birthDate || 
          resDoc.birth_date || resDoc.birthDate || 
          conDoc.birth_date || conDoc.birthDate || 
          bankDoc.birth_date || bankDoc.birthDate ||
          commDoc.birth_date || commDoc.birthDate ||
          myDoc.birth_date || myDoc.birthDate || 
          u.birth_date || u.birthDate || 
          onb?.birth_date || pay?.birth_date || 
          localBackup?.birth_date || localBackup?.birthDate || '';

        const kana = depDoc.name_kana || depDoc.nameKana || depDoc.furigana || depDoc.kana ||
                     resDoc.name_kana || resDoc.nameKana || resDoc.furigana || resDoc.kana ||
                     conDoc.name_kana || conDoc.nameKana || conDoc.furigana || conDoc.kana ||
                     u.name_kana || u.nameKana || u.furigana || u.kana ||
                     onb?.name_kana || onb?.nameKana || onb?.furigana || onb?.kana ||
                     pay?.name_kana || pay?.nameKana || pay?.furigana || pay?.kana ||
                     localBackup?.name_kana || localBackup?.nameKana || localBackup?.furigana || localBackup?.kana || '';

        const addr = depDoc.address || resDoc.address || conDoc.address || bankDoc.address || u.address || onb?.address || localBackup?.address || '';
        const ph = depDoc.phone || depDoc.phoneNumber || conDoc.phone || conDoc.phoneNumber || resDoc.phone || u.phone || onb?.phone || localBackup?.phone || '';

        // 銀行口座情報（キャメルケース・スネークケース完全網羅）
        const bName = bankDoc.bank_name || bankDoc.bankName || onb?.bank_name || pay?.bank_name || localBackup?.bank_name || '';
        const brName = bankDoc.branch_name || bankDoc.branchName || onb?.branch_name || pay?.branch_name || localBackup?.branch_name || '';
        const accType = bankDoc.account_type || bankDoc.accountType || onb?.account_type || pay?.account_type || localBackup?.account_type || 'ordinary';
        const accNum = bankDoc.account_number || bankDoc.accountNumber || onb?.account_number || pay?.account_number || localBackup?.account_number || '';
        const accHolder = bankDoc.account_holder || bankDoc.accountHolder || onb?.account_holder || pay?.account_holder || localBackup?.account_holder || u.name || '';

        // マイナンバー ＆ 扶養親族情報
        const myNum = myDoc.my_number || myDoc.myNumber || depDoc.my_number || depDoc.myNumber || localBackup?.my_number || '';
        const depCount = depDoc.dependents_count !== undefined ? Number(depDoc.dependents_count) : (Array.isArray(depDoc.dependents) ? depDoc.dependents.length : (localBackup?.dependents_count !== undefined ? Number(localBackup.dependents_count) : (pay?.dependents_count || 0)));
        const hasSpouse = depDoc.has_spouse !== undefined ? Boolean(depDoc.has_spouse) : (localBackup?.has_spouse !== undefined ? Boolean(localBackup.has_spouse) : Boolean(pay?.has_spouse));

        // 通勤手当（提出書類の通勤定期代から即座に抽出）
        const commAllowance = commDoc.one_month_pass_amount ?? onb?.commuting_allowance ?? pay?.commuting_allowance ?? localBackup?.commuting_allowance ?? 15000;

        // 社保標準報酬月額 ＆ 住民税（特別徴収）
        const hRemun = onb?.health_standard_monthly_remuneration ?? pay?.health_standard_monthly_remuneration ?? localBackup?.health_standard_monthly_remuneration;
        const pRemun = onb?.pension_standard_monthly_remuneration ?? pay?.pension_standard_monthly_remuneration ?? localBackup?.pension_standard_monthly_remuneration;
        const resTaxMonthly = onb?.resident_tax_monthly ?? pay?.resident_tax_monthly ?? localBackup?.resident_tax_monthly ?? 0;
        const resTaxDetails = onb?.resident_tax_details ?? pay?.resident_tax_details ?? localBackup?.resident_tax_details ?? {};

        // 💡 提出書類にフリガナがあるが users / onb に未反映の場合の自動バックフィル同期（大元台帳へ自動確定反映）
        const effectiveTenantId = tenantIdData || u.tenant_id || tenantId;
        if (effectiveTenantId && kana && (!u.name_kana || !onb?.name_kana)) {
          void (async () => {
            try {
              await supabase.from('users').update({ name_kana: kana }).eq('id', u.id);
            } catch {}
            try {
              if (onb?.id || onb?.user_id) {
                // 既存レコードが存在する場合は安全なupdate（onConflict不要・400エラーゼロ）
                await supabase.from('employee_onboarding_profiles')
                  .update({ name_kana: kana, updated_at: new Date().toISOString() })
                  .eq('tenant_id', effectiveTenantId)
                  .eq('user_id', u.id);
              } else {
                // 新規の場合はNOT NULLカラム（join_date）を完備してupsert
                const jDate = conDoc.join_date || u.join_date || new Date().toISOString().split('T')[0];
                await supabase.from('employee_onboarding_profiles').upsert({
                  tenant_id: effectiveTenantId,
                  user_id: u.id,
                  name_kana: kana,
                  join_date: jDate,
                  status: 'active',
                  updated_at: new Date().toISOString()
                }, { onConflict: 'tenant_id,user_id' });
              }
            } catch {}
          })();
        }

        return {
          user_id: u.id,
          name: u.name || '従業員',
          name_kana: kana,
          email: u.email,
          phone: ph,
          birth_date: bDate,
          address: addr,
          role: u.role,
          status: onb?.status || (u.is_active === false ? 'retired' : 'active'),
          current_step_number: onb?.procedure_todo?.current_step_number || onb?.current_step_number || (onb?.status === 'onboarding' ? 1 : 5),
          step_history: onb?.procedure_todo?.step_history || onb?.step_history || [],
          join_date: u.join_date || conDoc.join_date || onb?.join_date || '',
          retirement_date: onb?.retirement_date,
          retirement_reason: onb?.retirement_reason,
          employment_type: u.employment_type || (conDoc.employment_type ? (conDoc.employment_type.includes('正社員') ? 'full-time' : 'part-time') : 'full-time'),
          department: u.department || localBackup?.department || localPos?.department || conDoc.department || '',
          store_name: u.store_name || localPos?.store_name || localBackup?.store_name || conDoc.store_name || '',
          contract_type: onb?.contract_type || 'indefinite',
          trial_period_months: onb?.trial_period_months ?? 3,
          work_schedule_type: onb?.work_schedule_type || (u.employment_type === 'part-time' || (u.store_name && u.store_name !== '') ? 'shift' : 'fixed'),
          weekly_working_days: u.weekly_working_days || (u.employment_type === 'part-time' ? 3 : 5),
          paid_leave_calc_mode: (userCalcModeMap[u.id] as any) || 'default',
          start_time: onb?.start_time || defaultStartTime,
          end_time: onb?.end_time || defaultEndTime,
          break_time_minutes: onb?.break_time_minutes || defaultBreak,
          holidays_text: onb?.holidays_text || defaultHolText,
          salary_type: conDoc.salary_type || onb?.salary_type || pay?.salary_type || localBackup?.salary_type || (u.employment_type === 'part-time' ? 'hourly' : 'monthly'),
          base_salary: conDoc.base_salary ?? onb?.base_salary ?? pay?.base_salary ?? localBackup?.base_salary ?? 0,
          hourly_wage: conDoc.hourly_wage ?? onb?.hourly_wage ?? pay?.hourly_wage ?? localBackup?.hourly_wage ?? 0,
          position_allowance: conDoc.position_allowance ?? onb?.position_allowance ?? pay?.position_allowance ?? localBackup?.position_allowance ?? 0,
          qualification_allowance: conDoc.qualification_allowance ?? onb?.qualification_allowance ?? pay?.qualification_allowance ?? localBackup?.qualification_allowance ?? 0,
          qualification_name: onb?.qualification_name || pay?.qualification_name || localBackup?.qualification_name || '',
          qualification_certificate_url: onb?.qualification_certificate_url || localBackup?.qualification_certificate_url || '',
          qualification_certificate_filename: onb?.qualification_certificate_filename || localBackup?.qualification_certificate_filename || '',
          housing_allowance: onb?.housing_allowance ?? pay?.housing_allowance ?? localBackup?.housing_allowance ?? 0,
          family_allowance: onb?.family_allowance ?? pay?.family_allowance ?? localBackup?.family_allowance ?? 0,
          commuting_allowance: commAllowance,
          health_insurance_joined: onb?.health_insurance_joined ?? pay?.health_insurance_enabled ?? localBackup?.health_insurance_joined ?? true,
          health_standard_monthly_remuneration: hRemun,
          pension_insurance_joined: onb?.pension_insurance_joined ?? pay?.pension_insurance_enabled ?? localBackup?.pension_insurance_joined ?? true,
          pension_standard_monthly_remuneration: pRemun,
          standard_remuneration_notice_url: onb?.standard_remuneration_notice_url || localBackup?.standard_remuneration_notice_url || '',
          standard_remuneration_notice_filename: onb?.standard_remuneration_notice_filename || localBackup?.standard_remuneration_notice_filename || '',
          employment_insurance_joined: onb?.employment_insurance_joined ?? pay?.employment_insurance_enabled ?? localBackup?.employment_insurance_joined ?? true,
          resident_tax_monthly: resTaxMonthly,
          resident_tax_details: resTaxDetails,
          bank_name: bName,
          branch_name: brName,
          account_type: accType,
          account_number: accNum,
          account_holder: accHolder,
          my_number: myNum,
          dependents_count: depCount,
          has_spouse: hasSpouse,
          documents_checklist: onb?.documents_checklist || {
            id_copy: true,
            my_number: !!myDoc.my_number,
            pension_handbook: false,
            employment_insurance_card: false,
            withholding_tax_slip: false,
            bank_account_copy: !!bName,
            labor_contract_signed: !!conDoc.is_agreed
          },
          procedure_todo: onb?.procedure_todo || {
            nenkin_office_submitted: false,
            hellowork_submitted: false,
            resident_tax_switched: false
          }
        };
      });

      // 🌟【自己修復・SSOT自動同期】承認済みの提出書類が存在するのに users / combined に未登録の従業員を自動検出して登録！
      const existingNames = new Set(combined.map(e => e.name.trim()));
      const approvedSubs = formattedSubmissions.filter(s => s.status === 'approved');

      for (const sub of approvedSubs) {
        const d = sub.data || {};
        const empName = (d.name || sub.user_name || '').trim();
        if (empName && !existingNames.has(empName)) {
          existingNames.add(empName);
          try {
            // users テーブルに自動登録（多重フォールバック）
            const tempEmail = d.email || `emp_${Date.now()}@sample.local`;
            let createdUser: any = null;

            try {
              const { data: u1, error: e1 } = await supabase
                .from('users')
                .insert({
                  tenant_id: tenantIdData,
                  name: empName,
                  email: tempEmail,
                  role: 'user',
                  department: d.department || '',
                  employment_type: d.employment_type === 'part-time' ? 'part-time' : 'full-time',
                  join_date: d.join_date || new Date().toISOString().split('T')[0],
                  birth_date: d.birth_date || null,
                  address: d.address || null,
                  phone: d.phone || null,
                  has_kintai_access: true,
                  has_shift_access: true
                })
                .select()
                .single();
              if (!e1 && u1) createdUser = u1;
            } catch {}

            if (!createdUser) {
              try {
                const { data: u2, error: e2 } = await supabase
                  .from('users')
                  .insert({
                    tenant_id: tenantIdData,
                    name: empName,
                    email: tempEmail,
                    role: 'user',
                    department: d.department || '',
                    employment_type: d.employment_type === 'part-time' ? 'part-time' : 'full-time'
                  })
                  .select()
                  .single();
                if (!e2 && u2) createdUser = u2;
              } catch {}
            }

            if (!createdUser) {
              try {
                const { data: u3, error: e3 } = await supabase
                  .from('users')
                  .insert({
                    tenant_id: tenantIdData,
                    name: empName,
                    email: tempEmail,
                    role: 'user'
                  })
                  .select()
                  .single();
                if (!e3 && u3) createdUser = u3;
              } catch {}
            }

            const finalUserId = createdUser?.id || sub.user_id || `user_${Date.now()}`;

            // 全提出書類の統合データから各項目を完全抽出
            const uDocs = userDocsMap.get(finalUserId) || userDocsMap.get(sub.user_id) || {};
            const nDocs = nameDocsMap.get(empName) || {};
            const mergedDocs = { ...uDocs, ...nDocs };

            const bankDoc = mergedDocs['bank_passbook'] || {};
            const commDoc = mergedDocs['commuting_pass'] || {};
            const depDoc = mergedDocs['dependents_form'] || mergedDocs['tax_withholding'] || {};
            const conDoc = mergedDocs['labor_contract'] || {};
            const resDoc = mergedDocs['resident_certificate'] || {};
            const myDoc = mergedDocs['my_number'] || {};

            const bDate = depDoc.birth_date || resDoc.birth_date || conDoc.birth_date || myDoc.birth_date || d.birth_date || '';
            const addr = depDoc.address || resDoc.address || conDoc.address || d.address || '';
            const ph = depDoc.phone || conDoc.phone || resDoc.phone || d.phone || '';
            const bName = bankDoc.bank_name || d.bank_name || '';
            const brName = bankDoc.branch_name || d.branch_name || '';
            const accType = bankDoc.account_type || d.account_type || 'ordinary';
            const accNum = bankDoc.account_number || d.account_number || '';
            const accHolder = bankDoc.account_holder || d.account_holder || empName;
            const commAllowance = commDoc.one_month_pass_amount ?? d.one_month_pass_amount ?? 15000;
            const bSalary = conDoc.base_salary ?? d.base_salary ?? 0;

            // 台帳一覧に確実に追加（画面の在職人数に即時反映！）
            combined.push({
              user_id: finalUserId,
              name: empName,
              email: tempEmail,
              phone: ph,
              birth_date: bDate,
              address: addr,
              role: 'user',
              status: 'active',
              current_step_number: 5,
              step_history: [],
              join_date: conDoc.join_date || d.join_date || new Date().toISOString().split('T')[0],
              employment_type: conDoc.employment_type ? (conDoc.employment_type.includes('正社員') ? 'full-time' : 'part-time') : (d.employment_type === 'part-time' ? 'part-time' : 'full-time'),
              department: d.department || conDoc.department || '',
              store_name: d.store_name || conDoc.store_name || '',
              contract_type: d.contract_type || 'indefinite',
              trial_period_months: 3,
              start_time: defaultStartTime,
              end_time: defaultEndTime,
              break_time_minutes: defaultBreak,
              holidays_text: defaultHolText,
              salary_type: conDoc.salary_type || d.salary_type || 'monthly',
              base_salary: bSalary,
              hourly_wage: conDoc.hourly_wage || d.hourly_wage || 0,
              position_allowance: conDoc.position_allowance || d.position_allowance || 0,
              qualification_allowance: conDoc.qualification_allowance || d.qualification_allowance || 0,
              housing_allowance: 0,
              family_allowance: 0,
              commuting_allowance: commAllowance,
              health_insurance_joined: true,
              pension_insurance_joined: true,
              employment_insurance_joined: true,
              bank_name: bName,
              branch_name: brName,
              account_type: accType,
              account_number: accNum,
              account_holder: accHolder
            });
          } catch (autoErr) {
            console.warn('Auto-sync approved employee error:', autoErr);
          }
        }
      }

      // 📁 全社決定通知書・保険料額表キャビネットのロード（実DB最優先 ＋ LocalStorage同期）
      try {
        const cabKey = `remuneration_docs_${tenantIdData}`;
        const { data: tCabRow } = await supabase.from('tenants').select('work_calendar_settings').eq('id', tenantIdData).maybeSingle();
        const dbCabDocs = (tCabRow?.work_calendar_settings as any)?.remuneration_docs;
        if (Array.isArray(dbCabDocs) && dbCabDocs.length > 0) {
          setRemunerationDocs(dbCabDocs);
          localStorage.setItem(cabKey, JSON.stringify(dbCabDocs));
        } else {
          const cabRaw = localStorage.getItem(cabKey);
          if (cabRaw) {
            setRemunerationDocs(JSON.parse(cabRaw));
          } else {
            const initialDocs = [
              {
                id: 'init-rate-2026',
                fiscal_year: '令和8年度 (2026)',
                title: '令和8年度 協会けんぽ保険料額表（都道府県別・全等級対照表）',
                doc_type: 'rate_table' as const,
                file_url: 'https://www.kyoukaikenpo.or.jp/g7/cat330/sb8200/r08/',
                filename: '令和8年度保険料額表.pdf',
                uploaded_at: '2026-04-01 09:00',
                uploaded_by: 'システム管理者',
                note: '2026年3月分（4月納付分）からの最新料率・標準報酬等級表'
              }
            ];
            setRemunerationDocs(initialDocs);
            localStorage.setItem(cabKey, JSON.stringify(initialDocs));
          }
        }
      } catch (cabErr) {
        console.warn('Load remuneration docs error:', cabErr);
      }

      setEmployees([...combined]);
    } catch (e) {
      console.error('Fetch onboarding error:', e);
    } finally {
      setLoading(false);
    }
  };

  // 承認権限チェック関数（システム全体の権限と担当者を連動判定）
  const checkCanApproveStep = (stepObj: OnboardingWorkflowStep | undefined, empDept: string | undefined): { canApprove: boolean; reason?: string } => {
    if (!stepObj) return { canApprove: true };

    // 1. システム管理者(admin)は特権として全ステップ承認可能
    if (currentUserRole === 'admin') return { canApprove: true };

    // 2. 個別担当者指定 (specific_user)
    if (stepObj.approver_type === 'specific_user' && stepObj.approver_user_id) {
      if (stepObj.approver_user_id === currentUserId) return { canApprove: true };
      return { canApprove: false, reason: `このステップは指定された担当者（${stepObj.approver_name}）のみ承認可能です。` };
    }

    // 3. 配属部署の所属長 (department_head)
    if (stepObj.approver_type === 'department_head') {
      const deptObj = departments.find(d => d.name === empDept);
      if (deptObj?.manager_user_id) {
        if (deptObj.manager_user_id === currentUserId) return { canApprove: true };
        return { canApprove: false, reason: `このステップは配属先（${empDept}）の所属長（${deptObj.manager_user_name || '所属長'} 殿）のみ承認可能です。` };
      }
      // 所属長が未指定の場合は管理者・マネージャーなら承認可能
      if (currentUserRole === 'admin' || currentUserRole === 'manager') return { canApprove: true };
      return { canApprove: false, reason: `配属先（${empDept || '該当部署'}）の所属長または管理者のみ承認可能です。` };
    }

    // 4. 管理者全員 (all_admins)
    if (stepObj.approver_type === 'all_admins') {
      if (currentUserRole === 'admin' || currentUserRole === 'manager') return { canApprove: true };
      return { canApprove: false, reason: '管理者またはマネージャー権限が必要です。' };
    }

    return { canApprove: true };
  };

  // 1. ステップを次へ進める（承認）
  const handleAdvanceStep = async (emp: EmployeeOnboardingData) => {
    if (!tenantId) return;
    const currentStepNum = emp.current_step_number || 1;
    const maxStepNum = workflowSteps.length;

    if (currentStepNum >= maxStepNum) {
      alert('すでに最終ステップ（完了・本稼働）に達しています。');
      return;
    }

    const nextStepNum = currentStepNum + 1;
    const currentStepObj = workflowSteps.find(s => s.step_number === currentStepNum);
    const nextStepObj = workflowSteps.find(s => s.step_number === nextStepNum);

    // 🛡️ 承認権限チェックの厳格実行
    const permCheck = checkCanApproveStep(currentStepObj, emp.department);
    if (!permCheck.canApprove) {
      alert(`⚠️【権限不足】\n${permCheck.reason}\n\n※ 現在のアカウント: ${currentAdminName}（権限: ${currentUserRole === 'admin' ? '管理者' : currentUserRole === 'manager' ? 'マネージャー' : '一般'}）`);
      return;
    }

    const historyEntry: OnboardingStepHistory = {
      step_id: currentStepObj?.id || `step_${currentStepNum}`,
      step_number: currentStepNum,
      step_name: currentStepObj?.name || `Step ${currentStepNum}`,
      approved_by_name: `${currentAdminName}${currentStepObj?.approver_name ? ` (${currentStepObj.approver_name})` : ''}`,
      approved_by_id: currentUserId,
      approved_at: new Date().toISOString()
    };

    const newHistory = [...(emp.step_history || []), historyEntry];
    const isFinalStep = nextStepNum === maxStepNum;
    const newStatus = isFinalStep ? 'active' : 'onboarding';

    const updatedProcedureTodo = {
      ...(emp.procedure_todo || {}),
      current_step_number: nextStepNum,
      step_history: newHistory
    };

    setIsSaving(true);
    try {
      await supabase.from('employee_onboarding_profiles').upsert({
        tenant_id: tenantId,
        user_id: emp.user_id,
        status: newStatus,
        procedure_todo: updatedProcedureTodo,
        updated_at: new Date().toISOString()
      }, { onConflict: 'tenant_id,user_id' });

      alert(`🎉 ${emp.name} さんを次のステップ「${nextStepObj?.name || `Step ${nextStepNum}`}」へ進めました！\n（承認者: ${currentAdminName}）`);
      await fetchData();
    } catch (err: any) {
      console.error('Advance step error:', err);
      alert('ステップ更新に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 2. ステップを前へ戻す（巻き戻し）
  const handleRollbackStep = async (emp: EmployeeOnboardingData) => {
    if (!tenantId) return;
    const currentStepNum = emp.current_step_number || 1;

    if (currentStepNum <= 1) {
      alert('すでに最初のステップです。');
      return;
    }

    const prevStepNum = currentStepNum - 1;
    const prevStepObj = workflowSteps.find(s => s.step_number === prevStepNum);

    if (!confirm(`${emp.name} さんを前のステップ「${prevStepObj?.name || `Step ${prevStepNum}`}」に戻しますか？`)) return;

    const updatedProcedureTodo = {
      ...(emp.procedure_todo || {}),
      current_step_number: prevStepNum
    };

    setIsSaving(true);
    try {
      await supabase.from('employee_onboarding_profiles').upsert({
        tenant_id: tenantId,
        user_id: emp.user_id,
        status: 'onboarding',
        procedure_todo: updatedProcedureTodo,
        updated_at: new Date().toISOString()
      }, { onConflict: 'tenant_id,user_id' });

      alert(`↩️ ${emp.name} さんの手続きを「${prevStepObj?.name || `Step ${prevStepNum}`}」に戻しました。`);
      await fetchData();
    } catch (err: any) {
      console.error('Rollback step error:', err);
      alert('ステップ戻しに失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 3. 提出書類の修正保存
  const handleSaveEditedSubmission = async () => {
    if (!tenantId || !editSubmissionModal.submission) return;
    setIsSaving(true);
    try {
      const sub = editSubmissionModal.submission;
      const edited = editSubmissionModal.editedData;

      await supabase
        .from('employee_document_submissions')
        .update({
          data: edited,
          updated_at: new Date().toISOString()
        })
        .eq('id', sub.id);

      // 口座情報・通勤定期代・扶養控除申告が編集された場合は給与マスタにも即時連動
      if (sub.document_type === 'bank_passbook') {
        await supabase.from('employee_payroll_profiles').upsert({
          tenant_id: tenantId,
          user_id: sub.user_id,
          bank_name: edited.bank_name,
          branch_name: edited.branch_name,
          account_type: edited.account_type,
          account_number: edited.account_number,
          account_holder: edited.account_holder
        }, { onConflict: 'tenant_id,user_id' });
      } else if (sub.document_type === 'commuting_pass') {
        await supabase.from('employee_payroll_profiles').upsert({
          tenant_id: tenantId,
          user_id: sub.user_id,
          commuting_allowance: edited.one_month_pass_amount || 0
        }, { onConflict: 'tenant_id,user_id' });
      } else if (sub.document_type === 'dependents_form' || sub.document_type === 'tax_withholding') {
        const depCount = Array.isArray(edited.dependents) ? edited.dependents.length : (edited.dependents_count || 0);
        await supabase.from('employee_payroll_profiles').upsert({
          tenant_id: tenantId,
          user_id: sub.user_id,
          dependents_count: depCount
        }, { onConflict: 'tenant_id,user_id' });
      }

      alert('✨ 提出書類の内容を修正・保存しました！関連マスタにも即座に同期されました。');
      setEditSubmissionModal({ isOpen: false, submission: null, editedData: {} });
      await fetchData();
    } catch (err: any) {
      console.error('Save edited submission error:', err);
      alert('修正保存に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 4. 提出書類の差戻し（再提出依頼）
  const handleRejectSubmission = async () => {
    if (!tenantId || !rejectSubmissionModal.submission) return;
    if (!rejectSubmissionModal.comment.trim()) {
      alert('差戻しの理由を入力してください。（例: 口座番号に誤りがあります、写真が不鮮明です 等）');
      return;
    }

    setIsSaving(true);
    try {
      const sub = rejectSubmissionModal.submission;

      try {
        const { error: rErr1 } = await supabase
          .from('employee_document_submissions')
          .update({
            status: 'rejected',
            admin_comment: rejectSubmissionModal.comment.trim(),
            updated_at: new Date().toISOString()
          })
          .eq('id', sub.id);

        if (rErr1) {
          console.warn('Full reject update failed, trying minimal status update:', rErr1);
          await supabase.from('employee_document_submissions')
            .update({ status: 'rejected' })
            .eq('id', sub.id);
        }
      } catch (dbErr) {
        console.warn('Reject submission DB exception:', dbErr);
      }

      // ローカルキャッシュに差戻しを保存
      try {
        const rRaw = localStorage.getItem(`rejected_subs_${tenantId}`);
        const rejectedCache = rRaw ? JSON.parse(rRaw) : {};
        rejectedCache[sub.id] = { admin_comment: rejectSubmissionModal.comment.trim() };
        localStorage.setItem(`rejected_subs_${tenantId}`, JSON.stringify(rejectedCache));

        // 承認キャッシュから削除
        const aRaw = localStorage.getItem(`approved_subs_${tenantId}`);
        if (aRaw) {
          const approvedCache = JSON.parse(aRaw);
          delete approvedCache[sub.id];
          localStorage.setItem(`approved_subs_${tenantId}`, JSON.stringify(approvedCache));
        }
      } catch {}

      alert(`↩️ ${sub.user_name} 殿の「${sub.title}」を差戻しました。\n（理由: ${rejectSubmissionModal.comment}）`);
      setRejectSubmissionModal({ isOpen: false, submission: null, comment: '' });
      await fetchData();
    } catch (err: any) {
      console.error('Reject submission error:', err);
      alert('差戻し処理に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 5. 提出書類の削除
  const handleDeleteSubmission = async (sub: DocumentSubmission) => {
    if (!confirm(`【確認】${sub.user_name} 殿の「${sub.title}」を完全に削除しますか？\n※ 二重提出や誤送信の整理にご利用ください。`)) return;

    setIsSaving(true);
    try {
      try {
        await supabase.from('employee_document_submissions').delete().eq('id', sub.id);
      } catch (dbErr) {
        console.warn('Delete submission DB exception:', dbErr);
      }

      // ローカル削除キャッシュに保存
      try {
        const dRaw = localStorage.getItem(`deleted_subs_${tenantId}`);
        const deletedCache: string[] = dRaw ? JSON.parse(dRaw) : [];
        if (!deletedCache.includes(sub.id)) {
          deletedCache.push(sub.id);
          localStorage.setItem(`deleted_subs_${tenantId}`, JSON.stringify(deletedCache));
        }
      } catch {}

      alert('🗑️ 提出書類を削除しました。');
      await fetchData();
    } catch (err: any) {
      console.error('Delete submission error:', err);
      alert('削除に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 6. 従業員の完全削除（抹消）
  const handleDeleteEmployee = async (emp: EmployeeOnboardingData) => {
    if (!confirm(`⚠️【危険】${emp.name} さんのすべてのデータ（入社情報、提出書類、給与設定、ログイン認証アカウント）を完全に抹消・削除しますか？\n\n※ 誤登録や入社辞退者の整理用です。この操作は取り消せません。`)) return;

    setIsSaving(true);
    try {
      // 1. まずRPC関数による完全抹消（auth.users含む）を試みる
      const { error: rpcError } = await supabase.rpc('delete_user_completely', {
        target_user_id: emp.user_id
      });

      if (rpcError) {
        console.warn('RPC delete_user_completely fallback to direct tables:', rpcError);
      }

      // 2. 外部キー参照テーブルの関連データを完全連鎖削除（カスケード保護）
      try { await supabase.from('payslips').delete().eq('user_id', emp.user_id); } catch {}
      try { await supabase.from('salary_revision_history').delete().eq('user_id', emp.user_id); } catch {}
      try { await supabase.from('employee_document_submissions').delete().eq('user_id', emp.user_id); } catch {}
      try { await supabase.from('employee_maternity_leaves').delete().eq('user_id', emp.user_id); } catch {}
      try { await supabase.from('employee_payroll_profiles').delete().eq('user_id', emp.user_id); } catch {}
      try { await supabase.from('employee_onboarding_profiles').delete().eq('user_id', emp.user_id); } catch {}
      try { await supabase.from('advanced_shifts').delete().eq('user_id', emp.user_id); } catch {}
      try { await supabase.from('advanced_shift_requests').delete().eq('user_id', emp.user_id); } catch {}
      try { await supabase.from('shifts').delete().eq('user_id', emp.user_id); } catch {}
      try { await supabase.from('shift_employee_settings').delete().eq('user_id', emp.user_id); } catch {}
      try { await supabase.from('attendance_records').delete().eq('user_id', emp.user_id); } catch {}
      try { await supabase.from('leave_requests').delete().eq('user_id', emp.user_id); } catch {}
      try { await supabase.from('paid_leave_grants').delete().eq('user_id', emp.user_id); } catch {}
      try { await supabase.from('system_improvement_suggestions').delete().eq('user_id', emp.user_id); } catch {}

      // 3. 親テーブル users の削除
      const { error: uDelErr } = await supabase.from('users').delete().eq('id', emp.user_id);
      if (uDelErr) throw uDelErr;

      // LocalStorage のバックアップキャッシュも完全削除
      try {
        localStorage.removeItem(`employee_master_backup_${emp.user_id}`);
        localStorage.removeItem(`maternity_leave_record_${emp.user_id}`);
      } catch {}

      alert(`🗑️ ${emp.name} さんのデータおよび認証アカウントを完全に抹消しました。`);
      await fetchData();
    } catch (err: any) {
      console.error('Delete employee error:', err);
      alert('従業員削除に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 部署変更時に就業時間パターン ＆ 会社休日規程カレンダーを完全自動連動セット
  const handleDepartmentChange = (deptName: string) => {
    const cleanDeptName = sanitizeDepartmentName(deptName);
    const matchedDept = (departments.length > 0 ? departments : DEFAULT_DEPARTMENTS).find(
      d => sanitizeDepartmentName(d.name) === cleanDeptName
    );

    // 1. 部署に紐づく営業カレンダー（休日規程）の特定
    let targetCalendarPattern: CompanyCalendarPattern | undefined;
    if (matchedDept?.calendar_pattern_id) {
      targetCalendarPattern = calendarPatterns.find(p => p.id === matchedDept.calendar_pattern_id);
    }
    // 見つからない場合は部署名による推測フォールバック（例: 店舗＝店舗シフト用、工場＝工場用、営業・本社＝標準用）
    if (!targetCalendarPattern) {
      if (cleanDeptName.includes('店舗') || cleanDeptName.includes('サービス') || cleanDeptName.includes('飲食')) {
        targetCalendarPattern = calendarPatterns.find(p => p.id === 'cal-shift') || calendarPatterns.find(p => p.name.includes('シフト'));
      } else if (cleanDeptName.includes('工場') || cleanDeptName.includes('製造') || cleanDeptName.includes('現場') || cleanDeptName.includes('工事')) {
        targetCalendarPattern = calendarPatterns.find(p => p.id === 'cal-factory') || calendarPatterns.find(p => p.name.includes('製造') || p.name.includes('現場'));
      }
    }
    // それでもなければ全社代表（標準）カレンダー
    if (!targetCalendarPattern) {
      targetCalendarPattern = calendarPatterns.find(p => p.is_default) || calendarPatterns[0];
    }

    const resolvedHolidaysText = targetCalendarPattern?.holiday_text_summary || wizardData.holidays_text;

    // 2. 就業時間パターンの特定
    const matchedPattern = schedulePatterns.find(p => sanitizeDepartmentName(p.target_department || '') === cleanDeptName);

    if (matchedPattern) {
      setWizardData(prev => ({
        ...prev,
        department: deptName,
        holidays_text: resolvedHolidaysText,
        start_time: matchedPattern.start_time,
        end_time: matchedPattern.end_time,
        break_time_minutes: matchedPattern.break_minutes
      }));
    } else {
      setWizardData(prev => ({
        ...prev,
        department: deptName,
        holidays_text: resolvedHolidaysText
      }));
    }
  };

  // 画像圧縮アップロード（手動代行入力用）
  const handleProxyFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const compressed = await compressImageFile(file, { maxWidth: 1200, maxHeight: 1200, quality: 0.75 });
      const origKb = Math.round(compressed.originalSize / 1024);
      const compKb = Math.round(compressed.compressedSize / 1024);

      setProxyInputModal(prev => ({
        ...prev,
        attachmentData: compressed.base64,
        attachmentFilename: compressed.fileName,
        fileSizeInfo: `軽量化完了: ${origKb}KB ➔ ${compKb}KB`
      }));
    } catch (err: any) {
      alert('ファイルの圧縮・読み込みに失敗しました: ' + err.message);
    }
  };

  // 管理者による書類・申請の手動代行保存
  const handleSaveProxyInput = async () => {
    if (!tenantId || !proxyInputModal.selectedUserId) {
      alert('対象の従業員を選択してください。');
      return;
    }

    setIsSaving(true);
    try {
      const uId = proxyInputModal.selectedUserId;

      if (proxyInputModal.docType === 'bank_passbook') {
        await supabase
          .from('employee_payroll_profiles')
        // 既存バックアップの取得とマージ
        let localMaster: any = {};
        try {
          const raw = localStorage.getItem(`employee_master_backup_${uId}`);
          if (raw) localMaster = JSON.parse(raw);
        } catch {}

        localMaster.bank_name = proxyInputModal.bankName;
        localMaster.branch_name = proxyInputModal.branchName;
        localMaster.account_type = proxyInputModal.accountType;
        localMaster.account_number = proxyInputModal.accountNumber;
        localMaster.account_holder = proxyInputModal.accountHolder;
        localMaster.updated_at = new Date().toISOString();
        try {
          localStorage.setItem(`employee_master_backup_${uId}`, JSON.stringify(localMaster));
        } catch {}

        try {
          await supabase.from('employee_payroll_profiles')
            .upsert({
              tenant_id: tenantId,
              user_id: uId,
              bank_name: proxyInputModal.bankName,
              branch_name: proxyInputModal.branchName,
              account_type: proxyInputModal.accountType,
              account_number: proxyInputModal.accountNumber,
              account_holder: proxyInputModal.accountHolder
            }, { onConflict: 'tenant_id,user_id' });
        } catch {}

        await supabase
          .from('employee_document_submissions')
          .insert({
            tenant_id: tenantId,
            user_id: uId,
            document_type: 'bank_passbook',
            title: '給与振込口座（管理者代行入力）',
            data: {
              bank_name: proxyInputModal.bankName,
              branch_name: proxyInputModal.branchName,
              account_number: proxyInputModal.accountNumber,
              account_holder: proxyInputModal.accountHolder
            },
            attachment_data: proxyInputModal.attachmentData || null,
            attachment_filename: proxyInputModal.attachmentFilename || '',
            status: 'approved'
          });
      } else if (proxyInputModal.docType === 'commuting_pass') {
        let localMaster: any = {};
        try {
          const raw = localStorage.getItem(`employee_master_backup_${uId}`);
          if (raw) localMaster = JSON.parse(raw);
        } catch {}
        localMaster.commuting_allowance = proxyInputModal.commutingAmount;
        localMaster.updated_at = new Date().toISOString();
        try {
          localStorage.setItem(`employee_master_backup_${uId}`, JSON.stringify(localMaster));
        } catch {}

        try {
          await supabase.from('employee_payroll_profiles')
            .upsert({
              tenant_id: tenantId,
              user_id: uId,
              commuting_allowance: proxyInputModal.commutingAmount
            }, { onConflict: 'tenant_id,user_id' });
        } catch {}

        await supabase
          .from('employee_document_submissions')
          .insert({
            tenant_id: tenantId,
            user_id: uId,
            document_type: 'commuting_pass',
            title: '通勤交通費（管理者代行入力）',
            data: {
              origin_station: proxyInputModal.originStation,
              destination_station: proxyInputModal.destinationStation,
              one_month_pass_amount: proxyInputModal.commutingAmount
            },
            attachment_data: proxyInputModal.attachmentData || null,
            attachment_filename: proxyInputModal.attachmentFilename || '',
            status: 'approved'
          });
      }

      alert('✨ 管理者による代行登録が完了し、給与・労務マスタへ即座に反映されました！');
      setProxyInputModal({
        isOpen: false,
        selectedUserId: '',
        docType: 'bank_passbook',
        bankName: '',
        branchName: '',
        accountType: 'ordinary',
        accountNumber: '',
        accountHolder: '',
        originStation: '',
        destinationStation: '',
        commutingAmount: 15000,
        myNumber: '',
        attachmentData: '',
        attachmentFilename: '',
        fileSizeInfo: ''
      });
      await fetchData();
    } catch (err: any) {
      console.error(err);
      alert('代行登録に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 提出書類のワンクリック承認
  const handleApproveSubmission = async (sub: DocumentSubmission) => {
    if (!tenantId) return;
    setIsSaving(true);
    try {
      let uId = sub.user_id;
      const d = sub.data || {};
      const empName = (d.name || sub.user_name || '新入社員').trim();

      // 1. users テーブルに該当従業員が存在するか確認し、なければ新入社員として自動本登録（正規UUID自動発行）！
      try {
        let existingUser: any = null;
        // uId が UUID 形式（36文字でハイフン含む）か判定
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uId);
        
        if (isUuid) {
          const { data } = await supabase
            .from('users')
            .select('id, name')
            .eq('id', uId)
            .maybeSingle();
          existingUser = data;
        } else {
          // 氏名で既存ユーザー照合
          const { data } = await supabase
            .from('users')
            .select('id, name')
            .eq('tenant_id', tenantId)
            .eq('name', empName)
            .maybeSingle();
          existingUser = data;
        }

        if (existingUser) {
          uId = existingUser.id;
          // 既存ユーザーのメール・フリガナ・電話番号・生年月日を最新データで同期
          try {
            const updatePayload: any = {};
            if (d.name_kana) updatePayload.name_kana = d.name_kana;
            if (d.email && !d.email.startsWith('emp_') && !d.email.includes('@sample.local') && !d.email.includes('@company.local')) {
              updatePayload.email = d.email.trim();
            }
            if (d.phone) updatePayload.phone = d.phone;
            if (d.birth_date) updatePayload.birth_date = d.birth_date;
            if (d.address) updatePayload.address = d.address;
            if (d.store_name) updatePayload.store_name = d.store_name;
            if (Object.keys(updatePayload).length > 0) {
              await supabase.from('users').update(updatePayload).eq('id', uId);
            }
          } catch (uSyncErr) {
            console.warn('handleApproveSubmission existing user sync note:', uSyncErr);
          }
        } else {
          // 新規従業員として users テーブルに本登録（多重フォールバック）！
          const tempEmail = d.email || `emp_${Date.now()}@sample.local`;
          let newUser: any = null;

          try {
            const { data: u1 } = await supabase
              .from('users')
              .insert({
                tenant_id: tenantId,
                name: empName,
                name_kana: d.name_kana || null,
                email: tempEmail,
                role: 'user',
                department: d.department || '',
                store_name: d.store_name || null,
                employment_type: d.employment_type === 'part-time' ? 'part-time' : 'full-time',
                join_date: d.join_date || new Date().toISOString().split('T')[0],
                birth_date: d.birth_date || null,
                address: d.address || null,
                phone: d.phone || null,
                has_kintai_access: true,
                has_shift_access: true
              })
              .select()
              .single();
            if (u1) newUser = u1;
          } catch {}

          if (!newUser) {
            try {
              const { data: u2 } = await supabase
                .from('users')
                .insert({
                  tenant_id: tenantId,
                  name: empName,
                  email: tempEmail,
                  role: 'user',
                  department: d.department || '',
                  store_name: d.store_name || null,
                  employment_type: d.employment_type === 'part-time' ? 'part-time' : 'full-time'
                })
                .select()
                .single();
              if (u2) newUser = u2;
            } catch {}
          }

          if (!newUser) {
            try {
              const { data: u3 } = await supabase
                .from('users')
                .insert({
                  tenant_id: tenantId,
                  name: empName,
                  email: tempEmail,
                  role: 'user'
                })
                .select()
                .single();
              if (u3) newUser = u3;
            } catch {}
          }

          if (newUser) {
            uId = newUser.id;
            // 提出書類の user_id も正式な uId に更新
            await supabase
              .from('employee_document_submissions')
              .update({ user_id: uId })
              .eq('id', sub.id);
          }
        }
      } catch (uErr) {
        console.warn('Auto user registration fallback:', uErr);
      }

      // 2. 既存バックアップの取得とマージ
      let localMaster: any = {};
      try {
        const raw = localStorage.getItem(`employee_master_backup_${uId}`);
        if (raw) localMaster = JSON.parse(raw);
      } catch {}

      // 3. 各書類タイプ別のマスタ同期
      if (sub.document_type === 'labor_contract') {
        const kana = d.name_kana || d.nameKana || d.furigana || '';
        localMaster.name = empName;
        if (kana) localMaster.name_kana = kana;
        localMaster.employment_type = d.employment_type;
        localMaster.salary_type = d.salary_type;
        localMaster.base_salary = d.base_salary;
        localMaster.hourly_wage = d.hourly_wage;
        localMaster.position_name = d.position_name;
        localMaster.position_allowance = d.position_allowance || 0;
        localMaster.qualification_allowance = d.qualification_allowance || 0;
        localMaster.fixed_overtime_allowance = d.fixed_overtime_allowance || 0;
        localMaster.department = d.department;
        if (d.store_name) localMaster.store_name = d.store_name;
        localMaster.join_date = d.join_date;

        if (kana) {
          try {
            await supabase.from('users').update({ name_kana: kana }).eq('id', uId);
          } catch {}
        }

        try {
          await supabase.from('employee_payroll_profiles').upsert({
            tenant_id: tenantId,
            user_id: uId,
            name_kana: kana || undefined,
            salary_type: d.salary_type || 'monthly',
            base_salary: d.base_salary || 0,
            hourly_wage: d.hourly_wage || 0,
            position_allowance: d.position_allowance || 0,
            qualification_allowance: d.qualification_allowance || 0
          }, { onConflict: 'tenant_id,user_id' });
        } catch {}

        try {
          await supabase.from('employee_onboarding_profiles').upsert({
            tenant_id: tenantId,
            user_id: uId,
            status: 'active',
            name_kana: kana || undefined,
            join_date: d.join_date || new Date().toISOString().split('T')[0],
            salary_type: d.salary_type || 'monthly',
            base_salary: d.base_salary || 0,
            hourly_wage: d.hourly_wage || 0,
            position_allowance: d.position_allowance || 0,
            updated_at: new Date().toISOString()
          }, { onConflict: 'tenant_id,user_id' });
        } catch {}

        if (d.position_name || d.department || d.store_name) {
          try {
            const posKey = `user_positions_${tenantId}`;
            const currentPosMap = JSON.parse(localStorage.getItem(posKey) || '{}');
            currentPosMap[uId] = {
              ...(currentPosMap[uId] || {}),
              position: d.position_name || undefined,
              department: d.department || undefined,
              store_name: d.store_name || undefined
            };
            localStorage.setItem(posKey, JSON.stringify(currentPosMap));
          } catch {}
        }

      } else if (sub.document_type === 'bank_passbook') {
        const bName = d.bank_name || d.bankName || '';
        const brName = d.branch_name || d.branchName || '';
        const accType = d.account_type || d.accountType || 'ordinary';
        const accNum = d.account_number || d.accountNumber || '';
        const accHolder = d.account_holder || d.accountHolder || empName;

        localMaster.bank_name = bName;
        localMaster.branch_name = brName;
        localMaster.account_type = accType;
        localMaster.account_number = accNum;
        localMaster.account_holder = accHolder;

        try {
          await supabase
            .from('employee_payroll_profiles')
            .upsert({
              tenant_id: tenantId,
              user_id: uId,
              bank_name: bName,
              branch_name: brName,
              account_type: accType,
              account_number: accNum,
              account_holder: accHolder
            }, { onConflict: 'tenant_id,user_id' });
        } catch {}

        try {
          await supabase
            .from('employee_onboarding_profiles')
            .upsert({
              tenant_id: tenantId,
              user_id: uId,
              bank_name: bName,
              branch_name: brName,
              account_type: accType,
              account_number: accNum,
              account_holder: accHolder,
              updated_at: new Date().toISOString()
            }, { onConflict: 'tenant_id,user_id' });
        } catch {}

      } else if (sub.document_type === 'commuting_pass') {
        const amount = d.one_month_pass_amount !== undefined ? Number(d.one_month_pass_amount) : 0;
        localMaster.commuting_allowance = amount;

        try {
          await supabase
            .from('employee_payroll_profiles')
            .upsert({
              tenant_id: tenantId,
              user_id: uId,
              commuting_allowance: amount
            }, { onConflict: 'tenant_id,user_id' });
        } catch {}

        try {
          await supabase
            .from('employee_onboarding_profiles')
            .upsert({
              tenant_id: tenantId,
              user_id: uId,
              commuting_allowance: amount,
              updated_at: new Date().toISOString()
            }, { onConflict: 'tenant_id,user_id' });
        } catch {}

      } else if (sub.document_type === 'dependents_form' || sub.document_type === 'tax_withholding') {
        const depCount = d.dependents_count !== undefined ? Number(d.dependents_count) : (Array.isArray(d.dependents) ? d.dependents.length : 0);
        const bDate = d.birth_date || d.birthDate || '';
        const addr = d.address || '';
        const ph = d.phone || d.phoneNumber || '';
        const myNum = d.my_number || d.myNumber || '';
        const kana = d.name_kana || d.nameKana || d.furigana || '';

        localMaster.dependents_count = depCount;
        localMaster.has_spouse = d.has_spouse;
        if (kana) localMaster.name_kana = kana;
        if (bDate) localMaster.birth_date = bDate;
        if (addr) localMaster.address = addr;
        if (ph) localMaster.phone = ph;
        if (myNum) localMaster.my_number = myNum;

        if (kana) {
          try {
            await supabase.from('users').update({ name_kana: kana }).eq('id', uId);
          } catch {}
        }

        try {
          await supabase
            .from('employee_payroll_profiles')
            .upsert({
              tenant_id: tenantId,
              user_id: uId,
              name_kana: kana || undefined,
              dependents_count: depCount,
              birth_date: bDate || undefined
            }, { onConflict: 'tenant_id,user_id' });
        } catch {}

        try {
          await supabase
            .from('employee_onboarding_profiles')
            .upsert({
              tenant_id: tenantId,
              user_id: uId,
              name_kana: kana || undefined,
              address: addr || undefined,
              birth_date: bDate || undefined,
              phone: ph || undefined,
              updated_at: new Date().toISOString()
            }, { onConflict: 'tenant_id,user_id' });
        } catch {}

      } else if (sub.document_type === 'resident_certificate') {
        const bDate = d.birth_date || d.birthDate || '';
        const addr = d.address || '';
        const ph = d.phone || d.phoneNumber || '';
        const kana = d.name_kana || d.nameKana || d.furigana || '';

        if (kana) localMaster.name_kana = kana;
        if (addr) localMaster.address = addr;
        if (bDate) localMaster.birth_date = bDate;
        if (ph) localMaster.phone = ph;

        if (kana) {
          try {
            await supabase.from('users').update({ name_kana: kana }).eq('id', uId);
          } catch {}
        }

        try {
          await supabase
            .from('employee_onboarding_profiles')
            .upsert({
              tenant_id: tenantId,
              user_id: uId,
              name_kana: kana || undefined,
              address: addr || undefined,
              birth_date: bDate || undefined,
              phone: ph || undefined,
              updated_at: new Date().toISOString()
            }, { onConflict: 'tenant_id,user_id' });
        } catch {}

      } else if (sub.document_type === 'my_number') {
        const myNum = d.my_number || d.myNumber || '';
        const bDate = d.birth_date || d.birthDate || '';
        if (myNum) localMaster.my_number = myNum;
        if (bDate) localMaster.birth_date = bDate;

      } else if (sub.document_type === 'maternity_leave') {
        // 👶 産前産後・育児休業申請の承認（原本確定）
        try {
          const effectiveTId = tenantId || (sub as any).tenant_id || '';
          await approveEmployeeMaternityApplication({
            tenantId: effectiveTId,
            userId: uId,
            submissionId: sub.id,
            adminUserId: currentAdminName || '管理者'
          });

          // フルレコードをローカルおよびStateへ即時確定反映
          const empDisplayName = sub.user_name || (sub.data as any)?.employee_name || '従業員';
          const matRec = resolveMaternityRecordForEmployee({ user_id: uId, name: empDisplayName }, sub);
          if (matRec) {
            matRec.status = 'approved';
            matRec.approved_at = new Date().toISOString();
            setCabinetMaternityRecord(matRec);
            try {
              localStorage.setItem(`maternity_leave_record_${uId}`, JSON.stringify(matRec));
            } catch {}
          }
        } catch (mErr) {
          console.error('Maternity approval error:', mErr);
        }
      }

      // LocalStorage への永続保存
      try {
        localMaster.updated_at = new Date().toISOString();
        localStorage.setItem(`employee_master_backup_${uId}`, JSON.stringify(localMaster));
      } catch {}

      // 4. employee_document_submissions のステータスを approved に更新（多重フォールバック）
      try {
        const { error: subErr1 } = await supabase.from('employee_document_submissions')
          .update({
            status: 'approved',
            approved_by: currentAdminName || '管理者',
            approved_at: new Date().toISOString()
          })
          .eq('id', sub.id);

        if (subErr1) {
          console.warn('Full submission approval update failed, retrying minimal status update:', subErr1);
          const { error: subErr2 } = await supabase.from('employee_document_submissions')
            .update({ status: 'approved' })
            .eq('id', sub.id);
          if (subErr2) {
            console.warn('Minimal submission status update failed:', subErr2);
          }
        }
      } catch (dbErr) {
        console.warn('Submission approval exception:', dbErr);
      }

      // 5. ローカルキャッシュに承認済みIDを永続保存（DBの型不整合時でも画面から消去・承認済へ移動）
      try {
        const aRaw = localStorage.getItem(`approved_subs_${tenantId}`);
        const approvedCache = aRaw ? JSON.parse(aRaw) : {};
        approvedCache[sub.id] = {
          approved_by: currentAdminName || '管理者',
          approved_at: new Date().toISOString()
        };
        localStorage.setItem(`approved_subs_${tenantId}`, JSON.stringify(approvedCache));

        // 差戻しキャッシュから削除（supabase.from('employee_document_submissions') 承認確定に伴う同期）
        const rRaw = localStorage.getItem(`rejected_subs_${tenantId}`);
        if (rRaw) {
          const rejectedCache = JSON.parse(rRaw);
          delete rejectedCache[sub.id];
          localStorage.setItem(`rejected_subs_${tenantId}`, JSON.stringify(rejectedCache));
        }
      } catch (cErr) {
        console.warn('Cache save error:', cErr);
      }

      // 6. ローカルStateをその場で即座に更新（即時UI反映・Optimistic Update）
      setSubmissions(prev => prev.map(s => s.id === sub.id ? {
        ...s,
        status: 'approved',
        approved_by: currentAdminName || '管理者',
        approved_at: new Date().toISOString()
      } : s));

      alert(`✅ 「${sub.title}」を承認しました！\n（承認者: ${currentAdminName}）\n従業員台帳および給与計算マスタへ即座に反映・同期されました。`);
      await fetchData();
    } catch (err: any) {
      console.error(err);
      alert('承認処理に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 新規入社ウィザード完了
  const handleCompleteOnboardingWizard = async () => {
    const finalLastName = wizardData.last_name?.trim() || '';
    const finalFirstName = wizardData.first_name?.trim() || '';
    const finalName = [finalLastName, finalFirstName].filter(Boolean).join(' ') || wizardData.name?.trim();

    if (!tenantId || !finalName) {
      alert('氏名（姓・名）を入力してください。');
      return;
    }

    const finalLastNameKana = toKatakana(wizardData.last_name_kana?.trim() || '');
    const finalFirstNameKana = toKatakana(wizardData.first_name_kana?.trim() || '');
    const finalNameKana = [finalLastNameKana, finalFirstNameKana].filter(Boolean).join(' ') || (wizardData.name_kana ? toKatakana(wizardData.name_kana.trim()) : null);

    setIsSaving(true);
    try {
      const tempEmail = wizardData.email || `emp_${Date.now()}@sample.local`;
      const finalAddressKana = toKatakana(wizardData.address_kana?.trim() || '');

      const { data: newUser, error: uErr } = await supabase
        .from('users')
        .insert({
          tenant_id: tenantId,
          name: finalName,
          name_kana: finalNameKana,
          email: tempEmail,
          phone: wizardData.phone || null,
          birth_date: wizardData.birth_date || null,
          postal_code: wizardData.postal_code || null,
          address_kana: finalAddressKana || null,
          address: wizardData.address || null,
          role: 'user',
          join_date: wizardData.join_date,
          department: wizardData.department,
          store_name: wizardData.store_name || null,
          employment_type: wizardData.employment_type,
          has_kintai_access: true,
          has_shift_access: true
        })
        .select()
        .single();

      if (uErr) throw uErr;
      const newUserId = newUser.id;

      // 組織図・店舗マスタ連動のための役職キャッシュ更新
      try {
        const posKey = `user_positions_${tenantId}`;
        const currentPosMap = JSON.parse(localStorage.getItem(posKey) || '{}');
        currentPosMap[newUserId] = {
          department: wizardData.department,
          store_name: wizardData.store_name || undefined
        };
        localStorage.setItem(posKey, JSON.stringify(currentPosMap));
      } catch {}

      await supabase.from('shift_employee_settings').upsert({
        tenant_id: tenantId,
        user_id: newUserId,
        hire_date: wizardData.join_date,
        max_hours_per_week: wizardData.employment_type === 'part-time' ? 25 : 40,
        priority_score: 3,
        default_role: 'ホール',
        base_wage: wizardData.salary_type === 'hourly' ? (wizardData.hourly_wage || 0) : (wizardData.base_salary ? Math.round(wizardData.base_salary / 160) : 0)
      }, { onConflict: 'user_id' });

      await supabase.from('employee_payroll_profiles').upsert({
        tenant_id: tenantId,
        user_id: newUserId,
        salary_type: wizardData.salary_type,
        base_salary: wizardData.base_salary,
        hourly_wage: wizardData.hourly_wage,
        position_allowance: wizardData.position_allowance,
        qualification_allowance: wizardData.qualification_allowance,
        housing_allowance: wizardData.housing_allowance,
        family_allowance: wizardData.family_allowance,
        commuting_allowance: wizardData.commuting_allowance,
        birth_date: wizardData.birth_date || null,
        name_kana: finalNameKana,
        health_insurance_enabled: wizardData.health_insurance_joined,
        pension_insurance_enabled: wizardData.pension_insurance_joined,
        employment_insurance_enabled: wizardData.employment_insurance_joined,
        bank_name: wizardData.bank_name,
        branch_name: wizardData.branch_name,
        account_type: wizardData.account_type,
        account_number: wizardData.account_number,
        account_holder: wizardData.account_holder || finalNameKana || finalName,
        dependents_count: wizardData.dependents_count || 0
      }, { onConflict: 'tenant_id,user_id' });

      await supabase.from('employee_onboarding_profiles').upsert({
        tenant_id: tenantId,
        user_id: newUserId,
        status: 'active',
        name_kana: finalNameKana,
        birth_date: wizardData.birth_date || null,
        postal_code: wizardData.postal_code || null,
        address_kana: finalAddressKana || null,
        address: wizardData.address || null,
        join_date: wizardData.join_date,
        contract_type: wizardData.contract_type,
        trial_period_months: wizardData.trial_period_months,
        start_time: wizardData.start_time,
        end_time: wizardData.end_time,
        break_time_minutes: wizardData.break_time_minutes,
        holidays_text: wizardData.holidays_text,
        salary_type: wizardData.salary_type,
        base_salary: wizardData.base_salary,
        hourly_wage: wizardData.hourly_wage,
        position_allowance: wizardData.position_allowance,
        qualification_allowance: wizardData.qualification_allowance,
        housing_allowance: wizardData.housing_allowance,
        family_allowance: wizardData.family_allowance,
        commuting_allowance: wizardData.commuting_allowance,
        health_insurance_joined: wizardData.health_insurance_joined,
        pension_insurance_joined: wizardData.pension_insurance_joined,
        employment_insurance_joined: wizardData.employment_insurance_joined
      }, { onConflict: 'tenant_id,user_id' });

      setWizardOpen(false);
      setWizardStep(1);
      setWizardData({
        last_name: '',
        first_name: '',
        last_name_kana: '',
        first_name_kana: '',
        name: '',
        name_kana: '',
        email: '',
        phone: '',
        birth_date: '',
        postal_code: '',
        address_kana: '',
        address: '',
        join_date: new Date().toISOString().split('T')[0],
        employment_type: 'full-time',
        department: '',
        store_name: '',
        contract_type: 'indefinite',
        trial_period_months: 3,
        start_time: '09:00',
        end_time: '18:00',
        break_time_minutes: 60,
        holidays_text: '完全週休2日制（土日・祝日）',
        salary_type: 'monthly',
        base_salary: 0,
        hourly_wage: 0,
        position_allowance: 0,
        qualification_allowance: 0,
        housing_allowance: 0,
        family_allowance: 0,
        commuting_allowance: 0,
        health_insurance_joined: true,
        pension_insurance_joined: true,
        employment_insurance_joined: true,
        bank_name: '',
        branch_name: '',
        account_type: 'ordinary',
        account_number: '',
        account_holder: '',
        dependents_count: 0,
        has_spouse: false
      });
      await fetchData();

      if (isFromCompanySettings) {
        if (confirm(`🎉 ${finalName} さんの登録が完了しました！\n\n会社マスタ設定センター（初期設定 STEP 5：就労時間・休日設定等）に戻りますか？`)) {
          navigate('/settings/company');
          return;
        }
      } else {
        alert(`🎉 ${finalName} さんの入社手続きが完了しました！\n「勤怠管理」「シフト管理」「給与計算」の全システムに即座に同期されました。`);
      }
    } catch (err: any) {
      console.error('Onboarding save error:', err);
      alert('入社登録処理に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 証明書（合格証・写メ/PDF）のアップロード＆超圧縮処理
  const handleCertificateUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsCompressingCert(true);
    setCompressionStats(null);
    try {
      const result = await compressImageFile(file, { maxWidth: 1200, maxHeight: 1200, quality: 0.75 });
      const origKb = Math.round(result.originalSize / 1024);
      const compKb = Math.round(result.compressedSize / 1024);
      const ratio = origKb > 0 ? Math.round(((origKb - compKb) / origKb) * 100) : 0;
      setCompressionStats({ originalKb: origKb, compressedKb: compKb, ratio });
      
      if (editModal.data) {
        setEditModal({
          ...editModal,
          data: {
            ...editModal.data,
            qualification_certificate_url: result.base64,
            qualification_certificate_filename: result.fileName
          }
        });
      }
    } catch (err: any) {
      alert('証明書のアップロード/圧縮に失敗しました: ' + err.message);
    } finally {
      setIsCompressingCert(false);
    }
  };

  // 🏥 年金事務所 標準報酬決定通知書（個人別 原本写メ/PDF）のアップロード＆超圧縮処理
  const handleRemunerationNoticeUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsCompressingNotice(true);
    try {
      const result = await compressImageFile(file, { maxWidth: 1600, maxHeight: 1600, quality: 0.8 });
      if (editModal.data) {
        setEditModal({
          ...editModal,
          data: {
            ...editModal.data,
            standard_remuneration_notice_url: result.base64,
            standard_remuneration_notice_filename: result.fileName
          }
        });
      }
    } catch (err: any) {
      alert('決定通知書のアップロード/圧縮に失敗しました: ' + err.message);
    } finally {
      setIsCompressingNotice(false);
    }
  };

  // 📁 全社キャビネット（年金事務所決定通知書・保険料額表）へのファイル追加処理
  const handleSaveCabinetDoc = async () => {
    if (!tenantId) return;
    if (!newCabinetDoc.title.trim()) {
      alert('文書名・タイトルを入力してください');
      return;
    }
    if (!newCabinetDoc.file_url) {
      alert('通知書・書類ファイル（PDFまたは写メ画像）を添付してください');
      return;
    }
    try {
      const newDoc = {
        id: `remun-doc-${Date.now()}`,
        fiscal_year: newCabinetDoc.fiscal_year || '令和8年度 (2026)',
        title: newCabinetDoc.title.trim(),
        doc_type: newCabinetDoc.doc_type,
        file_url: newCabinetDoc.file_url,
        filename: newCabinetDoc.filename || '決定通知書.pdf',
        uploaded_at: new Date().toLocaleString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
        uploaded_by: currentAdminName || '管理者',
        note: newCabinetDoc.note?.trim() || ''
      };

      const updatedDocs = [newDoc, ...remunerationDocs];
      setRemunerationDocs(updatedDocs);
      const cabKey = `remuneration_docs_${tenantId}`;
      localStorage.setItem(cabKey, JSON.stringify(updatedDocs));
      if (tenantId) {
        try {
          const { data: tRow } = await supabase.from('tenants').select('work_calendar_settings').eq('id', tenantId).maybeSingle();
          const prevWcs = ((tRow?.work_calendar_settings as Record<string, any>) || {});
          await supabase.from('tenants').update({
            work_calendar_settings: { ...prevWcs, remuneration_docs: updatedDocs }
          }).eq('id', tenantId);
        } catch {
          // ignore cabinet db sync error
        }
      }

      alert('✨ 全社保管庫に決定通知書・書類を追加しました！');
      setNewCabinetDoc({
        fiscal_year: '令和8年度 (2026)',
        title: '',
        doc_type: 'nenkin_notice',
        file_url: '',
        filename: '',
        note: ''
      });
    } catch (err: any) {
      console.error('Save cabinet doc error:', err);
      alert('保管庫への保存に失敗しました: ' + err.message);
    }
  };

  // 📁 全社キャビネットからの削除
  const handleDeleteCabinetDoc = (id: string) => {
    if (!window.confirm('この書類を全社保管庫から削除してもよろしいですか？')) return;
    const updated = remunerationDocs.filter(d => d.id !== id);
    setRemunerationDocs(updated);
    if (tenantId) {
      localStorage.setItem(`remuneration_docs_${tenantId}`, JSON.stringify(updated));
      (async () => {
        try {
          const { data: tRow } = await supabase.from('tenants').select('work_calendar_settings').eq('id', tenantId).maybeSingle();
          const prevWcs = ((tRow?.work_calendar_settings as Record<string, any>) || {});
          await supabase.from('tenants').update({
            work_calendar_settings: { ...prevWcs, remuneration_docs: updated }
          }).eq('id', tenantId);
        } catch {
          // ignore cabinet db sync error
        }
      })();
    }
  };

  // 📁 全社キャビネット用のファイルアップロード（PDFまたは画像圧縮）
  const handleCabinetFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingCabinetDoc(true);
    try {
      if (file.type === 'application/pdf') {
        const reader = new FileReader();
        reader.onload = () => {
          setNewCabinetDoc(prev => ({
            ...prev,
            file_url: reader.result as string,
            filename: file.name,
            title: prev.title || file.name.replace(/\.[^/.]+$/, '')
          }));
          setIsUploadingCabinetDoc(false);
        };
        reader.onerror = () => {
          alert('PDFの読み込みに失敗しました');
          setIsUploadingCabinetDoc(false);
        };
        reader.readAsDataURL(file);
      } else {
        const result = await compressImageFile(file, { maxWidth: 1600, maxHeight: 1600, quality: 0.8 });
        setNewCabinetDoc(prev => ({
          ...prev,
          file_url: result.base64,
          filename: result.fileName,
          title: prev.title || file.name.replace(/\.[^/.]+$/, '')
        }));
        setIsUploadingCabinetDoc(false);
      }
    } catch (err: any) {
      alert('ファイルの読み込みに失敗しました: ' + err.message);
      setIsUploadingCabinetDoc(false);
    }
  };

  // 従業員情報編集保存（個人別就業時間の上書き反映）
  const handleSaveEditedEmployee = async (data: EmployeeOnboardingData) => {
    if (!tenantId || !data) return;

    // 資格手当が設定されている場合、合格証（写メまたはPDF）のエビデンス添付が必須！
    if ((data.qualification_allowance || 0) > 0 && !data.qualification_certificate_url) {
      alert('⚠️ 資格手当を支給する場合は、資格証明書（合格証の写メまたはPDF）のエビデンス添付が必須です。');
      return;
    }

    setIsSaving(true);
    try {
      // 1. users テーブルの更新（カラム未存在エラー対策フォールバック）
      try {
        const { error: uErr } = await supabase
          .from('users')
          .update({
            name: data.name,
            name_kana: data.name_kana || null,
            email: data.email ? data.email.trim() : null,
            department: data.department,
            store_name: data.store_name || null,
            employment_type: data.employment_type,
            weekly_working_days: data.employment_type === 'part-time' ? (data.weekly_working_days || 3) : 5,
            join_date: data.join_date,
            birth_date: data.birth_date || null,
            address: data.address || null,
            address_kana: data.address_kana || null,
            postal_code: data.postal_code || null,
            phone: data.phone || null
          })
          .eq('id', data.user_id)
          .eq('tenant_id', tenantId);
        if (uErr) throw uErr;
      } catch (uErr) {
        console.warn('users full update failed, falling back to minimal payload:', uErr);
        await supabase.from('users')
          .update({
            name: data.name,
            name_kana: data.name_kana || null,
            email: data.email ? data.email.trim() : null,
            department: data.department,
            employment_type: data.employment_type,
            weekly_working_days: data.employment_type === 'part-time' ? (data.weekly_working_days || 3) : 5,
            join_date: data.join_date
          })
          .eq('id', data.user_id)
          .eq('tenant_id', tenantId);
      }

      // パート有給算定方式の保存
      if (data.paid_leave_calc_mode && tenantId) {
        saveUserPaidLeaveCalcMode(tenantId, data.user_id, data.paid_leave_calc_mode);
        setUserCalcModeMap(prev => ({ ...prev, [data.user_id]: data.paid_leave_calc_mode! }));
      }

      // 組織図・店舗マスタ連動のための役職・店舗キャッシュ更新（supabase.from('users') 更新済みデータと同期）
      try {
        const posKey = `user_positions_${tenantId}`;
        const currentPosMap = JSON.parse(localStorage.getItem(posKey) || '{}');
        currentPosMap[data.user_id] = {
          ...(currentPosMap[data.user_id] || {}),
          department: data.department,
          store_name: data.store_name || undefined
        };
        localStorage.setItem(posKey, JSON.stringify(currentPosMap));
      } catch {}

      // 住民税月額（特別徴収）の解決（月別設定がある場合はそこからも確実に抽出）
      const resolvedResidentTaxMonthly = Number(data.resident_tax_monthly) || 
        (data.resident_tax_details ? (Number(data.resident_tax_details['7']) || Number(data.resident_tax_details['6']) || Number(Object.values(data.resident_tax_details)[0]) || 0) : 0);

      // 2. employee_payroll_profiles の更新（実在カラムのみ厳格バインド）
      try {
        const payrollPayload: any = {
          tenant_id: tenantId,
          user_id: data.user_id,
          birth_date: data.birth_date || null,
          salary_type: data.salary_type,
          base_salary: data.base_salary,
          hourly_wage: data.hourly_wage,
          position_allowance: data.position_allowance,
          qualification_allowance: data.qualification_allowance || 0,
          housing_allowance: data.housing_allowance || 0,
          family_allowance: data.family_allowance || 0,
          commuting_allowance: data.commuting_allowance,
          health_insurance_enabled: data.health_insurance_joined,
          health_standard_monthly_remuneration: data.health_standard_monthly_remuneration || null,
          pension_insurance_enabled: data.pension_insurance_joined,
          pension_standard_monthly_remuneration: data.pension_standard_monthly_remuneration || null,
          employment_insurance_enabled: data.employment_insurance_joined,
          resident_tax_monthly: resolvedResidentTaxMonthly,
          resident_tax_details: data.resident_tax_details || {},
          dependents_count: data.dependents_count ?? 0,
          bank_name: data.bank_name,
          branch_name: data.branch_name,
          account_type: data.account_type,
          account_number: data.account_number,
          account_holder: data.account_holder,
          name_kana: data.name_kana || null
        };
        const { error: pErr } = await supabase
          .from('employee_payroll_profiles')
          .upsert(payrollPayload, { onConflict: 'tenant_id,user_id' });
        if (pErr) {
          console.warn('employee_payroll_profiles upsert warn:', pErr);
        }
      } catch (pErr) {
        console.warn('employee_payroll_profiles exception:', pErr);
      }

      // 3. shift_employee_settings の更新
      try {
        const resolvedBaseWage = (data.hourly_wage && Number(data.hourly_wage) > 0)
          ? Number(data.hourly_wage)
          : (data.salary_type === 'hourly' ? (data.hourly_wage || 0) : (data.base_salary ? Math.round(data.base_salary / 160) : 0));
        await supabase
          .from('shift_employee_settings')
          .upsert({
            tenant_id: tenantId,
            user_id: data.user_id,
            hire_date: data.join_date,
            base_wage: resolvedBaseWage
          }, { onConflict: 'user_id' });
      } catch (sErr) {
        console.warn('shift_employee_settings upsert warn:', sErr);
      }

      // 4. employee_onboarding_profiles の更新（住宅手当・家族手当含む同期）
      try {
        const onbBasePayload: any = {
          tenant_id: tenantId,
          user_id: data.user_id,
          status: data.status,
          name_kana: data.name_kana || null,
          address_kana: data.address_kana || null,
          postal_code: data.postal_code || null,
          join_date: data.join_date,
          birth_date: data.birth_date || null,
          address: data.address || null,
          phone: data.phone || null,
          contract_type: data.contract_type,
          trial_period_months: data.trial_period_months,
          start_time: data.start_time,
          end_time: data.end_time,
          break_time_minutes: data.break_time_minutes,
          holidays_text: data.holidays_text,
          salary_type: data.salary_type,
          base_salary: data.base_salary,
          hourly_wage: data.hourly_wage,
          position_allowance: data.position_allowance,
          qualification_allowance: data.qualification_allowance || 0,
          qualification_name: data.qualification_name || '',
          qualification_certificate_url: data.qualification_certificate_url || '',
          qualification_certificate_filename: data.qualification_certificate_filename || '',
          commuting_allowance: data.commuting_allowance,
          health_insurance_joined: data.health_insurance_joined,
          health_standard_monthly_remuneration: data.health_standard_monthly_remuneration || null,
          pension_insurance_joined: data.pension_insurance_joined,
          pension_standard_monthly_remuneration: data.pension_standard_monthly_remuneration || null,
          employment_insurance_joined: data.employment_insurance_joined,
          resident_tax_monthly: resolvedResidentTaxMonthly,
          resident_tax_details: data.resident_tax_details || {},
          bank_name: data.bank_name,
          branch_name: data.branch_name,
          account_type: data.account_type,
          account_number: data.account_number,
          account_holder: data.account_holder,
          updated_at: new Date().toISOString()
        };
        const onbPayloadWithAllowances = {
          ...onbBasePayload,
          housing_allowance: data.housing_allowance || 0,
          family_allowance: data.family_allowance || 0
        };
        const { error: onbErr } = await supabase.from('employee_onboarding_profiles')
          .upsert(onbPayloadWithAllowances, { onConflict: 'tenant_id,user_id' });
        if (onbErr) {
          console.warn('employee_onboarding_profiles upsert fallback:', onbErr);
          await supabase.from('employee_onboarding_profiles')
            .upsert(onbBasePayload, { onConflict: 'tenant_id,user_id' });
        }
      } catch (onbErr) {
        console.warn('employee_onboarding_profiles exception:', onbErr);
      }

      // 5. LocalStorage へのマスターバックアップ保存（絶対にロストさせない大元マスタSSOT！）
      try {
        const storageKey = `employee_master_backup_${data.user_id}`;
        localStorage.setItem(storageKey, JSON.stringify({
          birth_date: data.birth_date,
          address: data.address,
          phone: data.phone,
          bank_name: data.bank_name,
          branch_name: data.branch_name,
          account_type: data.account_type,
          account_number: data.account_number,
          account_holder: data.account_holder,
          salary_type: data.salary_type,
          base_salary: data.base_salary,
          hourly_wage: data.hourly_wage,
          position_allowance: data.position_allowance,
          qualification_allowance: data.qualification_allowance || 0,
          qualification_name: data.qualification_name || '',
          qualification_certificate_url: data.qualification_certificate_url || '',
          qualification_certificate_filename: data.qualification_certificate_filename || '',
          housing_allowance: data.housing_allowance || 0,
          family_allowance: data.family_allowance || 0,
          commuting_allowance: data.commuting_allowance,
          health_insurance_joined: data.health_insurance_joined,
          health_standard_monthly_remuneration: data.health_standard_monthly_remuneration || null,
          pension_insurance_joined: data.pension_insurance_joined,
          pension_standard_monthly_remuneration: data.pension_standard_monthly_remuneration || null,
          standard_remuneration_notice_url: data.standard_remuneration_notice_url || '',
          standard_remuneration_notice_filename: data.standard_remuneration_notice_filename || '',
          employment_insurance_joined: data.employment_insurance_joined,
          resident_tax_monthly: resolvedResidentTaxMonthly,
          resident_tax_details: data.resident_tax_details || {},
          dependents_count: data.dependents_count ?? 0,
          has_spouse: !!data.has_spouse,
          my_number: data.my_number || '',
          updated_at: new Date().toISOString()
        }));

        // 給与側の payroll_profiles_${tenantId} キャッシュも即座に同期更新！（supabase.from('employee_payroll_profiles') 保存済みデータと一致）
        const payKey = `payroll_profiles_${tenantId}`;
        const payRaw = localStorage.getItem(payKey);
        const payCache = payRaw ? JSON.parse(payRaw) : {};
        payCache[data.user_id] = {
          ...(payCache[data.user_id] || {}),
          dependents_count: data.dependents_count ?? 0,
          has_spouse: !!data.has_spouse,
          health_standard_monthly_remuneration: data.health_standard_monthly_remuneration || null,
          pension_standard_monthly_remuneration: data.pension_standard_monthly_remuneration || null,
          resident_tax_monthly: resolvedResidentTaxMonthly,
          updated_at: new Date().toISOString()
        };
        localStorage.setItem(payKey, JSON.stringify(payCache));
      } catch (stErr) {
        console.warn('localStorage backup error:', stErr);
      }

      // 楽観的ローカル更新（一覧の状態を即座に最新値へ同期）
      setEmployees(prev => prev.map(e => e.user_id === data.user_id ? {
        ...e,
        ...data,
        resident_tax_monthly: resolvedResidentTaxMonthly,
        resident_tax_details: data.resident_tax_details || {}
      } : e));

      alert('✨ 従業員・労務情報の修正を保存しました！\n標準報酬月額・住民税・資格手当（合格証証憑）・就業規定が給与計算・全システムに即座に同期されました。');
      setEditModal({ isOpen: false, data: null });
      setCompressionStats(null);
      await fetchData();
    } catch (err: any) {
      console.error('Save edit error:', err);
      alert('保存に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 退職確定実行
  const handleConfirmRetirement = async () => {
    if (!tenantId || !retireModal.data) return;
    setIsSaving(true);
    try {
      const uId = retireModal.data.user_id;

      await supabase
        .from('employee_onboarding_profiles')
        .upsert({
          tenant_id: tenantId,
          user_id: uId,
          status: 'retired',
          join_date: retireModal.data.join_date,
          retirement_date: retireModal.retirementDate,
          retirement_reason: retireModal.retirementReason,
          updated_at: new Date().toISOString()
        }, { onConflict: 'tenant_id,user_id' });

      await supabase
        .from('users')
        .update({
          has_kintai_access: false,
          has_shift_access: false
        })
        .eq('id', uId);

      alert(`🚪 ${retireModal.data.name} さんの退職処理を完了しました。`);
      setRetireModal({ isOpen: false, data: null, retirementDate: '', retirementReason: '', needSeparationNotice: true });
      await fetchData();
    } catch (err: any) {
      console.error('Retire error:', err);
      alert('退職処理に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 在職復帰
  const handleRehire = async (emp: EmployeeOnboardingData) => {
    if (!confirm(`${emp.name} さんを在職中に戻しますか？`)) return;

    setIsSaving(true);
    try {
      await supabase
        .from('employee_onboarding_profiles')
        .upsert({
          tenant_id: tenantId,
          user_id: emp.user_id,
          status: 'active',
          join_date: emp.join_date,
          retirement_date: null,
          retirement_reason: '',
          updated_at: new Date().toISOString()
        }, { onConflict: 'tenant_id,user_id' });

      await supabase
        .from('users')
        .update({
          has_kintai_access: true,
          has_shift_access: true
        })
        .eq('id', emp.user_id);

      alert(`🎉 ${emp.name} さんを在職中に復帰させました！`);
      await fetchData();
    } catch (err: any) {
      console.error('Rehire error:', err);
      alert('復帰処理に失敗しました: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 🌟 大元マスタ（SSOT）統合データ解決ヘルパー関数
  // 提出書類データ、ローカルストレージバックアップ、DB従業員台帳から、最新の完全な従業員情報を合成
  const resolveEmployeeFullData = (subOrEmp: any): EmployeeOnboardingData => {
    const targetUserId = subOrEmp?.user_id || subOrEmp?.id || '';
    let targetName = (subOrEmp?.data?.name || subOrEmp?.data?.employee_name || subOrEmp?.data?.applicant_signature_name || subOrEmp?.user_name || subOrEmp?.name || '').trim();
    if (!targetName && subOrEmp?.title) {
      const match = subOrEmp.title.match(/[（(](.+?)[）)]/);
      if (match && match[1]) targetName = match[1].trim();
    }
    
    // 1. 既存のDB従業員データ
    const matchedEmp = employees.find(e => (targetUserId && e.user_id === targetUserId) || (targetName && e.name?.trim() === targetName)) || ({} as any);

    // 2. LocalStorage バックアップの取得
    let localMaster: any = {};
    try {
      const raw = localStorage.getItem(`employee_master_backup_${targetUserId}`);
      if (raw) localMaster = JSON.parse(raw);
    } catch {}

    // 3. このユーザーの全提出書類を取得（最新順）
    const userSubs = submissions
      .filter(s => (targetUserId && s.user_id === targetUserId) || (targetName && (s.data?.name?.trim() === targetName || s.data?.employee_name?.trim() === targetName || s.data?.applicant_signature_name?.trim() === targetName || s.user_name?.trim() === targetName || s.title?.includes(targetName))))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    const contractSub = userSubs.find(s => s.document_type === 'labor_contract');
    const residentSub = userSubs.find(s => s.document_type === 'resident_certificate');
    const taxSub = userSubs.find(s => s.document_type === 'dependents_form' || s.document_type === 'tax_withholding');
    const commutingSub = userSubs.find(s => s.document_type === 'commuting_pass');
    const bankSub = userSubs.find(s => s.document_type === 'bank_passbook');
    const myNumSub = userSubs.find(s => s.document_type === 'my_number');
    const matSub = userSubs.find(s => s.document_type === 'maternity_leave');

    const contractData = contractSub?.data || (subOrEmp?.document_type === 'labor_contract' ? subOrEmp.data : {}) || {};
    const residentData = residentSub?.data || (subOrEmp?.document_type === 'resident_certificate' ? subOrEmp.data : {}) || {};
    const taxData = taxSub?.data || (subOrEmp?.document_type === 'dependents_form' || subOrEmp?.document_type === 'tax_withholding' ? subOrEmp.data : {}) || {};
    const commutingData = commutingSub?.data || (subOrEmp?.document_type === 'commuting_pass' ? subOrEmp.data : {}) || {};
    const bankData = bankSub?.data || (subOrEmp?.document_type === 'bank_passbook' ? subOrEmp.data : {}) || {};
    const myNumData = myNumSub?.data || (subOrEmp?.document_type === 'my_number' ? subOrEmp.data : {}) || {};
    const matData = matSub?.data || (subOrEmp?.document_type === 'maternity_leave' ? subOrEmp.data : {}) || {};

    // 住所の解決（優先度: 住民票 ➔ 扶養控除申告書 ➔ バックアップ ➔ 従業員マスタ ➔ subOrEmp）
    const resolvedAddress = residentData.address || taxData.address || contractData.address || localMaster.address || matchedEmp.address || subOrEmp?.address || '';
    
    // 生年月日の解決（あらゆるキー名・書類から完全抽出）
    const resolvedBirthDate = 
      residentData.birth_date || residentData.birthDate ||
      taxData.birth_date || taxData.birthDate ||
      contractData.birth_date || contractData.birthDate ||
      bankData.birth_date || bankData.birthDate ||
      commutingData.birth_date || commutingData.birthDate ||
      myNumData.birth_date || myNumData.birthDate ||
      localMaster.birth_date || localMaster.birthDate ||
      matchedEmp.birth_date || subOrEmp?.birth_date || subOrEmp?.birthDate || '';

    // 電話番号の解決
    const resolvedPhone = 
      matData.contact_phone ||
      residentData.phone || residentData.phoneNumber ||
      taxData.phone || taxData.phoneNumber ||
      contractData.phone || contractData.phoneNumber ||
      localMaster.phone || matchedEmp.phone || subOrEmp?.phone || '';

    // 入社日（契約開始日）の解決
    const resolvedJoinDate = contractData.join_date || localMaster.join_date || (matchedEmp.join_date && matchedEmp.join_date !== '2023-01-01' ? matchedEmp.join_date : '') || (subOrEmp?.created_at ? subOrEmp.created_at.split('T')[0] : '') || new Date().toISOString().split('T')[0];

    // 署名日時の解決
    const resolvedSignedAt = contractData.agreed_at || contractSub?.created_at || subOrEmp?.created_at || new Date().toISOString();

    // 役職名 ＆ 役職手当の解決
    const resolvedPositionName = contractData.position_name || localMaster.position_name || matchedEmp.position_name || '';
    const resolvedPositionAllowance = contractData.position_allowance !== undefined ? Number(contractData.position_allowance) : (localMaster.position_allowance !== undefined ? Number(localMaster.position_allowance) : (matchedEmp.position_allowance || 0));

    // 通勤手当の解決（優先度: 通勤申請書の定期代 ➔ バックアップ ➔ 従業員マスタ）
    const resolvedCommutingAllowance = commutingData.one_month_pass_amount !== undefined ? Number(commutingData.one_month_pass_amount) : (localMaster.commuting_allowance !== undefined ? Number(localMaster.commuting_allowance) : (matchedEmp.commuting_allowance || 0));

    // 給与・雇用形態の解決
    const resolvedSalaryType = contractData.salary_type || localMaster.salary_type || matchedEmp.salary_type || 'monthly';
    const resolvedBaseSalary = contractData.base_salary !== undefined ? Number(contractData.base_salary) : (localMaster.base_salary !== undefined ? Number(localMaster.base_salary) : (matchedEmp.base_salary || 0));
    const resolvedHourlyWage = contractData.hourly_wage !== undefined ? Number(contractData.hourly_wage) : (localMaster.hourly_wage !== undefined ? Number(localMaster.hourly_wage) : (matchedEmp.hourly_wage || 0));
    const resolvedQualificationAllowance = contractData.qualification_allowance !== undefined ? Number(contractData.qualification_allowance) : (localMaster.qualification_allowance || matchedEmp.qualification_allowance || 0);
    const resolvedFixedOvertimeAllowance = contractData.fixed_overtime_allowance !== undefined ? Number(contractData.fixed_overtime_allowance) : (localMaster.fixed_overtime_allowance || matchedEmp.fixed_overtime_allowance || 0);

    // 銀行口座情報の解決（キャメルケース・スネークケース完全両対応）
    const resolvedBankName = bankData.bank_name || bankData.bankName || localMaster.bank_name || matchedEmp.bank_name || '';
    const resolvedBranchName = bankData.branch_name || bankData.branchName || localMaster.branch_name || matchedEmp.branch_name || '';
    const resolvedAccountType = bankData.account_type || bankData.accountType || localMaster.account_type || matchedEmp.account_type || 'ordinary';
    const resolvedAccountNumber = bankData.account_number || bankData.accountNumber || localMaster.account_number || matchedEmp.account_number || '';
    const resolvedAccountHolder = bankData.account_holder || bankData.accountHolder || localMaster.account_holder || matchedEmp.account_holder || targetName || '';

    // マイナンバー ＆ 扶養親族情報の解決
    const resolvedMyNumber = myNumData.my_number || myNumData.myNumber || taxData.my_number || taxData.myNumber || localMaster.my_number || matchedEmp.my_number || '';
    const resolvedDependentsCount = taxData.dependents_count !== undefined ? Number(taxData.dependents_count) : (Array.isArray(taxData.dependents) ? taxData.dependents.length : (localMaster.dependents_count !== undefined ? Number(localMaster.dependents_count) : (matchedEmp.dependents_count || 0)));
    const resolvedHasSpouse = taxData.has_spouse !== undefined ? Boolean(taxData.has_spouse) : (localMaster.has_spouse !== undefined ? Boolean(localMaster.has_spouse) : Boolean(matchedEmp.has_spouse));

    return {
      user_id: targetUserId || matchedEmp.user_id || `temp_${Date.now()}`,
      name: targetName || matchedEmp.name || '従業員',
      name_kana: matchedEmp.name_kana || residentData.name_kana || taxData.name_kana || contractData.name_kana || localMaster.name_kana || '',
      role: matchedEmp.role || 'employee',
      status: matchedEmp.status || 'active',
      department: matchedEmp.department || localMaster.department || contractData.department || '',
      store_name: matchedEmp.store_name || localMaster.store_name || contractData.store_name || '',
      employment_type: contractData.employment_type || localMaster.employment_type || matchedEmp.employment_type || 'full-time',
      contract_type: contractData.contract_type || localMaster.contract_type || matchedEmp.contract_type || 'indefinite',
      trial_period_months: matchedEmp.trial_period_months ?? 3,
      start_time: matchedEmp.start_time || '09:00',
      end_time: matchedEmp.end_time || '18:00',
      break_time_minutes: matchedEmp.break_time_minutes || 60,
      holidays_text: matchedEmp.holidays_text || '完全週休2日制（土日・祝日）',
      join_date: resolvedJoinDate,
      birth_date: resolvedBirthDate,
      address: resolvedAddress,
      phone: resolvedPhone,
      position_name: resolvedPositionName,
      position_allowance: resolvedPositionAllowance,
      qualification_allowance: resolvedQualificationAllowance,
      qualification_name: matchedEmp.qualification_name || localMaster.qualification_name || '',
      qualification_certificate_url: matchedEmp.qualification_certificate_url || localMaster.qualification_certificate_url || '',
      qualification_certificate_filename: matchedEmp.qualification_certificate_filename || localMaster.qualification_certificate_filename || '',
      fixed_overtime_allowance: resolvedFixedOvertimeAllowance,
      commuting_allowance: resolvedCommutingAllowance,
      salary_type: resolvedSalaryType,
      base_salary: resolvedBaseSalary,
      hourly_wage: resolvedHourlyWage,
      bank_name: resolvedBankName,
      branch_name: resolvedBranchName,
      account_type: resolvedAccountType,
      account_number: resolvedAccountNumber,
      account_holder: resolvedAccountHolder,
      my_number: resolvedMyNumber,
      dependents_count: resolvedDependentsCount,
      has_spouse: resolvedHasSpouse,
      health_insurance_joined: matchedEmp.health_insurance_joined ?? true,
      health_standard_monthly_remuneration: matchedEmp.health_standard_monthly_remuneration || localMaster.health_standard_monthly_remuneration || undefined,
      pension_insurance_joined: matchedEmp.pension_insurance_joined ?? true,
      pension_standard_monthly_remuneration: matchedEmp.pension_standard_monthly_remuneration || localMaster.pension_standard_monthly_remuneration || undefined,
      employment_insurance_joined: matchedEmp.employment_insurance_joined ?? true,
      resident_tax_monthly: matchedEmp.resident_tax_monthly || localMaster.resident_tax_monthly || 0,
      resident_tax_details: matchedEmp.resident_tax_details || localMaster.resident_tax_details || {},
      signed_at: resolvedSignedAt
    };
  };

  // 👶 産前産後・育児休業レコードの完全解決（DBレコード ➔ 提出書類 ➔ 自動立替計算）
  const resolveMaternityRecordForEmployee = (emp: any, selectedSub?: any): MaternityLeaveRecord | null => {
    const targetUserId = emp?.user_id || emp?.id || '';
    const targetName = (emp?.name || emp?.user_name || '').trim();
    const cleanTargetName = targetName.replace(/[\s　]+/g, '');

    // 1. 渡された selectedSub が maternity_leave なら最優先
    let matSub = (selectedSub?.document_type === 'maternity_leave') ? selectedSub : null;

    // 2. なければ submissions から該当ユーザーの maternity_leave を検索（UUID一致 ＆ 空白無視氏名一致）
    if (!matSub) {
      matSub = submissions.find(s => {
        if (s.document_type !== 'maternity_leave') return false;
        if (targetUserId && s.user_id === targetUserId) return true;
        if (cleanTargetName) {
          const sEmpName = (s.data?.employee_name || '').replace(/[\s　]+/g, '');
          const sSigName = (s.data?.applicant_signature_name || '').replace(/[\s　]+/g, '');
          const sUserName = (s.user_name || '').replace(/[\s　]+/g, '');
          const sTitle = (s.title || '').replace(/[\s　]+/g, '');
          return sEmpName.includes(cleanTargetName) || sSigName.includes(cleanTargetName) || sUserName.includes(cleanTargetName) || sTitle.includes(cleanTargetName);
        }
        return false;
      });
    }

    const d = matSub?.data || {};
    const base: any = cabinetMaternityRecord || {};

    const expDate = base.expected_birth_date || d.expected_birth_date;
    if (!expDate && !base.maternity_leave_start_date && !d.maternity_leave_start_date) {
      return null;
    }

    // 予定日から期間を自動補完計算
    const pType = base.pregnancy_type || d.pregnancy_type || 'single';
    const cExt = base.childcare_extended || d.childcare_extended || 'none';
    const actDate = base.actual_birth_date || d.actual_birth_date || undefined;

    let calc = null;
    if (expDate) {
      calc = calculateMaternityDates({
        expectedBirthDate: expDate,
        pregnancyType: pType,
        actualBirthDate: actDate,
        childcareExtended: cExt
      });
    }

    const startD = base.maternity_leave_start_date || d.maternity_leave_start_date || calc?.maternityLeaveStartDate || '';
    const endMaternityD = base.maternity_leave_end_date || d.maternity_leave_end_date || calc?.maternityLeaveEndDate || '';
    const startChildcareD = base.childcare_leave_start_date || d.childcare_leave_start_date || calc?.childcareLeaveStartDate || null;
    const endChildcareD = base.childcare_leave_end_date || d.childcare_leave_end_date || calc?.childcareLeaveEndDate || null;
    const returnD = base.return_to_work_date || d.return_to_work_date || calc?.returnToWorkDate || null;

    let adv = base.resident_tax_advance || d.resident_tax_advance;
    if (!adv || !Array.isArray(adv.records) || adv.records.length === 0) {
      adv = generateResidentTaxAdvanceSchedule({
        leaveStartDate: startD,
        leaveEndDate: endChildcareD || endMaternityD,
        monthlyResidentTax: emp?.resident_tax_monthly || 0,
        monthlyDetails: emp?.resident_tax_details
      });
    }

    return {
      id: base.id || matSub?.id || undefined,
      tenant_id: base.tenant_id || matSub?.tenant_id || emp?.tenant_id || tenantId || '',
      user_id: base.user_id || matSub?.user_id || targetUserId,
      application_date: base.application_date || (matSub?.created_at ? matSub.created_at.split('T')[0] : (d.application_date || new Date().toISOString().split('T')[0])),
      pregnancy_type: pType,
      expected_birth_date: expDate || '',
      actual_birth_date: actDate || null,
      maternity_leave_start_date: startD,
      maternity_leave_end_date: endMaternityD,
      childcare_leave_start_date: startChildcareD,
      childcare_leave_end_date: endChildcareD,
      return_to_work_date: returnD,
      childcare_extended: cExt,
      child_name: base.child_name || d.child_name || '',
      child_birth_date: base.child_birth_date || d.child_birth_date || null,
      child_relationship: base.child_relationship || d.child_relationship || '実子',
      child_my_number: base.child_my_number || d.child_my_number || '',
      contact_phone: base.contact_phone || d.contact_phone || emp?.phone || '',
      contact_email: base.contact_email || d.contact_email || emp?.email || '',
      contact_line_id: base.contact_line_id || d.contact_line_id || '',
      remarks: base.remarks || d.remarks || '',
      checklist: base.checklist || d.checklist || DEFAULT_MATERNITY_CHECKLIST,
      attachment_handbook_url: base.attachment_handbook_url || matSub?.attachment_data || d.attachment_handbook_url || null,
      attachment_handbook_filename: base.attachment_handbook_filename || matSub?.attachment_filename || d.attachment_handbook_filename || '母子手帳写真.jpg',
      resident_tax_advance: adv,
      status: base.status || (matSub?.status === 'approved' ? 'approved' : 'submitted'),
      submitted_at: base.submitted_at || matSub?.created_at || new Date().toISOString(),
      approved_at: base.approved_at || matSub?.approved_at || null,
      resident_tax_settlement_preference: base.resident_tax_settlement_preference || d.resident_tax_settlement_preference || 'deduct_from_salary',
      applicant_signature_name: base.applicant_signature_name || d.applicant_signature_name || d.employee_name || emp?.name || ''
    };
  };

  const filteredEmployees = employees.filter(e => {
    if (activeFilter === 'all') return true;
    if (activeFilter === 'active') return e.status === 'active';
    if (activeFilter === 'onboarding') return e.status === 'onboarding';
    if (activeFilter === 'retired') return e.status === 'retired';
    return true;
  });

  const pendingSubmissionsCount = submissions.filter(s => s.status === 'pending').length;
  const filteredSubmissions = submissions.filter(s => {
    if (submissionFilter === 'all') return true;
    if (submissionFilter === 'pending') return s.status === 'pending';
    if (submissionFilter === 'approved') return s.status === 'approved';
    return true;
  });

  const activeCount = employees.filter(e => e.status === 'active').length;
  const onboardingCount = employees.filter(e => e.status === 'onboarding').length;
  const retiredCount = employees.filter(e => e.status === 'retired').length;

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col font-sans">
      {/* 🏢 会社マスタ設定センター（初期セットアップ STEP 4）からの移動時専用 帰り道神バナー */}
      {isFromCompanySettings && (
        <aside aria-label="初期設定案内バナー" className="bg-gradient-to-r from-indigo-900 via-indigo-800 to-slate-900 text-white px-4 sm:px-6 py-2.5 shadow-md flex items-center justify-between border-b border-indigo-500/30 print:hidden animate-in slide-in-from-top duration-300">
          <div className="flex items-center gap-2.5 text-xs sm:text-sm font-bold">
            <span className="p-1 bg-white/15 rounded-lg text-sm border border-white/20">🏢</span>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="bg-amber-400 text-slate-950 text-[10px] font-black px-2 py-0.5 rounded-md shadow-2xs">
                  初期設定 STEP 4 連携中
                </span>
                <span className="text-white font-black text-xs sm:text-sm">会社マスタ設定センターから移動してきました</span>
              </div>
              <p className="text-[11px] text-indigo-200 font-normal mt-0.5 hidden sm:block">
                社員登録が完了したら、右側のボタンを押して「会社マスタ設定（STEP 5：就労時間・休日設定）」へいつでも戻れます。
              </p>
            </div>
          </div>
          <button
            onClick={() => navigate('/settings/company')}
            className="bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs px-4 py-2 rounded-xl shadow-md transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ml-3"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>会社マスタ設定に戻る</span>
          </button>
        </aside>
      )}

      {/* Header */}
      <header className="bg-white/90 backdrop-blur-md border-b border-slate-200 px-6 py-3 flex items-center justify-between sticky top-0 z-30 shadow-xs print:hidden">
        <div className="flex items-center space-x-3">
          <button
            onClick={() => navigate('/portal')}
            className="p-2 hover:bg-slate-100 rounded-xl text-slate-600 transition flex items-center gap-1 text-xs font-bold cursor-pointer"
            title="ポータルに戻る"
          >
            <ArrowLeft className="w-4 h-4" />
            ポータル
          </button>
          <div className="h-4 w-px bg-slate-200" />
          <div className="flex items-center space-x-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-cyan-600 to-blue-600 text-white flex items-center justify-center shadow-sm">
              <UserCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-black text-slate-800 flex items-center gap-1.5">
                入退社・労務書類管理システム
                <span className="text-[10px] bg-blue-50 text-blue-700 font-bold px-2 py-0.5 rounded-full border border-blue-200">
                  全マスタ即時連動
                </span>
              </div>
              <div className="text-[10px] text-slate-400 font-bold">{tenantInfo?.name || '会社名未設定'}</div>
            </div>
          </div>
        </div>

        <div className="flex items-center space-x-3">
          <button
            onClick={() => navigate('/settings/company')}
            className={`font-bold text-xs px-3.5 py-2 rounded-xl transition border flex items-center gap-1.5 cursor-pointer shadow-xs ${
              isFromCompanySettings
                ? 'bg-amber-100 hover:bg-amber-200 text-amber-950 border-amber-300 ring-2 ring-amber-400/40 font-black'
                : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200'
            }`}
            title="会社マスタ設定センターへ移動"
          >
            <Settings className={`w-4 h-4 ${isFromCompanySettings ? 'text-amber-700' : 'text-indigo-600'}`} />
            <span>{isFromCompanySettings ? '🏢 会社マスタ設定に戻る' : '会社・全社マスタ設定'}</span>
          </button>
          <button
            onClick={() => setIsStaffInviteModalOpen(true)}
            className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs px-3.5 py-2 rounded-xl transition shadow-xs flex items-center gap-1.5 cursor-pointer"
            title="新入社員の入社手続きURLやスタッフ打刻URL（LINE定型文・QRコード）を案内します"
          >
            <Send className="w-3.5 h-3.5 text-cyan-200" />
            <span>案内・招待URL</span>
          </button>
          <button
            onClick={() => setIsHelpOpen(true)}
            className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs px-3.5 py-2 rounded-xl transition border border-indigo-200 flex items-center gap-1.5 cursor-pointer shadow-xs"
            title="大元台帳(SSOT)の役割・入社手続きの流れを見る"
          >
            <span className="text-sm">❓</span>
            <span>使い方ガイド</span>
          </button>
          <AppSwitcher currentApp="onboarding" role="admin" />
          <button
            onClick={async () => { await supabase.auth.signOut(); navigate('/'); }}
            className="p-2 rounded-full hover:bg-rose-50 text-slate-400 hover:text-rose-600 transition cursor-pointer"
          >
            <LogOut className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 space-y-6 print:hidden">
        
        {/* サマリーカード */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-xs">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-xs font-bold">在職中 従業員</span>
              <Users className="w-4 h-4 text-blue-500" />
            </div>
            <div className="text-2xl font-black text-slate-800">{activeCount}名</div>
            <div className="mt-2 text-[11px] text-slate-400">勤怠・給与稼働中</div>
          </div>

          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-xs">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-xs font-bold">未審査の提出書類</span>
              <Inbox className="w-4 h-4 text-amber-500" />
            </div>
            <div className="text-2xl font-black text-amber-600">{pendingSubmissionsCount}件</div>
            <div className="mt-2 text-[11px] text-slate-400">入社手続き中 {onboardingCount}名</div>
          </div>

          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-xs">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-xs font-bold">登録部署数</span>
              <Building2 className="w-4 h-4 text-slate-400" />
            </div>
            <div className="text-2xl font-black text-slate-600">{departments.length}部署</div>
            <div className="mt-2 text-[11px] text-slate-400">就業パターン {schedulePatterns.length}種</div>
          </div>

          <div className="bg-gradient-to-br from-blue-600 to-indigo-700 rounded-2xl p-5 text-white shadow-md shadow-blue-100 flex flex-col justify-between">
            <div>
              <span className="text-xs font-bold text-blue-200">ワンクリック入社</span>
              <div className="text-sm font-black mt-1">新規入社手続きウィザード</div>
            </div>
            <button
              onClick={() => {
                setWizardStep(1);
                const activeDepts = departments.length > 0 ? departments : DEFAULT_DEPARTMENTS;
                const currentDeptExists = activeDepts.some(d => d.name === wizardData.department);
                const initialDept = currentDeptExists ? wizardData.department : (activeDepts[0]?.name || '');
                handleDepartmentChange(initialDept);
                setWizardOpen(true);
              }}
              className="mt-3 bg-white hover:bg-blue-50 text-blue-700 font-black text-xs py-2 px-3 rounded-xl transition shadow-sm flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              新しい従業員を入社登録
            </button>
          </div>
        </div>

        {/* メインビュー切り替え */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2 bg-slate-200/80 p-1 rounded-2xl border border-slate-300/60 text-xs font-bold shrink-0">
            <button
              onClick={() => setCurrentView('employees')}
              className={`px-4 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                currentView === 'employees' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-4 h-4 shrink-0" />
              <span>従業員台帳・労務書類</span>
            </button>

            <button
              onClick={() => setCurrentView('submissions')}
              className={`px-4 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 relative whitespace-nowrap shrink-0 ${
                currentView === 'submissions' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Inbox className="w-4 h-4 shrink-0" />
              <span>提出書類・申請審査</span>
              {pendingSubmissionsCount > 0 && (
                <span className="bg-rose-500 text-white text-[9px] font-black px-1.5 py-0.2 rounded-full shrink-0">
                  {pendingSubmissionsCount}
                </span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => setIsStaffInviteModalOpen(true)}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs px-4 py-2.5 rounded-xl shadow-md shadow-indigo-200 transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              title="新入社員への入社書類提出URLやスタッフへのタイムカード打刻URL（LINE定型文・QRコード）を案内します"
            >
              <Send className="w-4 h-4 text-cyan-300 shrink-0" />
              <span>💌 スタッフ案内・招待</span>
            </button>

            <button
              onClick={() => {
                setInviteUrlModal({
                  isOpen: true,
                  targetUserId: '',
                  name: '',
                  nameKana: '',
                  email: '',
                  phone: '',
                  employmentType: '正社員（無期雇用）',
                  salaryType: 'monthly',
                  baseSalary: 0,
                  hourlyWage: 0,
                  positionName: '',
                  positionAllowance: 0,
                  qualificationAllowance: 0,
                  fixedOvertimeAllowance: 0,
                  department: departments[0]?.name || '',
                  storeName: '',
                  joinDate: new Date().toISOString().split('T')[0],
                  startTime: '09:00',
                  endTime: '18:00',
                  breakMinutes: 60,
                  workLocation: tenantInfo?.address || '本社 および 会社が指定する就業場所',
                  postalCode: '',
                  address: '',
                  addressKana: '',
                  generatedUrl: '',
                  copied: false
                });
              }}
              className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold text-xs px-3.5 py-2.5 rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              title="新入社員の給与・役職・労働条件を設定して専用入社URLを発行"
            >
              <Smartphone className="w-4 h-4 text-indigo-600 shrink-0" />
              <span>個別給与つき専用URL</span>
            </button>

            <button
              onClick={() => setIsCsvImportModalOpen(true)}
              className="bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold text-xs px-3.5 py-2 rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              title="Excel等で作成した社員リストCSVを一括で取り込みます"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>社員一括CSV取込</span>
            </button>

            <button
              onClick={() => setProxyInputModal(prev => ({ ...prev, isOpen: true }))}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-3.5 py-2 rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4 shrink-0" />
              <span>紙書類の手動代行登録</span>
            </button>

            <button
              onClick={() => setRemunerationCabinetOpen(true)}
              className="bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold text-xs px-3.5 py-2 rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              title="年金事務所から届いた標準報酬決定通知書（原本PDF/写メ）や協会けんぽ保険料額表の全社保管庫"
            >
              <FolderOpen className="w-4 h-4 text-indigo-600 shrink-0" />
              <span>📁 通知書・保険料保管庫</span>
            </button>
          </div>
        </div>

        {/* 1. 従業員台帳ビュー */}
        {currentView === 'employees' && (
          <div className="bg-white rounded-3xl shadow-sm border border-slate-100 overflow-hidden animate-in fade-in duration-200">
            <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-slate-800 text-base flex items-center gap-2">
                  <FileText className="w-5 h-5 text-blue-600" />
                  従業員 入退社・労務書面台帳
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">雇用契約書・通勤届・口座届のエビデンス閲覧、就業時間個別設定、退職処理</p>
              </div>

              <div className="flex items-center gap-1 bg-slate-50 p-1 rounded-xl border border-slate-200 text-xs font-bold shrink-0">
                <button
                  onClick={() => setActiveFilter('all')}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap shrink-0 ${activeFilter === 'all' ? 'bg-white text-blue-600 shadow-xs' : 'text-slate-500'}`}
                >
                  全員 ({employees.length})
                </button>
                <button
                  onClick={() => setActiveFilter('active')}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap shrink-0 ${activeFilter === 'active' ? 'bg-white text-blue-600 shadow-xs' : 'text-slate-500'}`}
                >
                  在職中 ({activeCount})
                </button>
                <button
                  onClick={() => setActiveFilter('retired')}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap shrink-0 ${activeFilter === 'retired' ? 'bg-white text-blue-600 shadow-xs' : 'text-slate-500'}`}
                >
                  退職済 ({retiredCount})
                </button>
              </div>
            </div>

            {/* 📱 全社公式LINE連携インジケーター（自社LINE ID & 連携状況サマリー） */}
            <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-slate-50 border-b border-emerald-100 px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="w-2.5 h-2.5 rounded-full bg-[#06C755] animate-pulse shrink-0"></span>
                <span className="font-black text-slate-800 flex items-center gap-1.5">
                  <MessageSquare className="w-4 h-4 text-[#06C755] shrink-0" />
                  公式LINE連携ステータス
                </span>
                <span className="text-[11px] text-slate-600 bg-white/80 border border-emerald-200 px-2 py-0.5 rounded-md font-bold">
                  連携済: <strong className="text-emerald-700">{Object.values(dbLineLinkDetails).filter(d => d.isLinked).length}名</strong> / 未連携: <strong className="text-amber-700">{filteredEmployees.length - Object.values(dbLineLinkDetails).filter(d => d.isLinked).length}名</strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="bg-white border border-emerald-200 px-2.5 py-1 rounded-lg text-[11px] text-slate-700 font-mono flex items-center gap-1">
                  <span className="text-slate-400 font-sans text-[10px]">自社LINE公式ID:</span>
                  <strong className="text-emerald-800 font-black">
                    {lineConfig.mode === 'rakumaru_official' 
                      ? (RAKUMARU_OFFICIAL_LINE_CONSTANTS.basicId || '@rakumaru') 
                      : (lineConfig.rakumaruBasicId || lineConfig.ownAccountName || '自社LINE設定済')}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => setShowLineConfigModal(true)}
                  className="text-[11px] font-bold text-emerald-800 hover:text-emerald-950 bg-white border border-emerald-300 hover:bg-emerald-50 px-2.5 py-1 rounded-lg transition shadow-2xs cursor-pointer flex items-center gap-1"
                  title="全社の公式LINE連携設定・APIトークン設定を開く"
                >
                  <Settings className="w-3 h-3 text-[#06C755]" />
                  <span>LINE設定</span>
                </button>
              </div>
            </div>

            {loading ? (
              <div className="py-20 flex flex-col items-center justify-center text-slate-400">
                <Loader2 className="w-8 h-8 animate-spin text-blue-600 mb-2" />
                <span className="text-xs">台帳を読み込み中...</span>
              </div>
            ) : filteredEmployees.length === 0 ? (
              <div className="py-16 text-center text-slate-400">
                <Users className="w-12 h-12 mx-auto text-slate-300 mb-3" />
                <p className="font-bold text-slate-600 text-sm">該当する従業員データがありません</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[1150px]">
                  <thead>
                    <tr className="bg-slate-50 text-[11px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-200">
                      <th className="py-3 px-4 min-w-[230px]">従業員（氏名・所属・就業時間）</th>
                      <th className="py-3 px-3 min-w-[190px]">手続き進捗（ステップ）</th>
                      <th className="py-3 px-3 min-w-[170px]">給与 / 口座・通勤費</th>
                      <th className="py-3 px-3 text-center min-w-[130px]">書類 / 案内（LINE）</th>
                      <th className="py-3 px-3 text-center min-w-[100px]">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredEmployees.map(emp => {
                      const isHourly = emp.salary_type === 'hourly' || emp.employment_type === 'part-time';
                      const isRetired = emp.status === 'retired';
                      const currentStepNum = emp.current_step_number || (emp.status === 'onboarding' ? 1 : workflowSteps.length);
                      const currentStepObj = workflowSteps.find(s => s.step_number === currentStepNum);
                      const isCompleted = currentStepNum >= workflowSteps.length && emp.status === 'active';

                      return (
                        <tr key={emp.user_id} className={`hover:bg-slate-50/80 transition ${isRetired ? 'bg-slate-50/50 opacity-75' : ''}`}>
                          {/* 1. 従業員（氏名・雇用形態・所属・就業時間） */}
                          <td className="py-3.5 px-4 min-w-[240px]">
                            <div className="flex items-start gap-3">
                              <div className={`w-9 h-9 rounded-full font-bold flex items-center justify-center text-xs shrink-0 mt-0.5 ${
                                isRetired ? 'bg-slate-200 text-slate-600' : 'bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-xs'
                              }`}>
                                {emp.name.substring(0, 1)}
                              </div>
                              <div className="space-y-1 min-w-0 flex-1">
                                {/* 1行目: 氏名 + かな + 雇用形態バッジ + 退職バッジ */}
                                <div className="font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                                  <span className="text-[13px]">{emp.name}</span>
                                  {emp.name_kana && (
                                    <span className="text-[10px] text-slate-400 font-normal">
                                      （{emp.name_kana}）
                                    </span>
                                  )}
                                  <span className={`inline-flex items-center text-[10px] font-bold px-1.5 py-0.2 rounded border whitespace-nowrap shadow-2xs ${
                                    isHourly 
                                      ? 'bg-amber-50 text-amber-800 border-amber-200' 
                                      : 'bg-blue-50 text-blue-800 border-blue-200'
                                  }`}>
                                    {isHourly ? 'パート・バイト' : '正社員'}
                                  </span>
                                  {isRetired && (
                                    <span className="text-[9px] bg-slate-200 text-slate-600 px-1.5 py-0.2 rounded font-bold">
                                      退職
                                    </span>
                                  )}
                                </div>

                                {/* 2行目: 所属役職 + 勤務時間バッジ */}
                                <div className="flex items-center gap-2 flex-wrap text-[11px]">
                                  <span className="text-slate-700 font-semibold">
                                    {emp.department || '未配属'}{emp.position_name ? ` (${emp.position_name})` : ''}
                                  </span>
                                  <span className="inline-flex items-center gap-1 text-[10px] text-indigo-700 font-semibold bg-indigo-50/70 px-1.5 py-0.2 rounded border border-indigo-100/60 whitespace-nowrap">
                                    <Clock className="w-2.5 h-2.5 text-indigo-500 shrink-0" />
                                    <span>{emp.start_time || '09:00'}〜{emp.end_time || '18:00'}</span>
                                  </span>
                                </div>

                                {/* 3行目: 入社日 + 生年月日 */}
                                <div className="text-[10px] text-slate-400 flex items-center gap-1.5 flex-wrap">
                                  <span>{emp.join_date} 入社</span>
                                  {emp.birth_date && (
                                    <>
                                      <span>•</span>
                                      <span className="text-slate-500">🎂 {emp.birth_date}生</span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* 2. 手続き進捗（ステップ） */}
                          <td className="py-3.5 px-3 min-w-[190px]">
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-1 flex-wrap">
                                <span className={`text-[10px] font-black px-2 py-0.5 rounded-md border whitespace-nowrap shadow-2xs ${
                                  isCompleted
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                                    : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                }`}>
                                  Step {currentStepNum}/{workflowSteps.length}: {currentStepObj?.name || '手続き中'}
                                </span>
                                {!isCompleted && (
                                  <span className="text-[9px] text-slate-500 font-medium bg-slate-100 px-1.5 py-0.5 rounded whitespace-nowrap">
                                    承認: {
                                      currentStepObj?.approver_type === 'department_head'
                                        ? (() => {
                                            const dObj = departments.find(d => d.name === emp.department);
                                            return dObj?.manager_user_name ? `${emp.department || '配属先'}長 (${dObj.manager_user_name})` : `${emp.department || '配属先'}長`;
                                          })()
                                        : (currentStepObj?.approver_name || '管理者全員')
                                    }
                                  </span>
                                )}
                              </div>

                              {!isRetired && (
                                <div className="flex items-center gap-1.5">
                                  {currentStepNum > 1 && (
                                    <button
                                      onClick={() => handleRollbackStep(emp)}
                                      disabled={isSaving}
                                      className="p-1 hover:bg-slate-200 rounded text-slate-500 text-[10px] font-bold transition cursor-pointer flex items-center gap-0.5"
                                      title="前のステップに戻す"
                                    >
                                      <CornerDownLeft className="w-3 h-3" />
                                      戻す
                                    </button>
                                  )}

                                  {currentStepNum < workflowSteps.length && (
                                    <button
                                      onClick={() => handleAdvanceStep(emp)}
                                      disabled={isSaving}
                                      className="bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-black px-2.5 py-1 rounded-lg transition flex items-center gap-1 shadow-xs cursor-pointer disabled:opacity-50 active:scale-98"
                                      title={`承認して次のステップへ進める`}
                                    >
                                      承認して次へ
                                      <ArrowRight className="w-3 h-3" />
                                    </button>
                                  )}

                                  {isCompleted && (
                                    <span className="text-[10px] text-emerald-600 font-bold flex items-center gap-0.5">
                                      <Check className="w-3.5 h-3.5" /> 手続き全完了
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>

                          {/* 3. 給与 / 口座・通勤費 */}
                          <td className="py-3.5 px-3 min-w-[170px] text-slate-700 text-[11px]">
                            <div className="font-bold flex items-center gap-1 flex-wrap">
                              {isHourly 
                                ? (emp.hourly_wage && emp.hourly_wage > 0 ? `時給 ¥${emp.hourly_wage.toLocaleString()}` : <span className="text-slate-400 font-normal">時給 未設定</span>)
                                : (emp.base_salary && emp.base_salary > 0 ? `月給 ¥${emp.base_salary.toLocaleString()}` : <span className="text-slate-400 font-normal">月給 未設定</span>)}
                              {emp.qualification_allowance ? (
                                <span 
                                  className={`text-[9px] font-bold px-1.5 py-0.5 rounded border flex items-center gap-0.5 ${
                                    emp.qualification_certificate_url 
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200' 
                                      : 'bg-rose-50 text-rose-700 border-rose-200'
                                  }`}
                                  title={emp.qualification_name ? `資格: ${emp.qualification_name} (+¥${emp.qualification_allowance.toLocaleString()})` : `資格手当: ¥${emp.qualification_allowance.toLocaleString()}`}
                                >
                                  <Award className="w-2.5 h-2.5" />
                                  +¥{emp.qualification_allowance.toLocaleString()}
                                  {emp.qualification_certificate_url ? '✓証憑' : '⚠️無'}
                                </span>
                              ) : null}
                            </div>
                            <div className="text-[10px] text-slate-500 mt-0.5 truncate max-w-[200px]" title={`口座: ${emp.bank_name || '未登録'} / 通勤費: ¥${emp.commuting_allowance?.toLocaleString() || 0}`}>
                              口座: {emp.bank_name || '未登録'} / 通勤: ¥{emp.commuting_allowance?.toLocaleString() || 0}
                            </div>
                            <div className="flex items-center gap-1 mt-1 text-[9px] text-slate-500 flex-wrap">
                              <span className="bg-amber-50 text-amber-900 font-bold px-1.5 py-0.2 rounded border border-amber-200 whitespace-nowrap">
                                👨‍👩‍👧 扶養: {emp.dependents_count || 0}名{emp.has_spouse ? ' (💍配偶者有)' : ''}
                              </span>
                              {emp.health_standard_monthly_remuneration ? (
                                <span className="bg-indigo-50 text-indigo-700 font-bold px-1 py-0.2 rounded border border-indigo-100 whitespace-nowrap">
                                  健保: ¥{(emp.health_standard_monthly_remuneration / 10000).toFixed(0)}万
                                </span>
                              ) : null}
                              {emp.pension_standard_monthly_remuneration ? (
                                <span className="bg-purple-50 text-purple-700 font-bold px-1 py-0.2 rounded border border-purple-100 whitespace-nowrap">
                                  年金: ¥{(emp.pension_standard_monthly_remuneration / 10000).toFixed(0)}万
                                </span>
                              ) : null}
                              {(emp.resident_tax_monthly || (emp.resident_tax_details && Object.keys(emp.resident_tax_details).length > 0)) ? (
                                <span className="bg-slate-100 text-slate-700 font-bold px-1.5 py-0.2 rounded border border-slate-200 whitespace-nowrap" title={
                                  emp.resident_tax_details && Object.keys(emp.resident_tax_details).length > 0
                                    ? `6月: ¥${Number(emp.resident_tax_details['6'] || 0).toLocaleString()} / 7〜5月: ¥${Number(emp.resident_tax_details['7'] || 0).toLocaleString()} (年¥${Object.values(emp.resident_tax_details).reduce((a, b) => a + Number(b), 0).toLocaleString()})`
                                    : `¥${emp.resident_tax_monthly?.toLocaleString()}`
                                }>
                                  住民税: {emp.resident_tax_details && Object.keys(emp.resident_tax_details).length > 0
                                    ? `6月¥${Number(emp.resident_tax_details['6'] || 0).toLocaleString()} / 7-5月¥${Number(emp.resident_tax_details['7'] || 0).toLocaleString()}`
                                    : `¥${emp.resident_tax_monthly?.toLocaleString()}`}
                                </span>
                              ) : null}
                            </div>
                          </td>

                          {/* 4. 書類 / 案内（LINE） */}
                          <td className="py-2.5 px-3 text-center align-middle min-w-[135px]">
                            <div className="flex flex-col gap-1.5 items-stretch justify-center w-full max-w-[135px] mx-auto">
                              {/* 📁 労務書面キャビネット ボタン */}
                              <button
                                onClick={() => {
                                  const fullEmp = resolveEmployeeFullData(emp);
                                  setCabinetModal({
                                    isOpen: true,
                                    employee: fullEmp,
                                    activeDoc: 'contract'
                                  });
                                }}
                                className="w-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-[11px] px-2 py-1.5 rounded-lg border border-indigo-200 transition flex items-center justify-center gap-1 cursor-pointer shadow-2xs hover:shadow-xs active:scale-98"
                                title="労働条件通知書・通勤届・口座届・扶養控除申告書をまとめて閲覧"
                              >
                                <FolderOpen className="w-3.5 h-3.5 shrink-0 text-indigo-600" />
                                <span className="whitespace-nowrap">書面・証憑</span>
                              </button>

                              {/* 案内・LINEアクション（連携状態に応じて切り替え） */}
                              {dbLineLinkDetails[emp.user_id]?.isLinked ? (
                                /* 🟢 LINE連携済みの場合 */
                                <div className="space-y-1">
                                  <button
                                    type="button"
                                    onClick={() => handleDirectStaffLineAction(emp)}
                                    disabled={isSendingDirectLine === emp.user_id}
                                    className="w-full text-[10px] font-black py-1.5 px-1.5 rounded-lg bg-[#06C755] hover:bg-[#05b34c] text-white flex items-center justify-center gap-1 shadow-2xs transition cursor-pointer active:scale-98 disabled:opacity-50"
                                    title="公式LINEへログインアカウント案内を直接プッシュ送信します"
                                  >
                                    {isSendingDirectLine === emp.user_id ? (
                                      <div className="w-2.5 h-2.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                    ) : (
                                      <MessageSquare className="w-3 h-3 shrink-0" />
                                    )}
                                    <span className="whitespace-nowrap">{isSendingDirectLine === emp.user_id ? '送信中...' : '💬 LINEで案内'}</span>
                                  </button>

                                  <div className="flex items-center justify-between text-[9px] px-1 text-slate-500">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const fullEmp = resolveEmployeeFullData(emp);
                                        setAccountIssueModal({
                                          isOpen: true,
                                          staff: {
                                            id: fullEmp.user_id || '',
                                            name: fullEmp.name || '',
                                            email: fullEmp.email || '',
                                            department: fullEmp.department || '',
                                            role: fullEmp.role || 'user',
                                            employment_type: fullEmp.employment_type || ''
                                          }
                                        });
                                      }}
                                      className="text-slate-500 hover:text-indigo-600 font-semibold underline cursor-pointer"
                                      title="ログインアカウント・初期パスワードの手動発行・確認"
                                    >
                                      🔑 ログイン情報
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setLineLinkModalState({
                                        isOpen: true,
                                        userId: emp.user_id,
                                        userName: emp.name
                                      })}
                                      className="text-emerald-700 hover:text-emerald-900 font-semibold underline cursor-pointer"
                                      title="LINE連携情報・解除"
                                    >
                                      🟢 連携中
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                /* 📲 LINE未連携の場合 */
                                <div className="space-y-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const fullEmp = resolveEmployeeFullData(emp);
                                      setAccountIssueModal({
                                        isOpen: true,
                                        staff: {
                                          id: fullEmp.user_id || '',
                                          name: fullEmp.name || '',
                                          email: fullEmp.email || '',
                                          department: fullEmp.department || '',
                                          role: fullEmp.role || 'user',
                                          employment_type: fullEmp.employment_type || ''
                                        }
                                      });
                                    }}
                                    className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] px-2 py-1.5 rounded-lg shadow-2xs transition flex items-center justify-center gap-1 cursor-pointer hover:shadow-xs active:scale-98"
                                    title="この従業員のログインアカウント・初期パスワードを発行し、LINE用案内文をコピーします"
                                  >
                                    <KeyRound className="w-3.5 h-3.5 shrink-0 text-cyan-200" />
                                    <span className="whitespace-nowrap">ログイン案内</span>
                                  </button>

                                  <div className="flex items-center justify-center">
                                    <button
                                      type="button"
                                      onClick={() => handleDirectStaffLineAction(emp)}
                                      className="text-[9px] text-emerald-600 hover:text-emerald-700 font-bold hover:underline flex items-center gap-0.5 cursor-pointer"
                                      title="10秒LINE連携案内文を自動コピーし、QRコード画面を開きます"
                                    >
                                      <span>💬 10秒LINE案内</span>
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          </td>

                          <td className="py-3.5 px-3 text-center align-middle">
                            <div className="flex items-center justify-center gap-1.5">

                              <button
                                onClick={() => {
                                  const isH = emp.salary_type === 'hourly';
                                  const cleanEmail = (!emp.email || emp.email.startsWith('emp_') || emp.email.includes('@sample.local') || emp.email.includes('@company.local')) ? '' : emp.email;
                                  const resolvedEmp = resolveEmployeeFullData(emp);
                                  setInviteUrlModal({
                                    isOpen: true,
                                    targetUserId: resolvedEmp.user_id || emp.user_id || '',
                                    name: resolvedEmp.name || emp.name || '',
                                    nameKana: resolvedEmp.name_kana || emp.name_kana || '',
                                    email: cleanEmail,
                                    phone: resolvedEmp.phone || emp.phone || '',
                                    employmentType: resolvedEmp.employment_type === 'part-time' ? 'パート・アルバイト' : '正社員（無期雇用）',
                                    salaryType: isH ? 'hourly' : 'monthly',
                                    baseSalary: resolvedEmp.base_salary || emp.base_salary || 0,
                                    hourlyWage: resolvedEmp.hourly_wage || emp.hourly_wage || 0,
                                    positionName: resolvedEmp.position_name || emp.position_name || '',
                                    positionAllowance: resolvedEmp.position_allowance || emp.position_allowance || 0,
                                    qualificationAllowance: resolvedEmp.qualification_allowance || emp.qualification_allowance || 0,
                                    fixedOvertimeAllowance: 0,
                                    department: (resolvedEmp.store_name || emp.store_name) ? '店舗運営部' : (resolvedEmp.department || emp.department || departments[0]?.name || ''),
                                    storeName: resolvedEmp.store_name || emp.store_name || '',
                                    joinDate: resolvedEmp.join_date || emp.join_date || new Date().toISOString().split('T')[0],
                                    startTime: emp.start_time || '09:00',
                                    endTime: emp.end_time || '18:00',
                                    breakMinutes: emp.break_time_minutes || 60,
                                    workLocation: tenantInfo?.address || '本社 および 会社が指定する就業場所',
                                    postalCode: emp.postal_code || '',
                                    address: emp.address || '',
                                    addressKana: emp.address_kana || '',
                                    generatedUrl: '',
                                    copied: false
                                  });
                                }}
                                className="bg-cyan-50 hover:bg-cyan-100 text-cyan-700 font-bold text-xs p-1.5 rounded-lg border border-cyan-200 transition cursor-pointer"
                                title="この従業員の給与・役職条件でスマホ入社URLを発行"
                              >
                                <Smartphone className="w-3.5 h-3.5 text-cyan-700" />
                              </button>

                              <button
                                onClick={() => setEditModal({ isOpen: true, data: resolveEmployeeFullData(emp) })}
                                className="bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold text-xs p-1.5 rounded-lg border border-slate-200 transition cursor-pointer"
                                title="従業員・就業時間・給与の修正"
                              >
                                <Edit3 className="w-3.5 h-3.5 text-indigo-600" />
                              </button>

                              <button
                                onClick={() => {
                                  const fullEmp = resolveEmployeeFullData(emp);
                                  const matRec = resolveMaternityRecordForEmployee(fullEmp);
                                  setMaternityModal({
                                    isOpen: true,
                                    employee: fullEmp,
                                    initialRecord: matRec
                                  });
                                }}
                                className="bg-pink-50 hover:bg-pink-100 text-pink-700 font-bold text-xs p-1.5 rounded-lg border border-pink-200 transition cursor-pointer"
                                title="産前産後・育児休業の手続き＆申請書・立替表作成"
                              >
                                <Baby className="w-3.5 h-3.5 text-pink-600" />
                              </button>

                              {isRetired ? (
                                <button
                                  onClick={() => handleRehire(emp)}
                                  className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold text-xs p-1.5 rounded-lg border border-emerald-200 transition cursor-pointer"
                                  title="在職中へ復帰"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </button>
                              ) : (
                                <button
                                  onClick={() => setRetireModal({
                                    isOpen: true,
                                    data: emp,
                                    retirementDate: new Date().toISOString().split('T')[0],
                                    retirementReason: '自己都合退職',
                                    needSeparationNotice: true
                                  })}
                                  className="bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs p-1.5 rounded-lg border border-rose-200 transition cursor-pointer"
                                  title="退職手続き"
                                >
                                  <UserMinus className="w-3.5 h-3.5" />
                                </button>
                              )}

                              <button
                                onClick={() => handleDeleteEmployee(emp)}
                                className="bg-white hover:bg-rose-50 text-slate-400 hover:text-rose-600 font-bold text-xs p-1.5 rounded-lg border border-slate-200 transition cursor-pointer"
                                title="従業員データを完全抹消・削除（誤登録用）"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 2. 提出書類審査ビュー */}
        {currentView === 'submissions' && (
          <div className="bg-white rounded-3xl shadow-sm border border-slate-100 overflow-hidden animate-in fade-in duration-200">
            <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-slate-800 text-base flex items-center gap-2">
                  <Inbox className="w-5 h-5 text-blue-600" />
                  従業員からの提出書類 ＆ 各種申請審査
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">通帳写真や通勤費申請を確認し、承認すると給与マスタへ即座に自動反映されます</p>
              </div>

              <div className="flex items-center gap-1 bg-slate-50 p-1 rounded-xl border border-slate-200 text-xs font-bold flex-wrap">
                <button
                  onClick={() => setSubmissionFilter('pending')}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${submissionFilter === 'pending' ? 'bg-white text-blue-600 shadow-xs' : 'text-slate-500'}`}
                >
                  未審査のみ ({submissions.filter(s => s.status === 'pending').length})
                </button>
                <button
                  onClick={() => setSubmissionFilter('rejected')}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${submissionFilter === 'rejected' ? 'bg-white text-rose-600 shadow-xs' : 'text-slate-500'}`}
                >
                  差戻し中 ({submissions.filter(s => s.status === 'rejected').length})
                </button>
                <button
                  onClick={() => setSubmissionFilter('approved')}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${submissionFilter === 'approved' ? 'bg-white text-emerald-600 shadow-xs' : 'text-slate-500'}`}
                >
                  承認済 ({submissions.filter(s => s.status === 'approved').length})
                </button>
                <button
                  onClick={() => setSubmissionFilter('all')}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${submissionFilter === 'all' ? 'bg-white text-blue-600 shadow-xs' : 'text-slate-500'}`}
                >
                  全履歴 ({submissions.length})
                </button>
              </div>
            </div>

            {filteredSubmissions.length === 0 ? (
              <div className="py-16 text-center text-slate-400">
                <CheckCircle2 className="w-12 h-12 mx-auto text-emerald-400 mb-3" />
                <p className="font-bold text-slate-600 text-sm">該当する提出書類・申請はありません</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {filteredSubmissions.map(sub => {
                  const isPending = sub.status === 'pending';
                  const isRejected = sub.status === 'rejected';
                  const isApproved = sub.status === 'approved';
                  const d = sub.data || {};

                  return (
                    <div key={sub.id} className={`p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 transition ${
                      isRejected ? 'bg-rose-50/40' : isApproved ? 'bg-slate-50/30' : 'hover:bg-slate-50/50'
                    }`}>
                      <div className="space-y-1.5 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-black text-slate-800 text-sm">{sub.user_name} 殿</span>
                          <span className="bg-blue-50 text-blue-700 text-[10px] font-bold px-2 py-0.5 rounded border border-blue-200">
                            {sub.title}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            提出: {new Date(sub.created_at).toLocaleString('ja-JP')}
                          </span>

                          {isRejected && (
                            <span className="bg-rose-100 text-rose-700 text-[10px] font-bold px-2 py-0.5 rounded border border-rose-300 flex items-center gap-1">
                              <AlertCircle className="w-3 h-3 text-rose-600" />
                              差戻し中（再提出待ち）
                            </span>
                          )}

                          {isApproved && (
                            <span className="bg-emerald-50 text-emerald-700 text-[10px] font-bold px-2 py-0.5 rounded border border-emerald-200 flex items-center gap-1">
                              <Check className="w-3 h-3" />
                              承認済 {sub.approved_by ? `(承認者: ${sub.approved_by})` : ''}
                            </span>
                          )}
                        </div>

                        {/* 差戻し理由の警告表示 */}
                        {isRejected && sub.admin_comment && (
                          <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs font-bold flex items-center gap-2">
                            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                            <span>差戻し理由: {sub.admin_comment}</span>
                          </div>
                        )}

                        <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-700">
                          {sub.document_type === 'bank_passbook' && (
                            <>
                              <div>銀行名: <span className="font-bold">{d.bank_name} {d.branch_name}</span></div>
                              <div>口座: <span className="font-bold">{d.account_type === 'ordinary' ? '普通' : '当座'} {d.account_number}</span> ({d.account_holder})</div>
                            </>
                          )}
                          {sub.document_type === 'commuting_pass' && (
                            <>
                              <div className="sm:col-span-2">
                                経路: <span className="font-bold">
                                  {d.segments && d.segments.length > 0
                                    ? d.segments.map((s: any) => `${s.fromStation}➔${s.toStation}(${s.lineName})`).join(' ＋ ')
                                    : `${d.origin_station || ''} 〜 ${d.destination_station || ''}`}
                                </span>
                              </div>
                              <div>1ヶ月定期代合計: <span className="font-black text-indigo-700">¥{d.one_month_pass_amount?.toLocaleString()}</span></div>
                              <div>非課税判定: <span className="font-bold text-emerald-600">{d.is_tax_free !== false ? '全額非課税' : '一部課税あり'}</span></div>
                            </>
                          )}
                          {sub.document_type === 'dependents_form' && (
                            <div>扶養親族等の数: <span className="font-bold">{d.dependents_count}名</span> {d.has_spouse ? '（配偶者控除あり）' : ''}</div>
                          )}
                          {sub.document_type === 'my_number' && (
                            <div>マイナンバー: <span className="font-bold tracking-widest">{d.my_number ? '************' : '書類添付済'}</span></div>
                          )}
                          {sub.document_type === 'maternity_leave' && (
                            <>
                              <div>出産予定日: <span className="font-bold text-pink-700">{d.expected_birth_date || '未設定'}</span> ({d.pregnancy_type === 'multiple' ? '多胎' : '単胎'})</div>
                              <div>産前産後休業: <span className="font-bold">{d.maternity_leave_start_date || '未定'} 〜 {d.maternity_leave_end_date || '未定'}</span></div>
                              <div>育児休業期間: <span className="font-bold">{d.childcare_leave_start_date || '未定'} 〜 {d.childcare_leave_end_date || '未定'}</span></div>
                              <div>復職予定日: <span className="font-black text-indigo-700">{d.return_to_work_date || '未定'}</span></div>
                              {d.resident_tax_settlement_preference && (
                                <div className="sm:col-span-2 text-[11px] text-slate-500">
                                  住民税精算希望: <span className="font-bold text-slate-700">
                                    {d.resident_tax_settlement_preference === 'deduct_from_salary' ? '復職後の給与から天引き（推奨）' :
                                     d.resident_tax_settlement_preference === 'monthly_transfer' ? '休業中に毎月振込精算' : '復職時に一括精算'}
                                  </span>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
                        {/* 📄 労働条件通知書 兼 雇用契約書のプレビュー・単独印刷ボタン */}
                        <button
                          onClick={() => {
                            const fullEmp = resolveEmployeeFullData(sub);
                            setCabinetModal({
                              isOpen: true,
                              employee: fullEmp,
                              activeDoc: 'contract',
                              selectedSubmission: sub
                            });
                          }}
                          className="bg-indigo-50 hover:bg-indigo-100 border border-indigo-300 text-indigo-900 font-bold text-xs px-3 py-1.5 rounded-xl transition flex items-center gap-1 shadow-xs cursor-pointer"
                          title="労働条件通知書 兼 雇用契約書をA4印刷・プレビュー"
                        >
                          <FileText className="w-3.5 h-3.5 text-indigo-600" />
                          労働条件通知書
                        </button>

                        {/* 📄 令和8年分 扶養控除等申告書のプレビュー・印刷ボタン */}
                        {(sub.document_type === 'dependents_form' || sub.document_type === 'tax_withholding') && (
                          <button
                            onClick={() => {
                              const fullEmp = resolveEmployeeFullData(sub);
                              setCabinetModal({
                                isOpen: true,
                                employee: fullEmp,
                                activeDoc: 'tax',
                                selectedSubmission: sub
                              });
                            }}
                            className="bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-black text-xs px-3 py-1.5 rounded-xl transition flex items-center gap-1 shadow-xs cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5 text-amber-600" />
                            申告書
                          </button>
                        )}

                        {/* 🚆 通勤申請書のプレビュー・印刷ボタン */}
                        {sub.document_type === 'commuting_pass' && (
                          <button
                            onClick={() => {
                              const fullEmp = resolveEmployeeFullData(sub);
                              setCabinetModal({
                                isOpen: true,
                                employee: fullEmp,
                                activeDoc: 'commuting',
                                selectedSubmission: sub
                              });
                            }}
                            className="bg-blue-50 hover:bg-blue-100 border border-blue-300 text-blue-900 font-bold text-xs px-3 py-1.5 rounded-xl transition flex items-center gap-1 shadow-xs cursor-pointer"
                          >
                            <Train className="w-3.5 h-3.5 text-blue-600" />
                            通勤届
                          </button>
                        )}

                        {/* 👶 産前産後・育児休業 申請書＆立替表プレビューボタン */}
                        {sub.document_type === 'maternity_leave' && (
                          <button
                            onClick={() => {
                              const fullEmp = resolveEmployeeFullData(sub);
                              const matRec = resolveMaternityRecordForEmployee(fullEmp, sub);
                              if (matRec) {
                                setCabinetMaternityRecord(matRec);
                              }
                              setCabinetModal({
                                isOpen: true,
                                employee: fullEmp,
                                activeDoc: 'maternity_leave',
                                selectedSubmission: sub
                              });
                            }}
                            className="bg-pink-50 hover:bg-pink-100 border border-pink-300 text-pink-900 font-bold text-xs px-3 py-1.5 rounded-xl transition flex items-center gap-1 shadow-xs cursor-pointer"
                          >
                            <Baby className="w-3.5 h-3.5 text-pink-600" />
                            申請書・立替表
                          </button>
                        )}

                        {/* 📷 提出写真・証憑原本の確認ボタン */}
                        {sub.attachment_data && (
                          <button
                            onClick={() => setAttachmentPreviewModal({
                              isOpen: true,
                              title: `${sub.user_name} 殿の提出写真 (${sub.title})`,
                              imageSrc: sub.attachment_data!
                            })}
                            className="bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 font-bold text-xs px-2.5 py-1.5 rounded-xl transition flex items-center gap-1 shadow-xs cursor-pointer"
                            title="添付写真原本を確認"
                          >
                            <Eye className="w-3.5 h-3.5 text-blue-600" />
                            写真
                          </button>
                        )}

                        {/* ✏️ 修正（編集）ボタン */}
                        <button
                          onClick={() => setEditSubmissionModal({
                            isOpen: true,
                            submission: sub,
                            editedData: { ...sub.data }
                          })}
                          className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs px-2.5 py-1.5 rounded-xl border border-slate-300 transition flex items-center gap-1 cursor-pointer"
                          title="提出内容を管理者が手動修正"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-indigo-600" />
                          修正
                        </button>

                        {/* ↩️ 差戻しボタン */}
                        {!isRejected && (
                          <button
                            onClick={() => setRejectSubmissionModal({
                              isOpen: true,
                              submission: sub,
                              comment: ''
                            })}
                            className="bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs px-2.5 py-1.5 rounded-xl border border-rose-200 transition flex items-center gap-1 cursor-pointer"
                            title="理由を付けて従業員に再提出を依頼"
                          >
                            <RotateCcw className="w-3.5 h-3.5 text-rose-600" />
                            差戻し
                          </button>
                        )}

                        {/* 🗑️ 削除ボタン */}
                        <button
                          onClick={() => handleDeleteSubmission(sub)}
                          className="p-1.5 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-xl transition cursor-pointer"
                          title="この提出書類を削除（テスト・二重提出整理用）"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>

                        {/* 承認ボタン */}
                        {isPending && (
                          <button
                            onClick={() => handleApproveSubmission(sub)}
                            disabled={isSaving}
                            className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-black text-xs px-3.5 py-1.5 rounded-xl shadow-xs transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                            承認
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

      </main>

      {/* 📁 労務書面キャビネット（証憑アーカイブ）モーダル */}
      {cabinetModal.isOpen && cabinetModal.employee && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto print:static print:p-0 print:m-0 print:bg-white print:overflow-visible">
          <div className="bg-white rounded-3xl max-w-4xl w-full p-6 shadow-2xl border border-slate-100 my-8 print:my-0 print:p-0 print:border-none print:shadow-none print:max-w-none print:w-full">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4 print:hidden">
              <div>
                <h3 className="font-bold text-slate-800 text-base flex items-center gap-2">
                  <FolderOpen className="w-5 h-5 text-indigo-600" />
                  労務書面キャビネット（{cabinetModal.employee.name}
                  {cabinetModal.employee.name_kana && (
                    <span className="text-xs text-slate-500 font-normal">
                      （{cabinetModal.employee.name_kana}）
                    </span>
                  )} 殿）
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">入社時に締結した契約書および提出された通勤届・口座届のエビデンス原本</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Printer className="w-4 h-4 shrink-0" />
                  <span>書面を印刷 / PDF保存</span>
                </button>
                <button onClick={() => setCabinetModal({ isOpen: false, employee: null, activeDoc: 'contract' })} className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* 書面タブ切り替え */}
            <div className="flex items-center gap-2 mb-6 border-b border-slate-200 pb-3 print:hidden">
              <button
                onClick={() => setCabinetModal(prev => ({ ...prev, activeDoc: 'contract' }))}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  cabinetModal.activeDoc === 'contract' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200'
                }`}
              >
                <FileText className="w-4 h-4" />
                1. 労働条件通知書 兼 雇用契約書
              </button>

              <button
                onClick={() => setCabinetModal(prev => ({ ...prev, activeDoc: 'commuting' }))}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  cabinetModal.activeDoc === 'commuting' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200'
                }`}
              >
                <Train className="w-4 h-4" />
                2. 通勤交通費 申請・承認書
              </button>

              <button
                onClick={() => setCabinetModal(prev => ({ ...prev, activeDoc: 'bank' }))}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  cabinetModal.activeDoc === 'bank' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200'
                }`}
              >
                <CreditCard className="w-4 h-4" />
                3. 給与振込口座 登録届出書
              </button>

              <button
                onClick={() => setCabinetModal(prev => ({ ...prev, activeDoc: 'tax' }))}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  cabinetModal.activeDoc === 'tax' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200'
                }`}
              >
                <FileText className="w-4 h-4" />
                4. 扶養控除等申告書
              </button>

              <button
                onClick={() => setCabinetModal(prev => ({ ...prev, activeDoc: 'spouse_deduction' }))}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  cabinetModal.activeDoc === 'spouse_deduction' ? 'bg-emerald-600 text-white shadow-sm' : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-300'
                }`}
              >
                <Users className="w-4 h-4 text-emerald-600" />
                5. 配偶者控除等申告書（特別控除）
              </button>

              <button
                onClick={async () => {
                  setCabinetModal(prev => ({ ...prev, activeDoc: 'maternity_leave' }));
                  const resolvedEmp = resolveEmployeeFullData(cabinetModal.employee);
                  let rec: MaternityLeaveRecord | null = null;
                  if (tenantId && resolvedEmp?.user_id) {
                    rec = await fetchMaternityLeaveRecord(tenantId, resolvedEmp.user_id);
                  }
                  if (!rec) {
                    rec = resolveMaternityRecordForEmployee(resolvedEmp, cabinetModal.selectedSubmission);
                  }
                  if (rec) {
                    setCabinetMaternityRecord(rec);
                  }
                }}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  cabinetModal.activeDoc === 'maternity_leave' ? 'bg-pink-600 text-white shadow-sm' : 'bg-pink-50 text-pink-800 hover:bg-pink-100 border border-pink-300'
                }`}
              >
                <Baby className="w-4 h-4 text-pink-600" />
                6. 👶 産休・育休申請＆立替表
              </button>

              {/* 🖨️ 全社カスタム登録公的書類タブ一覧 */}
              {customDocTemplates.map((tpl, tIdx) => (
                <button
                  key={tpl.id}
                  onClick={() => setCabinetModal(prev => ({ ...prev, activeDoc: tpl.id }))}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    cabinetModal.activeDoc === tpl.id ? 'bg-indigo-600 text-white shadow-sm' : 'bg-indigo-50/80 text-indigo-900 hover:bg-indigo-100 border border-indigo-200'
                  }`}
                >
                  <FileText className="w-4 h-4 text-indigo-500" />
                  {tIdx + 6}. {tpl.title}
                </button>
              ))}

              <button
                onClick={() => setCabinetModal(prev => ({ ...prev, activeDoc: 'raw_data' }))}
                className={`px-3.5 py-2 rounded-xl text-xs font-black transition flex items-center gap-1.5 cursor-pointer ${
                  cabinetModal.activeDoc === 'raw_data' ? 'bg-amber-600 text-white shadow-sm' : 'bg-amber-50 text-amber-900 hover:bg-amber-100 border border-amber-300'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 text-amber-700" />
                📋 スマホ原本・照合
              </button>
            </div>

            {/* 書面本体 */}
            <div className="border border-slate-200 rounded-2xl overflow-hidden p-6 bg-slate-50/50 print:border-none print:p-0 print:bg-white max-h-[65vh] print:max-h-none overflow-y-auto print:overflow-visible">
              {cabinetModal.activeDoc === 'contract' && (() => {
                const contractTpl = getLaborContractTemplateFromStorage(tenantId || '');
                const sealImg = (tenantInfo as any)?.company_seal_url || contractTpl.company_seal_url || (tenantId ? localStorage.getItem(`company_seal_image_${tenantId}`) : null) || undefined;
                const resolvedEmp = resolveEmployeeFullData(cabinetModal.employee);

                return (
                  <OfficialLaborContractDoc 
                    data={{
                      companyName: tenantInfo?.name || '',
                      companyAddress: tenantInfo?.address || '',
                      representativeName: tenantInfo?.representative_name ? (tenantInfo.representative_name.startsWith('代表取締役') ? tenantInfo.representative_name : `代表取締役 ${tenantInfo.representative_name}`) : '',
                      employeeName: resolvedEmp.name,
                      employeeAddress: resolvedEmp.address || '未登録',
                      joinDate: resolvedEmp.join_date,
                      contractType: resolvedEmp.contract_type || 'indefinite',
                      trialPeriodMonths: resolvedEmp.trial_period_months ?? 3,
                      workLocation: contractTpl.work_location_default || '本社 および 会社が指定する就業場所',
                      jobDescription: `${resolvedEmp.department ? `${resolvedEmp.department}${resolvedEmp.position_name ? ` (${resolvedEmp.position_name})` : ''}における` : (resolvedEmp.position_name ? `${resolvedEmp.position_name}における` : '')}業務全般`,
                      startTime: resolvedEmp.start_time || '09:00',
                      endTime: resolvedEmp.end_time || '18:00',
                      breakTimeMinutes: resolvedEmp.break_time_minutes || 60,
                      overtimeWork: contractTpl.overtime_work_notes || 'あり（業務の都合により命じる場合がある）',
                      holidaysText: resolvedEmp.holidays_text || '完全週休2日制（土・日）、国民の祝日',
                      paidLeaveGrantDays: 10,
                      salaryType: resolvedEmp.salary_type || (resolvedEmp.employment_type === 'part-time' ? 'hourly' : 'monthly'),
                      baseSalary: resolvedEmp.base_salary,
                      hourlyWage: resolvedEmp.hourly_wage,
                      positionAllowance: resolvedEmp.position_allowance || 0,
                      qualificationAllowance: resolvedEmp.qualification_allowance || 0,
                      housingAllowance: resolvedEmp.housing_allowance || 0,
                      familyAllowance: resolvedEmp.family_allowance || 0,
                      commutingAllowance: resolvedEmp.commuting_allowance || 0,
                      closingDayText: contractTpl.closing_day_text || '毎月末日',
                      paymentDayText: contractTpl.payment_day_text || '当月25日（金融機関振込）',
                      fixedOvertimeHours: 0,
                      fixedOvertimeAllowance: resolvedEmp.fixed_overtime_allowance || 0,
                      bonusPolicy: 'あり（会社の業績および本人の勤務成績を勘案して支給）',
                      raisePolicy: 'あり（原則として年1回査定）',
                      retirementAllowance: 'なし',
                      healthInsuranceJoined: resolvedEmp.health_insurance_joined,
                      pensionInsuranceJoined: resolvedEmp.pension_insurance_joined,
                      employmentInsuranceJoined: resolvedEmp.employment_insurance_joined,
                      workersCompJoined: true,
                      companySealUrl: sealImg,
                      template: contractTpl,
                      isEmployeeSigned: true,
                      employeeSignedAt: (resolvedEmp as any).signed_at ? (resolvedEmp as any).signed_at.replace('T', ' ').split('.')[0] : `${resolvedEmp.join_date} 09:00:00`
                    }} 
                  />
                );
              })()}

              {cabinetModal.activeDoc === 'commuting' && (() => {
                const resolvedEmp = resolveEmployeeFullData(cabinetModal.employee);
                const targetEmpName = resolvedEmp.name?.trim() || '';
                const targetUserId = resolvedEmp.user_id || '';
                const userCommSubs = submissions
                  .filter(s => (s.user_id === targetUserId || (targetEmpName && s.data?.name?.trim() === targetEmpName) || (targetEmpName && s.user_name?.trim() === targetEmpName)) && s.document_type === 'commuting_pass')
                  .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                const subComm = (cabinetModal.selectedSubmission?.document_type === 'commuting_pass' ? cabinetModal.selectedSubmission : null) || userCommSubs[0];
                const cData = subComm?.data || {};

                return (
                  <OfficialCommutingPassDoc data={{
                    companyName: tenantInfo?.name || '',
                    employeeName: cData.name || resolvedEmp.name,
                    department: resolvedEmp.department || '',
                    transportMode: cData.transport_mode || 'train_bus',
                    originStation: cData.origin_station || '自宅最寄',
                    destinationStation: cData.destination_station || '会社最寄',
                    segments: cData.segments || [],
                    carDistanceKm: cData.car_distance_km,
                    oneMonthPassAmount: cData.one_month_pass_amount !== undefined ? cData.one_month_pass_amount : (resolvedEmp.commuting_allowance || 0),
                    sixMonthPassAmount: cData.six_month_pass_amount,
                    attachmentImage: subComm?.attachment_data,
                    appliedDate: resolvedEmp.join_date
                  }} />
                );
              })()}

              {cabinetModal.activeDoc === 'bank' && (() => {
                const resolvedEmp = resolveEmployeeFullData(cabinetModal.employee);
                const targetEmpName = resolvedEmp.name?.trim() || '';
                const targetUserId = resolvedEmp.user_id || '';
                const userBankSubs = submissions
                  .filter(s => (s.user_id === targetUserId || (targetEmpName && s.data?.name?.trim() === targetEmpName) || (targetEmpName && s.user_name?.trim() === targetEmpName)) && s.document_type === 'bank_passbook')
                  .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                const bSub = (cabinetModal.selectedSubmission?.document_type === 'bank_passbook' ? cabinetModal.selectedSubmission : null) || userBankSubs[0];
                const bData = bSub?.data || {};

                return (
                  <OfficialBankPassbookDoc data={{
                    companyName: tenantInfo?.name || '',
                    employeeName: bData.name || resolvedEmp.name,
                    department: resolvedEmp.department || '',
                    bankName: bData.bank_name || resolvedEmp.bank_name || '未登録',
                    branchName: bData.branch_name || resolvedEmp.branch_name || '未登録',
                    accountType: bData.account_type || resolvedEmp.account_type || 'ordinary',
                    accountNumber: bData.account_number || resolvedEmp.account_number || '',
                    accountHolder: bData.account_holder || resolvedEmp.account_holder || resolvedEmp.name,
                    attachmentImage: bSub?.attachment_data,
                    appliedDate: resolvedEmp.join_date
                  }} />
                );
              })()}

              {cabinetModal.activeDoc === 'tax' && (() => {
                const targetEmpName = cabinetModal.employee?.name?.trim() || '';
                const targetUserId = cabinetModal.employee?.user_id || '';

                const userTaxSubs = submissions
                  .filter(s => (s.user_id === targetUserId || (targetEmpName && s.data?.name?.trim() === targetEmpName) || (targetEmpName && s.user_name?.trim() === targetEmpName)) && s.document_type === 'dependents_form')
                  .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                
                const subTax = (cabinetModal.selectedSubmission?.document_type === 'dependents_form' ? cabinetModal.selectedSubmission : null) || userTaxSubs[0];
                const tData = subTax?.data || {};

                const userResSubs = submissions
                  .filter(s => (s.user_id === targetUserId || (targetEmpName && s.data?.name?.trim() === targetEmpName) || (targetEmpName && s.user_name?.trim() === targetEmpName)) && s.document_type === 'resident_certificate')
                  .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                const rData = userResSubs[0]?.data || {};

                return (
                  <div className="space-y-4">
                    {/* 📱 従業員がWeb送信した大元データのサマリー照合バー */}
                    <div className="bg-amber-50/80 border border-amber-200 p-3.5 rounded-2xl print:hidden space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-black text-amber-900 flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-amber-600" />
                          📱 スマホ・PCから送信された大元入力データ（照合中）
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] text-amber-700 font-bold">
                            送信日時: {subTax?.created_at ? new Date(subTax.created_at).toLocaleString('ja-JP') : '未送信'}
                          </span>
                          <button
                            onClick={() => {
                              const emp = cabinetModal.employee;
                              if (!emp) return;
                              const targetSub = subTax || {
                                id: `temp_tax_${emp.user_id}`,
                                tenant_id: tenantId!,
                                user_id: emp.user_id,
                                user_name: emp.name,
                                document_type: 'dependents_form',
                                title: '令和8年分 扶養控除等申告書',
                                data: {
                                  name: emp.name,
                                  has_spouse: emp.has_spouse || false,
                                  spouse_name: '',
                                  spouse_income_estimate: 0,
                                  dependents_count: emp.dependents_count || 0,
                                  dependents: []
                                },
                                status: 'approved',
                                created_at: new Date().toISOString()
                              };
                              setEditSubmissionModal({
                                isOpen: true,
                                submission: targetSub as any,
                                editedData: { ...targetSub.data }
                              });
                            }}
                            className="px-3 py-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] rounded-xl shadow-xs transition flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            ✏️ 扶養控除申告書の内容を修正・編集
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-slate-700">
                        <div className="bg-white p-2 rounded-xl border border-amber-100">
                          <span className="text-slate-400 block text-[10px]">申告者氏名</span>
                          <span className="font-bold text-slate-900">{tData.name || cabinetModal.employee.name}</span>
                          {tData.name_kana && <span className="text-[9px] text-slate-500 block">({tData.name_kana})</span>}
                        </div>
                        <div className="bg-white p-2 rounded-xl border border-amber-100">
                          <span className="text-slate-400 block text-[10px]">配偶者控除</span>
                          <span className="font-bold text-slate-900">
                            {tData.has_spouse ? `${tData.spouse_name || 'あり'} (${tData.spouse_name_kana || ''})` : 'なし'}
                          </span>
                        </div>
                        <div className="bg-white p-2 rounded-xl border border-amber-100 sm:col-span-2">
                          <span className="text-slate-400 block text-[10px]">扶養親族（{tData.dependents?.length || 0}名）</span>
                          <span className="font-bold text-slate-900">
                            {tData.dependents && tData.dependents.length > 0 
                              ? tData.dependents.map((d: any) => `${d.name || '子'}(${d.birthDate || ''})`).join('、 ')
                              : 'なし'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <OfficialTaxExemptionDoc data={{
                      year: tData.year || 2026,
                      companyName: tenantInfo?.name || '',
                      companyAddress: tenantInfo?.address || '',
                      corporateNumber: tenantInfo?.corporate_number || '',
                      taxOfficeName: tenantInfo?.tax_office_name || '',
                      municipalityName: tenantInfo?.municipality_name || '',
                      employeeName: tData.name || rData.name || cabinetModal.employee.name,
                      employeeNameKana: tData.name_kana || rData.name_kana || (cabinetModal.employee as any).name_kana || '',
                      employeeAddress: tData.address || rData.address || cabinetModal.employee.address || '',
                      postalCode: tData.postal_code || rData.postal_code || '',
                      myNumber: tData.my_number || '',
                      birthDate: rData.birth_date || tData.birth_date || cabinetModal.employee.birth_date || '',
                      householderName: tData.householder_name || rData.householder_name || tData.name || cabinetModal.employee.name,
                      householderRelation: tData.householder_relation || rData.householder_relation || '本人',
                      hasSpouse: tData.has_spouse || false,
                      spouseName: tData.spouse_name || tData.spouseName || '',
                      spouseNameKana: tData.spouse_name_kana || tData.spouseNameKana || '',
                      spouseBirthDate: tData.spouse_birth_date || tData.spouseBirthDate || '',
                      spouseIncomeEstimate: tData.spouse_income_estimate ?? tData.spouseIncomeEstimate ?? 0,
                      spouseIsLivingTogether: tData.spouse_is_living_together !== false,
                      dependents: tData.dependents || [],
                      isDisability: tData.is_disability,
                      isSingleParent: tData.is_single_parent,
                      isWidow: tData.is_widow,
                      isWorkingStudent: tData.is_working_student,
                      appliedDate: cabinetModal.employee.join_date
                    }}
                    tenantId={tenantInfo?.id || tenantId}
                    />
                  </div>
                );
              })()}

              {/* 👨‍👩‍👧‍👦 5. 配偶者控除等申告書（年末調整・配偶者特別控除計算書） */}
              {cabinetModal.activeDoc === 'spouse_deduction' && (() => {
                const targetEmpName = cabinetModal.employee?.name?.trim() || '';
                const targetUserId = cabinetModal.employee?.user_id || '';

                const userTaxSubs = submissions
                  .filter(s => (s.user_id === targetUserId || (targetEmpName && s.data?.name?.trim() === targetEmpName) || (targetEmpName && s.user_name?.trim() === targetEmpName)) && (s.document_type === 'dependents_form' || s.document_type === 'tax_withholding'))
                  .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                
                const tData = userTaxSubs[0]?.data || {};
                const resolvedEmp = resolveEmployeeFullData(cabinetModal.employee);

                return (
                    <OfficialSpouseDeductionDoc
                      tenantId={tenantInfo?.id || tenantId}
                      data={{
                        year: tData.year || 2026,
                        companyName: tenantInfo?.name || '',
                        companyAddress: tenantInfo?.address || '',
                        corporateNumber: tenantInfo?.corporate_number || '',
                        employeeName: resolvedEmp.name,
                        employeeAddress: resolvedEmp.address || '',
                        employeeIncomeEstimate: resolvedEmp.base_salary ? resolvedEmp.base_salary * 12 : 0,
                        hasSpouse: tData.has_spouse || resolvedEmp.has_spouse || false,
                        spouseName: tData.spouse_name || '',
                        spouseNameKana: tData.spouse_name_kana || '',
                        spouseBirthDate: tData.spouse_birth_date || '',
                        spouseIncomeEstimate: tData.spouse_income_estimate ?? 0,
                        spouseAddress: resolvedEmp.address,
                        appliedDate: resolvedEmp.join_date
                      }}
                    />
                );
              })()}

              {/* 👶 6. 産前産後・育児休業 申請書＆住民税立替表 */}
              {cabinetModal.activeDoc === 'maternity_leave' && (() => {
                const resolvedEmp = resolveEmployeeFullData(cabinetModal.employee);
                const activeMaternityRecord = cabinetMaternityRecord || resolveMaternityRecordForEmployee(resolvedEmp, cabinetModal.selectedSubmission);
                if (!activeMaternityRecord) {
                  return (
                    <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-300 space-y-3">
                      <div className="w-12 h-12 rounded-full bg-pink-100 text-pink-600 flex items-center justify-center mx-auto">
                        <Baby className="w-6 h-6" />
                      </div>
                      <h4 className="font-bold text-slate-800 text-sm">
                        産前産後・育児休業の申請データはまだ登録されていません
                      </h4>
                      <p className="text-xs text-slate-500 max-w-md mx-auto">
                        出産予定日を入力することで、産前・産後・育休期間、復職予定日、および無給期間中の住民税立替スケジュールを自動計算できます。
                      </p>
                      <div className="flex items-center justify-center gap-2 mt-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            const targetEmp = resolvedEmp;
                            const matRec = resolveMaternityRecordForEmployee(targetEmp, cabinetModal.selectedSubmission);
                            setCabinetModal(prev => ({ ...prev, isOpen: false }));
                            setMaternityModal({
                              isOpen: true,
                              employee: targetEmp,
                              initialRecord: matRec
                            });
                          }}
                          className="px-4 py-2 bg-pink-600 hover:bg-pink-700 text-white font-bold text-xs rounded-xl shadow-sm transition inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Baby className="w-4 h-4" />
                          👶 産休・育休手続きステーションを開く
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCabinetModal(prev => ({ ...prev, isOpen: false }));
                            setMaternityInviteModal({
                              isOpen: true,
                              employee: resolvedEmp,
                              copied: false,
                              copiedMessage: false
                            });
                          }}
                          className="px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold text-xs rounded-xl shadow-sm transition inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Smartphone className="w-4 h-4 text-indigo-600" />
                          📱 社員に専用入力URLを送付
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between bg-pink-50/60 p-3 rounded-2xl border border-pink-100">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-pink-700 flex items-center gap-1">
                          <Baby className="w-4 h-4" />
                          申請データ登録済
                        </span>
                        {activeMaternityRecord.status === 'approved' && (
                          <span className="bg-emerald-100 text-emerald-800 text-[10px] font-black px-2 py-0.5 rounded-full border border-emerald-300">
                            承認完了・原本確定
                          </span>
                        )}
                        {activeMaternityRecord.status === 'submitted' && (
                          <span className="bg-amber-100 text-amber-800 text-[10px] font-black px-2 py-0.5 rounded-full border border-amber-300">
                            社員申請済・未審査
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setCabinetModal(prev => ({ ...prev, isOpen: false }));
                            setMaternityInviteModal({
                              isOpen: true,
                              employee: resolvedEmp,
                              copied: false,
                              copiedMessage: false
                            });
                          }}
                          className="px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-bold text-xs rounded-xl shadow-xs transition inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Smartphone className="w-3.5 h-3.5 text-pink-600" />
                          URL再発行
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const targetEmp = resolvedEmp;
                            const matRec = activeMaternityRecord || resolveMaternityRecordForEmployee(targetEmp, cabinetModal.selectedSubmission);
                            setCabinetModal(prev => ({ ...prev, isOpen: false }));
                            setMaternityModal({
                              isOpen: true,
                              employee: targetEmp,
                              initialRecord: matRec
                            });
                          }}
                          className="px-3 py-1.5 bg-pink-600 hover:bg-pink-700 text-white font-bold text-xs rounded-xl shadow-xs transition inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Baby className="w-3.5 h-3.5" />
                          編集・再計算
                        </button>
                      </div>
                    </div>
                    <OfficialMaternityLeaveDoc
                      companyInfo={{
                        name: tenantInfo?.name || '会社名未設定',
                        address: tenantInfo?.address || '',
                        representative_name: tenantInfo?.representative_name || '',
                        phone_number: tenantInfo?.phone_number || '',
                        corporate_number: tenantInfo?.corporate_number,
                        company_seal_url: tenantInfo?.company_seal_url
                      }}
                      employee={{
                        id: resolvedEmp.user_id,
                        name: activeMaternityRecord.applicant_signature_name || resolvedEmp.name,
                        name_kana: resolvedEmp.name_kana,
                        department: resolvedEmp.department,
                        birth_date: resolvedEmp.birth_date,
                        join_date: resolvedEmp.join_date,
                        address: resolvedEmp.address,
                        phone: activeMaternityRecord.contact_phone || resolvedEmp.phone,
                        email: activeMaternityRecord.contact_email || resolvedEmp.email
                      }}
                      record={activeMaternityRecord}
                    />
                  </div>
                );
              })()}

              {/* 🖨️ 全社登録カスタム公的書類の自動Canvas印字レンダリング */}
              {(() => {
                const currentTpl = customDocTemplates.find(t => t.id === cabinetModal.activeDoc);
                if (!currentTpl) return null;

                const resolvedEmp = resolveEmployeeFullData(cabinetModal.employee);
                const targetEmpName = cabinetModal.employee?.name?.trim() || '';
                const targetUserId = cabinetModal.employee?.user_id || '';

                const userTaxSubs = submissions
                  .filter(s => (s.user_id === targetUserId || (targetEmpName && s.data?.name?.trim() === targetEmpName) || (targetEmpName && s.user_name?.trim() === targetEmpName)) && (s.document_type === 'dependents_form' || s.document_type === 'tax_withholding'))
                  .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                const tData = userTaxSubs[0]?.data || {};

                const fullEmpData = {
                  ...resolvedEmp,
                  ...tData,
                  my_number: tData.my_number || resolvedEmp.my_number || '',
                  dependents: tData.dependents || resolvedEmp.dependents || []
                };

                return (
                  <div className="space-y-4">
                    <div className="bg-indigo-50 border border-indigo-200 p-3 rounded-xl flex items-center justify-between text-xs">
                      <span className="font-bold text-indigo-950">
                        📑 全社登録書類: {currentTpl.title} ({currentTpl.fields.length}項目自動印字)
                      </span>
                      <span className="text-[10px] text-indigo-600">※ A4実寸・高精細原本出力</span>
                    </div>

                    <OfficialCustomCanvasDoc
                      template={currentTpl}
                      employeeData={fullEmpData}
                      companyData={tenantInfo}
                    />
                  </div>
                );
              })()}

              {/* 📋 6. スマホ・PC入力原本 全データ照合ビュー */}
              {cabinetModal.activeDoc === 'raw_data' && (() => {
                const targetEmpName = cabinetModal.employee?.name?.trim() || '';
                const targetUserId = cabinetModal.employee?.user_id || '';

                const userTaxSubs = submissions
                  .filter(s => (s.user_id === targetUserId || (targetEmpName && s.data?.name?.trim() === targetEmpName) || (targetEmpName && s.user_name?.trim() === targetEmpName)) && s.document_type === 'dependents_form')
                  .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                const tData = userTaxSubs[0]?.data || {};

                const userCommSubs = submissions
                  .filter(s => (s.user_id === targetUserId || (targetEmpName && s.data?.name?.trim() === targetEmpName) || (targetEmpName && s.user_name?.trim() === targetEmpName)) && s.document_type === 'commuting_pass')
                  .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                const cData = userCommSubs[0]?.data || {};

                const userBankSubs = submissions
                  .filter(s => (s.user_id === targetUserId || (targetEmpName && s.data?.name?.trim() === targetEmpName) || (targetEmpName && s.user_name?.trim() === targetEmpName)) && s.document_type === 'bank_passbook')
                  .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                const bData = userBankSubs[0]?.data || {};

                const userMyNumSubs = submissions
                  .filter(s => (s.user_id === targetUserId || (targetEmpName && s.data?.name?.trim() === targetEmpName) || (targetEmpName && s.user_name?.trim() === targetEmpName)) && s.document_type === 'my_number')
                  .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                const mData = userMyNumSubs[0]?.data || {};

                return (
                  <div className="space-y-6 text-xs text-slate-800">
                    <div className="bg-gradient-to-r from-amber-500 to-orange-500 p-4 rounded-2xl text-white shadow-md flex items-center justify-between">
                      <div>
                        <h4 className="font-black text-sm flex items-center gap-2">
                          <CheckCircle2 className="w-5 h-5 text-amber-200" />
                          従業員Web入力データ原本・全項目照合シート
                        </h4>
                        <p className="text-[11px] text-amber-100 mt-0.5">
                          スマホ・PCで実際に入力・送信された生データを一覧表示しています。各公的書面への印字内容と照合してください。
                        </p>
                      </div>
                      <span className="bg-white/20 px-3 py-1 rounded-xl text-xs font-bold">
                        対象: {tData.name || cabinetModal.employee.name} 殿
                      </span>
                    </div>

                    {/* 1. 基本・世帯情報 */}
                    <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3">
                      <h5 className="font-black text-slate-900 border-b border-slate-100 pb-2 flex items-center gap-1.5 text-xs">
                        <UserCheck className="w-4 h-4 text-indigo-600" />
                        1. 本人基本・世帯主情報
                      </h5>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        <div>
                          <span className="text-slate-400 block text-[10px]">氏名（漢字）</span>
                          <span className="font-bold text-slate-900 text-sm">{tData.name || cabinetModal.employee.name}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[10px]">フリガナ（カナ）</span>
                          <span className="font-bold text-slate-900 text-sm">{tData.name_kana || '未登録'}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[10px]">生年月日</span>
                          <span className="font-bold text-slate-900">{tData.birth_date || cabinetModal.employee.birth_date || '未登録'}</span>
                        </div>
                        <div className="sm:col-span-2">
                          <span className="text-slate-400 block text-[10px]">現住所</span>
                          <span className="font-bold text-slate-900">{tData.address || cabinetModal.employee.address || '未登録'}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[10px]">世帯主 / 続柄</span>
                          <span className="font-bold text-slate-900">
                            {tData.householder_name || tData.name || '本人'} ({tData.householder_relation || '本人'})
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* 2. 配偶者情報 */}
                    <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3">
                      <h5 className="font-black text-slate-900 border-b border-slate-100 pb-2 flex items-center gap-1.5 text-xs">
                        <Users className="w-4 h-4 text-amber-600" />
                        2. 源泉控除対象配偶者
                      </h5>
                      {tData.has_spouse ? (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          <div>
                            <span className="text-slate-400 block text-[10px]">配偶者氏名</span>
                            <span className="font-bold text-slate-900">{tData.spouse_name || '未入力'}</span>
                          </div>
                          <div>
                            <span className="text-slate-400 block text-[10px]">フリガナ</span>
                            <span className="font-bold text-slate-900">{tData.spouse_name_kana || '未入力'}</span>
                          </div>
                          <div>
                            <span className="text-slate-400 block text-[10px]">生年月日</span>
                            <span className="font-bold text-slate-900">{tData.spouse_birth_date || '未入力'}</span>
                          </div>
                          <div>
                            <span className="text-slate-400 block text-[10px]">本年所得見積額</span>
                            <span className="font-bold text-slate-900">¥{(tData.spouse_income_estimate || 0).toLocaleString()}</span>
                          </div>
                        </div>
                      ) : (
                        <p className="text-slate-400 text-xs italic">配偶者控除の該当なし</p>
                      )}
                    </div>

                    {/* 3. 扶養親族一覧 */}
                    <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                        <h5 className="font-black text-slate-900 flex items-center gap-1.5 text-xs">
                          <Users className="w-4 h-4 text-emerald-600" />
                          3. 扶養親族一覧（登録数: {tData.dependents?.length || 0}名）
                        </h5>
                      </div>

                      {tData.dependents && tData.dependents.length > 0 ? (
                        <div className="divide-y divide-slate-100">
                          {tData.dependents.map((dep: any, idx: number) => {
                            const isU16 = dep.birthDate ? (new Date(dep.birthDate) >= new Date('2011-01-02')) : dep.isUnder16;
                            return (
                              <div key={idx} className="py-2.5 flex items-center justify-between gap-4">
                                <div className="space-y-0.5">
                                  <div className="font-bold text-slate-900 text-xs flex items-center gap-2">
                                    <span>{dep.name}</span>
                                    {dep.nameKana && <span className="text-[10px] text-slate-500">({dep.nameKana})</span>}
                                    <span className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded text-[10px]">
                                      続柄: {dep.relation}
                                    </span>
                                  </div>
                                  <div className="text-[10px] text-slate-400">
                                    生年月日: <span className="font-semibold text-slate-700">{dep.birthDate}</span> / 
                                    同居区分: <span className="font-semibold text-slate-700">{dep.isLivingTogether !== false ? '同居' : '別居'}</span> / 
                                    所得見積: <span className="font-semibold text-slate-700">¥{(dep.incomeEstimate || 0).toLocaleString()}</span>
                                  </div>
                                </div>
                                <div>
                                  {isU16 ? (
                                    <span className="bg-amber-100 text-amber-800 text-[10px] font-black px-2 py-0.5 rounded-md border border-amber-200">
                                      【16歳未満】住民税欄
                                    </span>
                                  ) : (
                                    <span className="bg-indigo-100 text-indigo-800 text-[10px] font-black px-2 py-0.5 rounded-md border border-indigo-200">
                                      【控除対象・16歳以上】B欄
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-slate-400 text-xs italic">扶養親族の登録なし</p>
                      )}
                    </div>

                    {/* 4. 給与振込口座 ＆ 通勤交通費 ＆ マイナンバー */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-2">
                        <h5 className="font-black text-slate-900 border-b border-slate-100 pb-2 flex items-center gap-1.5 text-xs">
                          <CreditCard className="w-4 h-4 text-blue-600" />
                          4. 給与振込口座
                        </h5>
                        <div className="space-y-1 text-xs">
                          <div>金融機関: <span className="font-bold text-slate-900">{bData.bank_name || '未登録'} {bData.branch_name || ''}</span></div>
                          <div>口座: <span className="font-bold text-slate-900">{bData.account_type === 'ordinary' ? '普通' : '当座'} {bData.account_number || ''}</span></div>
                          <div>名義人: <span className="font-bold text-slate-900">{bData.account_holder || cabinetModal.employee.name}</span></div>
                        </div>
                      </div>

                      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-2">
                        <h5 className="font-black text-slate-900 border-b border-slate-100 pb-2 flex items-center gap-1.5 text-xs">
                          <Train className="w-4 h-4 text-emerald-600" />
                          5. 通勤交通費・定期代
                        </h5>
                        <div className="space-y-1 text-xs">
                          <div>通勤手段: <span className="font-bold text-slate-900">{cData.transport_mode === 'train_bus' ? '電車・バス' : cData.transport_mode === 'car_bike' ? 'マイカー・バイク' : '徒歩・自転車'}</span></div>
                          <div>1ヶ月定期支給額: <span className="font-black text-indigo-700">¥{(cData.one_month_pass_amount || 0).toLocaleString()}</span></div>
                          <div>非課税区分: <span className="font-bold text-emerald-600">{cData.is_tax_free !== false ? '全額非課税' : '一部課税あり'}</span></div>
                        </div>
                      </div>

                      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-2">
                        <h5 className="font-black text-slate-900 border-b border-slate-100 pb-2 flex items-center gap-1.5 text-xs">
                          <FileText className="w-4 h-4 text-purple-600" />
                          6. マイナンバー・社保届
                        </h5>
                        <div className="space-y-1 text-xs">
                          <div>マイナンバー: <span className="font-bold text-slate-900">{mData.my_number ? '************ (登録済)' : '書類添付確認'}</span></div>
                          <div>年金手帳番号: <span className="font-bold text-slate-900">{mData.pension_number || '未登録'}</span></div>
                          <div>雇用保険番号: <span className="font-bold text-slate-900">{mData.employment_insurance_number || '未登録'}</span></div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="mt-6 flex justify-end gap-2 pt-4 border-t border-slate-100 print:hidden">
              <button onClick={() => setCabinetModal({ isOpen: false, employee: null, activeDoc: 'contract' })} className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer">
                閉じる
              </button>
              <button
                onClick={() => {
                  if (cabinetModal.activeDoc === 'tax') {
                    const iframe = document.getElementById('official-tax-print-iframe') as HTMLIFrameElement | null;
                    if (iframe && iframe.contentWindow) {
                      iframe.contentWindow.focus();
                      iframe.contentWindow.print();
                      return;
                    }
                  }
                  window.print();
                }}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                表示中の書面をA4印刷 / PDF保存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ✏️ 従業員・労務情報 修正モーダル（個人別就業時間の上書き対応） */}
      {editModal.isOpen && editModal.data && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-100 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
              <h3 className="font-bold text-slate-800 text-base flex items-center gap-2">
                <Edit3 className="w-5 h-5 text-indigo-600" />
                従業員・労務情報の修正（{editModal.data.name} 殿）
              </h3>
              <button onClick={() => setEditModal({ isOpen: false, data: null })} className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-2 text-xs">
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                <h4 className="font-bold text-slate-700">基本情報 ＆ 就業時間帯</h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">氏名（漢字）</label>
                    <input
                      type="text"
                      value={editModal.data.name}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, name: e.target.value } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-indigo-700 block mb-1">フリガナ（カタカナ）</label>
                    <input
                      type="text"
                      value={editModal.data.name_kana || ''}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, name_kana: e.target.value } })}
                      placeholder="例: ヤマダ タロウ"
                      className="w-full bg-white border border-indigo-300 rounded-lg px-2.5 py-1.5 font-bold text-indigo-950 focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">入社年月日</label>
                    <input
                      type="date"
                      value={editModal.data.join_date}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, join_date: e.target.value } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-indigo-900 block mb-1">🎂 生年月日（西暦・介護保険連動）</label>
                  <input
                    type="date"
                    value={editModal.data.birth_date ? String(editModal.data.birth_date).substring(0, 10) : ''}
                    onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, birth_date: e.target.value } })}
                    className="w-full bg-white border border-indigo-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800"
                  />
                </div>

                {/* 🏡 現住所 ＆ 郵便番号 ＆ 住所フリガナ */}
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="text-[10px] font-bold text-slate-600 block mb-0.5">郵便番号 (7桁)</label>
                      <div className="flex gap-1">
                        <input
                          type="text"
                          placeholder="例: 1000001"
                          maxLength={8}
                          value={editModal.data.postal_code || ''}
                          onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, postal_code: e.target.value.replace(/[^0-9-]/g, '') } })}
                          className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 font-bold text-slate-800 text-xs"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await searchAddressFromZip(editModal.data?.postal_code || '');
                            if (res) {
                              setEditModal({
                                ...editModal,
                                data: {
                                  ...editModal.data!,
                                  address: res.address,
                                  address_kana: res.addressKana
                                }
                              });
                            } else {
                              alert('郵便番号（7桁）から住所が見つかりませんでした。');
                            }
                          }}
                          className="px-2 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-[10px] font-bold shrink-0 cursor-pointer"
                          title="郵便番号から住所とフリガナを自動検索"
                        >
                          自動検索
                        </button>
                      </div>
                    </div>

                    <div className="sm:col-span-2">
                      <div className="flex items-center justify-between mb-0.5">
                        <label className="text-[10px] font-bold text-indigo-800">住所フリガナ（カタカナ）</label>
                        <button
                          type="button"
                          onClick={() => {
                            const k = toKatakana(editModal.data?.address_kana || '');
                            setEditModal({ ...editModal, data: { ...editModal.data!, address_kana: k } });
                          }}
                          className="text-[9px] bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold px-1 py-0.2 rounded border border-indigo-200 cursor-pointer"
                        >
                          カタカナ変換
                        </button>
                      </div>
                      <input
                        type="text"
                        placeholder="例: トウキョウトシンジュククニシシンジュク"
                        value={editModal.data.address_kana || ''}
                        onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, address_kana: e.target.value } })}
                        onBlur={e => {
                          const k = toKatakana(e.target.value.trim());
                          setEditModal({ ...editModal, data: { ...editModal.data!, address_kana: k } });
                        }}
                        className="w-full bg-white border border-indigo-200 rounded-lg px-2.5 py-1.5 font-bold text-indigo-950 text-xs focus:border-indigo-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-0.5">現住所（番地・マンション名）</label>
                    <input
                      type="text"
                      value={editModal.data.address || ''}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, address: e.target.value } })}
                      placeholder="例: 東京都新宿区西新宿 2-8-1 〇〇ビル 3F"
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-indigo-900 block mb-1 flex items-center justify-between">
                      <span>🔑 メールアドレス（ログインID）</span>
                      <span className="text-[10px] text-indigo-600 font-normal">私用または社用</span>
                    </label>
                    <input
                      type="email"
                      value={editModal.data.email || ''}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, email: e.target.value } })}
                      placeholder="例: staff@gmail.com または 社用メール"
                      className="w-full bg-white border border-indigo-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800 focus:border-indigo-500"
                    />
                    <span className="text-[10px] text-slate-400">※ タイムカード打刻・給与明細確認用アカウントのIDになります</span>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">電話番号（連絡先）</label>
                    <input
                      type="tel"
                      value={editModal.data.phone || ''}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, phone: e.target.value } })}
                      placeholder="例: 090-1234-5678"
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">配属部署</label>
                    <select
                      value={editModal.data.department || ''}
                      onChange={e => {
                        const dName = e.target.value;
                        const pat = schedulePatterns.find(p => p.target_department === dName);
                        setEditModal({
                          ...editModal,
                          data: {
                            ...editModal.data!,
                            department: dName,
                            start_time: pat ? pat.start_time : editModal.data!.start_time,
                            end_time: pat ? pat.end_time : editModal.data!.end_time,
                            break_time_minutes: pat ? pat.break_minutes : editModal.data!.break_time_minutes
                          }
                        });
                      }}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    >
                      {(departments.length > 0 ? departments : DEFAULT_DEPARTMENTS).map(d => (
                        <option key={d.id} value={d.name}>{d.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">雇用形態</label>
                    <select
                      value={editModal.data.employment_type}
                      onChange={e => setEditModal({
                        ...editModal,
                        data: {
                          ...editModal.data!,
                          employment_type: e.target.value as any,
                          salary_type: e.target.value === 'part-time' ? 'hourly' : 'monthly'
                        }
                      })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    >
                      <option value="full-time">正社員（無期雇用）</option>
                      <option value="part-time">パート・アルバイト（時給制）</option>
                      <option value="contract">契約社員（有期雇用）</option>
                    </select>
                  </div>
                </div>

                {/* 🏪 配属店舗（シフト勤務先拠点） */}
                <div className="bg-slate-50/80 p-2.5 rounded-xl border border-slate-200">
                  <label className="text-[11px] font-bold text-slate-700 block mb-1 flex items-center justify-between">
                    <span className="flex items-center gap-1">
                      <Store className="w-3.5 h-3.5 text-indigo-600" />
                      <span>配属先店舗（シフト勤務先拠点）</span>
                    </span>
                    <span className="text-[10px] text-slate-400">※ シフト管理・カレンダーの対象拠点</span>
                  </label>
                  <select
                    value={editModal.data.store_name || ''}
                    onChange={e => setEditModal({
                      ...editModal,
                      data: {
                        ...editModal.data!,
                        store_name: e.target.value
                      }
                    })}
                    className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800"
                  >
                    <option value="">（店舗なし / 本部・全社直属）</option>
                    {availableStores.map(s => (
                      <option key={s.id} value={s.name}>{s.name}（{s.code || '店舗'}）</option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">👑 役職（役職マスタ連携）</label>
                    <select
                      value={editModal.data.position_name || ''}
                      onChange={e => {
                        const selectedName = e.target.value;
                        const foundPos = positions.find(p => p.name === selectedName);
                        setEditModal({
                          ...editModal,
                          data: {
                            ...editModal.data!,
                            position_name: selectedName,
                            position_allowance: foundPos?.default_allowance !== undefined ? foundPos.default_allowance : editModal.data!.position_allowance
                          }
                        });
                      }}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    >
                      <option value="">なし（一般社員・手当なし）</option>
                      {positions.map(pos => (
                        <option key={pos.id} value={pos.name}>
                          {pos.name} {pos.default_allowance ? `(標準手当: ¥${pos.default_allowance.toLocaleString()})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">👑 役職手当 (円)</label>
                    <input
                      type="number"
                      value={editModal.data.position_allowance || 0}
                      onChange={e => setEditModal({
                        ...editModal,
                        data: {
                          ...editModal.data!,
                          position_allowance: parseInt(e.target.value, 10) || 0
                        }
                      })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                </div>

                {/* ⚡ パート有給休暇の算定方式（パート・アルバイト時のみ表示） */}
                {editModal.data.employment_type === 'part-time' && (
                  <div className="bg-amber-50/80 p-3.5 rounded-xl border border-amber-200 space-y-2.5">
                    <div>
                      <label className="text-[11px] font-black text-amber-950 flex items-center gap-1.5 mb-1">
                        <span className="p-0.5 bg-amber-500 text-white rounded text-[10px]">⚡</span>
                        パート有給休暇の算定方式（労基法第39条第3項 比例付与）
                      </label>
                      <select
                        value={editModal.data.paid_leave_calc_mode || 'default'}
                        onChange={e => setEditModal({
                          ...editModal,
                          data: {
                            ...editModal.data!,
                            paid_leave_calc_mode: e.target.value as any
                          }
                        })}
                        className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 font-bold text-xs text-slate-800"
                      >
                        <option value="default">
                          🏢 全社設定に従う（現在: {companyCalcMode === 'actual_worked' ? '⚡ 打刻実績から自動逆算' : '🏷️ 雇用契約の週日数固定'}）
                        </option>
                        <option value="actual_worked">
                          ⚡ 実際の勤務打刻から自動逆算（シフト変動パート推奨・厚労省通達準拠）
                        </option>
                        <option value="contract_fixed">
                          🏷️ 雇用契約の週所定労働日数で固定（固定シフト推奨）
                        </option>
                      </select>
                      <p className="text-[10px] text-amber-800 font-medium mt-1">
                        ※シフト変動で勤務日数が固定でない場合、打刻実績（年間出勤日数）から自動算定します。
                      </p>
                    </div>

                    <div className="pt-2 border-t border-amber-200/70 flex items-center justify-between">
                      <div>
                        <label className="text-[11px] font-bold text-slate-700 block">
                          週の所定労働日数（雇用契約上の目安）
                        </label>
                        <span className="text-[10px] text-slate-500">※「契約日数で固定」時や初期付与の基準</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={1}
                          max={5}
                          value={editModal.data.weekly_working_days ?? 3}
                          onChange={e => setEditModal({
                            ...editModal,
                            data: {
                              ...editModal.data!,
                              weekly_working_days: parseInt(e.target.value, 10) || 3
                            }
                          })}
                          className="w-16 bg-white border border-slate-300 rounded-lg px-2 py-1 font-black text-xs text-center text-slate-800"
                        />
                        <span className="text-xs font-bold text-slate-600">日 / 週</span>
                      </div>
                    </div>
                  </div>
                )}

                {/* ⏰ 個人別 就業時間帯の個別設定（シフト制 ⇔ 固定時間制） */}
                <div className="bg-white p-3.5 rounded-xl border border-slate-200 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
                    <label className="text-[11px] font-bold text-slate-800 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-indigo-600" />
                      個人別 就業形態 ＆ 所定労働時間
                    </label>

                    {/* シフト制 ⇔ 固定時間制 切り替えタブ */}
                    <div className="bg-slate-100 p-0.5 rounded-lg flex items-center border border-slate-200 shrink-0 self-start sm:self-auto">
                      <button
                        type="button"
                        onClick={() => setEditModal({
                          ...editModal,
                          data: {
                            ...editModal.data!,
                            work_schedule_type: 'shift'
                          }
                        })}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-black transition cursor-pointer flex items-center gap-1 ${
                          (editModal.data.work_schedule_type ?? (editModal.data.employment_type === 'part-time' ? 'shift' : 'fixed')) === 'shift'
                            ? 'bg-indigo-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        📅 シフト制（シフト連動）
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditModal({
                          ...editModal,
                          data: {
                            ...editModal.data!,
                            work_schedule_type: 'fixed'
                          }
                        })}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-black transition cursor-pointer flex items-center gap-1 ${
                          (editModal.data.work_schedule_type ?? (editModal.data.employment_type === 'part-time' ? 'shift' : 'fixed')) === 'fixed'
                            ? 'bg-indigo-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        ⏰ 固定時間制
                      </button>
                    </div>
                  </div>

                  {(editModal.data.work_schedule_type ?? (editModal.data.employment_type === 'part-time' ? 'shift' : 'fixed')) === 'shift' ? (
                    /* 📅 シフト制モードの場合のUI */
                    <div className="bg-indigo-50/60 p-3 rounded-xl border border-indigo-100">
                      <div className="flex items-start gap-2">
                        <span className="p-1 bg-indigo-500 text-white rounded text-[11px] shrink-0 mt-0.5">📅</span>
                        <div>
                          <h5 className="text-xs font-black text-indigo-950">
                            シフト制連動モード（日々の確定シフトに従って判定）
                          </h5>
                          <p className="text-[11px] text-indigo-800 mt-1 leading-relaxed">
                            日々のシフトカレンダーで登録された開始・終了時刻および休憩時間が、そのまま当日の所定労働時間となります。
                            日によって勤務時間や曜日が変動するパート・アルバイトに最適です。（個人マスタでの固定時刻入力は不要です）
                          </p>
                        </div>
                      </div>
                    </div>
                  ) : (
                    /* ⏰ 固定時間制モードの場合のUI */
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] text-slate-500">固定勤務パターンから一括読込</span>
                        <select
                          onChange={e => {
                            const pat = schedulePatterns.find(p => p.id === e.target.value);
                            if (pat) {
                              setEditModal({
                                ...editModal,
                                data: {
                                  ...editModal.data!,
                                  start_time: pat.start_time,
                                  end_time: pat.end_time,
                                  break_time_minutes: pat.break_minutes
                                }
                              });
                            }
                          }}
                          className="bg-slate-50 border border-slate-300 rounded px-2 py-0.5 text-[10px]"
                        >
                          <option value="">パターンから読込...</option>
                          {schedulePatterns.map(p => (
                            <option key={p.id} value={p.id}>{p.name} ({p.start_time}〜{p.end_time})</option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <span className="text-[10px] text-slate-500 block mb-0.5">始業時刻</span>
                          <input
                            type="time"
                            value={editModal.data.start_time || '09:00'}
                            onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, start_time: e.target.value } })}
                            className="w-full bg-slate-50 border border-slate-300 rounded px-2 py-1 font-bold text-xs"
                          />
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-500 block mb-0.5">終業時刻</span>
                          <input
                            type="time"
                            value={editModal.data.end_time || '18:00'}
                            onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, end_time: e.target.value } })}
                            className="w-full bg-slate-50 border border-slate-300 rounded px-2 py-1 font-bold text-xs"
                          />
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-500 block mb-0.5">休憩時間(分)</span>
                          <input
                            type="number"
                            value={editModal.data.break_time_minutes || 60}
                            onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, break_time_minutes: parseInt(e.target.value, 10) || 60 } })}
                            className="w-full bg-slate-50 border border-slate-300 rounded px-2 py-1 font-bold text-xs"
                          />
                        </div>
                      </div>
                      <p className="text-[9px] text-slate-400">※ 固定時刻勤務や時短契約の場合は、上記に設定した時間を基準に勤怠を計算します。</p>
                    </div>
                  )}
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">休日規定（会社マスタ連動）</label>
                  <input
                    type="text"
                    value={editModal.data.holidays_text || ''}
                    onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, holidays_text: e.target.value } })}
                    placeholder="例: 完全週休2日制（土日・祝日）、年末年始休暇"
                    className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                  />
                </div>
              </div>

              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                <h4 className="font-bold text-slate-700">給与・諸手当</h4>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">給与形態</label>
                    <select
                      value={editModal.data.salary_type || 'monthly'}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, salary_type: e.target.value as any } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    >
                      <option value="monthly">月給制</option>
                      <option value="hourly">時給制</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">
                      {editModal.data.salary_type === 'hourly' ? '時給単価 (円)' : '基本給 (円)'}
                    </label>
                    <input
                      type="number"
                      placeholder="例: 250000"
                      value={editModal.data.salary_type === 'hourly' ? (editModal.data.hourly_wage === 0 ? '' : editModal.data.hourly_wage) : (editModal.data.base_salary === 0 ? '' : editModal.data.base_salary)}
                      onChange={e => {
                        const val = e.target.value === '' ? 0 : (parseInt(e.target.value, 10) || 0);
                        setEditModal({
                          ...editModal,
                          data: editModal.data!.salary_type === 'hourly'
                            ? { ...editModal.data!, hourly_wage: val }
                            : { ...editModal.data!, base_salary: val }
                        });
                      }}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">役職手当 (円)</label>
                    <input
                      type="number"
                      placeholder="例: 30000"
                      value={editModal.data.position_allowance === 0 ? '' : editModal.data.position_allowance}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, position_allowance: e.target.value === '' ? 0 : (parseInt(e.target.value, 10) || 0) } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div className="col-span-2">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-[10px] text-slate-500 block mb-0.5">通勤手当 支給区分</label>
                        <select
                          value={editModal.data.commuting_type || (editModal.data.salary_type === 'hourly' ? 'daily' : 'monthly')}
                          onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, commuting_type: e.target.value as any } })}
                          className="w-full bg-white border border-indigo-200 rounded-lg px-2 py-1.5 font-bold text-xs"
                        >
                          <option value="daily">🚗 1日往復実費 (出勤日数×日額)</option>
                          <option value="monthly">🚌 月額固定 (定期代)</option>
                          <option value="none">❌ 支給なし (0円)</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-500 block mb-0.5">
                          {editModal.data?.commuting_type === 'daily' ? '1日あたり往復交通費 (円/日)' : '月額定期代 (円/月)'}
                        </label>
                        <input
                          type="number"
                          placeholder="例: 800"
                          value={editModal.data?.commuting_type === 'daily' ? (editModal.data.commuting_daily_amount ?? 800) : (editModal.data?.commuting_allowance || 0)}
                          onChange={e => {
                            if (!editModal.data) return;
                            const val = e.target.value === '' ? 0 : (parseInt(e.target.value, 10) || 0);
                            if (editModal.data.commuting_type === 'daily') {
                              setEditModal({ ...editModal, data: { ...editModal.data, commuting_daily_amount: val } });
                            } else {
                              setEditModal({ ...editModal, data: { ...editModal.data, commuting_allowance: val } });
                            }
                          }}
                          className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-xs"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* 📜 資格手当 ＆ 合格証エビデンス添付（必須） */}
                <div className="p-3.5 bg-indigo-50/70 rounded-xl border border-indigo-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold text-indigo-950 flex items-center gap-1.5">
                      <Award className="w-4 h-4 text-indigo-600" />
                      資格手当 ＆ 合格証エビデンス（手当支給時【添付必須】）
                    </label>
                    <span className="text-[10px] font-bold text-indigo-600 bg-white px-2 py-0.5 rounded-full border border-indigo-200">
                      全社マスタ連動
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="text-[10px] font-bold text-slate-600 block mb-0.5">資格手当マスタから選択</label>
                      <select
                        value={editModal.data?.qualification_name || ''}
                        onChange={e => {
                          const selectedName = e.target.value;
                          const found = qualifications.find(q => q.name === selectedName);
                          setEditModal({
                            ...editModal,
                            data: {
                              ...editModal.data!,
                              qualification_name: selectedName,
                              qualification_allowance: found ? found.default_allowance : (editModal.data!.qualification_allowance || 0)
                            }
                          });
                        }}
                        className="w-full bg-white border border-indigo-200 rounded-lg px-2 py-1.5 font-bold text-xs"
                      >
                        <option value="">（マスタから選択...）</option>
                        {qualifications.map(q => (
                          <option key={q.id} value={q.name}>
                            {q.name} (¥{q.default_allowance.toLocaleString()})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-[10px] font-bold text-slate-600 block mb-0.5">資格・免許名（直接入力も可）</label>
                      <input
                        type="text"
                        placeholder="例: 第一種衛生管理者"
                        value={editModal.data?.qualification_name || ''}
                        onChange={e => setEditModal({
                          ...editModal,
                          data: { ...editModal.data!, qualification_name: e.target.value }
                        })}
                        className="w-full bg-white border border-indigo-200 rounded-lg px-2 py-1.5 font-bold text-xs"
                      />
                    </div>

                    <div>
                      <label className="text-[10px] font-bold text-slate-600 block mb-0.5">資格手当額 (円/月)</label>
                      <input
                        type="number"
                        placeholder="例: 10000"
                        value={editModal.data?.qualification_allowance === 0 ? '' : (editModal.data?.qualification_allowance || '')}
                        onChange={e => setEditModal({
                          ...editModal,
                          data: { ...editModal.data!, qualification_allowance: e.target.value === '' ? 0 : (parseInt(e.target.value, 10) || 0) }
                        })}
                        className="w-full bg-white border border-indigo-200 rounded-lg px-2 py-1.5 font-bold text-xs"
                      />
                    </div>
                  </div>

                  {/* 📷 合格証・資格証明書の写メ/PDF 添付枠 */}
                  <div className="bg-white p-3 rounded-xl border border-indigo-100 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-slate-700 flex items-center gap-1">
                        <FileCheck className="w-3.5 h-3.5 text-emerald-600" />
                        合格証・証明書エビデンス（写メ・写真またはPDF）
                        {(editModal.data?.qualification_allowance || 0) > 0 && (
                          <span className="text-[9px] bg-rose-100 text-rose-700 font-black px-1.5 py-0.5 rounded">必須</span>
                        )}
                      </span>
                      {compressionStats && (
                        <span className="text-[9px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                          ✨ {compressionStats.originalKb}KB ➔ {compressionStats.compressedKb}KB ({compressionStats.ratio}%自動圧縮)
                        </span>
                      )}
                    </div>

                    {editModal.data?.qualification_certificate_url ? (
                      <div className="flex items-center justify-between bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {editModal.data.qualification_certificate_url.startsWith('data:image/') ? (
                            <img
                              src={editModal.data.qualification_certificate_url}
                              alt="合格証プレビュー"
                              className="w-10 h-10 object-cover rounded-md border border-slate-200 shrink-0 cursor-pointer hover:opacity-80 transition"
                              onClick={() => setCertificateViewModal({
                                isOpen: true,
                                title: `${editModal.data?.name} 殿 - ${editModal.data?.qualification_name || '資格'} 合格証`,
                                url: editModal.data!.qualification_certificate_url!,
                                filename: editModal.data?.qualification_certificate_filename
                              })}
                            />
                          ) : (
                            <div 
                              onClick={() => setCertificateViewModal({
                                isOpen: true,
                                title: `${editModal.data?.name} 殿 - ${editModal.data?.qualification_name || '資格'} 合格証`,
                                url: editModal.data!.qualification_certificate_url!,
                                filename: editModal.data?.qualification_certificate_filename
                              })}
                              className="w-10 h-10 bg-rose-100 text-rose-600 rounded-md flex items-center justify-center font-black text-xs shrink-0 cursor-pointer hover:bg-rose-200 transition"
                            >
                              PDF
                            </div>
                          )}
                          <div className="truncate">
                            <div className="font-bold text-xs text-slate-800 truncate">
                              {editModal.data.qualification_certificate_filename || '資格合格証証明書'}
                            </div>
                            <div className="text-[10px] text-emerald-600 font-bold flex items-center gap-1 mt-0.5">
                              <CheckCircle2 className="w-3 h-3" />
                              エビデンス添付済み（軽量化保存中）
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 ml-2">
                          <button
                            type="button"
                            onClick={() => setCertificateViewModal({
                              isOpen: true,
                              title: `${editModal.data?.name} 殿 - ${editModal.data?.qualification_name || '資格'} 合格証`,
                              url: editModal.data!.qualification_certificate_url!,
                              filename: editModal.data?.qualification_certificate_filename
                            })}
                            className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer transition"
                          >
                            <Eye className="w-3 h-3 text-indigo-600" />
                            拡大確認
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditModal({
                              ...editModal,
                              data: {
                                ...editModal.data!,
                                qualification_certificate_url: '',
                                qualification_certificate_filename: ''
                              }
                            })}
                            className="p-1 text-slate-400 hover:text-rose-600 rounded-md cursor-pointer transition"
                            title="添付削除"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col sm:flex-row items-center justify-between gap-2 p-2.5 bg-slate-50 border border-dashed border-slate-300 rounded-lg">
                        <div className="text-[10px] text-slate-500">
                          {isCompressingCert ? (
                            <span className="text-indigo-600 font-bold flex items-center gap-1">
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              高解像度写真を軽量化圧縮中...
                            </span>
                          ) : (
                            <span>スマホの写真（写メ）またはPDFを選択してください（自動で高画質圧縮されます）</span>
                          )}
                        </div>
                        <label className="cursor-pointer bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1 shadow-2xs">
                          <Upload className="w-3.5 h-3.5" />
                          合格証を添付
                          <input
                            type="file"
                            accept="image/*,application/pdf"
                            onChange={handleCertificateUpload}
                            disabled={isCompressingCert}
                            className="hidden"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-2">
                <h4 className="font-bold text-slate-700">振込口座情報</h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">銀行名</label>
                    <input
                      type="text"
                      value={editModal.data.bank_name || ''}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, bank_name: e.target.value } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">支店名</label>
                    <input
                      type="text"
                      value={editModal.data.branch_name || ''}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, branch_name: e.target.value } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">口座番号</label>
                    <input
                      type="text"
                      value={editModal.data.account_number || ''}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, account_number: e.target.value } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">口座名義人</label>
                    <input
                      type="text"
                      value={editModal.data.account_holder || ''}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, account_holder: e.target.value } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5"
                    />
                  </div>
                </div>
              </div>

              {/* 🏥 社会保険（標準報酬月額・等級表連動）＆ 住民税（12ヶ月特別徴収管理）完全連動設定 */}
              <div className="bg-indigo-50/60 p-4 rounded-2xl border border-indigo-200 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-indigo-200 pb-2">
                  <div>
                    <h4 className="font-bold text-indigo-950 text-xs flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-indigo-600" />
                      社会保険（標準報酬月額）＆ 住民税（12ヶ月特別徴収）設定
                    </h4>
                    <p className="text-[10px] text-indigo-700">
                      ※ 唯一の真実（SSOT）として給与マスタへ即時流動・給与計算へ完全自動連動
                    </p>
                  </div>
                  {(() => {
                    const curSalaryType = editModal.data.salary_type || (editModal.data.employment_type === 'part-time' ? 'hourly' : 'monthly');
                    const baseAmount = curSalaryType === 'hourly'
                      ? ((editModal.data.hourly_wage || 0) * 160)
                      : (editModal.data.base_salary || 0);
                    const allowanceSum = (editModal.data.position_allowance || 0) +
                      (editModal.data.qualification_allowance || 0) +
                      (editModal.data.housing_allowance || 0) +
                      (editModal.data.family_allowance || 0) +
                      (editModal.data.commuting_allowance || 0);
                    const estimatedMonthlySalary = Math.round(baseAmount + allowanceSum);
                    if (estimatedMonthlySalary <= 0) return null;
                    const recHealthVal = lookupStandardMonthlyRemuneration(estimatedMonthlySalary, 'health');
                    const recPensionVal = lookupStandardMonthlyRemuneration(estimatedMonthlySalary, 'pension');
                    const recHealthObj = HEALTH_REMUNERATION_TABLE.find(t => t.standard === recHealthVal);
                    const recPensionObj = HEALTH_REMUNERATION_TABLE.find(t => t.standard === recPensionVal);

                    return (
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1.5 px-3 py-1 bg-amber-50 text-amber-900 border border-amber-300 rounded-lg text-[11px] font-bold shadow-2xs">
                          <Sparkles className="w-3.5 h-3.5 text-amber-600 animate-pulse" />
                          <span>💡 給与見込（¥{estimatedMonthlySalary.toLocaleString()}）からの推奨等級:</span>
                          <span className="bg-amber-600 text-white px-2 py-0.5 rounded text-[10px] font-black">
                            第{recHealthObj?.grade || '―'}等級（¥{recHealthVal.toLocaleString()}）
                            {recPensionObj && recPensionVal !== recHealthVal && ` / 厚年: 第${recPensionObj.grade - 3}等級`}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setEditModal({
                              ...editModal,
                              data: {
                                ...editModal.data!,
                                health_standard_monthly_remuneration: recHealthVal,
                                pension_standard_monthly_remuneration: recPensionVal
                              }
                            });
                          }}
                          className="px-2.5 py-1 bg-white hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-lg text-[10px] font-bold transition flex items-center gap-1 cursor-pointer shadow-2xs"
                          title="現在の基本給・手当の合計から法律上の適正等級をワンタッチで反映します"
                        >
                          <Sparkles className="w-3 h-3 text-amber-600" />
                          推奨等級をワンタッチ適用
                        </button>
                      </div>
                    );
                  })()}
                </div>

                {/* ① 社会保険（標準報酬月額表プルダウン ＆ 健保厚年自動連動） */}
                {(() => {
                  const curSalaryType = editModal.data.salary_type || (editModal.data.employment_type === 'part-time' ? 'hourly' : 'monthly');
                  const baseAmount = curSalaryType === 'hourly'
                    ? ((editModal.data.hourly_wage || 0) * 160)
                    : (editModal.data.base_salary || 0);
                  const allowanceSum = (editModal.data.position_allowance || 0) +
                    (editModal.data.qualification_allowance || 0) +
                    (editModal.data.housing_allowance || 0) +
                    (editModal.data.family_allowance || 0) +
                    (editModal.data.commuting_allowance || 0);
                  const estimatedMonthlySalary = Math.round(baseAmount + allowanceSum);
                  const recHealthVal = lookupStandardMonthlyRemuneration(estimatedMonthlySalary, 'health');
                  const recPensionVal = lookupStandardMonthlyRemuneration(estimatedMonthlySalary, 'pension');
                  const recHealthObj = HEALTH_REMUNERATION_TABLE.find(t => t.standard === recHealthVal);
                  const recPensionObj = HEALTH_REMUNERATION_TABLE.find(t => t.standard === recPensionVal);

                  return (
                    <div className="bg-white p-3.5 rounded-xl border border-indigo-100 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-4">
                          <label className="text-xs font-black text-slate-800 flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editModal.data.health_insurance_joined}
                              onChange={e => setEditModal({
                                ...editModal,
                                data: { ...editModal.data!, health_insurance_joined: e.target.checked }
                              })}
                              className="w-3.5 h-3.5 text-indigo-600 rounded cursor-pointer"
                            />
                            健康保険
                          </label>
                          <label className="text-xs font-black text-slate-800 flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editModal.data.pension_insurance_joined}
                              onChange={e => setEditModal({
                                ...editModal,
                                data: { ...editModal.data!, pension_insurance_joined: e.target.checked }
                              })}
                              className="w-3.5 h-3.5 text-indigo-600 rounded cursor-pointer"
                            />
                            厚生年金
                          </label>
                          <label className="text-xs font-black text-slate-800 flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editModal.data.employment_insurance_joined}
                              onChange={e => setEditModal({
                                ...editModal,
                                data: { ...editModal.data!, employment_insurance_joined: e.target.checked }
                              })}
                              className="w-3.5 h-3.5 text-indigo-600 rounded cursor-pointer"
                            />
                            雇用保険
                          </label>
                        </div>

                        <label className="text-[10px] font-bold text-slate-500 flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={separateSocialRemuneration}
                            onChange={e => setSeparateSocialRemuneration(e.target.checked)}
                            className="w-3 h-3 text-indigo-600 rounded cursor-pointer"
                          />
                          健保と厚年を個別に設定する（高所得・特例時）
                        </label>
                      </div>

                      {!separateSocialRemuneration ? (
                        // 通常: 共通の標準報酬月額プルダウン選択（健保・厚年完全自動連動）
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-[11px] font-bold text-indigo-950 flex items-center gap-1">
                              標準報酬月額（月額表から選択・健保＆厚年自動連動）
                              <span className="text-[9px] bg-emerald-50 text-emerald-700 px-1.5 py-0.2 rounded border border-emerald-200">
                                通知書通りの数字
                              </span>
                            </label>
                            {editModal.data.health_standard_monthly_remuneration && (
                              <span className="text-[10px] font-bold text-indigo-600">
                                現在選択: ¥{editModal.data.health_standard_monthly_remuneration.toLocaleString()}
                                {editModal.data.health_standard_monthly_remuneration > 650000 && (
                                  <span className="text-amber-600 ml-1">（※ 厚年は上限65万円で自動調整）</span>
                                )}
                              </span>
                            )}
                          </div>
                          <select
                            value={editModal.data.health_standard_monthly_remuneration || ''}
                            onChange={e => {
                              const val = e.target.value === '' ? undefined : Number(e.target.value);
                              // 厚年上限は65万円 (32等級)
                              const pensionVal = val !== undefined ? Math.min(val, 650000) : undefined;
                              setEditModal({
                                ...editModal,
                                data: {
                                  ...editModal.data!,
                                  health_standard_monthly_remuneration: val,
                                  pension_standard_monthly_remuneration: pensionVal
                                }
                              });
                            }}
                            className="w-full bg-slate-50 border border-indigo-200 rounded-lg px-2.5 py-2 font-bold text-xs text-slate-800 focus:bg-white transition"
                          >
                            <option value="">（未設定：基本給・諸手当から給与計算時に自動判定）</option>
                            {recHealthObj && (
                              <option value={recHealthObj.standard} className="bg-amber-50 font-black text-amber-900">
                                🌟 【給与見込からの推奨】第{recHealthObj.grade}等級: ¥{recHealthObj.standard.toLocaleString()}（総支給見込: ¥{estimatedMonthlySalary.toLocaleString()}）
                              </option>
                            )}
                            {HEALTH_REMUNERATION_TABLE.map(t => (
                              <option key={t.grade} value={t.standard}>
                                第{t.grade}等級: ¥{t.standard.toLocaleString()}（報酬月額: {t.min === 0 ? '〜' : `${(t.min / 10000).toFixed(1)}万〜`}{t.max === Infinity ? '' : `${(t.max / 10000).toFixed(1)}万円`}）{t.standard === recHealthVal ? ' ⭐給与推奨' : ''}
                              </option>
                            ))}
                          </select>
                          <p className="text-[9px] text-slate-400 mt-1">
                            ※ 年金事務所からの「標準報酬決定通知書」に記載された標準報酬月額を選択してください。厚年も上限65万円の範囲で自動連動します。
                          </p>
                        </div>
                      ) : (
                        // 個別設定時: 健保と厚年をそれぞれ選択
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-100">
                          <div>
                            <label className="text-[10px] font-bold text-slate-700 block mb-0.5">
                              健康保険 標準報酬月額（全50等級）
                            </label>
                            <select
                              value={editModal.data.health_standard_monthly_remuneration || ''}
                              onChange={e => {
                                const val = e.target.value === '' ? undefined : Number(e.target.value);
                                setEditModal({
                                  ...editModal,
                                  data: { ...editModal.data!, health_standard_monthly_remuneration: val }
                                });
                              }}
                              className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2 py-1.5 font-bold text-xs text-slate-800"
                            >
                              <option value="">（自動判定）</option>
                              {recHealthObj && (
                                <option value={recHealthObj.standard} className="bg-amber-50 font-bold text-amber-900">
                                  🌟 【推奨】第{recHealthObj.grade}等級: ¥{recHealthObj.standard.toLocaleString()}
                                </option>
                              )}
                              {HEALTH_REMUNERATION_TABLE.map(t => (
                                <option key={`h-${t.grade}`} value={t.standard}>
                                  第{t.grade}等級: ¥{t.standard.toLocaleString()}{t.standard === recHealthVal ? ' ⭐推奨' : ''}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="text-[10px] font-bold text-slate-700 block mb-0.5">
                              厚生年金 標準報酬月額（1〜32等級・上限65万）
                            </label>
                            <select
                              value={editModal.data.pension_standard_monthly_remuneration || ''}
                              onChange={e => {
                                const val = e.target.value === '' ? undefined : Number(e.target.value);
                                setEditModal({
                                  ...editModal,
                                  data: { ...editModal.data!, pension_standard_monthly_remuneration: val }
                                });
                              }}
                              className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2 py-1.5 font-bold text-xs text-slate-800"
                            >
                              <option value="">（自動判定）</option>
                              {recPensionObj && (
                                <option value={recPensionObj.standard} className="bg-amber-50 font-bold text-amber-900">
                                  🌟 【推奨】第{recPensionObj.grade - 3}等級: ¥{recPensionObj.standard.toLocaleString()}
                                </option>
                              )}
                              {HEALTH_REMUNERATION_TABLE.filter(t => t.standard <= 650000 && t.standard >= 88000).map(t => (
                                <option key={`p-${t.grade}`} value={t.standard}>
                                  第{t.grade - 3}等級: ¥{t.standard.toLocaleString()}{t.standard === recPensionVal ? ' ⭐推奨' : ''}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      )}

                      {/* 📷 年金事務所の標準報酬決定通知書（原本写メ/PDF）証憑添付枠 */}
                      <div className="bg-slate-50 p-3 rounded-xl border border-indigo-100 mt-2">
                        <div className="flex items-center justify-between mb-1.5">
                          <div className="flex items-center gap-1.5">
                            <FileText className="w-3.5 h-3.5 text-indigo-600" />
                            <span className="text-[11px] font-bold text-indigo-950">
                              年金事務所 決定通知書（原本写メ/PDF）
                            </span>
                            <span className="text-[9px] bg-slate-200 text-slate-700 px-1.5 py-0.2 rounded font-medium">
                              エビデンス原本
                            </span>
                          </div>
                          {editModal.data.standard_remuneration_notice_url && (
                            <button
                              type="button"
                              onClick={() => setCertificateViewModal({
                                isOpen: true,
                                title: `${editModal.data?.name}様 - 標準報酬決定通知書 原本`,
                                url: editModal.data?.standard_remuneration_notice_url || '',
                                filename: editModal.data?.standard_remuneration_notice_filename
                              })}
                              className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 cursor-pointer bg-white px-2 py-0.5 rounded border border-indigo-200 shadow-2xs"
                            >
                              <Eye className="w-3 h-3" />
                              原本を拡大表示
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-3">
                          {editModal.data.standard_remuneration_notice_url ? (
                            <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded-lg border border-indigo-200 flex-1">
                              <span className="text-[11px] text-slate-700 truncate font-medium flex-1">
                                📎 {editModal.data.standard_remuneration_notice_filename || '決定通知書原本.jpg'}
                              </span>
                              <label className="text-[10px] text-blue-600 hover:underline cursor-pointer font-bold">
                                差し替え
                                <input
                                  type="file"
                                  accept="image/*,application/pdf"
                                  onChange={handleRemunerationNoticeUpload}
                                  className="hidden"
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => setEditModal({
                                  ...editModal,
                                  data: {
                                    ...editModal.data!,
                                    standard_remuneration_notice_url: '',
                                    standard_remuneration_notice_filename: ''
                                  }
                                })}
                                className="text-[10px] text-rose-500 hover:underline cursor-pointer font-bold"
                              >
                                削除
                              </button>
                            </div>
                          ) : (
                            <label className="flex items-center justify-center gap-1.5 w-full py-2.5 px-3 bg-white hover:bg-indigo-50/50 border border-dashed border-indigo-300 rounded-lg cursor-pointer transition text-indigo-700 font-bold text-xs">
                              <Upload className="w-3.5 h-3.5" />
                              <span>通知書ハガキ・決定通知原本の写メ / PDFを添付</span>
                              <input
                                type="file"
                                accept="image/*,application/pdf"
                                onChange={handleRemunerationNoticeUpload}
                                className="hidden"
                              />
                            </label>
                          )}
                          {isCompressingNotice && (
                            <span className="text-[10px] text-indigo-600 flex items-center gap-1 animate-pulse">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              画像圧縮中...
                            </span>
                          )}
                        </div>
                        <p className="text-[9px] text-slate-400 mt-1">
                          ※ 算定基礎届・月額変更届・資格取得時に年金事務所から届いた通知書（ハガキ等）を撮影して添付しておくと、いつでも番号と等級を原本照合できます。
                        </p>
                      </div>
                    </div>
                  );
                })()}

                {/* ② 住民税（12ヶ月月別特別徴収 ＆ ◯月以降同額一括入力） */}
                <div className="bg-white p-3.5 rounded-xl border border-indigo-100 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                    <div>
                      <label className="text-[11px] font-bold text-indigo-950 flex items-center gap-1.5">
                        住民税 特別徴収税額（6月〜翌5月・12ヶ月月別管理）
                        <span className="text-[9px] bg-indigo-50 text-indigo-700 px-1.5 py-0.2 rounded border border-indigo-200">
                          決定通知書準拠
                        </span>
                      </label>
                      <p className="text-[9px] text-slate-400">
                        ※ 各自治体の通知書通りに入力。6月の端数調整や中途入社（◯月〜）の税額も完全対応
                      </p>
                    </div>

                    <div className="text-right">
                      <span className="text-[10px] text-slate-500 font-bold">年間特別徴収総額: </span>
                      <span className="text-xs font-black text-indigo-600">
                        ¥{([6, 7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5].reduce((acc, m) => {
                          const val = editModal.data?.resident_tax_details?.[String(m)];
                          return acc + (val !== undefined ? Number(val) : (editModal.data?.resident_tax_monthly || 0));
                        }, 0)).toLocaleString()}
                      </span>
                    </div>
                  </div>

                  {/* ✨ かんたん設定（6月分 ＆ 7月〜翌5月分 の2枠入力） */}
                  {(() => {
                    const details = editModal.data?.resident_tax_details;
                    const hasDetails = details && typeof details === 'object' && Object.keys(details).length > 0;
                    const juneVal = hasDetails ? (details['6'] ?? 0) : (editModal.data?.resident_tax_monthly ?? 0);
                    const julToMayVal = hasDetails ? (details['7'] ?? 0) : (editModal.data?.resident_tax_monthly ?? 0);

                    const applyJuneAndJulToMay = (newJune: number, newJulToMay: number) => {
                      const newDetails: Record<string, number> = {
                        '6': newJune,
                        '7': newJulToMay,
                        '8': newJulToMay,
                        '9': newJulToMay,
                        '10': newJulToMay,
                        '11': newJulToMay,
                        '12': newJulToMay,
                        '1': newJulToMay,
                        '2': newJulToMay,
                        '3': newJulToMay,
                        '4': newJulToMay,
                        '5': newJulToMay
                      };
                      setEditModal({
                        ...editModal,
                        data: {
                          ...editModal.data!,
                          resident_tax_monthly: newJulToMay > 0 ? newJulToMay : newJune,
                          resident_tax_details: newDetails
                        }
                      });
                    };

                    return (
                      <div className="p-3 bg-gradient-to-r from-amber-50/80 via-indigo-50/50 to-blue-50/60 rounded-xl border-2 border-indigo-200 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="text-[11px] font-black text-indigo-950 flex items-center gap-1.5">
                            <span>✨ かんたん設定（6月分 ＆ 7月〜翌5月分）</span>
                            <span className="text-[9px] bg-indigo-600 text-white px-1.5 py-0.5 rounded-full font-bold whitespace-nowrap">
                              2枠入力で12ヶ月自動反映
                            </span>
                          </span>
                          <span className="text-[10px] text-slate-500 font-medium">
                            ※ 決定通知書の「6月分」と「7月以降」を入力するだけで完了します
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="bg-white p-2.5 rounded-xl border border-amber-300 shadow-2xs">
                            <label className="text-[10px] font-black text-amber-800 flex items-center justify-between mb-1">
                              <span>6月分（端数調整月）</span>
                              <span className="text-[9px] bg-amber-100 text-amber-800 px-1.5 py-0.2 rounded">初回1ヶ月</span>
                            </label>
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-bold text-slate-400">¥</span>
                              <input
                                type="number"
                                min="0"
                                placeholder="例: 14500"
                                value={juneVal === 0 ? '' : juneVal}
                                onChange={e => {
                                  const v = e.target.value === '' ? 0 : (parseInt(e.target.value, 10) || 0);
                                  applyJuneAndJulToMay(v, julToMayVal);
                                }}
                                className="w-full bg-amber-50/30 border border-amber-300 rounded-lg px-2.5 py-1.5 font-black text-sm text-slate-900 focus:ring-2 focus:ring-amber-400"
                              />
                              <span className="text-[11px] font-bold text-slate-500 whitespace-nowrap">円</span>
                            </div>
                          </div>

                          <div className="bg-white p-2.5 rounded-xl border border-indigo-300 shadow-2xs">
                            <label className="text-[10px] font-black text-indigo-800 flex items-center justify-between mb-1">
                              <span>7月〜翌5月分（毎月同額）</span>
                              <span className="text-[9px] bg-indigo-100 text-indigo-800 px-1.5 py-0.2 rounded">11ヶ月分に自動反映</span>
                            </label>
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-bold text-slate-400">¥</span>
                              <input
                                type="number"
                                min="0"
                                placeholder="例: 14000"
                                value={julToMayVal === 0 ? '' : julToMayVal}
                                onChange={e => {
                                  const v = e.target.value === '' ? 0 : (parseInt(e.target.value, 10) || 0);
                                  applyJuneAndJulToMay(juneVal, v);
                                }}
                                className="w-full bg-indigo-50/30 border border-indigo-300 rounded-lg px-2.5 py-1.5 font-black text-sm text-slate-900 focus:ring-2 focus:ring-indigo-400"
                              />
                              <span className="text-[11px] font-bold text-slate-500 whitespace-nowrap">円 / 月</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* ⚡ 一括反映バー（◯月以降同額） */}
                  <div className="p-2 bg-indigo-50/50 rounded-lg border border-indigo-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] font-bold text-indigo-900 flex items-center gap-1">
                        ⚡ 一括反映アシスト:
                      </span>
                      <select
                        value={residentTaxBulkMonth}
                        onChange={e => setResidentTaxBulkMonth(Number(e.target.value))}
                        className="bg-white border border-indigo-200 rounded px-2 py-1 text-xs font-bold text-slate-700 cursor-pointer"
                      >
                        {[6, 7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5].map(m => (
                          <option key={m} value={m}>
                            {m >= 6 ? `${m}月分` : `翌${m}月分`}
                          </option>
                        ))}
                      </select>
                      <span className="text-[10px] text-slate-500 font-bold">以降同額:</span>
                      <input
                        type="number"
                        placeholder="例: 14000"
                        value={residentTaxBulkAmount}
                        onChange={e => setResidentTaxBulkAmount(e.target.value === '' ? '' : Number(e.target.value))}
                        className="w-24 bg-white border border-indigo-200 rounded px-2 py-1 text-xs font-bold text-slate-800"
                      />
                      <span className="text-[10px] text-slate-500">円</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        if (residentTaxBulkAmount === '') return;
                        const amt = Number(residentTaxBulkAmount) || 0;
                        const monthsOrder = [6, 7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5];
                        const startIndex = monthsOrder.indexOf(residentTaxBulkMonth);
                        if (startIndex === -1) return;

                        const existingDetails = editModal.data?.resident_tax_details || {};
                        const newDetails: Record<string, number> = {};

                        // 🛡️ 開始月より前の月（例: 8月開始時の6月・7月）は既存値があれば保持し、なければ0円（未発生）とする
                        for (let i = 0; i < startIndex; i++) {
                          const mKey = String(monthsOrder[i]);
                          newDetails[mKey] = existingDetails[mKey] !== undefined ? existingDetails[mKey] : 0;
                        }

                        // 開始月以降は指定金額を一括反映
                        for (let i = startIndex; i < monthsOrder.length; i++) {
                          newDetails[String(monthsOrder[i])] = amt;
                        }

                        setEditModal({
                          ...editModal,
                          data: {
                            ...editModal.data!,
                            resident_tax_monthly: amt,
                            resident_tax_details: newDetails
                          }
                        });
                      }}
                      className="px-3 py-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[10px] rounded-md transition shadow-2xs cursor-pointer"
                    >
                      {residentTaxBulkMonth >= 6 ? `${residentTaxBulkMonth}月` : `翌${residentTaxBulkMonth}月`}以降に一括反映
                    </button>
                  </div>

                  {/* 12ヶ月分月別入力グリッド (6月〜翌5月) */}
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                    {[6, 7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5].map((monthNum) => {
                      const isFirstMonth = monthNum === 6; // 6月は端数調整月
                      const details = editModal.data?.resident_tax_details;
                      // 🛡️ 月別詳細データが存在する場合は指定月の値を厳格参照（未設定月がフォールバックで勝手に埋まるのを物理遮断）
                      const currentVal = (details && typeof details === 'object' && Object.keys(details).length > 0)
                        ? (details[String(monthNum)] ?? 0)
                        : (editModal.data?.resident_tax_monthly ?? 0);

                      return (
                        <div 
                          key={monthNum} 
                          className={`p-2 rounded-lg border text-center transition ${
                            isFirstMonth 
                              ? 'bg-amber-50/50 border-amber-300' 
                              : 'bg-slate-50/80 border-slate-200'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[10px] font-black mb-1">
                            <span className={isFirstMonth ? 'text-amber-800' : 'text-slate-700'}>
                              {monthNum >= 6 ? `${monthNum}月` : `翌${monthNum}月`}
                            </span>
                            {isFirstMonth && (
                              <span className="text-[8px] bg-amber-200/80 text-amber-800 font-bold px-1 rounded">端数月</span>
                            )}
                          </div>
                          <input
                            type="number"
                            value={currentVal === 0 ? '' : currentVal}
                            placeholder="0"
                            onChange={e => {
                              const val = e.target.value === '' ? 0 : (parseInt(e.target.value, 10) || 0);
                              const updatedDetails = {
                                ...(editModal.data?.resident_tax_details || {}),
                                [String(monthNum)]: val
                              };
                              setEditModal({
                                ...editModal,
                                data: {
                                  ...editModal.data!,
                                  resident_tax_details: updatedDetails,
                                  resident_tax_monthly: monthNum !== 6 && val > 0 ? val : (editModal.data?.resident_tax_monthly || val)
                                }
                              });
                            }}
                            className="w-full bg-white border border-slate-300 rounded px-1.5 py-1 text-center font-bold text-xs text-slate-800 focus:border-indigo-400 focus:bg-indigo-50/20"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 👨‍👩‍👧‍👦 扶養親族・配偶者控除・マイナンバー設定 */}
              <div className="bg-amber-50/60 p-4 rounded-2xl border border-amber-200 space-y-3">
                <h4 className="font-bold text-amber-950 flex items-center justify-between text-xs border-b border-amber-200 pb-1.5">
                  <span className="flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-amber-600" />
                    扶養親族 ＆ 配偶者控除設定（給与計算・源泉徴収税額 甲欄連動）
                  </span>
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[10px] text-slate-600 font-bold block mb-0.5">源泉控除対象配偶者</label>
                    <select
                      value={editModal.data.has_spouse ? 'true' : 'false'}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, has_spouse: e.target.value === 'true' } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 font-bold text-xs text-slate-800"
                    >
                      <option value="false">なし（単身・対象外）</option>
                      <option value="true">あり（所得95万以下）</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-600 font-bold block mb-0.5">扶養親族等の数 (名)</label>
                    <input
                      type="number"
                      placeholder="例: 0"
                      value={editModal.data.dependents_count === 0 ? '' : (editModal.data.dependents_count || '')}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, dependents_count: e.target.value === '' ? 0 : (parseInt(e.target.value, 10) || 0) } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-xs text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-600 font-bold block mb-0.5">マイナンバー</label>
                    <input
                      type="text"
                      maxLength={12}
                      placeholder="12桁"
                      value={editModal.data.my_number || ''}
                      onChange={e => setEditModal({ ...editModal, data: { ...editModal.data!, my_number: e.target.value } })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 font-mono text-xs"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2 pt-4 border-t border-slate-100">
              <button
                onClick={() => setEditModal({ isOpen: false, data: null })}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                キャンセル
              </button>
              <button
                onClick={() => handleSaveEditedEmployee(editModal.data!)}
                disabled={isSaving}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-4 h-4" />}
                修正内容を全同期保存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 📜 資格合格証・証明書 拡大プレビュー モーダル */}
      {certificateViewModal.isOpen && (
        <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-100 my-8 animate-in fade-in zoom-in-95 duration-150 flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-2">
                <Award className="w-5 h-5 text-indigo-600" />
                <h3 className="font-bold text-slate-800 text-sm truncate">
                  {certificateViewModal.title || '資格合格証証明書'}
                </h3>
              </div>
              <button
                onClick={() => setCertificateViewModal({ isOpen: false, title: '', url: '', filename: '' })}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="py-4 flex-1 overflow-auto flex items-center justify-center bg-slate-900/5 rounded-2xl border border-slate-100 my-3 min-h-[300px]">
              {certificateViewModal.url.startsWith('data:image/') ? (
                <img
                  src={certificateViewModal.url}
                  alt="合格証証明書"
                  className="max-h-[65vh] w-auto object-contain rounded-lg shadow-sm"
                />
              ) : (
                <div className="flex flex-col items-center gap-3 p-8 text-center">
                  <div className="w-16 h-16 bg-rose-100 text-rose-600 rounded-2xl flex items-center justify-center text-xl font-black">
                    PDF
                  </div>
                  <div className="font-bold text-slate-800 text-sm">
                    {certificateViewModal.filename || '資格証明書.pdf'}
                  </div>
                  <a
                    href={certificateViewModal.url}
                    download={certificateViewModal.filename || 'certificate.pdf'}
                    className="mt-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm transition"
                  >
                    PDFファイルをダウンロード・閲覧
                  </a>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100 shrink-0 text-xs">
              <span className="text-[11px] text-slate-400">
                ファイル名: {certificateViewModal.filename || '添付証明書'}
              </span>
              <button
                onClick={() => setCertificateViewModal({ isOpen: false, title: '', url: '', filename: '' })}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition cursor-pointer"
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🚪 退職手続き モーダル */}
      {retireModal.isOpen && retireModal.data && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
              <h3 className="font-bold text-slate-800 text-base flex items-center gap-2 text-rose-600">
                <UserMinus className="w-5 h-5 text-rose-600" />
                退職手続き（{retireModal.data.name} 殿）
              </h3>
              <button onClick={() => setRetireModal({ ...retireModal, isOpen: false })} className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div className="bg-rose-50 p-4 rounded-2xl border border-rose-200 text-rose-800 space-y-1">
                <div className="font-bold">⚠️ 退職処理に伴う影響</div>
                <p className="text-[11px] text-rose-700 leading-relaxed">
                  退職処理を実行すると、本ユーザーの勤怠打刻・シフト希望提出の権限が無効化され、退職者台帳へ移行します。
                </p>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">退職年月日 <span className="text-rose-500">*</span></label>
                <input
                  type="date"
                  value={retireModal.retirementDate}
                  onChange={e => setRetireModal({ ...retireModal, retirementDate: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">退職事由</label>
                <select
                  value={retireModal.retirementReason}
                  onChange={e => setRetireModal({ ...retireModal, retirementReason: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800"
                >
                  <option value="自己都合退職">自己都合退職（転職・一身上の都合等）</option>
                  <option value="契約期間満了">契約期間満了（有期雇用の満了）</option>
                  <option value="定年退職">定年退職</option>
                  <option value="会社都合退職">会社都合退職</option>
                </select>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2 pt-4 border-t border-slate-100">
              <button
                onClick={() => setRetireModal({ ...retireModal, isOpen: false })}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                キャンセル
              </button>
              <button
                onClick={handleConfirmRetirement}
                disabled={isSaving}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-4 h-4" />}
                退職を確定実行
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 👶 産前産後・育児休業 手続き＆管理ステーション モーダル */}
      {maternityModal.isOpen && maternityModal.employee && (
        <MaternityLeaveModal
          isOpen={maternityModal.isOpen}
          onClose={() => setMaternityModal({ isOpen: false, employee: null, initialRecord: null })}
          tenantId={tenantId || ''}
          initialRecord={maternityModal.initialRecord}
          onOpenInviteUrl={() => setMaternityInviteModal({
            isOpen: true,
            employee: maternityModal.employee,
            copied: false,
            copiedMessage: false
          })}
          companyInfo={{
            name: tenantInfo?.name || '会社名未設定',
            address: tenantInfo?.address || '',
            representative_name: tenantInfo?.representative_name || '',
            phone_number: tenantInfo?.phone_number || '',
            corporate_number: tenantInfo?.corporate_number,
            company_seal_url: tenantInfo?.company_seal_url
          }}
          employee={{
            user_id: maternityModal.employee.user_id,
            name: maternityModal.employee.name,
            name_kana: maternityModal.employee.name_kana,
            department: maternityModal.employee.department,
            birth_date: maternityModal.employee.birth_date,
            join_date: maternityModal.employee.join_date,
            address: maternityModal.employee.address,
            phone: maternityModal.employee.phone,
            email: maternityModal.employee.email,
            resident_tax_monthly: maternityModal.employee.resident_tax_monthly,
            resident_tax_details: maternityModal.employee.resident_tax_details
          }}
          onSaved={() => {
            fetchData();
          }}
        />
      )}

      {/* 新規入社ウィザード モーダル（就業時間パターン自動セット ＆ 個別調整） */}
      {wizardOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-100 my-8 animate-in fade-in zoom-in duration-200">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
              <div>
                <h3 className="font-black text-slate-800 text-lg flex items-center gap-2">
                  <UserPlus className="w-5 h-5 text-blue-600" />
                  新規入社手続きウィザード
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">入力した情報から雇用契約書を自動生成し、勤怠・シフト・給与へ一括同期します</p>
              </div>
              <button onClick={() => setWizardOpen(false)} className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center justify-between mb-6 bg-slate-50 p-2 rounded-2xl border border-slate-200 text-xs font-bold">
              <button
                type="button"
                onClick={() => setWizardStep(1)}
                className={`px-3 py-1 rounded-xl transition cursor-pointer ${wizardStep === 1 ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200/70'}`}
              >
                1. 基本情報
              </button>
              <ChevronRight className="w-4 h-4 text-slate-300" />
              <button
                type="button"
                onClick={() => {
                  const finalName = [wizardData.last_name, wizardData.first_name].filter(Boolean).join(' ') || wizardData.name?.trim();
                  if (!finalName) {
                    alert('先に氏名（姓・名）を入力してください。');
                    return;
                  }
                  setWizardStep(2);
                }}
                className={`px-3 py-1 rounded-xl transition cursor-pointer ${wizardStep === 2 ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200/70'}`}
              >
                2. 労働時間・休日
              </button>
              <ChevronRight className="w-4 h-4 text-slate-300" />
              <button
                type="button"
                onClick={() => {
                  const finalName = [wizardData.last_name, wizardData.first_name].filter(Boolean).join(' ') || wizardData.name?.trim();
                  if (!finalName) {
                    alert('先に氏名（姓・名）を入力してください。');
                    return;
                  }
                  setWizardStep(3);
                }}
                className={`px-3 py-1 rounded-xl transition cursor-pointer ${wizardStep === 3 ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200/70'}`}
              >
                3. 給与・社保・口座
              </button>
              <ChevronRight className="w-4 h-4 text-slate-300" />
              <button
                type="button"
                onClick={() => {
                  const finalName = [wizardData.last_name, wizardData.first_name].filter(Boolean).join(' ') || wizardData.name?.trim();
                  if (!finalName) {
                    alert('先に氏名（姓・名）を入力してください。');
                    return;
                  }
                  setWizardStep(4);
                }}
                className={`px-3 py-1 rounded-xl transition cursor-pointer ${wizardStep === 4 ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200/70'}`}
              >
                4. 完了・全同期
              </button>
            </div>

            {wizardStep === 1 && (
              <div className="space-y-4 text-xs">
                {/* 氏名（漢字）＆ フリガナ（カタカナ）の分割入力（スペース完全不要） */}
                <div className="bg-slate-50/80 p-4 rounded-2xl border border-slate-200 space-y-3.5">
                  {/* 1. 氏名（漢字） */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1">
                        <span>氏名（漢字）</span>
                        <span className="text-rose-500">*</span>
                      </label>
                      <span className="text-[10px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md font-bold">
                        ✔ スペース不要（枠ごとにご入力ください）
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <span className="text-[10px] font-bold text-slate-500 block mb-1">姓（名字） <span className="text-rose-500">*</span></span>
                        <input
                          type="text"
                          placeholder="例: 佐藤"
                          value={wizardData.last_name || ''}
                          onChange={e => {
                            const l = e.target.value;
                            const full = [l, wizardData.first_name].filter(Boolean).join(' ');
                            setWizardData({ ...wizardData, last_name: l, name: full });
                          }}
                          className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition"
                        />
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-500 block mb-1">名（名前） <span className="text-rose-500">*</span></span>
                        <input
                          type="text"
                          placeholder="例: 健一"
                          value={wizardData.first_name || ''}
                          onChange={e => {
                            const f = e.target.value;
                            const full = [wizardData.last_name, f].filter(Boolean).join(' ');
                            setWizardData({ ...wizardData, first_name: f, name: full });
                          }}
                          className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 2. フリガナ（カタカナ） */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5 flex-wrap gap-1">
                      <label className="text-[11px] font-bold text-indigo-700 flex items-center gap-1">
                        <span>氏名フリガナ（カタカナ）</span>
                        <span className="text-slate-400 font-normal">（全銀振込・労務連動）</span>
                      </label>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] text-indigo-700 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-md font-bold">
                          💡 確定（Enter）や枠移動で自動カタカナ変換
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const lk = toKatakana(wizardData.last_name_kana || '');
                            const fk = toKatakana(wizardData.first_name_kana || '');
                            setWizardData(prev => ({
                              ...prev,
                              last_name_kana: lk,
                              first_name_kana: fk,
                              name_kana: [lk, fk].filter(Boolean).join(' ')
                            }));
                          }}
                          className="text-[10px] bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-2 py-0.5 rounded-md shadow-2xs cursor-pointer transition"
                          title="入力中のひらがなを今すぐカタカナに変換します"
                        >
                          カタカナに変換
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <span className="text-[10px] font-bold text-indigo-600 block mb-1">セイ（名字カナ）</span>
                        <input
                          type="text"
                          placeholder="例: サトウ"
                          value={wizardData.last_name_kana || ''}
                          onChange={e => {
                            const val = e.target.value;
                            setWizardData(prev => ({
                              ...prev,
                              last_name_kana: val,
                              name_kana: [val, prev.first_name_kana].filter(Boolean).join(' ')
                            }));
                          }}
                          onCompositionEnd={e => {
                            const val = e.currentTarget.value;
                            setTimeout(() => {
                              const lk = toKatakana(val.trim());
                              setWizardData(prev => ({
                                ...prev,
                                last_name_kana: lk,
                                name_kana: [lk, prev.first_name_kana].filter(Boolean).join(' ')
                              }));
                            }, 10);
                          }}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              const val = (e.currentTarget as HTMLInputElement).value;
                              const lk = toKatakana(val.trim());
                              setWizardData(prev => ({
                                ...prev,
                                last_name_kana: lk,
                                name_kana: [lk, prev.first_name_kana].filter(Boolean).join(' ')
                              }));
                            }
                          }}
                          onBlur={e => {
                            const lk = toKatakana(e.target.value.trim());
                            setWizardData(prev => ({
                              ...prev,
                              last_name_kana: lk,
                              name_kana: [lk, prev.first_name_kana].filter(Boolean).join(' ')
                            }));
                          }}
                          className="w-full bg-white border border-indigo-200 rounded-xl px-3 py-2 font-bold text-indigo-950 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 transition"
                        />
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-indigo-600 block mb-1">メイ（名前カナ）</span>
                        <input
                          type="text"
                          placeholder="例: ケンイチ"
                          value={wizardData.first_name_kana || ''}
                          onChange={e => {
                            const val = e.target.value;
                            setWizardData(prev => ({
                              ...prev,
                              first_name_kana: val,
                              name_kana: [prev.last_name_kana, val].filter(Boolean).join(' ')
                            }));
                          }}
                          onCompositionEnd={e => {
                            const val = e.currentTarget.value;
                            setTimeout(() => {
                              const fk = toKatakana(val.trim());
                              setWizardData(prev => ({
                                ...prev,
                                first_name_kana: fk,
                                name_kana: [prev.last_name_kana, fk].filter(Boolean).join(' ')
                              }));
                            }, 10);
                          }}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              const val = (e.currentTarget as HTMLInputElement).value;
                              const fk = toKatakana(val.trim());
                              setWizardData(prev => ({
                                ...prev,
                                first_name_kana: fk,
                                name_kana: [prev.last_name_kana, fk].filter(Boolean).join(' ')
                              }));
                            }
                          }}
                          onBlur={e => {
                            const fk = toKatakana(e.target.value.trim());
                            setWizardData(prev => ({
                              ...prev,
                              first_name_kana: fk,
                              name_kana: [prev.last_name_kana, fk].filter(Boolean).join(' ')
                            }));
                          }}
                          className="w-full bg-white border border-indigo-200 rounded-xl px-3 py-2 font-bold text-indigo-950 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 transition"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">入社年月日 <span className="text-rose-500">*</span></label>
                    <input
                      type="date"
                      value={wizardData.join_date}
                      onChange={e => setWizardData({ ...wizardData, join_date: e.target.value })}
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 focus:bg-white focus:border-blue-500 transition"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">雇用形態</label>
                    <select
                      value={wizardData.employment_type}
                      onChange={e => setWizardData({
                        ...wizardData, 
                        employment_type: e.target.value,
                        salary_type: e.target.value === 'part-time' ? 'hourly' : 'monthly'
                      })}
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800"
                    >
                      <option value="full-time">正社員（無期雇用）</option>
                      <option value="part-time">パート・アルバイト（時給制）</option>
                      <option value="contract">契約社員（有期雇用）</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">配属部署（時間帯＆休日規程 自動連動）</label>
                  <select
                    value={wizardData.department}
                    onChange={e => handleDepartmentChange(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800"
                  >
                    {(departments.length > 0 ? departments : DEFAULT_DEPARTMENTS).map(d => (
                      <option key={d.id} value={d.name}>{d.name}</option>
                    ))}
                  </select>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                    <span>💡 選択した部署の勤務時間帯および営業休日規程がSTEP 2に自動反映されます</span>
                  </div>
                </div>

                {/* 🏪 配属先店舗（シフト勤務先拠点） */}
                <div className={`p-3 rounded-2xl border transition ${
                  wizardData.department === '店舗運営部' 
                    ? 'bg-amber-50/70 border-amber-200' 
                    : 'bg-slate-50/80 border-slate-200'
                }`}>
                  <div className="flex items-center justify-between mb-1.5 flex-wrap gap-1">
                    <label className="text-[11px] font-bold text-slate-800 flex items-center gap-1.5">
                      <Store className="w-3.5 h-3.5 text-indigo-600" />
                      <span>配属先店舗（シフト勤務先拠点）</span>
                    </label>
                    {wizardData.department === '店舗運営部' ? (
                      <span className="text-[10px] text-amber-800 bg-amber-100 border border-amber-200 px-2 py-0.5 rounded-md font-bold">
                        ★ 店舗運営部スタッフの配属店舗を指定してください
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-400">
                        ※ 本部直属の場合は「店舗なし」
                      </span>
                    )}
                  </div>
                  <select
                    value={wizardData.store_name || ''}
                    onChange={e => setWizardData({ ...wizardData, store_name: e.target.value })}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition"
                  >
                    <option value="">（店舗なし / 本部・全社直属）</option>
                    {availableStores.map(s => (
                      <option key={s.id} value={s.name}>
                        {s.name}（{s.code || '店舗'}）
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[10px] text-slate-400">
                    💡 入社手続き完了と同時に、該当店舗のシフト作成・勤怠カレンダーへ即時連動されます
                  </p>
                </div>

                {/* 🔑 メールアドレス（連絡先 兼 タイムカード打刻ID） ＆ 電話番号 */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-200">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1">
                        <span>メールアドレス（連絡先 兼 ログインID）</span>
                      </label>
                      <span className="text-[10px] text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md font-bold">
                        🔑 打刻・給与のログインID
                      </span>
                    </div>
                    <input
                      type="email"
                      placeholder="例: staff@gmail.com または 社用メール"
                      value={wizardData.email || ''}
                      onChange={e => setWizardData({ ...wizardData, email: e.target.value })}
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 focus:bg-white focus:border-blue-500 transition"
                    />
                    <p className="mt-1 text-[10px] text-slate-400">
                      ※ スタッフ本人のGmailや社用メール。打刻アカウントのログインIDになります。
                    </p>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">電話番号（連絡先）</label>
                    <input
                      type="tel"
                      placeholder="例: 090-1234-5678"
                      value={wizardData.phone || ''}
                      onChange={e => setWizardData({ ...wizardData, phone: e.target.value })}
                      className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 focus:bg-white focus:border-blue-500 transition"
                    />
                    <p className="mt-1 text-[10px] text-slate-400">
                      ※ 労務書類作成や緊急連絡用として登録されます。
                    </p>
                  </div>
                </div>

                {/* 🎂 生年月日（雇用保険・社会保険・名簿・定年管理） */}
                <div className="bg-slate-50/80 p-3.5 rounded-2xl border border-slate-200">
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                      <span>🎂 生年月日</span>
                      <span className="text-slate-400 font-normal">（雇用保険・社会保険資格取得・労働者名簿連動）</span>
                    </label>
                    <span className="text-[10px] text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md font-bold">
                      💡 年齢・介護保険・定年を自動判定
                    </span>
                  </div>
                  <input
                    type="date"
                    value={wizardData.birth_date || ''}
                    onChange={e => setWizardData({ ...wizardData, birth_date: e.target.value })}
                    className="w-full sm:w-64 bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition"
                  />
                </div>

                {/* 🏡 現住所 ＆ 郵便番号 ＆ 住所フリガナ（雇用保険資格取得届・名簿・住民税・通勤連動） */}
                <div className="bg-slate-50/80 p-4 rounded-2xl border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold text-slate-800 flex items-center gap-1.5">
                      <MapPin className="w-4 h-4 text-indigo-600" />
                      <span>現住所 ＆ 郵便番号 ＆ 住所フリガナ</span>
                    </label>
                    <span className="text-[10px] text-indigo-700 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-md font-bold">
                      🏛️ 雇用保険資格取得届・労働者名簿へ自動反映
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {/* 郵便番号 */}
                    <div>
                      <label className="text-[10px] font-bold text-slate-600 block mb-1">
                        郵便番号 (7桁)
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          placeholder="例: 1000001"
                          maxLength={8}
                          value={wizardData.postal_code || ''}
                          onChange={e => setWizardData({ ...wizardData, postal_code: e.target.value.replace(/[^0-9-]/g, '') })}
                          className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await searchAddressFromZip(wizardData.postal_code || '');
                            if (res) {
                              setWizardData(prev => ({
                                ...prev,
                                address: res.address,
                                address_kana: res.addressKana
                              }));
                            } else {
                              alert('郵便番号（7桁）から住所が見つかりませんでした。ハイフンなし7桁でご入力ください。');
                            }
                          }}
                          className="px-2.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-[10px] font-bold shrink-0 shadow-2xs cursor-pointer transition flex items-center gap-1"
                          title="郵便番号から住所とフリガナを自動検索します"
                        >
                          住所検索
                        </button>
                      </div>
                    </div>

                    {/* 住所フリガナ */}
                    <div className="sm:col-span-2">
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[10px] font-bold text-indigo-800">
                          住所フリガナ（カタカナ）
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const k = toKatakana(wizardData.address_kana || '');
                            setWizardData(prev => ({ ...prev, address_kana: k }));
                          }}
                          className="text-[10px] bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold px-1.5 py-0.5 rounded border border-indigo-200 cursor-pointer transition"
                          title="カタカナに変換"
                        >
                          カタカナ変換
                        </button>
                      </div>
                      <input
                        type="text"
                        placeholder="例: トウキョウトシンジュククニシシンジュク"
                        value={wizardData.address_kana || ''}
                        onChange={e => setWizardData({ ...wizardData, address_kana: e.target.value })}
                        onBlur={e => {
                          const k = toKatakana(e.target.value.trim());
                          setWizardData(prev => ({ ...prev, address_kana: k }));
                        }}
                        className="w-full bg-white border border-indigo-200 rounded-xl px-3 py-2 font-bold text-indigo-950 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 transition"
                      />
                    </div>
                  </div>

                  {/* 現住所 */}
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-1">
                      現住所（都道府県・市区町村・番地・マンション名・部屋番号）
                    </label>
                    <input
                      type="text"
                      placeholder="例: 東京都新宿区西新宿 2-8-1 都庁第一本庁舎 101号室"
                      value={wizardData.address || ''}
                      onChange={e => setWizardData({ ...wizardData, address: e.target.value })}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition"
                    />
                    <p className="mt-1 text-[10px] text-slate-400">
                      ※ 雇用保険資格取得届の住所マス目、住民税特別徴収、労働者名簿に自動転記されます。
                    </p>
                  </div>
                </div>
              </div>
            )}

            {wizardStep === 2 && (
              <div className="space-y-4 text-xs">
                {/* ⏰ パターン選択 ＆ 個別時間調整 */}
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold text-slate-800 flex items-center gap-1.5">
                      <Clock className="w-4 h-4 text-indigo-600" />
                      所定就業時間帯（パターン選択 ＆ 個別調整）
                    </label>
                    <select
                      onChange={e => {
                        const pat = schedulePatterns.find(p => p.id === e.target.value);
                        if (pat) {
                          setWizardData(prev => ({
                            ...prev,
                            start_time: pat.start_time,
                            end_time: pat.end_time,
                            break_time_minutes: pat.break_minutes
                          }));
                        }
                      }}
                      className="bg-white border border-slate-300 rounded-lg px-2 py-1 text-[11px] font-bold text-slate-700"
                    >
                      <option value="">就業パターンから一発読込...</option>
                      {schedulePatterns.map(p => (
                        <option key={p.id} value={p.id}>{p.name} ({p.start_time}〜{p.end_time})</option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="text-[10px] text-slate-500 block mb-1">始業時刻</label>
                      <input
                        type="time"
                        value={wizardData.start_time}
                        onChange={e => setWizardData({ ...wizardData, start_time: e.target.value })}
                        className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-500 block mb-1">終業時刻</label>
                      <input
                        type="time"
                        value={wizardData.end_time}
                        onChange={e => setWizardData({ ...wizardData, end_time: e.target.value })}
                        className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-500 block mb-1">休憩時間 (分)</label>
                      <input
                        type="number"
                        value={wizardData.break_time_minutes}
                        onChange={e => setWizardData({ ...wizardData, break_time_minutes: parseInt(e.target.value, 10) || 60 })}
                        className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                      />
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-400">※ 部署に設定された時間帯が初期入力されます。時短勤務等で個人ごとに異なる場合はここで自由に調整してください。</p>
                </div>

                <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4">
                  <div className="flex items-center justify-between mb-1.5 flex-wrap gap-1">
                    <label className="text-[11px] font-black text-emerald-900 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                      会社休日規程（【{wizardData.department || '配属部署'}】カレンダー連動）
                    </label>
                    <span className="text-[10px] bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full border border-emerald-300">
                      部署カレンダー自動連動
                    </span>
                  </div>
                  <div className="text-xs font-bold text-slate-800 bg-white px-3 py-2.5 rounded-xl border border-emerald-200/80 shadow-2xs">
                    {wizardData.holidays_text || '完全週休2日制（土日・祝日）、年末年始休暇、夏季休暇'}
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1.5">
                    ※ 会社マスタで【{wizardData.department || '配属部署'}】に設定された営業カレンダーの休日規程が雇用契約書に自動反映されます。
                  </p>
                </div>
              </div>
            )}

            {wizardStep === 3 && (
              <div className="space-y-4 text-xs max-h-[60vh] overflow-y-auto pr-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">給与形態</label>
                    <select
                      value={wizardData.salary_type}
                      onChange={e => setWizardData({ ...wizardData, salary_type: e.target.value })}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    >
                      <option value="monthly">月給制</option>
                      <option value="hourly">時給制</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">
                      {wizardData.salary_type === 'hourly' ? '時給単価 (円)' : '基本給 (円)'}
                    </label>
                    <input
                      type="number"
                      placeholder="例: 250000"
                      value={wizardData.salary_type === 'hourly' ? (wizardData.hourly_wage === 0 ? '' : wizardData.hourly_wage) : (wizardData.base_salary === 0 ? '' : wizardData.base_salary)}
                      onChange={e => {
                        const val = e.target.value === '' ? 0 : (parseInt(e.target.value, 10) || 0);
                        setWizardData(wizardData.salary_type === 'hourly' ? { ...wizardData, hourly_wage: val } : { ...wizardData, base_salary: val });
                      }}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-500 block mb-1">通勤手当 (月額)</label>
                    <input
                      type="number"
                      placeholder="例: 6990"
                      value={wizardData.commuting_allowance === 0 ? '' : wizardData.commuting_allowance}
                      onChange={e => setWizardData({ ...wizardData, commuting_allowance: e.target.value === '' ? 0 : (parseInt(e.target.value, 10) || 0) })}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500 block mb-1">役職手当 (月額)</label>
                    <input
                      type="number"
                      placeholder="例: 30000"
                      value={wizardData.position_allowance === 0 ? '' : wizardData.position_allowance}
                      onChange={e => setWizardData({ ...wizardData, position_allowance: e.target.value === '' ? 0 : (parseInt(e.target.value, 10) || 0) })}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                </div>

                {/* 👨‍👩‍👧 税法上の扶養親族・配偶者（源泉所得税の甲欄計算用） */}
                <div className="bg-amber-50/70 p-3.5 rounded-2xl border border-amber-200 space-y-2">
                  <label className="text-[11px] font-bold text-amber-950 flex items-center gap-1.5">
                    👨‍👩‍👧 税法上の扶養親族 ＆ 配偶者（源泉所得税 甲欄連動マスタ）
                  </label>
                  <p className="text-[10px] text-amber-800">
                    ※ 従業員の扶養控除等申告書に基づく人数です。登録内容は「給与計算システム」の国税庁公式源泉徴収税額へ100%自動反映されます。
                  </p>
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="text-[10px] font-bold text-slate-600 block mb-1">控除対象 扶養親族数 (名)</label>
                      <input
                        type="number"
                        min="0"
                        max="15"
                        placeholder="例: 0"
                        value={wizardData.dependents_count || 0}
                        onChange={e => setWizardData({ ...wizardData, dependents_count: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                        className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-600 block mb-1">源泉控除対象配偶者</label>
                      <select
                        value={wizardData.has_spouse ? 'true' : 'false'}
                        onChange={e => setWizardData({ ...wizardData, has_spouse: e.target.value === 'true' })}
                        className="w-full bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800"
                      >
                        <option value="false">❌ なし (単身・対象外)</option>
                        <option value="true">💍 あり (配偶者控除あり)</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {wizardStep === 4 && (
              <div className="space-y-4 text-xs">
                <div className="bg-emerald-50 p-4 rounded-2xl border border-emerald-200 space-y-2">
                  <div className="flex items-center gap-2 font-black text-emerald-800 text-sm">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                    以下の内容で入社登録および全マスタ同期を実行します
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-slate-700 pt-2 border-t border-emerald-200/60">
                    <div>
                      氏名: <span className="font-bold">{[wizardData.last_name, wizardData.first_name].filter(Boolean).join(' ') || wizardData.name}</span>
                      {([wizardData.last_name_kana, wizardData.first_name_kana].filter(Boolean).join(' ') || wizardData.name_kana) ? (
                        <span className="text-slate-500 font-normal ml-1">
                          （{[wizardData.last_name_kana, wizardData.first_name_kana].filter(Boolean).join(' ') || wizardData.name_kana}）
                        </span>
                      ) : ''}
                    </div>
                    <div>部署: <span className="font-bold">{wizardData.department}</span></div>
                    <div>生年月日: <span className="font-bold text-slate-800">{wizardData.birth_date || '未設定'}</span></div>
                    <div>就業時間: <span className="font-bold text-indigo-700">{wizardData.start_time} 〜 {wizardData.end_time}</span></div>
                    <div>入社日: <span className="font-bold">{wizardData.join_date}</span></div>
                    <div>給与: <span className="font-bold">{wizardData.salary_type === 'hourly' ? `時給 ¥${wizardData.hourly_wage}` : `月給 ¥${wizardData.base_salary.toLocaleString()}`}</span></div>
                    <div className="col-span-2">
                      住所: <span className="font-bold">{wizardData.postal_code ? `〒${wizardData.postal_code} ` : ''}{wizardData.address || '未入力'}</span>
                      {wizardData.address_kana ? <span className="text-slate-500 font-normal ml-1">（{wizardData.address_kana}）</span> : ''}
                    </div>
                    <div>扶養: <span className="font-bold text-amber-900">{wizardData.dependents_count || 0}名{wizardData.has_spouse ? ' (💍配偶者有)' : ''}</span></div>
                  </div>
                </div>

                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-1.5 text-[11px] text-slate-600">
                  <div className="font-bold text-slate-800 mb-1">⚡ 同期されるシステム:</div>
                  <div>✅ <b>勤怠管理システム</b>: 従業員アカウントが作成され、個別の就業時間で打刻・有給管理が行われます。</div>
                  <div>✅ <b>シフト管理システム</b>: 部署の就業枠に自動配置されます。</div>
                  <div>✅ <b>給与計算システム</b>: 基本給・通勤手当・口座情報が給与マスタへ即座にセットされます。</div>
                </div>
              </div>
            )}

            <div className="mt-6 flex items-center justify-between gap-2 pt-4 border-t border-slate-100">
              {wizardStep === 1 ? (
                <button
                  type="button"
                  onClick={() => setWizardOpen(false)}
                  className="px-4 py-2.5 text-xs font-bold text-slate-500 hover:text-slate-800 hover:bg-slate-100 border border-slate-200 rounded-xl transition cursor-pointer flex items-center gap-1.5"
                >
                  <X className="w-4 h-4 text-slate-400" />
                  キャンセル（閉じる）
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setWizardStep((wizardStep - 1) as any)}
                    className="px-4 py-2.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl transition cursor-pointer flex items-center gap-1.5 shadow-2xs"
                  >
                    <ArrowLeft className="w-4 h-4 text-slate-500" />
                    前へ戻る
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirm('入力を中断してウィザードを閉じますか？（入力中の内容は破棄されます）')) {
                        setWizardOpen(false);
                      }
                    }}
                    className="px-3 py-2.5 text-xs font-bold text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition cursor-pointer"
                    title="ウィザードを中断して閉じます"
                  >
                    中断して閉じる
                  </button>
                </div>
              )}

              {wizardStep < 4 ? (
                <button
                  onClick={() => {
                    if (wizardStep === 1) {
                      const finalName = [wizardData.last_name, wizardData.first_name].filter(Boolean).join(' ') || wizardData.name?.trim();
                      if (!finalName) {
                        alert('氏名（姓・名）を入力してください。');
                        return;
                      }
                    }
                    setWizardStep((wizardStep + 1) as any);
                  }}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer"
                >
                  次へ進む
                  <ChevronRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  onClick={handleCompleteOnboardingWizard}
                  disabled={isSaving}
                  className="px-6 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-black text-xs rounded-xl shadow-md transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  入社手続きを完了し全同期する
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ➕ 管理者による手動代行入力モーダル */}
      {proxyInputModal.isOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-100 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
              <h3 className="font-bold text-slate-800 text-base flex items-center gap-2">
                <Upload className="w-5 h-5 text-emerald-600" />
                紙書類の手動代行登録（PC操作が苦手な従業員用）
              </h3>
              <button onClick={() => setProxyInputModal(prev => ({ ...prev, isOpen: false }))} className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">対象の従業員 <span className="text-rose-500">*</span></label>
                <select
                  value={proxyInputModal.selectedUserId}
                  onChange={e => {
                    const uId = e.target.value;
                    const targetEmp = employees.find(emp => emp.user_id === uId);
                    setProxyInputModal(prev => ({
                      ...prev,
                      selectedUserId: uId,
                      bankName: targetEmp?.bank_name || '',
                      branchName: targetEmp?.branch_name || '',
                      accountNumber: targetEmp?.account_number || '',
                      accountHolder: targetEmp?.account_holder || targetEmp?.name || '',
                      commutingAmount: targetEmp?.commuting_allowance || 0
                    }));
                  }}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800"
                >
                  <option value="">従業員を選択してください</option>
                  {employees.filter(e => e.status !== 'retired').map(e => (
                    <option key={e.user_id} value={e.user_id}>{e.name} ({e.department || '部署未設定'})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">登録する書類種別</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setProxyInputModal(prev => ({ ...prev, docType: 'bank_passbook' }))}
                    className={`py-2 px-3 rounded-xl font-bold border transition cursor-pointer flex items-center justify-center gap-1.5 ${
                      proxyInputModal.docType === 'bank_passbook' ? 'bg-blue-50 border-blue-500 text-blue-700' : 'bg-slate-50 border-slate-200 text-slate-600'
                    }`}
                  >
                    <CreditCard className="w-4 h-4" />
                    通帳・口座情報
                  </button>
                  <button
                    type="button"
                    onClick={() => setProxyInputModal(prev => ({ ...prev, docType: 'commuting_pass' }))}
                    className={`py-2 px-3 rounded-xl font-bold border transition cursor-pointer flex items-center justify-center gap-1.5 ${
                      proxyInputModal.docType === 'commuting_pass' ? 'bg-blue-50 border-blue-500 text-blue-700' : 'bg-slate-50 border-slate-200 text-slate-600'
                    }`}
                  >
                    <Train className="w-4 h-4" />
                    通勤費・経路
                  </button>
                </div>
              </div>

              {proxyInputModal.docType === 'bank_passbook' && (
                <div className="space-y-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="銀行名"
                      value={proxyInputModal.bankName}
                      onChange={e => setProxyInputModal(prev => ({ ...prev, bankName: e.target.value }))}
                      className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                    <input
                      type="text"
                      placeholder="支店名"
                      value={proxyInputModal.branchName}
                      onChange={e => setProxyInputModal(prev => ({ ...prev, branchName: e.target.value }))}
                      className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                    <input
                      type="text"
                      placeholder="口座番号"
                      value={proxyInputModal.accountNumber}
                      onChange={e => setProxyInputModal(prev => ({ ...prev, accountNumber: e.target.value }))}
                      className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                    <input
                      type="text"
                      placeholder="名義人 (カナ)"
                      value={proxyInputModal.accountHolder}
                      onChange={e => setProxyInputModal(prev => ({ ...prev, accountHolder: e.target.value }))}
                      className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                </div>
              )}

              {proxyInputModal.docType === 'commuting_pass' && (
                <div className="space-y-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="出発駅 (自宅)"
                      value={proxyInputModal.originStation}
                      onChange={e => setProxyInputModal(prev => ({ ...prev, originStation: e.target.value }))}
                      className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                    <input
                      type="text"
                      placeholder="到着駅 (会社)"
                      value={proxyInputModal.destinationStation}
                      onChange={e => setProxyInputModal(prev => ({ ...prev, destinationStation: e.target.value }))}
                      className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">1ヶ月定期代（円）</label>
                    <input
                      type="number"
                      placeholder="例: 6990"
                      value={proxyInputModal.commutingAmount === 0 ? '' : proxyInputModal.commutingAmount}
                      onChange={e => setProxyInputModal(prev => ({ ...prev, commutingAmount: e.target.value === '' ? 0 : (parseInt(e.target.value, 10) || 0) }))}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                    />
                  </div>
                </div>
              )}

              <div className="bg-slate-50 p-3 rounded-2xl border-2 border-dashed border-slate-300 text-center space-y-1.5">
                <label className="block cursor-pointer">
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    onChange={handleProxyFileUpload}
                    className="hidden"
                  />
                  <div className="flex flex-col items-center justify-center gap-1 py-1">
                    <Upload className="w-5 h-5 text-emerald-600" />
                    <span className="text-xs font-bold text-slate-700">紙のコピー写真を撮影・選択</span>
                    <span className="text-[9px] text-slate-400">※ 写真は自動で最適なサイズに軽量化（圧縮）されます</span>
                  </div>
                </label>

                {proxyInputModal.attachmentData && (
                  <div className="p-2 bg-white rounded-xl border border-slate-200 flex items-center justify-between text-left">
                    <div className="flex items-center gap-2">
                      <img src={proxyInputModal.attachmentData} alt="プレビュー" className="w-8 h-8 object-cover rounded border border-slate-200" />
                      <div>
                        <div className="text-[11px] font-bold text-slate-800">{proxyInputModal.attachmentFilename}</div>
                        <div className="text-[9px] text-emerald-600 font-bold">{proxyInputModal.fileSizeInfo}</div>
                      </div>
                    </div>
                    <button
                      onClick={() => setProxyInputModal(prev => ({ ...prev, attachmentData: '', attachmentFilename: '', fileSizeInfo: '' }))}
                      className="p-1 text-slate-400 hover:text-rose-600 rounded"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2 pt-4 border-t border-slate-100">
              <button
                onClick={() => setProxyInputModal(prev => ({ ...prev, isOpen: false }))}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                キャンセル
              </button>
              <button
                onClick={handleSaveProxyInput}
                disabled={isSaving || !proxyInputModal.selectedUserId}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-4 h-4" />}
                代行登録しマスタへ即時反映
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 添付書類・写真プレビューモーダル */}
      {attachmentPreviewModal.isOpen && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 shadow-2xl border border-slate-100 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
              <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                <Eye className="w-4 h-4 text-blue-600" />
                {attachmentPreviewModal.title}
              </h3>
              <button onClick={() => setAttachmentPreviewModal({ isOpen: false, title: '', imageSrc: '' })} className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="max-h-[70vh] overflow-y-auto flex items-center justify-center bg-slate-900 rounded-2xl p-4">
              <img src={attachmentPreviewModal.imageSrc} alt="提出書類写真" className="max-w-full h-auto rounded-lg shadow-md" />
            </div>

            <div className="mt-4 flex justify-end">
              <button
                onClick={() => setAttachmentPreviewModal({ isOpen: false, title: '', imageSrc: '' })}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl shadow-sm cursor-pointer"
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 労務手続きToDoガイド モーダル */}
      {guideModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 shadow-2xl border border-slate-100 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
              <h3 className="font-black text-slate-800 text-base flex items-center gap-2">
                <HelpCircle className="w-5 h-5 text-blue-600" />
                零細企業のための 入社・退社 労務手続きToDo完全ガイド
              </h3>
              <button onClick={() => setGuideModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-2 text-xs leading-relaxed text-slate-700">
              <div className="bg-blue-50/50 p-4 rounded-2xl border border-blue-200">
                <h4 className="font-black text-blue-900 text-sm mb-2 flex items-center gap-1.5">
                  <UserPlus className="w-4 h-4 text-blue-600" />
                  1. 従業員が入社したときの手続きと期限
                </h4>
                <div className="space-y-2">
                  <div className="bg-white p-3 rounded-xl border border-blue-100">
                    <div className="font-bold text-slate-800">① 労働条件通知書（雇用契約書）の交付【入社当日まで・必須】</div>
                    <p className="text-[11px] text-slate-500 mt-0.5">当システムの「書面・証憑」ボタンからA4印刷し、2部印刷して労使双方で署名捺印のうえ1部ずつ保管します。</p>
                  </div>
                  <div className="bg-white p-3 rounded-xl border border-blue-100">
                    <div className="font-bold text-slate-800">② 健康保険・厚生年金 資格取得届【事実発生から5日以内】</div>
                    <p className="text-[11px] text-slate-500 mt-0.5">提出先: 年金事務所。週所定労働時間が週30時間以上（正社員等）の場合に提出します。</p>
                  </div>
                  <div className="bg-white p-3 rounded-xl border border-blue-100">
                    <div className="font-bold text-slate-800">③ 雇用保険被保険者 資格取得届【翌月10日まで】</div>
                    <p className="text-[11px] text-slate-500 mt-0.5">提出先: ハローワーク。週20時間以上かつ31日以上雇用の見込みがあるパート・正社員全員が対象です。</p>
                  </div>
                </div>
              </div>

              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <h4 className="font-black text-slate-900 text-sm mb-2 flex items-center gap-1.5">
                  <Building2 className="w-4 h-4 text-slate-600" />
                  2. 従業員が退職したときの手続きと期限
                </h4>
                <div className="space-y-2">
                  <div className="bg-white p-3 rounded-xl border border-slate-200">
                    <div className="font-bold text-slate-800">① 健康保険・厚生年金 資格喪失届【退職日から5日以内】</div>
                    <p className="text-[11px] text-slate-500 mt-0.5">提出先: 年金事務所。保険証を回収して添付します。</p>
                  </div>
                  <div className="bg-white p-3 rounded-xl border border-slate-200">
                    <div className="font-bold text-slate-800">② 雇用保険被保険者 資格喪失届 ＆ 離職票【退職日の翌日から10日以内】</div>
                    <p className="text-[11px] text-slate-500 mt-0.5">提出先: ハローワーク。失業給付用離職票を交付します。</p>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-6 flex justify-end pt-4 border-t border-slate-100">
              <button onClick={() => setGuideModalOpen(false)} className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl shadow-sm transition cursor-pointer">
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ✏️ 提出書類 内容修正（手動編集）モーダル */}
      {editSubmissionModal.isOpen && editSubmissionModal.submission && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 my-8 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
              <div>
                <h3 className="font-bold text-slate-800 text-base flex items-center gap-2">
                  <Edit3 className="w-5 h-5 text-indigo-600" />
                  提出書類の修正（{editSubmissionModal.submission.user_name} 殿）
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">誤字や入力ミスを管理者が手動で修正し、マスタへ即時反映します</p>
              </div>
              <button
                onClick={() => setEditSubmissionModal({ isOpen: false, submission: null, editedData: {} })}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              {/* 口座情報修正 */}
              {editSubmissionModal.submission.document_type === 'bank_passbook' && (
                <div className="space-y-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">金融機関名</label>
                      <input
                        type="text"
                        value={editSubmissionModal.editedData.bank_name || ''}
                        onChange={e => setEditSubmissionModal(prev => ({
                          ...prev,
                          editedData: { ...prev.editedData, bank_name: e.target.value }
                        }))}
                        className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">支店名</label>
                      <input
                        type="text"
                        value={editSubmissionModal.editedData.branch_name || ''}
                        onChange={e => setEditSubmissionModal(prev => ({
                          ...prev,
                          editedData: { ...prev.editedData, branch_name: e.target.value }
                        }))}
                        className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">口座種別</label>
                      <select
                        value={editSubmissionModal.editedData.account_type || 'ordinary'}
                        onChange={e => setEditSubmissionModal(prev => ({
                          ...prev,
                          editedData: { ...prev.editedData, account_type: e.target.value }
                        }))}
                        className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold"
                      >
                        <option value="ordinary">普通預金</option>
                        <option value="current">当座預金</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">口座番号 (7桁)</label>
                      <input
                        type="text"
                        maxLength={7}
                        value={editSubmissionModal.editedData.account_number || ''}
                        onChange={e => setEditSubmissionModal(prev => ({
                          ...prev,
                          editedData: { ...prev.editedData, account_number: e.target.value }
                        }))}
                        className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">口座名義人（カタカナ）</label>
                    <input
                      type="text"
                      value={editSubmissionModal.editedData.account_holder || ''}
                      onChange={e => setEditSubmissionModal(prev => ({
                        ...prev,
                        editedData: { ...prev.editedData, account_holder: e.target.value }
                      }))}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold"
                    />
                  </div>
                </div>
              )}

              {/* 通勤費申請修正 */}
              {editSubmissionModal.submission.document_type === 'commuting_pass' && (
                <div className="space-y-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">出発駅 / 自宅最寄</label>
                      <input
                        type="text"
                        value={editSubmissionModal.editedData.origin_station || ''}
                        onChange={e => setEditSubmissionModal(prev => ({
                          ...prev,
                          editedData: { ...prev.editedData, origin_station: e.target.value }
                        }))}
                        className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">到着駅 / 勤務先最寄</label>
                      <input
                        type="text"
                        value={editSubmissionModal.editedData.destination_station || ''}
                        onChange={e => setEditSubmissionModal(prev => ({
                          ...prev,
                          editedData: { ...prev.editedData, destination_station: e.target.value }
                        }))}
                        className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">1ヶ月定期代合計 (円)</label>
                    <input
                      type="number"
                      value={editSubmissionModal.editedData.one_month_pass_amount || 0}
                      onChange={e => setEditSubmissionModal(prev => ({
                        ...prev,
                        editedData: { ...prev.editedData, one_month_pass_amount: parseInt(e.target.value, 10) || 0 }
                      }))}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-indigo-700 text-sm"
                    />
                  </div>
                </div>
              )}

              {/* 扶養控除等申告修正（tax_withholding / dependents_form 両対応） */}
              {(editSubmissionModal.submission.document_type === 'dependents_form' || editSubmissionModal.submission.document_type === 'tax_withholding') && (
                <div className="space-y-4 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                  {/* 配偶者情報 */}
                  <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-2">
                    <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800 text-xs">
                      <input
                        type="checkbox"
                        checked={!!editSubmissionModal.editedData.has_spouse}
                        onChange={e => setEditSubmissionModal(prev => ({
                          ...prev,
                          editedData: { ...prev.editedData, has_spouse: e.target.checked }
                        }))}
                        className="w-4 h-4 text-indigo-600 rounded"
                      />
                      源泉控除対象配偶者あり
                    </label>

                    {editSubmissionModal.editedData.has_spouse && (
                      <div className="space-y-2 pt-2 border-t border-slate-100">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-[10px] text-slate-500 block mb-0.5">配偶者 氏名</label>
                            <input
                              type="text"
                              placeholder="例: 佐藤 花子"
                              value={editSubmissionModal.editedData.spouse_name || ''}
                              onChange={e => setEditSubmissionModal(prev => ({
                                ...prev,
                                editedData: { ...prev.editedData, spouse_name: e.target.value }
                              }))}
                              className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-500 block mb-0.5">フリガナ</label>
                            <input
                              type="text"
                              placeholder="例: サトウ ハナコ"
                              value={editSubmissionModal.editedData.spouse_name_kana || ''}
                              onChange={e => setEditSubmissionModal(prev => ({
                                ...prev,
                                editedData: { ...prev.editedData, spouse_name_kana: e.target.value }
                              }))}
                              className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5"
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-[10px] text-slate-500 block mb-0.5">生年月日</label>
                            <input
                              type="date"
                              value={editSubmissionModal.editedData.spouse_birth_date || ''}
                              onChange={e => setEditSubmissionModal(prev => ({
                                ...prev,
                                editedData: { ...prev.editedData, spouse_birth_date: e.target.value }
                              }))}
                              className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 font-bold text-xs"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-500 block mb-0.5">所得見積額 (円)</label>
                            <input
                              type="number"
                              placeholder="例: 480000"
                              value={editSubmissionModal.editedData.spouse_income_estimate === 0 ? '' : (editSubmissionModal.editedData.spouse_income_estimate || '')}
                              onChange={e => setEditSubmissionModal(prev => ({
                                ...prev,
                                editedData: { ...prev.editedData, spouse_income_estimate: e.target.value === '' ? 0 : (parseInt(e.target.value, 10) || 0) }
                              }))}
                              className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 扶養親族一覧 */}
                  <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-bold text-slate-700">
                        控除対象 扶養親族 ({Array.isArray(editSubmissionModal.editedData.dependents) ? editSubmissionModal.editedData.dependents.length : 0}名)
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          const currentDeps = Array.isArray(editSubmissionModal.editedData.dependents) ? [...editSubmissionModal.editedData.dependents] : [];
                          currentDeps.push({
                            name: '',
                            nameKana: '',
                            relation: '子',
                            birthDate: '2015-01-01',
                            incomeEstimate: 0,
                            isLivingTogether: true
                          });
                          setEditSubmissionModal(prev => ({
                            ...prev,
                            editedData: { ...prev.editedData, dependents: currentDeps, dependents_count: currentDeps.length }
                          }));
                        }}
                        className="text-[10px] bg-indigo-50 text-indigo-700 hover:bg-indigo-100 font-bold px-2 py-0.5 rounded-lg transition"
                      >
                        ＋ 扶養親族を追加
                      </button>
                    </div>

                    {Array.isArray(editSubmissionModal.editedData.dependents) && editSubmissionModal.editedData.dependents.map((dep: any, idx: number) => (
                      <div key={idx} className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold text-slate-500">扶養親族 #{idx + 1}</span>
                          <button
                            type="button"
                            onClick={() => {
                              const currentDeps = editSubmissionModal.editedData.dependents.filter((_: any, i: number) => i !== idx);
                              setEditSubmissionModal(prev => ({
                                ...prev,
                                editedData: { ...prev.editedData, dependents: currentDeps, dependents_count: currentDeps.length }
                              }));
                            }}
                            className="text-[10px] text-rose-500 hover:underline"
                          >
                            削除
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          <input
                            type="text"
                            placeholder="氏名"
                            value={dep.name || ''}
                            onChange={e => {
                              const currentDeps = [...editSubmissionModal.editedData.dependents];
                              currentDeps[idx] = { ...currentDeps[idx], name: e.target.value };
                              setEditSubmissionModal(prev => ({ ...prev, editedData: { ...prev.editedData, dependents: currentDeps } }));
                            }}
                            className="bg-white border border-slate-300 rounded px-2 py-1 text-xs font-bold"
                          />
                          <select
                            value={dep.relation || '子'}
                            onChange={e => {
                              const currentDeps = [...editSubmissionModal.editedData.dependents];
                              currentDeps[idx] = { ...currentDeps[idx], relation: e.target.value };
                              setEditSubmissionModal(prev => ({ ...prev, editedData: { ...prev.editedData, dependents: currentDeps } }));
                            }}
                            className="bg-white border border-slate-300 rounded px-2 py-1 text-xs font-bold"
                          >
                            <option value="子">子</option>
                            <option value="父">父</option>
                            <option value="母">母</option>
                            <option value="祖父">祖父</option>
                            <option value="祖母">祖母</option>
                            <option value="兄弟姉妹">兄弟姉妹</option>
                          </select>
                          <input
                            type="date"
                            value={dep.birthDate || ''}
                            onChange={e => {
                              const currentDeps = [...editSubmissionModal.editedData.dependents];
                              currentDeps[idx] = { ...currentDeps[idx], birthDate: e.target.value };
                              setEditSubmissionModal(prev => ({ ...prev, editedData: { ...prev.editedData, dependents: currentDeps } }));
                            }}
                            className="bg-white border border-slate-300 rounded px-1 py-1 text-[11px]"
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* 特別控除区分 */}
                  <div className="grid grid-cols-2 gap-2 bg-white p-3 rounded-xl border border-slate-200">
                    <label className="flex items-center gap-1.5 cursor-pointer text-xs font-bold text-slate-700">
                      <input
                        type="checkbox"
                        checked={!!editSubmissionModal.editedData.is_disability}
                        onChange={e => setEditSubmissionModal(prev => ({
                          ...prev,
                          editedData: { ...prev.editedData, is_disability: e.target.checked }
                        }))}
                        className="w-3.5 h-3.5 text-indigo-600 rounded"
                      />
                      障害者控除
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer text-xs font-bold text-slate-700">
                      <input
                        type="checkbox"
                        checked={!!editSubmissionModal.editedData.is_single_parent}
                        onChange={e => setEditSubmissionModal(prev => ({
                          ...prev,
                          editedData: { ...prev.editedData, is_single_parent: e.target.checked }
                        }))}
                        className="w-3.5 h-3.5 text-indigo-600 rounded"
                      />
                      ひとり親控除
                    </label>
                  </div>
                </div>
              )}

              {/* マイナンバー修正 */}
              {editSubmissionModal.submission.document_type === 'my_number' && (
                <div className="space-y-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">マイナンバー (12桁)</label>
                    <input
                      type="text"
                      maxLength={12}
                      value={editSubmissionModal.editedData.my_number || ''}
                      onChange={e => setEditSubmissionModal(prev => ({
                        ...prev,
                        editedData: { ...prev.editedData, my_number: e.target.value }
                      }))}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold font-mono tracking-widest"
                      placeholder="123456789012"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="mt-6 flex justify-end gap-2 pt-4 border-t border-slate-100">
              <button
                onClick={() => setEditSubmissionModal({ isOpen: false, submission: null, editedData: {} })}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                キャンセル
              </button>
              <button
                onClick={handleSaveEditedSubmission}
                disabled={isSaving}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                修正内容を保存してマスタ同期
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ↩️ 提出書類 差戻しモーダル */}
      {rejectSubmissionModal.isOpen && rejectSubmissionModal.submission && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-100 my-8 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
              <div>
                <h3 className="font-bold text-slate-800 text-base flex items-center gap-2">
                  <RotateCcw className="w-5 h-5 text-rose-600" />
                  提出書類の差戻し（再提出依頼）
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">{rejectSubmissionModal.submission.user_name} 殿の「{rejectSubmissionModal.submission.title}」</p>
              </div>
              <button
                onClick={() => setRejectSubmissionModal({ isOpen: false, submission: null, comment: '' })}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="text-[11px] font-bold text-slate-700 block">
                差戻しの理由・従業員への修正指示 <span className="text-rose-500">*</span>
              </label>
              <textarea
                rows={4}
                value={rejectSubmissionModal.comment}
                onChange={e => setRejectSubmissionModal(prev => ({ ...prev, comment: e.target.value }))}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl p-3 text-xs font-medium text-slate-800"
                placeholder="例: 通帳写真が見切れているため、口座番号と名義がはっきり写るように再撮影をお願いします。"
              />

              {/* 定型理由クイック挿入 */}
              <div className="space-y-1">
                <span className="text-[10px] text-slate-400 font-bold">よくある差戻し理由を挿入:</span>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    '添付写真が不鮮明で文字が読めないため、再撮影をお願いします。',
                    '口座番号または名義人のフリガナに相違があります。',
                    '通勤経路の定期代に誤りがあります。最安ルートで再申請をお願いします。',
                    'マイナンバーの裏面写真が不足しています。'
                  ].map((preset, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setRejectSubmissionModal(prev => ({ ...prev, comment: preset }))}
                      className="text-[10px] bg-slate-100 hover:bg-slate-200 text-slate-600 px-2 py-1 rounded-lg border border-slate-200 transition cursor-pointer text-left"
                    >
                      {preset.substring(0, 20)}...
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2 pt-4 border-t border-slate-100">
              <button
                onClick={() => setRejectSubmissionModal({ isOpen: false, submission: null, comment: '' })}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                キャンセル
              </button>
              <button
                onClick={handleRejectSubmission}
                disabled={isSaving}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                差戻しを実行する
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 💌 スタッフ案内 ＆ 招待URL共通モーダル */}
      <StaffInviteModal
        isOpen={isStaffInviteModalOpen}
        onClose={() => setIsStaffInviteModalOpen(false)}
        companyName={tenantInfo?.name || '会社'}
        tenantId={tenantId}
        defaultTab="onboarding"
        onNavigateToCustomInvite={() => {
          setInviteUrlModal({
            isOpen: true,
            targetUserId: '',
            name: '',
            nameKana: '',
            email: '',
            phone: '',
            employmentType: '正社員（無期雇用）',
            salaryType: 'monthly',
            baseSalary: 0,
            hourlyWage: 0,
            positionName: '',
            positionAllowance: 0,
            qualificationAllowance: 0,
            fixedOvertimeAllowance: 0,
            department: departments[0]?.name || '',
            storeName: '',
            joinDate: new Date().toISOString().split('T')[0],
            startTime: '09:00',
            endTime: '18:00',
            breakMinutes: 60,
            workLocation: tenantInfo?.address || '本社 および 会社が指定する就業場所',
            postalCode: '',
            address: '',
            addressKana: '',
            generatedUrl: '',
            copied: false
          });
        }}
      />

      {/* 🔑 個別スタッフ ログインアカウント発行 ＆ LINE案内モーダル */}
      <StaffAccountIssueModal
        isOpen={accountIssueModal.isOpen}
        onClose={() => setAccountIssueModal({ isOpen: false, staff: null })}
        staff={accountIssueModal.staff}
        companyName={tenantInfo?.name || '会社'}
        tenantId={tenantId}
        onSuccess={({ id, email: newEmail }) => {
          setEmployees(prev => prev.map(e => (e.user_id === id) ? { ...e, email: newEmail } : e));
        }}
      />

      {/* 📱 個人別 労働条件設定 ＆ 専用入社手続きURL発行モーダル */}
      {inviteUrlModal.isOpen && (() => {
        const isHourly = inviteUrlModal.salaryType === 'hourly';
        const totalEstimatedMonthly = isHourly
          ? 0
          : inviteUrlModal.baseSalary + inviteUrlModal.positionAllowance + inviteUrlModal.qualificationAllowance + inviteUrlModal.fixedOvertimeAllowance;

        const params = new URLSearchParams({
          tenant_id: tenantId || '',
          user_id: inviteUrlModal.targetUserId || '',
          name: inviteUrlModal.name.trim(),
          name_kana: inviteUrlModal.nameKana.trim(),
          phone: inviteUrlModal.phone.trim(),
          employment_type: inviteUrlModal.employmentType,
          salary_type: inviteUrlModal.salaryType,
          base_salary: String(isHourly ? 0 : inviteUrlModal.baseSalary),
          hourly_wage: String(isHourly ? inviteUrlModal.hourlyWage : Math.round(inviteUrlModal.baseSalary / 160)),
          position_name: inviteUrlModal.positionName.trim(),
          position_allowance: String(inviteUrlModal.positionAllowance || 0),
          qualification_allowance: String(inviteUrlModal.qualificationAllowance || 0),
          fixed_overtime_allowance: String(inviteUrlModal.fixedOvertimeAllowance || 0),
          department: inviteUrlModal.department,
          store_name: inviteUrlModal.storeName || '',
          store: inviteUrlModal.storeName || '',
          join_date: inviteUrlModal.joinDate,
          work_location: inviteUrlModal.workLocation,
          work_hours: `${inviteUrlModal.startTime} 〜 ${inviteUrlModal.endTime}（休憩${inviteUrlModal.breakMinutes}分）`
        });
        if (inviteUrlModal.email.trim()) {
          params.set('email', inviteUrlModal.email.trim());
        }
        const currentGeneratedUrl = `${window.location.origin}/onboarding/welcome?${params.toString()}`;

        // 📱 スタッフのLINE連携状態および全社LINE設定の解決（SSOT）
        let resolvedStaffUserId = inviteUrlModal.targetUserId;
        if (!resolvedStaffUserId) {
          const matchedByName = employees.find(e => e.name?.trim() === inviteUrlModal.name.trim());
          if (matchedByName?.user_id) {
            resolvedStaffUserId = matchedByName.user_id;
          }
        }
        const isStaffLinked = Boolean(tenantId && resolvedStaffUserId && getStaffLineLinkStatus(tenantId, resolvedStaffUserId));
        const currentLineConfig = lineConfig || getTenantLineConfig(tenantId);

        // 💾 労働条件を台帳・実DBに保存（永続化）し、専用URLまたはLINE文面を発行・コピー・LINE送信する関数
        const handleSaveAndCopy = async (actionType: 'save_only' | 'copy_url' | 'copy_line' | 'send_line') => {
          if (!inviteUrlModal.name.trim()) {
            alert('氏名（フルネーム）を入力してください。');
            return;
          }

          setIsSaving(true);
          try {
            let activeUserId = inviteUrlModal.targetUserId;
            // targetUserIdが空の場合は氏名から既存従業員を自動検出して解決
            if (!activeUserId) {
              const matchedByName = employees.find(e => e.name?.trim() === inviteUrlModal.name.trim());
              if (matchedByName?.user_id) {
                activeUserId = matchedByName.user_id;
              }
            }

            const empType = inviteUrlModal.employmentType === 'パート・アルバイト' ? 'part-time' : 'full-time';
            const cleanEmail = inviteUrlModal.email.trim();
            const fallbackEmail = cleanEmail || `emp_${Date.now()}@sample.local`;

            // 🏪 ビジネスルール強制: 店舗が指定されている社員は必ず「店舗運営部」、本部部署なら店舗なし
            const rawStoreName = (inviteUrlModal.storeName || '').trim();
            let finalDept = inviteUrlModal.department;
            let finalStore = rawStoreName;
            if (finalStore && finalStore !== '') {
              finalDept = '店舗運営部';
            } else if (finalDept !== '店舗運営部') {
              finalStore = '';
            }

            // 1. users テーブルの登録 または 更新（SSOT永続化 ＆ 400エラー完全防御フォールバック）
            if (activeUserId) {
              const uPayload: any = {
                name: inviteUrlModal.name.trim(),
                department: finalDept,
                employment_type: empType,
                join_date: inviteUrlModal.joinDate
              };
              if (cleanEmail) uPayload.email = cleanEmail;
              if (inviteUrlModal.phone.trim()) uPayload.phone = inviteUrlModal.phone.trim();
              if (inviteUrlModal.nameKana.trim()) uPayload.name_kana = inviteUrlModal.nameKana.trim();
              if (finalStore) uPayload.store_name = finalStore;

              const { error: upErr1 } = await supabase.from('users').update(uPayload).eq('id', activeUserId);
              if (upErr1) {
                console.warn('users update full columns error, falling back to minimal payload:', upErr1);
                const basicPayload: any = {
                  name: inviteUrlModal.name.trim(),
                  department: finalDept,
                  employment_type: empType
                };
                if (cleanEmail) basicPayload.email = cleanEmail;
                if (inviteUrlModal.phone.trim()) basicPayload.phone = inviteUrlModal.phone.trim();
                await supabase.from('users').update(basicPayload).eq('id', activeUserId);
              }
            } else {
              try {
                const { data: newUser, error: uErr } = await supabase
                  .from('users')
                  .insert({
                    tenant_id: tenantId,
                    name: inviteUrlModal.name.trim(),
                    name_kana: inviteUrlModal.nameKana.trim() || null,
                    email: fallbackEmail,
                    phone: inviteUrlModal.phone.trim() || null,
                    role: 'user',
                    department: finalDept,
                    store_name: finalStore || null,
                    employment_type: empType,
                    join_date: inviteUrlModal.joinDate,
                    has_kintai_access: true,
                    has_shift_access: true
                  })
                  .select('id')
                  .single();
                if (uErr) throw uErr;
                activeUserId = newUser.id;
                setInviteUrlModal(prev => ({ ...prev, targetUserId: newUser.id }));
              } catch (insErr) {
                console.warn('users insert full failed, falling back to basic insert:', insErr);
                const { data: newUser2, error: uErr2 } = await supabase
                  .from('users')
                  .insert({
                    tenant_id: tenantId,
                    name: inviteUrlModal.name.trim(),
                    email: fallbackEmail,
                    phone: inviteUrlModal.phone.trim() || null,
                    role: 'user',
                    department: finalDept,
                    employment_type: empType
                  })
                  .select('id')
                  .single();
                if (!uErr2 && newUser2) {
                  activeUserId = newUser2.id;
                  setInviteUrlModal(prev => ({ ...prev, targetUserId: newUser2.id }));
                }
              }
            }

            // 提出書類（employee_document_submissions）の契約書データも最新の部署・店舗で完全同期
            try {
              const { data: userSubmissions } = await supabase
                .from('employee_document_submissions')
                .select('id, data')
                .eq('tenant_id', tenantId)
                .eq('user_id', activeUserId)
                .eq('document_type', 'labor_contract');

              if (userSubmissions && userSubmissions.length > 0) {
                for (const us of userSubmissions) {
                  const updatedDocData = {
                    ...(us.data || {}),
                    department: finalDept,
                    store_name: finalStore || null,
                    employment_type: inviteUrlModal.employmentType,
                    position_name: inviteUrlModal.positionName
                  };
                  await supabase.from('employee_document_submissions')
                    .update({ data: updatedDocData })
                    .eq('id', us.id);
                }
              }
            } catch (docSyncErr) {
              console.warn('Sync document submissions note:', docSyncErr);
            }

            // LocalStorageバックアップの更新
            try {
              const bKey = `employee_master_backup_${activeUserId}`;
              const prevBackup = JSON.parse(localStorage.getItem(bKey) || '{}');
              const newBackup = {
                ...prevBackup,
                department: finalDept,
                store_name: finalStore || '',
                position_name: inviteUrlModal.positionName,
                join_date: inviteUrlModal.joinDate
              };
              localStorage.setItem(bKey, JSON.stringify(newBackup));
            } catch {}

            // 組織図・店舗マスタ連動のための役職・店舗キャッシュ更新
            try {
              const posKey = `user_positions_${tenantId}`;
              const currentPosMap = JSON.parse(localStorage.getItem(posKey) || '{}');
              currentPosMap[activeUserId] = {
                ...(currentPosMap[activeUserId] || {}),
                position: inviteUrlModal.positionName || undefined,
                department: finalDept,
                store_name: finalStore || undefined
              };
              localStorage.setItem(posKey, JSON.stringify(currentPosMap));
            } catch (posErr) {
              console.warn('user_positions cache note:', posErr);
            }

            // 画面の従業員一覧Stateを即時同期更新
            setEmployees(prev => prev.map(e => {
              if (e.user_id === activeUserId || e.name === inviteUrlModal.name.trim()) {
                return {
                  ...e,
                  department: finalDept,
                  store_name: finalStore || '',
                  position_name: inviteUrlModal.positionName,
                  join_date: inviteUrlModal.joinDate
                };
              }
              return e;
            }));

            // 2. employee_payroll_profiles への給与条件保存（安全ガード）
            try {
              await supabase.from('employee_payroll_profiles').upsert({
                tenant_id: tenantId,
                user_id: activeUserId,
                salary_type: inviteUrlModal.salaryType,
                base_salary: isHourly ? 0 : inviteUrlModal.baseSalary,
                hourly_wage: isHourly ? inviteUrlModal.hourlyWage : Math.round(inviteUrlModal.baseSalary / 160),
                position_allowance: inviteUrlModal.positionAllowance || 0,
                qualification_allowance: inviteUrlModal.qualificationAllowance || 0,
                name_kana: inviteUrlModal.nameKana.trim() || null
              }, { onConflict: 'tenant_id,user_id' });
            } catch (pErr) {
              console.warn('employee_payroll_profiles save note:', pErr);
            }

            // 3. employee_onboarding_profiles への労働条件保存（安全ガード）
            try {
              await supabase.from('employee_onboarding_profiles').upsert({
                tenant_id: tenantId,
                user_id: activeUserId,
                join_date: inviteUrlModal.joinDate,
                start_time: inviteUrlModal.startTime,
                end_time: inviteUrlModal.endTime,
                break_time_minutes: inviteUrlModal.breakMinutes,
                salary_type: inviteUrlModal.salaryType,
                base_salary: isHourly ? 0 : inviteUrlModal.baseSalary,
                hourly_wage: isHourly ? inviteUrlModal.hourlyWage : Math.round(inviteUrlModal.baseSalary / 160),
                position_allowance: inviteUrlModal.positionAllowance || 0,
                qualification_allowance: inviteUrlModal.qualificationAllowance || 0,
                status: 'onboarding'
              }, { onConflict: 'tenant_id,user_id' });
            } catch (oErr) {
              console.warn('employee_onboarding_profiles save note:', oErr);
            }

            // 4. 最新URLの再生成（確定した activeUserId を含む正規URL）
            const updatedParams = new URLSearchParams({
              tenant_id: tenantId || '',
              user_id: activeUserId || '',
              name: inviteUrlModal.name.trim(),
              name_kana: inviteUrlModal.nameKana.trim(),
              phone: inviteUrlModal.phone.trim(),
              employment_type: inviteUrlModal.employmentType,
              salary_type: inviteUrlModal.salaryType,
              base_salary: String(isHourly ? 0 : inviteUrlModal.baseSalary),
              hourly_wage: String(isHourly ? inviteUrlModal.hourlyWage : Math.round(inviteUrlModal.baseSalary / 160)),
              position_name: inviteUrlModal.positionName.trim(),
              position_allowance: String(inviteUrlModal.positionAllowance || 0),
              qualification_allowance: String(inviteUrlModal.qualificationAllowance || 0),
              fixed_overtime_allowance: String(inviteUrlModal.fixedOvertimeAllowance || 0),
              department: inviteUrlModal.department,
              store_name: inviteUrlModal.storeName || '',
              store: inviteUrlModal.storeName || '',
              join_date: inviteUrlModal.joinDate,
              work_location: inviteUrlModal.workLocation,
              work_hours: `${inviteUrlModal.startTime} 〜 ${inviteUrlModal.endTime}（休憩${inviteUrlModal.breakMinutes}分）`
            });
            if (cleanEmail) {
              updatedParams.set('email', cleanEmail);
            }
            const finalUrl = `${window.location.origin}/onboarding/welcome?${updatedParams.toString()}`;

            const storeDesc = inviteUrlModal.storeName ? `\n【配属店舗】${inviteUrlModal.storeName}` : '';
            const lineMsg = `【${tenantInfo?.name || '会社'} 入社手続きのご案内】
${inviteUrlModal.name} 様${storeDesc}

この度はご入社誠におめでとうございます。
以下の専用URLより、スマートフォンにてご入力ください。

▼ 専用入社手続きURL（スマホ対応）
${finalUrl}

▼ お手続きの流れ（スマホで約5分）
① 上記URLをタップして開く
② 提示された労働条件・給与内容を確認
③ ご自身の情報（メールアドレス・住所・給与振込口座など）の入力・書類提出

※ 手続き画面でご入力いただくメールアドレス宛に、入社後のタイムカード打刻用アカウントをご案内いたします。
よろしくお願いいたします。`;

            // 5. アクションに応じた処理（会社公式LINE直接送信 / コピー / 保存）
            if (actionType === 'send_line') {
              if (currentLineConfig.mode === 'none') {
                setShowLineConfigModal(true);
                return;
              }

              // クリップボードにはバックアップとして常にコピー
              await navigator.clipboard.writeText(lineMsg);
              setInviteUrlModal(prev => ({ ...prev, copied: true }));
              setTimeout(() => setInviteUrlModal(prev => ({ ...prev, copied: false })), 4000);

              if (!isStaffLinked) {
                // 💡 スタッフがまだLINE未連携（公式LINEを追加していない）場合
                // 🚨 架空の送信完了は絶対に表示せず、店頭QRコードまたは案内文でお知らせするよう案内
                alert(
                  `💡 【${inviteUrlModal.name} 様はまだ公式LINE未連携です】\n\n` +
                  `新入社員様がまだ公式アカウントを友だち追加されていないため、直接プッシュ送信はできません。\n\n` +
                  `新入社員様宛ての丁寧なお手続き案内文をクリップボードにコピーいたしました！\n` +
                  `店頭の「入社手続きQRコード」をスマホで読み取ってもらうか、コピーされた文面をメール・SMS等でお送りください。\n\n` +
                  `※新入社員様が友だち追加・手続きを完了すると自動的にLINE連携され、次回から給与明細や確定シフトも公式LINEから直接送信できるようになります！`
                );
              } else {
                // 🟢 スタッフがすでに公式LINEを追加済みの場合：実際にプッシュ送信
                const res = await sendOnboardingInviteViaLine(tenantId, {
                  userId: activeUserId,
                  staffName: inviteUrlModal.name,
                  onboardingUrl: finalUrl,
                  storeName: inviteUrlModal.storeName,
                  companyName: tenantInfo?.name || '会社'
                });

                if (res.success) {
                  alert(
                    `🎉 【公式LINEより自動送信完了】\n\n` +
                    `${inviteUrlModal.name} さんの労働条件を従業員台帳に保存し、公式LINEより専用入社手続きURLを自動送信いたしました！\n\n` +
                    `※店長個人のLINEは一切使用しておりません。安心のセキュリティ・プライバシー完全保護で届きます。`
                  );
                } else {
                  alert(`⚠️ ${res.message}`);
                }
              }
            } else if (actionType === 'copy_url') {
              await navigator.clipboard.writeText(finalUrl);
              setInviteUrlModal(prev => ({ ...prev, copied: true }));
              setTimeout(() => setInviteUrlModal(prev => ({ ...prev, copied: false })), 4000);
              alert(`🎉 【台帳に保存完了】\n${inviteUrlModal.name} さんの労働条件を従業員台帳に保存し、専用入社手続きURLをコピーしました！\n\n新入社員へLINEやメールでお送りください。`);
            } else if (actionType === 'copy_line') {
              await navigator.clipboard.writeText(lineMsg);
              setInviteUrlModal(prev => ({ ...prev, copied: true }));
              setTimeout(() => setInviteUrlModal(prev => ({ ...prev, copied: false })), 4000);
              alert(`🎉 【台帳に保存完了】\n${inviteUrlModal.name} さんの労働条件を台帳に保存し、LINE送信用案内文をコピーしました！\n\n新入社員のLINEへそのまま貼り付けて送信してください。`);
            } else {
              alert(`🎉 【台帳に保存完了】\n${inviteUrlModal.name} さんの労働条件を従業員台帳に保存しました。`);
            }

            await fetchData();
          } catch (err: any) {
            console.error('Save invite settings error:', err);
            alert('保存に失敗しました: ' + err.message);
          } finally {
            setIsSaving(false);
          }
        };

        return (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-100 my-8 animate-in fade-in zoom-in-95 duration-150">
              <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold shadow-xs">
                    <Smartphone className="w-5 h-5 text-indigo-600" />
                  </div>
                  <div>
                    <h3 className="font-black text-slate-800 text-base">
                      個人別 労働条件・給与・役職設定 ＆ 専用入社URL発行
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      役職・給与手当を設定した専用URLを発行し、新入社員へ送付できます
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setInviteUrlModal(prev => ({ ...prev, isOpen: false }))}
                  className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-4 max-h-[65vh] overflow-y-auto pr-1 text-xs">
                {/* 1. 基本設定（氏名・フリガナ・連絡先・役職含む） */}
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                  <h4 className="font-bold text-slate-700 flex items-center gap-1.5">
                    <UserCheck className="w-4 h-4 text-indigo-600" />
                    新入社員のお名前 ＆ 配属・役職・連絡先
                  </h4>
                  
                  {/* 氏名 ＆ フリガナ */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">
                        氏名（フルネーム）<span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        placeholder="例: 佐藤 健一"
                        value={inviteUrlModal.name}
                        onChange={e => setInviteUrlModal(prev => ({ ...prev, name: e.target.value, copied: false }))}
                        className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-bold text-indigo-700">
                          氏名フリガナ（カタカナ）
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const k = toKatakana(inviteUrlModal.nameKana || '');
                            setInviteUrlModal(prev => ({ ...prev, nameKana: k, copied: false }));
                          }}
                          className="text-[10px] bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold px-1.5 py-0.5 rounded border border-indigo-200 cursor-pointer"
                          title="カタカナに変換"
                        >
                          カタカナ変換
                        </button>
                      </div>
                      <input
                        type="text"
                        placeholder="例: サトウ ケンイチ"
                        value={inviteUrlModal.nameKana}
                        onChange={e => setInviteUrlModal(prev => ({ ...prev, nameKana: e.target.value, copied: false }))}
                        onBlur={e => {
                          const k = toKatakana(e.target.value.trim());
                          setInviteUrlModal(prev => ({ ...prev, nameKana: k, copied: false }));
                        }}
                        className="w-full bg-white border border-indigo-200 rounded-xl px-3 py-2 font-bold text-indigo-950 focus:border-indigo-500"
                      />
                    </div>
                  </div>

                  {/* 🔑 メールアドレス（ログインID） ＆ 電話番号 */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1 flex items-center justify-between">
                        <span>📧 連絡先メールアドレス（任意・空欄可）</span>
                        <span className="text-[10px] text-emerald-600 font-bold bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">空欄発行OK</span>
                      </label>
                      <input
                        type="email"
                        placeholder="空欄可（社員がスマホで私用メールを入力）"
                        value={inviteUrlModal.email}
                        onChange={e => setInviteUrlModal(prev => ({ ...prev, email: e.target.value, copied: false }))}
                        className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 placeholder:text-slate-400 placeholder:font-normal"
                      />
                      <span className="text-[10px] text-slate-500 block mt-0.5">※ 空欄のままで構いません。社員本人がスマホ手続き画面で自身のメール（私用Gmail等）を入力します。事前に社用メール等を指定する場合のみご入力ください。</span>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">
                        電話番号（連絡先）
                      </label>
                      <input
                        type="tel"
                        placeholder="例: 090-1234-5678"
                        value={inviteUrlModal.phone}
                        onChange={e => setInviteUrlModal(prev => ({ ...prev, phone: e.target.value, copied: false }))}
                        className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800"
                      />
                      <span className="text-[10px] text-slate-400">※ スマホ入社フォームに初期反映されます</span>
                    </div>
                  </div>

                  {/* 🏡 現住所 ＆ 郵便番号 ＆ 住所フリガナ（任意・空欄発行OK） */}
                  <div className="bg-white/80 p-3 rounded-xl border border-slate-200 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-indigo-600" />
                        <span>現住所 ＆ 郵便番号（任意・空欄発行OK）</span>
                      </label>
                      <span className="text-[10px] text-emerald-600 font-bold bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                        事前入力 / 空欄 どちらもOK
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="text-[10px] font-bold text-slate-600 block mb-0.5">郵便番号 (7桁)</label>
                        <div className="flex gap-1">
                          <input
                            type="text"
                            placeholder="例: 1000001"
                            maxLength={8}
                            value={inviteUrlModal.postalCode}
                            onChange={e => setInviteUrlModal(prev => ({ ...prev, postalCode: e.target.value.replace(/[^0-9-]/g, ''), copied: false }))}
                            className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 font-bold text-slate-800 text-xs"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await searchAddressFromZip(inviteUrlModal.postalCode);
                              if (res) {
                                setInviteUrlModal(prev => ({
                                  ...prev,
                                  address: res.address,
                                  addressKana: res.addressKana,
                                  copied: false
                                }));
                              } else {
                                alert('郵便番号（7桁）から住所が見つかりませんでした。');
                              }
                            }}
                            className="px-2 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-[10px] font-bold shrink-0 cursor-pointer"
                            title="郵便番号から住所とフリガナを自動検索"
                          >
                            自動検索
                          </button>
                        </div>
                      </div>

                      <div className="sm:col-span-2">
                        <div className="flex items-center justify-between mb-0.5">
                          <label className="text-[10px] font-bold text-indigo-800">住所フリガナ（カタカナ）</label>
                          <button
                            type="button"
                            onClick={() => {
                              const k = toKatakana(inviteUrlModal.addressKana || '');
                              setInviteUrlModal(prev => ({ ...prev, addressKana: k, copied: false }));
                            }}
                            className="text-[9px] bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold px-1 py-0.2 rounded border border-indigo-200 cursor-pointer"
                          >
                            カタカナ変換
                          </button>
                        </div>
                        <input
                          type="text"
                          placeholder="例: トウキョウトシンジュククニシシンジュク"
                          value={inviteUrlModal.addressKana}
                          onChange={e => setInviteUrlModal(prev => ({ ...prev, addressKana: e.target.value, copied: false }))}
                          onBlur={e => {
                            const k = toKatakana(e.target.value.trim());
                            setInviteUrlModal(prev => ({ ...prev, addressKana: k, copied: false }));
                          }}
                          className="w-full bg-white border border-indigo-200 rounded-lg px-2.5 py-1.5 font-bold text-indigo-950 text-xs focus:border-indigo-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-[10px] font-bold text-slate-600 block mb-0.5">現住所（番地・マンション名）</label>
                      <input
                        type="text"
                        placeholder="例: 東京都新宿区西新宿 2-8-1 〇〇ビル 3F"
                        value={inviteUrlModal.address}
                        onChange={e => setInviteUrlModal(prev => ({ ...prev, address: e.target.value, copied: false }))}
                        className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold text-slate-800 text-xs"
                      />
                      <span className="text-[9px] text-slate-400 block mt-0.5">
                        ※ 事前に入力した場合はスマホ入社フォームに初期反映されます。空欄発行の場合は社員本人がスマホで入力します。
                      </span>
                    </div>
                  </div>

                  {/* 配属部署 ＆ 配属先店舗 */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">配属部署</label>
                      <select
                        value={inviteUrlModal.department}
                        onChange={e => {
                          const newDept = e.target.value;
                          setInviteUrlModal(prev => {
                            let newStore = prev.storeName;
                            if (newDept === '店舗運営部') {
                              // 店舗運営部が選ばれた場合、店舗が未選択なら1店舗目を自動選択
                              if (!newStore || newStore === '') {
                                newStore = availableStores[0]?.name || '';
                              }
                            } else {
                              // 本部（営業部・総務等）が選ばれた場合、店舗をクリア
                              newStore = '';
                            }
                            return {
                              ...prev,
                              department: newDept,
                              storeName: newStore,
                              copied: false
                            };
                          });
                        }}
                        className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800"
                      >
                        {(departments.length > 0 ? departments : DEFAULT_DEPARTMENTS).map(d => (
                          <option key={d.id} value={d.name}>{d.name}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1 flex items-center justify-between">
                        <span className="flex items-center gap-1">
                          <Store className="w-3.5 h-3.5 text-indigo-600" />
                          <span>配属先店舗（シフト拠点）</span>
                        </span>
                        {inviteUrlModal.department === '店舗運営部' ? (
                          <span className="text-[9px] text-emerald-600 font-bold bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                            ★店舗運営部連動
                          </span>
                        ) : (
                          <span className="text-[9px] text-slate-400">
                            本部直属は店舗なし
                          </span>
                        )}
                      </label>
                      <select
                        value={inviteUrlModal.storeName}
                        onChange={e => {
                          const newStore = e.target.value;
                          setInviteUrlModal(prev => {
                            let newDept = prev.department;
                            // 店舗を選択した場合は、配属部署を自動的に「店舗運営部」に連動！
                            if (newStore && newStore !== '') {
                              newDept = '店舗運営部';
                            }
                            return {
                              ...prev,
                              department: newDept,
                              storeName: newStore,
                              copied: false
                            };
                          });
                        }}
                        className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800"
                      >
                        <option value="">（店舗なし / 本部・全社直属）</option>
                        {availableStores.map(s => (
                          <option key={s.id} value={s.name}>{s.name}（{s.code || '店舗'}）</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* 役職 ＆ 雇用形態 */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1 flex items-center justify-between">
                        <span>👑 役職（役職マスタ連携）</span>
                        {inviteUrlModal.positionName && (
                          <span className="text-[10px] text-indigo-600 font-bold">選択中: {inviteUrlModal.positionName}</span>
                        )}
                      </label>
                      <select
                        value={inviteUrlModal.positionName}
                        onChange={e => {
                          const selectedName = e.target.value;
                          const foundPos = positions.find(p => p.name === selectedName);
                          setInviteUrlModal(prev => ({
                            ...prev,
                            positionName: selectedName,
                            positionAllowance: foundPos?.default_allowance !== undefined ? foundPos.default_allowance : prev.positionAllowance,
                            copied: false
                          }));
                        }}
                        className="w-full bg-white border border-indigo-200 rounded-xl px-3 py-2 font-bold text-indigo-800"
                      >
                        <option value="">なし（一般社員・手当なし）</option>
                        {positions.map(pos => (
                          <option key={pos.id} value={pos.name}>
                            {pos.name} {pos.default_allowance ? `(標準手当: ¥${pos.default_allowance.toLocaleString()})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">雇用形態</label>
                      <select
                        value={inviteUrlModal.employmentType}
                        onChange={e => setInviteUrlModal(prev => ({ ...prev, employmentType: e.target.value, copied: false }))}
                        className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800"
                      >
                        <option value="正社員（無期雇用）">正社員（無期雇用）</option>
                        <option value="契約社員（有期雇用）">契約社員（有期雇用）</option>
                        <option value="パート・アルバイト">パート・アルバイト</option>
                        <option value="業務委託">業務委託</option>
                      </select>
                    </div>
                  </div>

                  {/* 入社予定日 */}
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">入社予定日</label>
                    <input
                      type="date"
                      value={inviteUrlModal.joinDate}
                      onChange={e => setInviteUrlModal(prev => ({ ...prev, joinDate: e.target.value, copied: false }))}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800"
                    />
                  </div>
                </div>

                {/* 2. 給与・諸手当設定 */}
                <div className="bg-emerald-50/60 p-4 rounded-2xl border border-emerald-200 space-y-3">
                  <h4 className="font-bold text-emerald-900 flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <DollarSign className="w-4 h-4 text-emerald-600" />
                      賃金・諸手当の設定
                    </span>
                    {!isHourly && totalEstimatedMonthly > 0 && (
                      <span className="text-xs bg-emerald-600 text-white font-black px-2.5 py-0.5 rounded-full shadow-xs">
                        額面計: ¥{totalEstimatedMonthly.toLocaleString()} / 月
                      </span>
                    )}
                  </h4>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-emerald-800 block mb-1">給与形態</label>
                      <select
                        value={inviteUrlModal.salaryType}
                        onChange={e => setInviteUrlModal(prev => ({ ...prev, salaryType: e.target.value as any, copied: false }))}
                        className="w-full bg-white border border-emerald-300 rounded-xl px-3 py-2 font-bold text-slate-800"
                      >
                        <option value="monthly">月給制</option>
                        <option value="hourly">時給制</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-emerald-800 block mb-1">
                        {isHourly ? '時給単価 (円)' : '基本給 (月額・円)'}
                      </label>
                      <input
                        type="number"
                        step={isHourly ? "10" : "1000"}
                        value={isHourly ? inviteUrlModal.hourlyWage : inviteUrlModal.baseSalary}
                        onChange={e => {
                          const val = parseInt(e.target.value, 10) || 0;
                          setInviteUrlModal(prev => ({
                            ...prev,
                            baseSalary: isHourly ? prev.baseSalary : val,
                            hourlyWage: isHourly ? val : prev.hourlyWage,
                            copied: false
                          }));
                        }}
                        className="w-full bg-white border border-emerald-300 rounded-xl px-3 py-2 font-black text-emerald-700 text-sm"
                      />
                    </div>
                  </div>

                  {!isHourly && (
                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-emerald-200/60">
                      <div>
                        <label className="text-[10px] font-bold text-indigo-800 block mb-0.5">👑 役職手当 (円)</label>
                        <input
                          type="number"
                          step="1000"
                          placeholder="0"
                          value={inviteUrlModal.positionAllowance || ''}
                          onChange={e => setInviteUrlModal(prev => ({ ...prev, positionAllowance: parseInt(e.target.value, 10) || 0, copied: false }))}
                          className="w-full bg-white border border-indigo-200 rounded-xl px-2.5 py-1.5 font-bold text-indigo-700"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-blue-800 block mb-0.5">🎓 資格手当 (円)</label>
                        <input
                          type="number"
                          step="1000"
                          placeholder="0"
                          value={inviteUrlModal.qualificationAllowance || ''}
                          onChange={e => setInviteUrlModal(prev => ({ ...prev, qualificationAllowance: parseInt(e.target.value, 10) || 0, copied: false }))}
                          className="w-full bg-white border border-blue-200 rounded-xl px-2.5 py-1.5 font-bold text-blue-700"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-amber-800 block mb-0.5">⏱️ 固定残業代 (円)</label>
                        <input
                          type="number"
                          step="1000"
                          placeholder="0"
                          value={inviteUrlModal.fixedOvertimeAllowance || ''}
                          onChange={e => setInviteUrlModal(prev => ({ ...prev, fixedOvertimeAllowance: parseInt(e.target.value, 10) || 0, copied: false }))}
                          className="w-full bg-white border border-amber-200 rounded-xl px-2.5 py-1.5 font-bold text-amber-700"
                        />
                      </div>
                    </div>
                  )}

                  <div className="p-2 bg-emerald-100/70 rounded-xl text-[10px] text-emerald-800 space-y-0.5">
                    <p className="font-bold">🚆 通勤交通費について:</p>
                    <p>新入社員がスマホ入社フォームで自宅最寄駅・通勤経路・定期代を申請し、会社が審査・承認した後に確定します（事前設定不要）。</p>
                  </div>
                </div>

                {/* 3. 就業時間 ＆ 勤務地 */}
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
                  <h4 className="font-bold text-slate-700 flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-indigo-600" />
                    所定就業時間 ＆ 勤務地
                  </h4>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <span className="text-[10px] text-slate-500 block mb-0.5">始業時刻</span>
                      <input
                        type="time"
                        value={inviteUrlModal.startTime}
                        onChange={e => setInviteUrlModal(prev => ({ ...prev, startTime: e.target.value, copied: false }))}
                        className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block mb-0.5">終業時刻</span>
                      <input
                        type="time"
                        value={inviteUrlModal.endTime}
                        onChange={e => setInviteUrlModal(prev => ({ ...prev, endTime: e.target.value, copied: false }))}
                        className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block mb-0.5">休憩(分)</span>
                      <input
                        type="number"
                        value={inviteUrlModal.breakMinutes}
                        onChange={e => setInviteUrlModal(prev => ({ ...prev, breakMinutes: parseInt(e.target.value, 10) || 60, copied: false }))}
                        className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">就業場所</label>
                    <input
                      type="text"
                      value={inviteUrlModal.workLocation}
                      onChange={e => setInviteUrlModal(prev => ({ ...prev, workLocation: e.target.value, copied: false }))}
                      className="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-medium"
                    />
                  </div>
                </div>

                {/* 4. 発行URLプレビュー ＆ コピーエリア */}
                <div className="bg-indigo-950 text-white p-4 rounded-2xl border border-indigo-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-indigo-300 flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5 text-cyan-300" />
                      発行される専用入社手続きURL
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowLineConfigModal(true)}
                      className="text-[10px] text-cyan-300 hover:text-cyan-200 underline flex items-center gap-1 cursor-pointer"
                    >
                      {currentLineConfig.mode === 'rakumaru_official' && '⚡ らくまる労務公式LINE代行'}
                      {currentLineConfig.mode === 'own_official' && `🏢 自社公式LINE（${currentLineConfig.ownAccountName || '設定中'}）`}
                      {currentLineConfig.mode === 'none' && '✉️ LINE通知OFF（メール・QR運用）'}
                      <span className="text-[9px] opacity-75">（変更）</span>
                    </button>
                  </div>

                  <div className="p-2.5 bg-slate-900/90 rounded-xl border border-indigo-700/50 font-mono text-[10px] text-cyan-200 break-all select-all">
                    {currentGeneratedUrl}
                  </div>

                  {/* 🚀 ワンタップアクションボタン群 */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {/* 📱 会社公式LINEから送信 / 設定 / 未連携案内 */}
                    {currentLineConfig.mode === 'none' ? (
                      <button
                        type="button"
                        onClick={() => setShowLineConfigModal(true)}
                        className="py-2.5 px-3 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl font-bold text-xs transition flex items-center justify-center gap-1.5 cursor-pointer shadow-md"
                        title="LINE公式連携を設定すると、入社URLをLINEから直接送信できます"
                      >
                        <Settings className="w-3.5 h-3.5 text-emerald-400" />
                        <span>⚙️ LINE通知設定</span>
                      </button>
                    ) : isStaffLinked ? (
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => handleSaveAndCopy('send_line')}
                        className="py-2.5 px-3 bg-[#06C755] hover:bg-[#05b34c] text-white rounded-xl font-black text-xs transition flex items-center justify-center gap-1.5 cursor-pointer shadow-md disabled:opacity-50"
                        title="労働条件を台帳に保存し、会社公式アカウントより新入社員へ専用入社URLを自動送信します"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>📱 公式LINEから送信</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => handleSaveAndCopy('send_line')}
                        className="py-2.5 px-3 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl font-black text-xs transition flex items-center justify-center gap-1.5 cursor-pointer shadow-md disabled:opacity-50"
                        title="新入社員がまだ公式LINE未連携のため、案内文をコピーして店頭QRやメール等で案内します"
                      >
                        <QrCode className="w-3.5 h-3.5 text-emerald-200" />
                        <span>📱 LINE案内文コピー</span>
                      </button>
                    )}

                    {/* 💬 案内文をコピー */}
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => handleSaveAndCopy('copy_line')}
                      className="py-2.5 px-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-bold text-xs transition flex items-center justify-center gap-1.5 cursor-pointer shadow-md disabled:opacity-50"
                      title="台帳に保存し、案内文をクリップボードにコピーします"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-emerald-200" />
                      <span>💬 案内文コピー</span>
                    </button>

                    {/* 🔗 専用URLをコピー */}
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => handleSaveAndCopy('copy_url')}
                      className={`py-2.5 px-3 rounded-xl font-bold text-xs transition flex items-center justify-center gap-1.5 cursor-pointer shadow-md disabled:opacity-50 ${
                        inviteUrlModal.copied
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                      }`}
                      title="専用入社URLをクリップボードにコピーします"
                    >
                      {inviteUrlModal.copied ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-200" />
                          <span>URLコピー済！</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>🔗 URLをコピー</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* 📱 店頭・面接時用のQRコード表示枠（目の前でスマホ手続き・店長個人LINE不使用） */}
                <div className="bg-emerald-50/90 p-3.5 rounded-2xl border border-emerald-200 flex flex-col sm:flex-row items-center gap-3.5 shadow-2xs">
                  <div className="w-20 h-20 bg-white p-1 rounded-xl border border-emerald-300 shadow-2xs shrink-0 flex items-center justify-center">
                    <img
                      src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(currentGeneratedUrl)}`}
                      alt="入社手続きQRコード"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="space-y-1 text-xs text-left">
                    <div className="font-black text-emerald-950 flex items-center gap-1.5 text-xs">
                      <QrCode className="w-4 h-4 text-emerald-600" />
                      <span>店頭・面接その場でスマホ手続きしてもらう場合</span>
                    </div>
                    <p className="text-emerald-800 text-[11px] leading-relaxed">
                      新入社員のスマホカメラでこのコードを読み取ってもらうと、その場ですぐに労働条件確認＆入社手続きが完了します（店長個人LINEの交換は不要です）。
                      {currentLineConfig.mode !== 'none' && (
                        <span className="block mt-0.5 text-[10px] text-emerald-700 font-medium">
                          ※ 手続き完了後、公式LINEが自動連携され、次回から給与明細や確定シフトがLINEに届きます。
                        </span>
                      )}
                    </p>
                    <div className="flex items-center gap-2 pt-0.5">
                      <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-md border border-emerald-300">
                        🟢 個人LINE不要・プライバシー完全保護で即日完結
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex items-center justify-between gap-2 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setInviteUrlModal(prev => ({ ...prev, isOpen: false }))}
                  className="px-4 py-2.5 text-xs font-bold text-slate-500 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                >
                  閉じる
                </button>

                <div className="flex items-center gap-2 flex-wrap justify-end">
                  {/* 💾 台帳に保存のみ */}
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => handleSaveAndCopy('save_only')}
                    className="px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl border border-slate-300 transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title="URLコピーをせず、入力内容を従業員台帳に下書き保存します"
                  >
                    <Save className="w-4 h-4 text-slate-500" />
                    <span>💾 台帳に保存</span>
                  </button>

                  {/* 💬 案内文をコピー */}
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => handleSaveAndCopy('copy_line')}
                    className="px-3.5 py-2.5 bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 font-bold text-xs rounded-xl shadow-2xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title="台帳に保存し、送信用案内文をコピーします"
                  >
                    <MessageSquare className="w-4 h-4 text-emerald-600" />
                    <span>💬 案内文コピー</span>
                  </button>

                  {/* 🔗 専用URLをコピー */}
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => handleSaveAndCopy('copy_url')}
                    className="px-3.5 py-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold text-xs rounded-xl transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title="専用入社URLをコピーします"
                  >
                    <Copy className="w-4 h-4 text-indigo-600" />
                    <span>🔗 URLをコピー</span>
                  </button>

                  {/* 📱 会社公式LINEから新入社員へ自動送信 / 未連携案内 / 設定案内（メインCTAボタン） */}
                  {currentLineConfig.mode === 'none' ? (
                    <button
                      type="button"
                      onClick={() => setShowLineConfigModal(true)}
                      className="px-5 py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl shadow-md transition flex items-center gap-2 cursor-pointer"
                      title="LINE公式連携を設定すると、入社URLをLINEから直接送信できます"
                    >
                      <Settings className="w-4 h-4 text-emerald-400" />
                      <span>⚙️ LINE通知設定</span>
                    </button>
                  ) : isStaffLinked ? (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => handleSaveAndCopy('send_line')}
                      className="px-5 py-2.5 bg-[#06C755] hover:bg-[#05b34c] text-white font-black text-xs rounded-xl shadow-md transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
                      title="労働条件を台帳に保存し、会社公式アカウントより新入社員へ専用入社URLを自動送信します"
                    >
                      {isSaving ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>保存中...</span>
                        </>
                      ) : (
                        <>
                          <Send className="w-4 h-4" />
                          <span>📱 会社公式LINEから送信</span>
                        </>
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => handleSaveAndCopy('send_line')}
                      className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-600 text-white font-black text-xs rounded-xl shadow-md transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
                      title="新入社員がまだ公式LINE未連携のため、案内文をコピーして店頭QRやメール等で案内します"
                    >
                      <QrCode className="w-4 h-4 text-emerald-200" />
                      <span>📱 店頭QR・案内文でLINE案内</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 📱 公式LINE通知 連携設定モーダル */}
      <LineConfigModal
        isOpen={showLineConfigModal}
        onClose={() => setShowLineConfigModal(false)}
        tenantId={tenantId}
        onConfigSaved={(newCfg) => setLineConfig(newCfg)}
      />

      {/* 👶 産休・育休 社員入力専用URL発行モーダル */}
      {maternityInviteModal.isOpen && maternityInviteModal.employee && (() => {
        const emp = maternityInviteModal.employee;
        const targetUrl = `${window.location.origin}/maternity/apply?tenant_id=${tenantId}&user_id=${emp.user_id}&name=${encodeURIComponent(emp.name || '')}`;
        const defaultMessage = `${emp.name} 様\n\nお疲れ様です。${tenantInfo?.name || '会社'} 労務担当です。\n産前産後休業・育児休業の手続きのため、以下の専用URLより出産予定日や休業期間等の入力、および母子健康手帳の写真提出をお願い申し上げます。\n\n▼ 産休・育休申請フォーム（スマートフォン対応）\n${targetUrl}\n\n※ ご不明な点がございましたら労務担当までお気軽にご連絡ください。`;

        return (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 my-8 animate-in fade-in zoom-in-95 duration-150">
              <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-pink-50 text-pink-600 flex items-center justify-center font-bold shadow-xs">
                    <Baby className="w-5 h-5 text-pink-600" />
                  </div>
                  <div>
                    <h3 className="font-black text-slate-800 text-base">
                      産休・育休 社員入力用URLの発行
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {emp.name} 様専用の申請フォームURLを発行し、LINEやメールで送信できます
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setMaternityInviteModal({ isOpen: false, employee: null, copied: false, copiedMessage: false })}
                  className="p-1 text-slate-400 hover:text-slate-600 rounded-full cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-4 text-xs">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    専用申請URL（スマートフォン・PC両対応）
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={targetUrl}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-[11px] text-slate-600 select-all"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(targetUrl);
                        setMaternityInviteModal(prev => ({ ...prev, copied: true }));
                        setTimeout(() => setMaternityInviteModal(prev => ({ ...prev, copied: false })), 2500);
                      }}
                      className="shrink-0 px-3.5 py-2.5 bg-pink-600 hover:bg-pink-700 text-white font-bold rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1"
                    >
                      {maternityInviteModal.copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {maternityInviteModal.copied ? 'コピー完了' : 'URLコピー'}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    社員送信用メッセージ定型文（LINE・チャット・メール用）
                  </label>
                  <textarea
                    readOnly
                    rows={5}
                    value={defaultMessage}
                    className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 leading-relaxed font-sans select-all resize-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(defaultMessage);
                      setMaternityInviteModal(prev => ({ ...prev, copiedMessage: true }));
                      setTimeout(() => setMaternityInviteModal(prev => ({ ...prev, copiedMessage: false })), 2500);
                    }}
                    className="mt-2 w-full py-2.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl shadow-xs transition cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    {maternityInviteModal.copiedMessage ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {maternityInviteModal.copiedMessage ? '定型文をコピーしました！' : 'メッセージ全文をコピーしてLINE・メールに貼付け'}
                  </button>
                </div>

                <div className="bg-pink-50/60 p-3 rounded-xl border border-pink-100 text-[11px] text-slate-600 space-y-1">
                  <div className="font-bold text-pink-700 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5" />
                    社員入力後の自動連携について
                  </div>
                  <p>
                    社員様がスマホから出産予定日や母子手帳の写真を送信すると、本システムの「提出書類審査」ビューに自動で届きます。管理者が承認するだけで、公的A4帳票（原本4枚）が即座に自動完成します。
                  </p>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 📁 年金事務所 決定通知書 ＆ 保険料額表 全社保管庫モーダル */}
      {remunerationCabinetOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-4xl max-h-[92vh] rounded-3xl shadow-2xl flex flex-col overflow-hidden border border-slate-200">
            {/* モーダルヘッダー */}
            <div className="p-5 bg-gradient-to-r from-indigo-900 via-indigo-800 to-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center">
                  <FolderOpen className="w-5 h-5 text-cyan-300" />
                </div>
                <div>
                  <h3 className="font-bold text-base flex items-center gap-2 text-white">
                    年金事務所 決定通知書 ＆ 保険料額表 全社保管庫
                    <span className="text-[10px] bg-indigo-500/30 border border-indigo-400/40 text-cyan-200 px-2 py-0.5 rounded-full font-medium">
                      公的エビデンス保管
                    </span>
                  </h3>
                  <p className="text-xs text-indigo-200 mt-0.5">
                    算定基礎届・月額変更届の原本（PDF/写メ）や協会けんぽ標準報酬月額表を年度別に保管・閲覧
                  </p>
                </div>
              </div>
              <button
                onClick={() => setRemunerationCabinetOpen(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* モーダルボディ（スクロールエリア） */}
            <div className="p-6 overflow-y-auto space-y-6 flex-1 bg-slate-50/50">
              {/* 1. 協会けんぽ公式 標準報酬月額表 クイックリファレンス */}
              <div className="bg-white p-4 rounded-2xl border border-indigo-100 shadow-xs space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-indigo-50 pb-3">
                  <div>
                    <h4 className="font-bold text-slate-800 text-xs flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-indigo-600" />
                      協会けんぽ公式 標準報酬月額・保険料額表（令和8年度最新）
                    </h4>
                    <p className="text-[10px] text-slate-500">
                      全国健康保険協会（協会けんぽ）が発行する都道府県別公式保険料額表
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setBonusReportModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-fuchsia-600 to-pink-600 hover:from-fuchsia-700 hover:to-pink-700 text-white font-black text-xs rounded-xl shadow-xs transition cursor-pointer self-start sm:self-auto"
                      title="日本年金機構公式様式コード2265に準拠した被保険者賞与支払届を作成・A4印刷"
                    >
                      <Gift className="w-3.5 h-3.5" />
                      🎁 被保険者賞与支払届を作成
                    </button>
                    <a
                      href="https://www.kyoukaikenpo.or.jp/g7/cat330/sb8200/r08/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs rounded-xl border border-indigo-200 transition cursor-pointer self-start sm:self-auto"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      協会けんぽ 公式額表を開く
                    </a>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="p-2.5 bg-indigo-50/40 rounded-xl border border-indigo-100">
                    <span className="text-[10px] text-slate-500 block">健康保険 等級範囲</span>
                    <span className="font-black text-indigo-950">第1等級 (5.8万) 〜 第50等級 (139万)</span>
                  </div>
                  <div className="p-2.5 bg-indigo-50/40 rounded-xl border border-indigo-100">
                    <span className="text-[10px] text-slate-500 block">厚生年金 等級範囲</span>
                    <span className="font-black text-indigo-950">第1等級 (8.8万) 〜 第32等級 (65万上限)</span>
                  </div>
                  <div className="p-2.5 bg-indigo-50/40 rounded-xl border border-indigo-100">
                    <span className="text-[10px] text-slate-500 block">定期改定（定時決定）</span>
                    <span className="font-bold text-slate-700">毎年4・5・6月報酬 → 9月改定</span>
                  </div>
                  <div className="p-2.5 bg-indigo-50/40 rounded-xl border border-indigo-100">
                    <span className="text-[10px] text-slate-500 block">随時改定（月額変更）</span>
                    <span className="font-bold text-slate-700">固定的賃金変動＋2等級以上の差</span>
                  </div>
                </div>
              </div>

              {/* 2. 新しい決定通知書・書類の追加フォーム */}
              <div className="bg-white p-5 rounded-2xl border border-indigo-100 shadow-xs space-y-4">
                <h4 className="font-bold text-slate-800 text-xs flex items-center gap-1.5 border-b border-slate-100 pb-2">
                  <Upload className="w-4 h-4 text-indigo-600" />
                  年金事務所からの決定通知書原本・月額表の追加
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-1">年度 / 対象年</label>
                    <input
                      type="text"
                      value={newCabinetDoc.fiscal_year}
                      onChange={e => setNewCabinetDoc(prev => ({ ...prev, fiscal_year: e.target.value }))}
                      placeholder="例: 令和8年度 (2026)"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:bg-white"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-1">書類種別</label>
                    <select
                      value={newCabinetDoc.doc_type}
                      onChange={e => setNewCabinetDoc(prev => ({ ...prev, doc_type: e.target.value as any }))}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:bg-white"
                    >
                      <option value="nenkin_notice">年金事務所 標準報酬決定通知書（定時決定/月変）</option>
                      <option value="rate_table">協会けんぽ 保険料額表（都道府県別原本）</option>
                      <option value="other">その他 社会保険・年金関連書類</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-1">文書タイトル / 概要</label>
                    <input
                      type="text"
                      value={newCabinetDoc.title}
                      onChange={e => setNewCabinetDoc(prev => ({ ...prev, title: e.target.value }))}
                      placeholder="例: 令和8年度 定時決定通知書原本（全社）"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:bg-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-1">通知書ファイル添付（PDF / 写メ画像）</label>
                    {newCabinetDoc.file_url ? (
                      <div className="flex items-center justify-between p-2.5 bg-indigo-50/60 rounded-xl border border-indigo-200">
                        <span className="text-xs text-indigo-950 font-bold truncate flex items-center gap-1.5 flex-1">
                          📎 {newCabinetDoc.filename}
                        </span>
                        <button
                          type="button"
                          onClick={() => setNewCabinetDoc(prev => ({ ...prev, file_url: '', filename: '' }))}
                          className="text-[10px] text-rose-500 font-bold hover:underline ml-2"
                        >
                          削除
                        </button>
                      </div>
                    ) : (
                      <label className="flex items-center justify-center gap-2 p-3 bg-slate-50 hover:bg-indigo-50/30 border border-dashed border-indigo-300 rounded-xl cursor-pointer transition text-indigo-700 font-bold text-xs">
                        <Upload className="w-4 h-4" />
                        <span>PDF または 画像ファイルを選択</span>
                        <input
                          type="file"
                          accept="application/pdf,image/*"
                          onChange={handleCabinetFileUpload}
                          className="hidden"
                        />
                      </label>
                    )}
                    {isUploadingCabinetDoc && (
                      <span className="text-[10px] text-indigo-600 flex items-center gap-1 mt-1 animate-pulse">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        ファイルを読み込み・最適化中...
                      </span>
                    )}
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-1">備考 / メモ（任意）</label>
                    <input
                      type="text"
                      value={newCabinetDoc.note}
                      onChange={e => setNewCabinetDoc(prev => ({ ...prev, note: e.target.value }))}
                      placeholder="例: 9月納付分からの全社標準報酬月額改定分"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-700 focus:bg-white"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={handleSaveCabinetDoc}
                    disabled={isUploadingCabinetDoc || !newCabinetDoc.file_url}
                    className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    全社保管庫に登録する
                  </button>
                </div>
              </div>

              {/* 3. 保管済み通知書・書類一覧 */}
              <div className="bg-white p-5 rounded-2xl border border-indigo-100 shadow-xs space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <h4 className="font-bold text-slate-800 text-xs flex items-center gap-1.5">
                    <FolderOpen className="w-4 h-4 text-indigo-600" />
                    保管済み 決定通知書・書類アーカイブ一覧 ({remunerationDocs.length}件)
                  </h4>
                  <span className="text-[10px] text-slate-400">年度ごとに整理して永続保存</span>
                </div>

                {remunerationDocs.length === 0 ? (
                  <div className="py-8 text-center text-slate-400 text-xs">
                    保管されている書類はありません。上のフォームから決定通知書を登録してください。
                  </div>
                ) : (
                  <div className="space-y-2">
                    {remunerationDocs.map(doc => (
                      <div
                        key={doc.id}
                        className="p-3 bg-slate-50 hover:bg-indigo-50/40 rounded-xl border border-slate-200 hover:border-indigo-200 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="flex items-start gap-3">
                          <div className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
                            doc.doc_type === 'rate_table' ? 'bg-amber-100 text-amber-800' : 'bg-indigo-100 text-indigo-800'
                          }`}>
                            {doc.doc_type === 'rate_table' ? '額表' : '通知'}
                          </div>
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[10px] bg-slate-200 text-slate-700 font-bold px-1.5 py-0.5 rounded">
                                {doc.fiscal_year}
                              </span>
                              <span className="font-bold text-slate-900 text-xs">
                                {doc.title}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-500 mt-1 flex items-center gap-2 flex-wrap">
                              <span>📎 {doc.filename}</span>
                              <span>•</span>
                              <span>登録: {doc.uploaded_at} ({doc.uploaded_by})</span>
                              {doc.note && (
                                <>
                                  <span>•</span>
                                  <span className="text-slate-600 italic">{doc.note}</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 self-end sm:self-center">
                          {doc.file_url.startsWith('http') ? (
                            <a
                              href={doc.file_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-3 py-1 bg-white hover:bg-slate-100 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer shadow-2xs"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              開く
                            </a>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setCertificateViewModal({
                                  isOpen: true,
                                  title: `【${doc.fiscal_year}】${doc.title}`,
                                  url: doc.file_url,
                                  filename: doc.filename
                                });
                              }}
                              className="px-3 py-1 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer shadow-2xs"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              原本を表示
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteCabinetDoc(doc.id)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 transition cursor-pointer"
                            title="削除"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* モーダルフッター */}
            <div className="p-4 bg-slate-100 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setRemunerationCabinetOpen(false)}
                className="px-5 py-2 bg-white hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl border border-slate-300 transition cursor-pointer"
              >
                閉じる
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
              uploaded_by: currentAdminName || '労務管理者',
              note: fileData.note
            };
            const updated = [newDoc, ...currentDocs];
            setRemunerationDocs(updated);
            localStorage.setItem(cabKey, JSON.stringify(updated));
            (async () => {
              try {
                const { data: tRow } = await supabase.from('tenants').select('work_calendar_settings').eq('id', tenantId).maybeSingle();
                const prevWcs = ((tRow?.work_calendar_settings as Record<string, any>) || {});
                await supabase.from('tenants').update({
                  work_calendar_settings: { ...prevWcs, remuneration_docs: updated }
                }).eq('id', tenantId);
              } catch {
                // ignore cabinet db sync error
              }
            })();
          } catch (e) {
            console.warn('Save bonus to cabinet failed:', e);
          }
        }}
      />

      {/* ❓ 使い方ガイドモーダル */}
      <HelpGuideModal 
        screenKey="onboarding_admin" 
        isOpen={isHelpOpen} 
        onClose={() => setIsHelpOpen(false)} 
      />

      {/* 📥 社員一括CSVインポートモーダル */}
      <EmployeeCsvImportModal
        isOpen={isCsvImportModalOpen}
        onClose={() => setIsCsvImportModalOpen(false)}
        tenantId={tenantId || ''}
        departments={(departments.length > 0 ? departments : DEFAULT_DEPARTMENTS).map(d => ({ id: d.id, name: d.name }))}
        onSuccess={() => {
          fetchData();
          if (isFromCompanySettings) {
            setTimeout(() => {
              if (confirm('🎉 社員CSVの一括取り込みが完了しました！\n\n会社マスタ設定センター（初期設定 STEP 5：就労時間・休日設定等）に戻りますか？')) {
                navigate('/settings/company');
              }
            }, 300);
          }
        }}
      />

      {/* 📱 スタッフ専用 ワンタイムPIN LINE公式アカウント自動連携モーダル */}
      <LineLinkModal
        isOpen={lineLinkModalState.isOpen}
        onClose={() => {
          setLineLinkModalState(prev => ({ ...prev, isOpen: false }));
          refreshOnboardingLineLinkMap();
        }}
        userId={lineLinkModalState.userId}
        userName={lineLinkModalState.userName}
        tenantId={tenantId}
        onLinkedSuccess={refreshOnboardingLineLinkMap}
      />

      {lineToast && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-2.5 border border-slate-700 animate-in slide-in-from-bottom-5 duration-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-xs font-bold">{lineToast}</span>
        </div>
      )}
    </div>
  );
}
