import React, { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { 
  FileText, Printer, Download, Building2, 
  ChevronRight, X, Info, Edit3, Sparkles
} from 'lucide-react';
import { OfficialTaxWithholdingSlipDoc } from './OfficialTaxWithholdingSlipDoc';
import { 
  OfficialBonusPaymentReportDoc, 
  type BonusReportEmployee
} from './OfficialBonusPaymentReportDoc';
import { checkIfOver70 } from '../lib/nenkinDateUtils';
import { BonusPaymentReportModal } from './BonusPaymentReportModal';
import { WageLedgerViewer } from './WageLedgerViewer';
import { EmployeeRosterViewer } from './EmployeeRosterViewer';
import { WithholdingTaxLedgerViewer } from './WithholdingTaxLedgerViewer';
import { OfficialSocialInsuranceDoc } from './OfficialSocialInsuranceDoc';
import { OfficialEmploymentInsuranceDoc } from './OfficialEmploymentInsuranceDoc';
import { OfficialSeparationCertificateDoc } from './OfficialSeparationCertificateDoc';
import { OfficialLaborInsuranceReportDoc } from './OfficialLaborInsuranceReportDoc';
import { OfficialLeaveProcedureDoc } from './OfficialLeaveProcedureDoc';
import { OfficialReminderSettingsModal } from './OfficialReminderSettingsModal';
import { MonthlyRevisionReportModal } from './MonthlyRevisionReportModal';
import { PayrollStatutoryExtraModal, type ExtraStatutoryDocType } from './PayrollStatutoryExtraModal';
import { detectMonthlyRevisionCandidates } from '../lib/monthlyRevisionEngine';
import { Bell } from 'lucide-react';
import { calculateNetEmploymentIncome, calculateBonusDeductions } from '../lib/payrollEngine';
import { extractPrefectureCodeFromAddress } from '../lib/socialInsurance';

export interface OfficialReportsCenterProps {

  tenantId: string;
}

interface EmployeeItem {
  id: string;
  name: string;
  name_kana?: string;
  department?: string;
  position_name?: string;
  role: string;
  join_date: string;
  retirement_date?: string;
  is_retired?: boolean;
  birth_date?: string;
  address?: string;
  phone?: string;
  my_number?: string;
  gender?: string;
  base_salary: number;
  hourly_wage?: number;
  salary_type: 'monthly' | 'hourly' | 'daily';
  employment_type?: 'full-time' | 'part-time' | 'contract' | 'executive' | string;
  bank_name?: string;
  branch_name?: string;
  account_type?: string;
  account_number?: string;
  account_holder?: string;
  dependents_count?: number;
  has_spouse?: boolean;
  spouse_name?: string;
  health_insurance_joined?: boolean;
  pension_insurance_joined?: boolean;
  employment_insurance_joined?: boolean;
  health_standard_monthly_remuneration?: number;
  pension_standard_monthly_remuneration?: number;
  employment_insurance_number?: string;
  weekly_hours?: number;
  contract_type?: 'indefinite' | 'fixed_term' | string;
  retirement_reason?: string;
}

export const OfficialReportsCenter: React.FC<OfficialReportsCenterProps> = ({ tenantId }) => {
  const [employees, setEmployees] = useState<EmployeeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [companyInfo, setCompanyInfo] = useState<{
    name: string;
    address: string;
    representative_name: string;
    phone_number: string;
    corporate_number: string;
    company_seal_url: string;
  }>({
    name: '',
    address: '',
    representative_name: '',
    phone_number: '',
    corporate_number: '',
    company_seal_url: ''
  });

  // 対象年度・月度・対象従業員State
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(new Date().getMonth() + 1);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>('all');

  // 賞与額倍率・個別賞与State（シミュレーション兼実データ）
  const [bonusMultiplier, setBonusMultiplier] = useState<number>(1.5); // 基本給の1.5ヶ月分
  const [selectedDocType, setSelectedDocType] = useState<string | null>(null);

  // 🎁 賞与算定・一括入力詳細エディタ用State
  const [bonusReportModalOpen, setBonusReportModalOpen] = useState(false);
  // 📋 被保険者報酬月額変更届（月変・随時改定）モーダル用State
  const [monthlyRevisionModalOpen, setMonthlyRevisionModalOpen] = useState(false);
  // 📊 月次支給控除一覧表・源泉納付書集計・算定基礎届モーダル用State
  const [extraStatutoryDoc, setExtraStatutoryDoc] = useState<ExtraStatutoryDocType | null>(null);
  // 🔔 公的届出・社保改定通知マスタモーダル用State
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
  const [officeSymbol, setOfficeSymbol] = useState<string>('');
  const [officeNumber, setOfficeNumber] = useState<string>('');
  const [employmentInsuranceOfficeNumber, setEmploymentInsuranceOfficeNumber] = useState<string>('');
  const [laborInsuranceNumber, setLaborInsuranceNumber] = useState<string>('');
  const [tenantInfo, setTenantInfo] = useState<any>(null);
  const [payrollProfiles, setPayrollProfiles] = useState<Record<string, any>>({});
  const [bonusUpdateTick, setBonusUpdateTick] = useState(0);

  // 🛡️ 実DB（payslipsテーブル）からの対象年度確定給与データ（SSOT原則・憲法14条）
  const [dbPayslips, setDbPayslips] = useState<any[]>([]);

  useEffect(() => {
    if (!tenantId) return;
    let isMounted = true;
    const fetchYearlyPayslips = async () => {
      try {
        const startYM = `${selectedYear}-01`;
        const endYM = `${selectedYear}-12`;
        const { data, error } = await supabase
          .from('payslips')
          .select('*')
          .eq('tenant_id', tenantId)
          .gte('year_month', startYM)
          .lte('year_month', endYM);
        if (!error && data && isMounted) {
          setDbPayslips(data);
        }
      } catch (err) {
        console.warn('OfficialReportsCenter fetchYearlyPayslips error:', err);
      }
    };
    fetchYearlyPayslips();
    return () => {
      isMounted = false;
    };
  }, [tenantId, selectedYear]);

  // 📋 当月（selectedYear-selectedMonth）の月変対象候補の自動検知
  const monthlyRevisionEligibleCount = React.useMemo(() => {
    if (!employees || employees.length === 0 || !dbPayslips || dbPayslips.length === 0) return 0;
    try {
      const ym = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
      const detected = detectMonthlyRevisionCandidates({
        revisionYearMonth: ym,
        employees,
        payrollProfiles,
        allPayslips: dbPayslips
      });
      return detected.filter(c => c.isEligible).length;
    } catch {
      return 0;
    }
  }, [selectedYear, selectedMonth, employees, payrollProfiles, dbPayslips]);

  useEffect(() => {
    fetchMasterData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, bonusUpdateTick]);


  const fetchMasterData = async () => {
    if (!tenantId) return;
    setLoading(true);
    try {
      // 1. 会社基本情報 ＆ 社会保険・労働保険マスタ（SSOT一元取得）
      const { data: tData } = await supabase.from('tenants').select('*').eq('id', tenantId).maybeSingle();
      setTenantInfo(tData);

      const shakai = tData?.shakai_hoken_settings || {};
      let sym = shakai.office_symbol || '';
      let num = tData?.shakai_hoken_office_number || shakai.office_number || '';
      let empNum = tData?.employment_insurance_office_number || tData?.office_number || '';
      let labNum = tData?.labor_insurance_number || '';

      // 自社専用LocalStorageからも二重安全復元
      try {
        const rawIns = localStorage.getItem(`company_insurance_settings_${tenantId}`);
        if (rawIns) {
          const parsedIns = JSON.parse(rawIns);
          if (parsedIns.shakai_hoken_office_symbol) sym = parsedIns.shakai_hoken_office_symbol;
          if (parsedIns.shakai_hoken_office_number) num = parsedIns.shakai_hoken_office_number;
          if (parsedIns.employment_insurance_office_number) empNum = parsedIns.employment_insurance_office_number;
          if (parsedIns.labor_insurance_number) labNum = parsedIns.labor_insurance_number;
        }
      } catch {}

      setOfficeSymbol(sym);
      setOfficeNumber(num);
      setEmploymentInsuranceOfficeNumber(empNum);
      setLaborInsuranceNumber(labNum);

      let comp = {
        name: tData?.name || '',
        address: tData?.address || '',
        representative_name: tData?.representative_name || '',
        phone_number: tData?.phone_number || '',
        corporate_number: (tData as any)?.corporate_number || '',
        company_seal_url: ''
      };

      try {
        const rawLocal = localStorage.getItem(`company_basic_settings_${tenantId}`);
        if (rawLocal) {
          const parsed = JSON.parse(rawLocal);
          comp = { ...comp, ...parsed };
        }
        const seal = localStorage.getItem(`company_seal_image_${tenantId}`);
        if (seal) comp.company_seal_url = seal;
      } catch {}
      setCompanyInfo(comp);

      // 2. 提出書類の取得（フリガナ・住所・生年月日等の大元SSOT）
      const { data: subData } = await supabase
        .from('employee_document_submissions')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: false });

      const userDocsMap = new Map<string, Record<string, any>>();
      const nameDocsMap = new Map<string, Record<string, any>>();

      (subData || []).forEach((s: any) => {
        const sName = (s.data?.name || '').trim();
        if (s.user_id) {
          if (!userDocsMap.has(s.user_id)) userDocsMap.set(s.user_id, {});
          userDocsMap.get(s.user_id)![s.document_type] = s.data || {};
        }
        if (sName) {
          if (!nameDocsMap.has(sName)) nameDocsMap.set(sName, {});
          nameDocsMap.get(sName)![s.document_type] = s.data || {};
        }
      });

      // 3. 従業員データ（入退社大元マスタ ＆ 給与プロファイル SSOT結合）
      const { data: usersData } = await supabase
        .from('users')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: true });

      const { data: onboardProfiles } = await supabase
        .from('employee_onboarding_profiles')
        .select('*')
        .eq('tenant_id', tenantId);

      const { data: payProfiles } = await supabase
        .from('employee_payroll_profiles')
        .select('*')
        .eq('tenant_id', tenantId);

      // LocalStorage フォールバック
      let localPay: Record<string, any> = {};
      try {
        const raw = localStorage.getItem(`payroll_profiles_${tenantId}`);
        if (raw) localPay = JSON.parse(raw);
      } catch {}

      const onboardMap = new Map((onboardProfiles || []).map(p => [p.user_id, p]));
      const payMap = new Map((payProfiles || []).map(p => [p.user_id, p]));

      const combinedPayProfiles: Record<string, any> = {};
      (payProfiles || []).forEach(p => {
        combinedPayProfiles[p.user_id] = p;
      });
      Object.assign(combinedPayProfiles, localPay);
      setPayrollProfiles(combinedPayProfiles);

      const emps: EmployeeItem[] = (usersData || []).map(u => {
        const ob = onboardMap.get(u.id) || {};
        const pp = payMap.get(u.id) || localPay[u.id] || {};
        const empName = (u.name || '').trim();

        const uDocs = userDocsMap.get(u.id) || {};
        const nDocs = nameDocsMap.get(empName) || {};
        const mergedDocs = { ...uDocs, ...nDocs };

        const bankDoc = mergedDocs['bank_passbook'] || {};
        const depDoc = mergedDocs['dependents_form'] || mergedDocs['tax_withholding'] || {};
        const conDoc = mergedDocs['labor_contract'] || {};
        const resDoc = mergedDocs['resident_certificate'] || {};
        const myDoc = mergedDocs['my_number'] || {};

        let localBackup: any = null;
        try {
          const raw = localStorage.getItem(`employee_master_backup_${u.id}`);
          if (raw) localBackup = JSON.parse(raw);
        } catch {}

        const kana = u.name_kana || u.nameKana || u.furigana || u.kana ||
                     ob.name_kana || ob.nameKana || ob.furigana || ob.kana ||
                     pp.name_kana || pp.nameKana || pp.furigana || pp.kana ||
                     depDoc.name_kana || depDoc.nameKana || depDoc.furigana || depDoc.kana ||
                     resDoc.name_kana || resDoc.nameKana || resDoc.furigana || resDoc.kana ||
                     conDoc.name_kana || conDoc.nameKana || conDoc.furigana || conDoc.kana ||
                     localBackup?.name_kana || localBackup?.nameKana || localBackup?.furigana || localBackup?.kana || '';

        const bDate = depDoc.birth_date || depDoc.birthDate ||
                      resDoc.birth_date || resDoc.birthDate ||
                      conDoc.birth_date || conDoc.birthDate ||
                      u.birth_date || u.birthDate ||
                      ob.birth_date || pp.birth_date ||
                      localBackup?.birth_date || '';

        const addr = depDoc.address || resDoc.address || conDoc.address || u.address || ob.address || localBackup?.address || '';
        const ph = depDoc.phone || depDoc.phoneNumber || conDoc.phone || u.phone || ob.phone || localBackup?.phone || '';
        const myNum = myDoc.my_number || myDoc.myNumber || depDoc.my_number || depDoc.myNumber || ob.my_number || localBackup?.my_number || '';

        // 雇用保険被保険者番号の大元マスタ抽出
        const empInsDoc = mergedDocs['employment_insurance'] || {};
        const empInsNum = empInsDoc.employment_insurance_number ||
                          myDoc.employment_insurance_number ||
                          depDoc.employment_insurance_number ||
                          conDoc.employment_insurance_number ||
                          ob.employment_insurance_number ||
                          pp.employment_insurance_number ||
                          localBackup?.employment_insurance_number || '';

        // 週所定労働時間の自動算出（労働条件通知書・オンボーディングから）
        const weeklyHrs = Number(conDoc.weekly_working_hours || conDoc.weekly_hours || ob.weekly_hours || pp.weekly_hours) || 
                          (conDoc.employment_type === 'part-time' || ob.employment_type === 'part-time' ? 20 : 40);

        // 契約期間の定め
        const cType = conDoc.contract_type || ob.contract_type || (conDoc.contract_period_type === 'fixed' ? 'fixed_term' : 'indefinite');

        // 退職理由
        const retReason = ob.retirement_reason || u.retirement_reason || '';

        const base = conDoc.base_salary || pp.base_salary || ob.base_salary || localBackup?.base_salary || 0;

        const hasSpouseVal = depDoc.has_spouse !== undefined
          ? !!depDoc.has_spouse
          : (ob.has_spouse !== undefined ? !!ob.has_spouse : (pp.has_spouse !== undefined ? !!pp.has_spouse : !!(u.has_spouse ?? localBackup?.has_spouse)));
        const spouseNameVal = depDoc.spouse_name || ob.spouse_name || pp.spouse_name || localBackup?.spouse_name || '';

        return {
          id: u.id,
          name: u.name || '',
          name_kana: kana,
          department: conDoc.department || ob.department || u.department || '',
          position_name: conDoc.position_name || ob.position_name || '',
          role: u.role || 'employee',
          join_date: conDoc.join_date || ob.join_date || u.join_date || '',
          retirement_date: ob.retirement_date || u.retirement_date,
          is_retired: u.status === 'retired' || !!ob.retirement_date,
          retirement_reason: retReason,
          birth_date: bDate,
          address: addr,
          phone: ph,
          my_number: myNum,
          gender: ob.gender || '',
          base_salary: base,
          hourly_wage: conDoc.hourly_wage || pp.hourly_wage || ob.hourly_wage || 0,
          salary_type: conDoc.salary_type || pp.salary_type || ob.salary_type || 'monthly',
          employment_type: conDoc.employment_type || ob.employment_type || u.employment_type || localBackup?.employment_type || (conDoc.salary_type === 'hourly' || pp.salary_type === 'hourly' || ob.salary_type === 'hourly' ? 'part-time' : 'full-time'),
          bank_name: bankDoc.bank_name || ob.bank_name || pp.bank_name || localBackup?.bank_name || '',
          branch_name: bankDoc.branch_name || ob.branch_name || pp.branch_name || localBackup?.branch_name || '',
          account_type: bankDoc.account_type || ob.account_type || pp.account_type || localBackup?.account_type || '',
          account_number: bankDoc.account_number || ob.account_number || pp.account_number || localBackup?.account_number || '',
          account_holder: bankDoc.account_holder || ob.account_holder || pp.account_holder || localBackup?.account_holder || '',
          dependents_count: depDoc.dependents_count !== undefined ? Number(depDoc.dependents_count) : (ob.dependents_count || pp.dependents_count || 0),
          has_spouse: hasSpouseVal,
          spouse_name: spouseNameVal,
          health_insurance_joined: ob.health_insurance_joined !== false,
          pension_insurance_joined: ob.pension_insurance_joined !== false,
          employment_insurance_joined: ob.employment_insurance_joined !== false,
          health_standard_monthly_remuneration: ob.health_standard_monthly_remuneration || pp.health_standard_monthly_remuneration || base,
          pension_standard_monthly_remuneration: ob.pension_standard_monthly_remuneration || pp.pension_standard_monthly_remuneration || base,
          employment_insurance_number: empInsNum,
          weekly_hours: weeklyHrs,
          contract_type: cType
        };
      });

      setEmployees(emps);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  // 共通賞与データ解決ヘルパー（SSOT連携・雇用形態別対応・calculateBonusDeductions完全統一）
  const resolveEmployeeBonusData = (emp: EmployeeItem, targetYearMonth: string) => {
    // 1. 指定年月の届出保存データ
    let savedRow: any = null;
    try {
      const raw = localStorage.getItem(`bonus_report_${tenantId}_${targetYearMonth}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.bonusRows)) {
          savedRow = parsed.bonusRows.find((r: any) => r.user_id === emp.id);
        }
      }
    } catch {}

    // 2. 指定月になければ他年月（直近）の届出保存データ
    if (!savedRow) {
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith(`bonus_report_${tenantId}_`)) {
            const raw = localStorage.getItem(k);
            if (raw) {
              const parsed = JSON.parse(raw);
              if (Array.isArray(parsed.bonusRows)) {
                const found = parsed.bonusRows.find((r: any) => r.user_id === emp.id);
                if (found && found.currencyAmount !== undefined) {
                  savedRow = found;
                  break;
                }
              }
            }
          }
        }
      } catch {}
    }

    // 3. クラウド給与計算（賞与管理）の最新キャンペーンレコード
    let mfBonusGross: number | undefined = undefined;
    try {
      const mfRaw = localStorage.getItem(`mf_bonus_campaigns_${tenantId}`);
      if (mfRaw) {
        const camps = JSON.parse(mfRaw);
        if (Array.isArray(camps) && camps.length > 0) {
          const rec = (camps[0].records || []).find((r: any) => r.user_id === emp.id);
          if (rec && rec.bonus_gross !== undefined) {
            mfBonusGross = rec.bonus_gross;
          }
        }
      }
    } catch {}

    const isPartTime = emp.employment_type === 'part-time' || emp.salary_type === 'hourly';

    let currencyAmount = 0;
    let goodsAmount = 0;

    if (savedRow && savedRow.currencyAmount !== undefined) {
      currencyAmount = Number(savedRow.currencyAmount);
      goodsAmount = Number(savedRow.goodsAmount || 0);
    } else if (mfBonusGross !== undefined) {
      currencyAmount = mfBonusGross;
      goodsAmount = 0;
    } else {
      // フォールバック（実務標準）：パートは一律5万円、正社員は基本給×倍率
      currencyAmount = isPartTime ? 50000 : Math.round(emp.base_salary * (bonusMultiplier || 1.0));
      goodsAmount = 0;
    }

    const bonusGross = currencyAmount + goodsAmount;

    const prefCode =
      tenantInfo?.shakai_hoken_settings?.prefecture_code ||
      tenantInfo?.prefecture_code ||
      extractPrefectureCodeFromAddress(companyInfo.address) ||
      undefined;
    const payDateStr = savedRow?.individualPaymentDate || `${selectedYear}-${String(selectedMonth).padStart(2, '0')}-10`;
    const bDateStr = savedRow?.birthDate || emp.birth_date || null;
    const isExec = emp.employment_type === 'executive';

    const deductions = calculateBonusDeductions({
      bonusGross,
      dependentsCount: emp.dependents_count || 0,
      birthDate: bDateStr,
      targetDate: payDateStr,
      prefectureCode: prefCode,
      isHealthEnabled: emp.health_insurance_joined !== false,
      isPensionEnabled: emp.pension_insurance_joined !== false,
      isEmploymentEnabled: emp.employment_insurance_joined !== false,
      isExecutive: isExec,
    });

    return {
      currencyAmount,
      goodsAmount,
      bonusGross,
      standardBonus: deductions.standardBonus,
      deductions,
      insuranceNumber: savedRow?.insuranceNumber,
      nameKana: savedRow?.nameKana || emp.name_kana,
      birthDate: savedRow?.birthDate || emp.birth_date,
      individualPaymentDate: savedRow?.individualPaymentDate,
      isOver70: savedRow?.isOver70,
      isDualWork: savedRow?.isDualWork,
      isMonthlyMerged: savedRow?.isMonthlyMerged,
      firstPaymentDay: savedRow?.firstPaymentDay,
      include: savedRow?.include ?? true
    };
  };

  // CSVセルエスケープヘルパー（カンマ・二重引用符・改行を安全に保護）
  const escapeCsvCell = (val: any) => {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  // CSVダウンロードヘルパー（Windows Excel対応・BOM付きUTF-8）
  const downloadCsv = (filename: string, headers: string[], rows: (string | number)[][]) => {
    const csvContent = [
      headers.map(escapeCsvCell).join(','), 
      ...rows.map(r => r.map(escapeCsvCell).join(','))
    ].join('\r\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
  };

  if (loading) {
    return (
      <div className="py-16 flex flex-col items-center justify-center space-y-3 bg-white rounded-3xl border border-slate-200 shadow-sm">
        <div className="animate-spin rounded-full h-8 w-8 border-3 border-emerald-600 border-t-transparent"></div>
        <p className="text-xs font-bold text-slate-500">労務・法定帳票マスターを照会中...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 select-text">
      {/* 印刷用CSS定義 */}
      <style>{`
        @media print {
          @page {
            size: ${(selectedDocType === 'wage_ledger' || selectedDocType === 'withholding_tax_ledger') ? 'landscape' : 'A4 portrait'};
            margin: ${(selectedDocType === 'wage_ledger' || selectedDocType === 'withholding_tax_ledger') ? '4mm 6mm' : '8mm 10mm 8mm 10mm'};
          }
          body {
            background: white !important;
            print-color-adjust: exact !important;
            -webkit-print-color-adjust: exact !important;
          }
          .reports-dashboard-view {
            display: none !important;
          }
          .reports-modal-wrapper {
            position: static !important;
            background: transparent !important;
            padding: 0 !important;
            margin: 0 !important;
            width: 100% !important;
            box-shadow: none !important;
            display: block !important;
          }
          .reports-printable-card {
            max-height: none !important;
            height: auto !important;
            overflow: visible !important;
            border: none !important;
            box-shadow: none !important;
            width: 100% !important;
            max-width: 100% !important;
            padding: 0 !important;
            margin: 0 !important;
            display: block !important;
          }
          table, tr, td, th {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          .signature-box {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
        }
      `}</style>

      {/* 🧭 メインダッシュボードビュー（印刷時は隠す） */}
      <div className="reports-dashboard-view space-y-6">

        {/* 1. 上部コントロールバー（年月・対象者・賞与設定） */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center font-bold shadow-2xs">
                <FileText className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  📑 労務・法定帳票発行センター
                  <span className="text-[10px] bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full border border-emerald-300">
                    法定様式完全準拠
                  </span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  賞与明細、年金届出書類、退職者源泉徴収票、法定三帳簿（賃金台帳・労働者名簿）、源泉徴収簿のワンストップ発行
                </p>
              </div>
            </div>

            {/* 会社マスタSSOTバッジ */}
            <div className="text-right hidden sm:block">
              <div className="text-xs font-bold text-slate-800">{companyInfo.name}</div>
              <div className="text-[11px] text-slate-400">{companyInfo.address}</div>
            </div>
          </div>

          {/* フィルター＆対象設定 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="font-bold text-slate-600 block mb-1">📅 対象年度</label>
              <select
                value={selectedYear}
                onChange={e => setSelectedYear(Number(e.target.value))}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800"
              >
                {[2024, 2025, 2026, 2027].map(y => (
                  <option key={y} value={y}>{y}年度（令和{y - 2018}年）</option>
                ))}
              </select>
            </div>

            <div>
              <label className="font-bold text-slate-600 block mb-1">🗓️ 支給月度 / 基準月</label>
              <select
                value={selectedMonth}
                onChange={e => setSelectedMonth(Number(e.target.value))}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800"
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                  <option key={m} value={m}>{m}月度（{m === 7 ? '夏季賞与基準' : m === 12 ? '冬季賞与・年末調整基準' : '通常月度'}）</option>
                ))}
              </select>
            </div>

            <div>
              <label className="font-bold text-slate-600 block mb-1">👤 対象従業員</label>
              <select
                value={selectedEmployeeId}
                onChange={e => setSelectedEmployeeId(e.target.value)}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800"
              >
                <option value="all">全従業員（一括帳票）</option>
                {employees.map(emp => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} {emp.is_retired ? '（退職者）' : `（${emp.department || '所属なし'}）`}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="font-bold text-slate-600 block mb-1">🎁 想定賞与支給月数</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="10"
                  value={bonusMultiplier}
                  onChange={e => setBonusMultiplier(parseFloat(e.target.value) || 0)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800"
                />
                <span className="shrink-0 text-slate-500 font-bold">ヶ月分</span>
              </div>
            </div>
          </div>
        </div>

        {/* 📅 年間公的届出 ＆ 社会保険料改定 メール通知バナー（法定期限アラート） */}
        <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-3xl p-5 sm:p-6 text-white shadow-md border border-indigo-900/50 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="text-[10px] bg-amber-500/20 text-amber-300 px-2.5 py-0.5 rounded-full font-black border border-amber-400/30 flex items-center gap-1">
                <Bell className="w-3 h-3 text-amber-400" />
                公的労務カレンダー連動
              </span>
              <span className="text-xs text-indigo-300 font-bold">
                法定期限・社保改定の自動メール通知
              </span>
            </div>
            <h3 className="text-base sm:text-lg font-black tracking-wide text-white">
              社会保険料改定 ＆ 公的帳票届出時期リマインダー
            </h3>
            <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
              3月の健康保険料率改定、4月の雇用保険料率改定、6〜7月の労働保険年度更新、7月の算定基礎届など、<strong>法定期限の変更時期にマスタ登録された人事労務担当者へ自動でメール通知</strong>されます。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              onClick={() => setReminderModalOpen(true)}
              className="bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition cursor-pointer shadow-sm"
            >
              <Bell className="w-4 h-4 text-amber-300" />
              通知先・時期マスタ設定
            </button>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* 2. 帳票カテゴリカード一覧（ユーザー様提示画像レイアウトを忠実に完全再現） */}
        {/* ========================================================================= */}

        {/* 🎁 カテゴリ1: 賞与を支給した際に確認するもの */}
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h4 className="font-black text-slate-800 text-sm flex items-center gap-2">
              <span className="text-emerald-600">■</span> 賞与を支給した際に確認するもの
            </h4>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400 font-bold">
                {selectedYear}年 {selectedMonth}月度（基準支給）
              </span>
              <button
                onClick={() => setBonusReportModalOpen(true)}
                className="px-3 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl font-bold text-xs flex items-center gap-1 transition cursor-pointer shadow-2xs"
              >
                <Edit3 className="w-3.5 h-3.5" />
                賞与算定・一括入力
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* 1. 賞与明細 */}
            <button
              onClick={() => setSelectedDocType('bonus_slip')}
              className="bg-white hover:bg-slate-50/80 p-4 rounded-2xl border border-slate-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-emerald-50 text-slate-500 group-hover:text-emerald-600 flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-emerald-700 transition">
                    賞与明細
                  </div>
                  <div className="text-[10px] text-slate-400">
                    従業員ごとの賞与額・社保税金控除・差引支給手取り明細書
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-emerald-600 transition" />
            </button>

            {/* 2. 賞与振込一覧表 */}
            <button
              onClick={() => setSelectedDocType('bonus_transfer_list')}
              className="bg-white hover:bg-slate-50/80 p-4 rounded-2xl border border-slate-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-emerald-50 text-slate-500 group-hover:text-emerald-600 flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-emerald-700 transition">
                    賞与振込一覧表
                  </div>
                  <div className="text-[10px] text-slate-400">
                    全社銀行振込先口座・賞与手取り振込額の一覧表（CSV連動）
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-emerald-600 transition" />
            </button>

            {/* 3. 支給控除一覧表(賞与) */}
            <button
              onClick={() => setSelectedDocType('bonus_summary_all')}
              className="bg-white hover:bg-slate-50/80 p-4 rounded-2xl border border-slate-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-emerald-50 text-slate-500 group-hover:text-emerald-600 flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-emerald-700 transition">
                    支給控除一覧表(賞与)
                  </div>
                  <div className="text-[10px] text-slate-400">
                    賞与総支給額、健康保険、厚生年金、雇用保険、所得税の全社集計
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-emerald-600 transition" />
            </button>

            {/* 4. 支給控除一覧表(賞与部門別) */}
            <button
              onClick={() => setSelectedDocType('bonus_summary_dept')}
              className="bg-white hover:bg-slate-50/80 p-4 rounded-2xl border border-slate-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-emerald-50 text-slate-500 group-hover:text-emerald-600 flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-emerald-700 transition">
                    支給控除一覧表(賞与部門別)
                  </div>
                  <div className="text-[10px] text-slate-400">
                    部署・部門ごとの賞与支給総額および人件費負担の集計表
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-emerald-600 transition" />
            </button>
          </div>
        </div>

        {/* 🏛️ カテゴリ2: 年金事務所へ届出が必要な書類 */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="font-black text-slate-800 text-sm flex items-center gap-2">
              <span className="text-indigo-600">■</span> 年金事務所へ届出が必要な書類
            </h4>
            <span className="text-[11px] text-slate-400 font-bold">日本年金機構 / 協会けんぽ</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* 1. 賞与支払届 */}
            <button
              onClick={() => setSelectedDocType('nenkin_bonus_report')}
              className="bg-white hover:bg-slate-50/80 p-4 rounded-2xl border border-slate-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-indigo-50 text-slate-500 group-hover:text-indigo-600 flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-indigo-700 transition flex items-center gap-1.5">
                    賞与支払届
                    <span className="text-[9px] bg-indigo-50 text-indigo-700 px-1.5 py-0.2 rounded font-bold border border-indigo-200">
                      法定提出必須
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    被保険者整理番号・生年月日・賞与額（千円未満切捨）公式提出様式
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-indigo-600 transition" />
            </button>

            {/* 2. 賞与支払届総括表 (※2021/04/01 廃止) */}
            <button
              onClick={() => setSelectedDocType('nenkin_bonus_summary_abolished')}
              className="bg-white hover:bg-slate-50/80 p-4 rounded-2xl border border-slate-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-slate-200 text-slate-400 flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                    賞与支払届総括表
                    <span className="text-[9px] bg-slate-100 text-slate-500 px-1.5 py-0.2 rounded font-mono">
                      ※2021/04/01 廃止
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    令和3年4月1日より日本年金機構への添付提出が不要となりました
                  </div>
                </div>
              </div>
              <Info className="w-4 h-4 text-slate-300 group-hover:text-slate-500 transition" />
            </button>
          </div>
        </div>

        {/* 🚪 カテゴリ3: 退職者へ発行するもの */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="font-black text-slate-800 text-sm flex items-center gap-2">
              <span className="text-amber-600">■</span> 退職者へ発行するもの
            </h4>
            <span className="text-[11px] text-slate-400 font-bold">所得税法第226条</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* 退職者の源泉徴収票 */}
            <button
              onClick={() => setSelectedDocType('retirement_withholding_tax')}
              className="bg-white hover:bg-slate-50/80 p-4 rounded-2xl border border-slate-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-amber-50 text-slate-500 group-hover:text-amber-600 flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-amber-700 transition flex items-center gap-1.5">
                    退職者の源泉徴収票
                    <span className="text-[9px] bg-amber-50 text-amber-700 px-1.5 py-0.2 rounded font-bold border border-amber-200">
                      退職後1ヶ月以内交付
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    中途退職者向け給与所得の源泉徴収票（国税庁公式フォーマット準拠）
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-amber-600 transition" />
            </button>
          </div>
        </div>

        {/* 📚 カテゴリ4: 帳簿作成・保管義務のある書類（法定三帳簿） */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="font-black text-slate-800 text-sm flex items-center gap-2">
              <span className="text-blue-600">■</span> 帳簿作成・保管義務のある書類
            </h4>
            <span className="text-[11px] text-slate-400 font-bold">労働基準法 法定帳簿（5年保存）</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* 1. 賃金台帳 */}
            <button
              onClick={() => setSelectedDocType('wage_ledger')}
              className="bg-white hover:bg-slate-50/80 p-4 rounded-2xl border border-slate-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-blue-50 text-slate-500 group-hover:text-blue-600 flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-blue-700 transition flex items-center gap-1.5">
                    賃金台帳
                    <span className="text-[9px] bg-blue-50 text-blue-700 px-1.5 py-0.2 rounded font-bold border border-blue-200">
                      労基法第108条
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    出勤日数、労働時間、基本給・手当、控除、差引支給額の年間台帳
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-blue-600 transition" />
            </button>

            {/* 2. 労働者名簿 */}
            <button
              onClick={() => setSelectedDocType('employee_roster')}
              className="bg-white hover:bg-slate-50/80 p-4 rounded-2xl border border-slate-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-blue-50 text-slate-500 group-hover:text-blue-600 flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-blue-700 transition flex items-center gap-1.5">
                    労働者名簿
                    <span className="text-[9px] bg-blue-50 text-blue-700 px-1.5 py-0.2 rounded font-bold border border-blue-200">
                      労基法第107条
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    氏名、生年月日、現住所、雇入年月日、従事業務、退職等の法定項目
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-blue-600 transition" />
            </button>
          </div>
        </div>

        {/* 🧾 カテゴリ5: 年末調整関係書類 */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="font-black text-slate-800 text-sm flex items-center gap-2">
              <span className="text-violet-600">■</span> 年末調整関係書類
            </h4>
            <span className="text-[11px] text-slate-400 font-bold">国税庁様式</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* 源泉徴収簿 */}
            <button
              onClick={() => setSelectedDocType('withholding_tax_ledger')}
              className="bg-white hover:bg-slate-50/80 p-4 rounded-2xl border border-slate-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-violet-50 text-slate-500 group-hover:text-violet-600 flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-violet-700 transition flex items-center gap-1.5">
                    源泉徴収簿
                    <span className="text-[9px] bg-violet-50 text-violet-700 px-1.5 py-0.2 rounded font-bold border border-violet-200">
                      給与・退職所得
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    各月の総支給額、社会保険料控除、源泉所得税額の年間累積管理簿
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-violet-600 transition" />
            </button>

            {/* 源泉所得税 納付書集計表（毎月10日 / 納期特例） */}
            <button
              onClick={() => setExtraStatutoryDoc('withholding_tax_payment')}
              className="bg-white hover:bg-violet-50/50 p-4 rounded-2xl border border-violet-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-violet-100 group-hover:bg-violet-600 text-violet-600 group-hover:text-white flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-violet-700 transition flex items-center gap-1.5">
                    源泉所得税 納付書集計表
                    <span className="text-[9px] bg-violet-100 text-violet-800 px-1.5 py-0.2 rounded font-bold border border-violet-200 whitespace-nowrap">
                      毎月・納期特例
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    毎月10日納付および納期特例（1〜6月・7〜12月）の人員・支給額・税額を自動集計
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-violet-600 transition" />
            </button>

            {/* 月次 支給控除一覧表（通常給与・社長決裁用） */}
            <button
              onClick={() => setExtraStatutoryDoc('monthly_summary')}
              className="bg-white hover:bg-emerald-50/50 p-4 rounded-2xl border border-emerald-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-emerald-100 group-hover:bg-emerald-600 text-emerald-600 group-hover:text-white flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-emerald-700 transition flex items-center gap-1.5">
                    月次 支給控除一覧表（{selectedMonth}月度）
                    <span className="text-[9px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded font-bold border border-emerald-200 whitespace-nowrap">
                      A4印刷・CSV
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    全社員の基本給・諸手当・社保・税金・差引手取りの社長決裁用一覧表
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-emerald-600 transition" />
            </button>

            {/* 算定基礎届（4〜6月 3ヶ月平均自動集計） */}
            <button
              onClick={() => setExtraStatutoryDoc('santei_kiso')}
              className="bg-white hover:bg-indigo-50/50 p-4 rounded-2xl border border-indigo-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-indigo-100 group-hover:bg-indigo-600 text-indigo-600 group-hover:text-white flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-indigo-700 transition flex items-center gap-1.5">
                    算定基礎届（定時決定 4〜6月）
                    <span className="text-[9px] bg-indigo-100 text-indigo-800 px-1.5 py-0.2 rounded font-bold border border-indigo-200 whitespace-nowrap">
                      17日自動判定
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    4・5・6月の確定給与から3ヶ月平均と新標準報酬月額を自動算出（7月提出用）
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-indigo-600 transition" />
            </button>
          </div>
        </div>

        {/* 🏛️ カテゴリ6: 公的届出書類（日本年金機構・ハローワーク） */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="font-black text-slate-800 text-sm flex items-center gap-2">
              <span className="text-indigo-600">■</span> 公的届出書類（日本年金機構・ハローワーク）
            </h4>
            <span className="text-[11px] text-slate-400 font-bold">公式提出様式準拠</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* 1. 社会保険 資格取得・喪失届 */}
            <button
              onClick={() => setSelectedDocType('social_insurance_doc')}
              className="bg-white hover:bg-slate-50/80 p-4 rounded-2xl border border-slate-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-indigo-50 text-slate-500 group-hover:text-indigo-600 flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-indigo-700 transition flex items-center gap-1.5">
                    社会保険 資格取得・喪失届
                    <span className="text-[9px] bg-indigo-50 text-indigo-700 px-1.5 py-0.2 rounded font-bold border border-indigo-200">
                      健保・厚年
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    入社時取得届・退職時喪失届（70歳以上被用者届対応）
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-indigo-600 transition" />
            </button>

            {/* 2. 被保険者報酬月額変更届（月変・随時改定 ★NEW!） */}
            <button
              onClick={() => setMonthlyRevisionModalOpen(true)}
              className="bg-white hover:bg-purple-50/50 p-4 rounded-2xl border-2 border-purple-300 hover:border-purple-500 shadow-xs hover:shadow-md transition flex items-center justify-between text-left group cursor-pointer ring-2 ring-purple-500/10"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-purple-100 group-hover:bg-purple-600 text-purple-600 group-hover:text-white flex items-center justify-center transition shadow-2xs">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-purple-700 transition flex items-center gap-1.5 flex-wrap">
                    月額変更届（月変）
                    <span className="text-[9px] bg-purple-100 text-purple-700 px-1.5 py-0.2 rounded font-black border border-purple-300">
                      随時改定
                    </span>
                    {monthlyRevisionEligibleCount > 0 && (
                      <span className="text-[10px] bg-amber-400 text-slate-950 px-2 py-0.5 rounded-full font-black shadow-xs animate-bounce flex items-center gap-1">
                        ⚠️ {monthlyRevisionEligibleCount}名 該当！
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-purple-600 font-bold mt-0.5">
                    固定給変動＋2等級差自動判定・コード2221公式用紙
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-purple-500 group-hover:text-purple-700 transition" />
            </button>

            {/* 3. 雇用保険 資格取得・喪失届 */}
            <button
              onClick={() => setSelectedDocType('employment_insurance_doc')}
              className="bg-white hover:bg-slate-50/80 p-4 rounded-2xl border border-slate-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-emerald-50 text-slate-500 group-hover:text-emerald-600 flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-emerald-700 transition flex items-center gap-1.5">
                    雇用保険 資格取得・喪失届
                    <span className="text-[9px] bg-emerald-50 text-emerald-700 px-1.5 py-0.2 rounded font-bold border border-emerald-200">
                      ハローワーク
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    雇入・離職時の雇用保険被保険者届出様式
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-emerald-600 transition" />
            </button>

            {/* 4. 離職証明書（離職票） */}
            <button
              onClick={() => setSelectedDocType('employment_separation_doc')}
              className="bg-white hover:bg-slate-50/80 p-4 rounded-2xl border border-slate-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-amber-50 text-slate-500 group-hover:text-amber-600 flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-amber-700 transition flex items-center gap-1.5">
                    離職証明書（離職票）
                    <span className="text-[9px] bg-amber-50 text-amber-700 px-1.5 py-0.2 rounded font-bold border border-amber-200">
                      給与台帳自動集計
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    直近6ヶ月賃金支払基礎日数・支給額・離職理由自動算定
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-amber-600 transition" />
            </button>
          </div>
        </div>

        {/* 📊 カテゴリ7: 労働保険年度更新 申告資料 */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="font-black text-slate-800 text-sm flex items-center gap-2">
              <span className="text-cyan-600">■</span> 労働保険年度更新 申告資料
            </h4>
            <span className="text-[11px] text-slate-400 font-bold">労働基準監督署・労働局提出用</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* 労働保険料算定基礎資料 */}
            <button
              onClick={() => setSelectedDocType('labor_insurance_report')}
              className="bg-white hover:bg-slate-50/80 p-4 rounded-2xl border border-slate-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-cyan-50 text-slate-500 group-hover:text-cyan-600 flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-cyan-700 transition flex items-center gap-1.5">
                    労働保険料 概算・確定保険料算定資料
                    <span className="text-[9px] bg-cyan-50 text-cyan-700 px-1.5 py-0.2 rounded font-bold border border-cyan-200">
                      年1回 6〜7月申告
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    全社賃金総額、労災・雇用保険料率、一般拠出金の一撃自動計算シート
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-cyan-600 transition" />
            </button>
          </div>
        </div>

        {/* 🌿 カテゴリ8: 休職・復職手続き ＆ 社内労務資料 */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="font-black text-slate-800 text-sm flex items-center gap-2">
              <span className="text-rose-600">■</span> 休職・復職手続き ＆ 社内労務資料
            </h4>
            <span className="text-[11px] text-slate-400 font-bold">社内規程・公的給付連動</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* 休職・復職手続き書類 */}
            <button
              onClick={() => setSelectedDocType('leave_procedure_doc')}
              className="bg-white hover:bg-slate-50/80 p-4 rounded-2xl border border-slate-200 shadow-2xs hover:shadow-xs transition flex items-center justify-between text-left group cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-rose-50 text-slate-500 group-hover:text-rose-600 flex items-center justify-center transition">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-slate-800 group-hover:text-rose-700 transition flex items-center gap-1.5">
                    休職・復職手続き書類 ＆ 傷病手当金証明
                    <span className="text-[9px] bg-rose-50 text-rose-700 px-1.5 py-0.2 rounded font-bold border border-rose-200">
                      社内公式書式
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    休職承認通知書、休職届、復職願、傷病手当金申請（事業主証明欄）
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-rose-600 transition" />
            </button>
          </div>
        </div>

      </div>

      {/* ========================================================================= */}
      {/* 3. 各帳票の公式A4プレビュー ＆ 印刷・CSVモーダル                          */}
      {/* ========================================================================= */}
      {selectedDocType === 'wage_ledger' ? (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex flex-col print:static print:p-0 print:m-0 print:bg-white print:z-auto print:block print:h-auto print:overflow-visible print:w-full print:min-w-0">
          <div className="flex-1 bg-slate-50 flex flex-col overflow-hidden print:overflow-visible print:bg-white print:h-auto print:block print:p-0 print:m-0 print:w-full print:min-w-0">
            <WageLedgerViewer
              tenantId={tenantId}
              employees={employees}
              companyInfo={companyInfo}
              initialYear={selectedYear}
              initialEmployeeId={selectedEmployeeId}
              onBackToReports={() => setSelectedDocType(null)}
              isModalMode={true}
            />
          </div>
        </div>
      ) : selectedDocType === 'employee_roster' ? (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex flex-col print:static print:p-0 print:m-0 print:bg-white print:z-auto print:block print:h-auto print:overflow-visible print:w-full print:min-w-0">
          <div className="flex-1 bg-slate-50 flex flex-col overflow-hidden print:overflow-visible print:bg-white print:h-auto print:block print:p-0 print:m-0 print:w-full print:min-w-0">
            <EmployeeRosterViewer
              tenantId={tenantId}
              employees={employees as any}
              companyInfo={companyInfo}
              initialEmployeeId={selectedEmployeeId}
              onBackToReports={() => setSelectedDocType(null)}
              isModalMode={true}
            />
          </div>
        </div>
      ) : selectedDocType === 'withholding_tax_ledger' ? (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex flex-col print:static print:p-0 print:m-0 print:bg-white print:z-auto print:block print:h-auto print:overflow-visible print:w-full print:min-w-0">
          <div className="flex-1 bg-slate-50 flex flex-col overflow-hidden print:overflow-visible print:bg-white print:h-auto print:block print:p-0 print:m-0 print:w-full print:min-w-0">
            <WithholdingTaxLedgerViewer
              tenantId={tenantId}
              employees={employees as any}
              companyInfo={companyInfo}
              initialYear={selectedYear}
              initialEmployeeId={selectedEmployeeId}
              onBackToReports={() => setSelectedDocType(null)}
              isModalMode={true}
            />
          </div>
        </div>
      ) : selectedDocType === 'social_insurance_doc' ? (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex flex-col p-2 sm:p-6 overflow-y-auto print:static print:p-0 print:m-0 print:bg-white print:z-auto print:block print:h-auto print:overflow-visible print:w-full print:min-w-0">
          <div className="max-w-5xl mx-auto w-full">
            <OfficialSocialInsuranceDoc
              type="acquisition"
              companyInfo={companyInfo}
              officeSymbol={officeSymbol || undefined}
              officeNumber={officeNumber || undefined}
              employees={employees as any}
              selectedEmployeeId={selectedEmployeeId === 'all' ? (employees[0]?.id || '') : selectedEmployeeId}
              onSelectEmployee={(id) => setSelectedEmployeeId(id)}
              onBack={() => setSelectedDocType(null)}
              tenantId={tenantId}
            />
          </div>
        </div>
      ) : selectedDocType === 'employment_separation_doc' ? (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex flex-col p-2 sm:p-6 overflow-y-auto print:static print:p-0 print:m-0 print:bg-white print:z-auto print:block print:h-auto print:overflow-visible print:w-full print:min-w-0">
          <div className="max-w-6xl mx-auto w-full">
            <OfficialSeparationCertificateDoc
              companyInfo={companyInfo}
              officeNumber={employmentInsuranceOfficeNumber || ''}
              employees={employees as any}
              selectedEmployeeId={selectedEmployeeId === 'all' ? (employees[0]?.id || '') : selectedEmployeeId}
              onSelectEmployee={(id) => setSelectedEmployeeId(id)}
              onBack={() => setSelectedDocType(null)}
              tenantId={tenantId}
            />
          </div>
        </div>
      ) : selectedDocType === 'employment_insurance_doc' ? (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex flex-col p-2 sm:p-6 overflow-y-auto print:static print:p-0 print:m-0 print:bg-white print:z-auto print:block print:h-auto print:overflow-visible print:w-full print:min-w-0">
          <div className="max-w-[1500px] mx-auto w-full">
            <OfficialEmploymentInsuranceDoc
              initialType="acquisition"
              companyInfo={companyInfo}
              officeNumber={employmentInsuranceOfficeNumber || tenantInfo?.employment_insurance_office_number || tenantInfo?.office_number || ''}
              employees={employees as any}
              selectedEmployeeId={selectedEmployeeId === 'all' ? (employees[0]?.id || '') : selectedEmployeeId}
              onSelectEmployee={(id) => setSelectedEmployeeId(id)}
              onBack={() => setSelectedDocType(null)}
              tenantId={tenantId}
            />

          </div>
        </div>
      ) : selectedDocType === 'labor_insurance_report' ? (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex flex-col p-2 sm:p-6 overflow-y-auto print:static print:p-0 print:m-0 print:bg-white print:z-auto print:block print:h-auto print:overflow-visible print:w-full print:min-w-0">
          <div className="max-w-5xl mx-auto w-full">
            <OfficialLaborInsuranceReportDoc
              companyInfo={companyInfo}
              laborInsuranceNumber={laborInsuranceNumber || ''}
              employees={employees as any}
              targetFiscalYear={selectedYear}
              onBack={() => setSelectedDocType(null)}
              tenantId={tenantId}
            />

          </div>
        </div>
      ) : selectedDocType === 'leave_procedure_doc' ? (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex flex-col p-2 sm:p-6 overflow-y-auto print:static print:p-0 print:m-0 print:bg-white print:z-auto print:block print:h-auto print:overflow-visible print:w-full print:min-w-0">
          <div className="max-w-5xl mx-auto w-full">
            <OfficialLeaveProcedureDoc
              companyInfo={companyInfo}
              employees={employees as any}
              selectedEmployeeId={selectedEmployeeId === 'all' ? (employees[0]?.id || '') : selectedEmployeeId}
              onSelectEmployee={(id) => setSelectedEmployeeId(id)}
              onBack={() => setSelectedDocType(null)}
            />
          </div>
        </div>
      ) : selectedDocType && (
        <div className="reports-modal-wrapper fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 print:p-0 print:static print:bg-transparent print:z-auto print:block">
          <div className="reports-printable-card bg-white rounded-3xl shadow-2xl max-w-5xl w-full max-h-[92vh] flex flex-col border border-slate-100 overflow-hidden print:border-none print:shadow-none print:max-h-none print:overflow-visible print:w-full print:block">
            
            {/* モーダルヘッダー */}
            <div className="p-4 px-6 border-b border-slate-200 flex items-center justify-between bg-slate-50 print:hidden shrink-0">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-emerald-600" />
                <div>
                  <h3 className="font-black text-sm text-slate-900">
                    {selectedDocType === 'bonus_slip' && '📄 賞与明細書（公式明細）'}
                    {selectedDocType === 'bonus_transfer_list' && '📄 賞与振込一覧表（総合振込対応）'}
                    {selectedDocType === 'bonus_summary_all' && '📄 支給控除一覧表（賞与・全社集計）'}
                    {selectedDocType === 'bonus_summary_dept' && '📄 支給控除一覧表（賞与・部門別内訳）'}
                    {selectedDocType === 'nenkin_bonus_report' && '📄 被保険者賞与支払届（日本年金機構公式届出様式）'}
                    {selectedDocType === 'nenkin_bonus_summary_abolished' && '📄 賞与支払届総括表（廃止解説・実務ガイド）'}
                    {selectedDocType === 'retirement_withholding_tax' && '📄 給与所得の源泉徴収票（退職者交付用・国税庁様式）'}
                    {selectedDocType === 'wage_ledger' && '📄 賃金台帳（労働基準法第108条 法定帳簿）'}
                    {selectedDocType === 'employee_roster' && '📄 労働者名簿（労働基準法第107条 法定帳簿）'}
                    {selectedDocType === 'withholding_tax_ledger' && '📄 給与所得・退職所得に対する源泉徴収簿（国税庁様式）'}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {companyInfo.name} / {selectedYear}年度 {selectedMonth}月度基準
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {selectedDocType && ['bonus_slip', 'bonus_transfer_list', 'bonus_summary_all', 'bonus_summary_dept', 'nenkin_bonus_report'].includes(selectedDocType) && (
                  <button
                    onClick={() => setBonusReportModalOpen(true)}
                    className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl font-bold text-xs transition flex items-center gap-1 cursor-pointer print:hidden shadow-2xs"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    賞与算定・編集
                  </button>
                )}
                <button
                  onClick={() => window.print()}
                  className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                >
                  <Printer className="w-3.5 h-3.5" />
                  A4印刷・PDF保存
                </button>
                <button
                  onClick={() => setSelectedDocType(null)}
                  className="text-slate-400 hover:text-slate-600 p-1.5 rounded-full hover:bg-slate-200 transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* 書面本文コンテナ（印刷時は制限完全解除） */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-8 bg-slate-100/50 print:p-0 print:bg-white print:overflow-visible print:h-auto print:block">
              
              {/* ----------------------------------------------------------------- */}
              {/* ① 賞与明細書（公式A4明細）                                       */}
              {/* ----------------------------------------------------------------- */}
              {selectedDocType === 'bonus_slip' && (() => {
                const targetEmps = selectedEmployeeId === 'all' 
                  ? employees.filter(e => !e.is_retired) 
                  : employees.filter(e => e.id === selectedEmployeeId);
                const targetMonthKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;

                return (
                  <div className="space-y-8">
                    {targetEmps.map((emp, idx) => {
                      const bonusData = resolveEmployeeBonusData(emp, targetMonthKey);
                      const bonusAmount = bonusData.bonusGross;
                      const isPartTime = emp.employment_type === 'part-time' || emp.salary_type === 'hourly';
                      const {
                        healthInsurance: healthBonus,
                        nursingInsurance: nursingBonus,
                        welfarePension: pensionBonus,
                        employmentInsurance: empInsBonus,
                        incomeTax: incomeTaxBonus,
                        deductionTotal,
                        netPay: netBonus
                      } = bonusData.deductions;

                      return (
                        <div 
                          key={emp.id} 
                          className="bg-white p-8 rounded-2xl border border-slate-300 text-slate-900 font-sans text-xs max-w-4xl mx-auto shadow-sm print:shadow-none print:border-none print:p-0 print:m-0"
                          style={{ pageBreakAfter: idx < targetEmps.length - 1 ? 'always' : 'auto' }}
                        >
                          {/* ヘッダー */}
                          <div className="border-b-2 border-slate-900 pb-3 mb-4 flex items-end justify-between">
                            <div>
                              <div className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-0.5">
                                OFFICIAL BONUS STATEMENT
                              </div>
                              <h2 className="text-xl font-black text-slate-950">
                                {selectedYear}年 {selectedMonth}月度 賞与支払明細書
                              </h2>
                            </div>
                            <div className="text-right text-xs">
                              <div className="font-black text-slate-900">{companyInfo.name}</div>
                              <div className="text-slate-500 text-[10px]">支給日: {bonusData.individualPaymentDate || `${selectedYear}年${selectedMonth}月10日`}</div>
                            </div>
                          </div>

                          {/* 従業員情報 */}
                          <div className="grid grid-cols-3 gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200 mb-5">
                            <div><span className="text-slate-400 text-[10px]">氏名:</span> <span className="font-black text-sm">{emp.name} 殿</span></div>
                            <div><span className="text-slate-400 text-[10px]">所属:</span> <span className="font-bold">{emp.department}</span></div>
                            <div><span className="text-slate-400 text-[10px]">算定区分:</span> <span className="font-bold">{isPartTime ? 'パート一律算定' : `${bonusMultiplier} ヶ月`}</span></div>
                          </div>

                          {/* 支給・控除テーブル */}
                          <div className="grid grid-cols-2 gap-4 mb-6">
                            {/* 支給項目 */}
                            <div className="border border-slate-300 rounded-xl overflow-hidden">
                              <div className="bg-emerald-50 p-2 font-black text-emerald-950 border-b border-slate-300 flex justify-between">
                                <span>支給の部</span>
                                <span className="font-mono">金額</span>
                              </div>
                              <div className="p-3 space-y-2">
                                <div className="flex justify-between">
                                  <span>{isPartTime ? '所定/基準給' : '算定基準基本給'}</span>
                                  <span className="font-mono">¥{emp.base_salary.toLocaleString()}</span>
                                </div>
                                <div className="flex justify-between font-bold">
                                  <span>賞与額面総支給額</span>
                                  <span className="font-mono text-emerald-700">¥{bonusAmount.toLocaleString()}</span>
                                </div>
                              </div>
                              <div className="bg-slate-50 p-2.5 border-t border-slate-300 flex justify-between font-black">
                                <span>総支給金額</span>
                                <span className="font-mono text-sm">¥{bonusAmount.toLocaleString()}</span>
                              </div>
                            </div>

                            {/* 控除項目 */}
                            <div className="border border-slate-300 rounded-xl overflow-hidden">
                              <div className="bg-rose-50 p-2 font-black text-rose-950 border-b border-slate-300 flex justify-between">
                                <span>控除の部</span>
                                <span className="font-mono">金額</span>
                              </div>
                              <div className="p-3 space-y-1.5 text-[11px]">
                                <div className="flex justify-between">
                                  <span>健康保険料</span>
                                  <span className="font-mono">¥{healthBonus.toLocaleString()}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span>介護保険料</span>
                                  <span className="font-mono">¥{nursingBonus.toLocaleString()}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span>厚生年金保険料</span>
                                  <span className="font-mono">¥{pensionBonus.toLocaleString()}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span>雇用保険料</span>
                                  <span className="font-mono">¥{empInsBonus.toLocaleString()}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span>源泉所得税</span>
                                  <span className="font-mono">¥{incomeTaxBonus.toLocaleString()}</span>
                                </div>
                              </div>
                              <div className="bg-slate-50 p-2.5 border-t border-slate-300 flex justify-between font-black">
                                <span>控除合計額</span>
                                <span className="font-mono text-sm text-rose-700">¥{deductionTotal.toLocaleString()}</span>
                              </div>
                            </div>
                          </div>

                          {/* 差引手取り支給額バナー */}
                          <div className="bg-slate-900 text-white p-4 rounded-xl flex items-center justify-between mb-4">
                            <div>
                              <div className="text-[10px] text-slate-400">差引支給額（指定口座振込手取り額）</div>
                              <div className="text-xs font-bold text-slate-300">
                                総支給 ¥{bonusAmount.toLocaleString()} − 総控除 ¥{deductionTotal.toLocaleString()}
                              </div>
                            </div>
                            <div className="text-2xl font-black text-amber-400 font-mono">
                              ¥{netBonus.toLocaleString()}
                            </div>
                          </div>

                          {/* 振込先情報 ＆ 会社印 */}
                          <div className="signature-box flex items-center justify-between border-t border-slate-200 pt-3 text-[10px] text-slate-500">
                            <div>
                              {emp.bank_name || emp.account_number ? (
                                <span>
                                  振込先: {emp.bank_name} {emp.branch_name}（{emp.account_type === 'ordinary' ? '普通' : (emp.account_type === 'current' || emp.account_type === 'checking') ? '当座' : (emp.account_type || '普通')} {emp.account_number}）
                                </span>
                              ) : (
                                <span className="text-slate-400 font-bold">振込先: 未登録</span>
                              )}
                            </div>
                            <div className="relative">
                              <div className="text-slate-800 font-bold">{companyInfo.name}</div>
                              {companyInfo.company_seal_url && (
                                <img
                                  src={companyInfo.company_seal_url}
                                  alt="社印"
                                  className="absolute right-[-10px] top-[-10px] w-12 h-12 object-contain mix-blend-multiply opacity-80 pointer-events-none"
                                />
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {/* ----------------------------------------------------------------- */}
              {/* ② 賞与振込一覧表（CSV連動・印刷対応）                             */}
              {/* ----------------------------------------------------------------- */}
              {selectedDocType === 'bonus_transfer_list' && (() => {
                const activeEmps = employees.filter(e => !e.is_retired);
                const targetMonthKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
                const rows = activeEmps.map(emp => {
                  const bonusData = resolveEmployeeBonusData(emp, targetMonthKey);
                  const bonusAmount = bonusData.bonusGross;
                  const netBonus = bonusData.deductions.netPay;
                  return { emp, bonusAmount, netBonus };
                });
                const totalTransfer = rows.reduce((sum, r) => sum + r.netBonus, 0);

                return (
                  <div className="bg-white p-8 rounded-2xl border border-slate-300 text-slate-900 font-sans text-xs max-w-5xl mx-auto shadow-sm print:p-0 print:border-none print:shadow-none">
                    <div className="flex items-center justify-between border-b-2 border-slate-900 pb-3 mb-4">
                      <div>
                        <h2 className="text-xl font-black text-slate-950">
                          {selectedYear}年 {selectedMonth}月度 賞与振込一覧表（銀行総合振込用）
                        </h2>
                        <div className="text-xs text-slate-500 mt-0.5">
                          会社名: {companyInfo.name} / 対象人数: {rows.length}名 / 振込予定日: {selectedYear}年{selectedMonth}月10日
                        </div>
                      </div>
                      <button
                        onClick={() => {
                          const csvRows = rows.map(r => {
                            const rawType = r.emp.account_type || '';
                            const accType = rawType === 'ordinary' ? '普通' : (rawType === 'current' || rawType === 'checking') ? '当座' : rawType;
                            return [
                              r.emp.id,
                              r.emp.name,
                              r.emp.bank_name || '未登録',
                              r.emp.branch_name || '',
                              accType || '',
                              r.emp.account_number || '',
                              r.emp.account_holder || r.emp.name_kana || r.emp.name || '',
                              r.netBonus
                            ];
                          });
                          downloadCsv(
                            `賞与振込一覧表_${selectedYear}_${selectedMonth}.csv`,
                            ['社員番号', '社員名', '銀行名', '支店名', '口座種別', '口座番号', '口座名義', '振込金額'],
                            csvRows
                          );
                        }}
                        className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 px-3 py-1.5 rounded-xl font-bold flex items-center gap-1 text-xs print:hidden cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        振込CSVエクスポート
                      </button>
                    </div>

                    <table className="w-full border-collapse border border-slate-300 mb-6 text-[11px]">
                      <thead>
                        <tr className="bg-slate-100 font-bold border-b border-slate-300 text-slate-700">
                          <th className="p-2 border-r border-slate-300 text-center w-12">No.</th>
                          <th className="p-2 border-r border-slate-300 text-left">氏名</th>
                          <th className="p-2 border-r border-slate-300 text-left">部署</th>
                          <th className="p-2 border-r border-slate-300 text-left">金融機関・支店</th>
                          <th className="p-2 border-r border-slate-300 text-center w-16">種別</th>
                          <th className="p-2 border-r border-slate-300 text-left w-24">口座番号</th>
                          <th className="p-2 border-r border-slate-300 text-left">名義人（カナ）</th>
                          <th className="p-2 text-right w-28">振込手取り額</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r, i) => {
                          const hasBank = !!(r.emp.bank_name || r.emp.branch_name);
                          const rawType = r.emp.account_type || '';
                          const accType = rawType === 'ordinary' ? '普通' : (rawType === 'current' || rawType === 'checking') ? '当座' : rawType;
                          const hasAccNum = !!r.emp.account_number;
                          const accHolder = r.emp.account_holder || r.emp.name_kana || r.emp.name;

                          return (
                            <tr key={r.emp.id} className="border-b border-slate-200 hover:bg-slate-50">
                              <td className="p-2 border-r border-slate-200 text-center font-mono">{i + 1}</td>
                              <td className="p-2 border-r border-slate-200 font-bold">{r.emp.name}</td>
                              <td className="p-2 border-r border-slate-200">{r.emp.department}</td>
                              <td className="p-2 border-r border-slate-200">
                                {hasBank ? (
                                  <span>{r.emp.bank_name} {r.emp.branch_name}</span>
                                ) : (
                                  <span className="inline-block text-slate-400 font-bold bg-slate-100 px-2 py-0.5 rounded text-[10px]">
                                    未登録
                                  </span>
                                )}
                              </td>
                              <td className="p-2 border-r border-slate-200 text-center">
                                {accType ? accType : <span className="text-slate-400">-</span>}
                              </td>
                              <td className="p-2 border-r border-slate-200 font-mono">
                                {hasAccNum ? r.emp.account_number : <span className="text-slate-400">-</span>}
                              </td>
                              <td className="p-2 border-r border-slate-200">
                                {hasBank || hasAccNum ? accHolder : <span className="text-slate-400">-</span>}
                              </td>
                              <td className="p-2 text-right font-mono font-bold text-emerald-700">
                                ¥{r.netBonus.toLocaleString()}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100 font-black border-t-2 border-slate-400">
                          <td colSpan={7} className="p-2.5 text-right">総合振込 合計金額:</td>
                          <td className="p-2.5 text-right font-mono text-sm text-emerald-900">
                            ¥{totalTransfer.toLocaleString()}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                );
              })()}

              {/* ----------------------------------------------------------------- */}
              {/* ③ 支給控除一覧表（賞与・全社集計）                                 */}
              {/* ----------------------------------------------------------------- */}
              {selectedDocType === 'bonus_summary_all' && (() => {
                const activeEmps = employees.filter(e => !e.is_retired);
                const targetMonthKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
                const list = activeEmps.map(emp => {
                  const bonusData = resolveEmployeeBonusData(emp, targetMonthKey);
                  const gross = bonusData.bonusGross;
                  const {
                    healthInsurance: h,
                    nursingInsurance: n,
                    welfarePension: p,
                    employmentInsurance: e,
                    incomeTax: t,
                    deductionTotal: ded,
                    netPay: net
                  } = bonusData.deductions;
                  return { emp, gross, h, n, p, e, t, net, ded };
                });

                const totalGross = list.reduce((s, r) => s + r.gross, 0);
                const totalH = list.reduce((s, r) => s + r.h, 0);
                const totalN = list.reduce((s, r) => s + r.n, 0);
                const totalP = list.reduce((s, r) => s + r.p, 0);
                const totalE = list.reduce((s, r) => s + r.e, 0);
                const totalT = list.reduce((s, r) => s + r.t, 0);
                const totalDed = list.reduce((s, r) => s + r.ded, 0);
                const totalNet = list.reduce((s, r) => s + r.net, 0);

                return (
                  <div className="bg-white p-8 rounded-2xl border border-slate-300 text-slate-900 font-sans text-xs max-w-5xl mx-auto shadow-sm print:p-0 print:border-none print:shadow-none">
                    <div className="border-b-2 border-slate-900 pb-3 mb-4 flex items-center justify-between">
                      <div>
                        <h2 className="text-xl font-black text-slate-950">
                          {selectedYear}年 {selectedMonth}月度 支給控除一覧表（賞与）
                        </h2>
                        <div className="text-xs text-slate-500 mt-0.5">全社集計台帳 / {companyInfo.name}</div>
                      </div>
                      <button
                        onClick={() => {
                          const csvRows = list.map(r => [
                            r.emp.name, r.emp.department || '', r.gross, r.h, r.n, r.p, r.e, r.t, r.ded, r.net
                          ]);
                          downloadCsv(
                            `支給控除一覧表_賞与_${selectedYear}_${selectedMonth}.csv`,
                            ['氏名', '部署', '賞与総支給額', '健康保険', '介護保険', '厚生年金', '雇用保険', '所得税', '控除合計', '差引支給額'],
                            csvRows
                          );
                        }}
                        className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 px-3 py-1.5 rounded-xl font-bold flex items-center gap-1 text-xs print:hidden cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" /> CSV出力
                      </button>
                    </div>

                    <table className="w-full border-collapse border border-slate-300 text-[10.5px]">
                      <thead>
                        <tr className="bg-slate-100 font-bold border-b border-slate-300 text-slate-700">
                          <th className="p-2 border-r border-slate-300 text-left">氏名</th>
                          <th className="p-2 border-r border-slate-300 text-left">部署</th>
                          <th className="p-2 border-r border-slate-300 text-right bg-emerald-50/50">総支給額</th>
                          <th className="p-2 border-r border-slate-300 text-right">健康保険</th>
                          <th className="p-2 border-r border-slate-300 text-right">介護保険</th>
                          <th className="p-2 border-r border-slate-300 text-right">厚生年金</th>
                          <th className="p-2 border-r border-slate-300 text-right">雇用保険</th>
                          <th className="p-2 border-r border-slate-300 text-right">所得税</th>
                          <th className="p-2 border-r border-slate-300 text-right bg-rose-50/50">控除計</th>
                          <th className="p-2 text-right bg-slate-100 font-black">手取り額</th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.map(r => (
                          <tr key={r.emp.id} className="border-b border-slate-200 hover:bg-slate-50">
                            <td className="p-2 border-r border-slate-200 font-bold">{r.emp.name}</td>
                            <td className="p-2 border-r border-slate-200">{r.emp.department}</td>
                            <td className="p-2 border-r border-slate-200 text-right font-mono font-bold bg-emerald-50/30">¥{r.gross.toLocaleString()}</td>
                            <td className="p-2 border-r border-slate-200 text-right font-mono">¥{r.h.toLocaleString()}</td>
                            <td className="p-2 border-r border-slate-200 text-right font-mono">¥{r.n.toLocaleString()}</td>
                            <td className="p-2 border-r border-slate-200 text-right font-mono">¥{r.p.toLocaleString()}</td>
                            <td className="p-2 border-r border-slate-200 text-right font-mono">¥{r.e.toLocaleString()}</td>
                            <td className="p-2 border-r border-slate-200 text-right font-mono">¥{r.t.toLocaleString()}</td>
                            <td className="p-2 border-r border-slate-200 text-right font-mono text-rose-700 bg-rose-50/30">¥{r.ded.toLocaleString()}</td>
                            <td className="p-2 text-right font-mono font-black text-slate-900">¥{r.net.toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100 font-black border-t-2 border-slate-400">
                          <td colSpan={2} className="p-2.5 text-center">全社合計</td>
                          <td className="p-2.5 text-right font-mono text-emerald-900">¥{totalGross.toLocaleString()}</td>
                          <td className="p-2.5 text-right font-mono">¥{totalH.toLocaleString()}</td>
                          <td className="p-2.5 text-right font-mono">¥{totalN.toLocaleString()}</td>
                          <td className="p-2.5 text-right font-mono">¥{totalP.toLocaleString()}</td>
                          <td className="p-2.5 text-right font-mono">¥{totalE.toLocaleString()}</td>
                          <td className="p-2.5 text-right font-mono">¥{totalT.toLocaleString()}</td>
                          <td className="p-2.5 text-right font-mono text-rose-800">¥{totalDed.toLocaleString()}</td>
                          <td className="p-2.5 text-right font-mono text-sm text-slate-950">¥{totalNet.toLocaleString()}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                );
              })()}

              {/* ----------------------------------------------------------------- */}
              {/* ④ 支給控除一覧表（賞与部門別）                                   */}
              {/* ----------------------------------------------------------------- */}
              {selectedDocType === 'bonus_summary_dept' && (() => {
                const activeEmps = employees.filter(e => !e.is_retired);
                const targetMonthKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
                const deptMap = new Map<string, EmployeeItem[]>();
                activeEmps.forEach(e => {
                  const d = e.department || '（未配属・共通）';
                  if (!deptMap.has(d)) deptMap.set(d, []);
                  deptMap.get(d)!.push(e);
                });

                const deptSummaries = Array.from(deptMap.entries()).map(([deptName, deptEmps]) => {
                  const empCalcs = deptEmps.map(e => resolveEmployeeBonusData(e, targetMonthKey));
                  const deptGross = empCalcs.reduce((s, c) => s + c.bonusGross, 0);
                  const deptHealth = empCalcs.reduce((s, c) => s + c.deductions.healthInsurance, 0);
                  const deptNursing = empCalcs.reduce((s, c) => s + c.deductions.nursingInsurance, 0);
                  const deptPension = empCalcs.reduce((s, c) => s + c.deductions.welfarePension, 0);
                  const deptEmpIns = empCalcs.reduce((s, c) => s + c.deductions.employmentInsurance, 0);
                  const deptSocial = empCalcs.reduce((s, c) => s + c.deductions.socialInsuranceTotal, 0);
                  const deptTax = empCalcs.reduce((s, c) => s + c.deductions.incomeTax, 0);
                  const deptDed = empCalcs.reduce((s, c) => s + c.deductions.deductionTotal, 0);
                  const deptNet = empCalcs.reduce((s, c) => s + c.deductions.netPay, 0);
                  return {
                    deptName,
                    count: deptEmps.length,
                    deptGross,
                    deptHealth,
                    deptNursing,
                    deptPension,
                    deptEmpIns,
                    deptSocial,
                    deptTax,
                    deptDed,
                    deptNet
                  };
                });

                return (
                  <div className="bg-white p-8 rounded-2xl border border-slate-300 text-slate-900 font-sans text-xs max-w-5xl mx-auto shadow-sm print:p-0 print:border-none print:shadow-none">
                    <div className="border-b-2 border-slate-900 pb-3 mb-5 flex items-center justify-between">
                      <div>
                        <h2 className="text-xl font-black text-slate-950">
                          {selectedYear}年 {selectedMonth}月度 支給控除一覧表（賞与部門別）
                        </h2>
                        <div className="text-xs text-slate-500 mt-0.5">部署別 人件費・社会保険負担 集計台帳 / {companyInfo.name}</div>
                      </div>
                      <button
                        onClick={() => {
                          const csvRows = deptSummaries.map(d => [
                            d.deptName,
                            d.count,
                            d.deptGross,
                            d.deptHealth,
                            d.deptNursing,
                            d.deptPension,
                            d.deptEmpIns,
                            d.deptSocial,
                            d.deptTax,
                            d.deptDed,
                            d.deptNet
                          ]);
                          downloadCsv(
                            `支給控除一覧表_賞与部門別_${selectedYear}_${selectedMonth}.csv`,
                            ['部署・部門名', '対象人数', '賞与総支給額', '健康保険（折半後）', '介護保険（折半後）', '厚生年金（折半後）', '雇用保険', '社会保険計', '源泉所得税', '控除合計', '差引支給総額'],
                            csvRows
                          );
                        }}
                        className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 px-3 py-1.5 rounded-xl font-bold flex items-center gap-1 text-xs print:hidden cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" /> 部門別CSV出力
                      </button>
                    </div>

                    <div className="space-y-6">
                      {deptSummaries.map(d => (
                        <div key={d.deptName} className="border border-slate-200 rounded-xl p-4 bg-slate-50/50">
                          <div className="flex items-center justify-between font-black text-sm mb-3 text-slate-900 border-b border-slate-200 pb-2">
                            <span className="flex items-center gap-1.5">
                              <Building2 className="w-4 h-4 text-indigo-600" />
                              {d.deptName}（対象: {d.count}名）
                            </span>
                            <span className="text-emerald-700 font-mono">
                              部門賞与総額: ¥{d.deptGross.toLocaleString()}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs mb-2">
                            <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                              <div className="text-[10px] text-slate-400">賞与総支給額</div>
                              <div className="font-mono font-bold text-slate-900">¥{d.deptGross.toLocaleString()}</div>
                            </div>
                            <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                              <div className="text-[10px] text-slate-400">法定福利社保控除（健保・介護・厚年・雇保）</div>
                              <div className="font-mono font-bold text-rose-700">¥{d.deptSocial.toLocaleString()}</div>
                              <div className="text-[9px] text-slate-400 font-mono mt-0.5">
                                健¥{d.deptHealth.toLocaleString()} / 介¥{d.deptNursing.toLocaleString()} / 厚¥{d.deptPension.toLocaleString()} / 雇¥{d.deptEmpIns.toLocaleString()}
                              </div>
                            </div>
                            <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                              <div className="text-[10px] text-slate-400">源泉所得税</div>
                              <div className="font-mono font-bold text-slate-700">¥{d.deptTax.toLocaleString()}</div>
                            </div>
                            <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                              <div className="text-[10px] text-slate-400">差引振込手取り額</div>
                              <div className="font-mono font-black text-emerald-700">¥{d.deptNet.toLocaleString()}</div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* ----------------------------------------------------------------- */}
              {/* ⑤ 日本年金機構公式様式: 被保険者賞与支払届                        */}
              {/* ----------------------------------------------------------------- */}
              {selectedDocType === 'nenkin_bonus_report' && (() => {
                const targetEmps = selectedEmployeeId === 'all'
                  ? employees.filter(e => !e.is_retired && (e.health_insurance_joined || e.pension_insurance_joined))
                  : employees.filter(e => e.id === selectedEmployeeId);

                const targetMonthKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
                const commonPayDate = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}-10`;

                // 過去の保存された賞与メタデータがあれば取得
                let savedMeta: any = null;
                try {
                  const raw = localStorage.getItem(`bonus_report_${tenantId}_${targetMonthKey}`);
                  if (raw) savedMeta = JSON.parse(raw);
                } catch {}

                const bonusEmployees: BonusReportEmployee[] = targetEmps
                  .map((emp, index) => {
                    const res = resolveEmployeeBonusData(emp, targetMonthKey);
                    const bDate = res.birthDate || emp.birth_date || '';
                    const payDate = res.individualPaymentDate || commonPayDate;
                    const is70 = res.isOver70 ?? checkIfOver70(bDate, payDate);

                    return {
                      id: emp.id,
                      insuranceNumber: res.insuranceNumber ? String(res.insuranceNumber).replace(/^0+/, '') : String(index + 1),
                      name: emp.name,
                      nameKana: res.nameKana || emp.name_kana || '',
                      birthDate: bDate,
                      individualPaymentDate: res.individualPaymentDate || '',
                      currencyAmount: res.currencyAmount,
                      goodsAmount: res.goodsAmount,
                      myNumber: emp.my_number || '',
                      isOver70: is70,
                      isDualWork: res.isDualWork || false,
                      isMonthlyMerged: res.isMonthlyMerged || false,
                      firstPaymentDay: res.firstPaymentDay || '',
                      include: res.include
                    };
                  })
                  .filter(e => e.include);

                return (
                  <div className="space-y-6">
                    {/* 操作・連携補助バー（画面表示時のみ） */}
                    <div className="print:hidden bg-gradient-to-r from-indigo-50 to-blue-50 border border-indigo-200 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-2xs">
                      <div className="flex items-center gap-3 text-xs text-indigo-950">
                        <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-black shrink-0 shadow-xs">
                          <Sparkles className="w-5 h-5" />
                        </div>
                        <div>
                          <div className="font-black text-sm text-indigo-900 flex items-center gap-2">
                            日本年金機構 公式届出様式（コード2265）
                            <span className="text-[10px] bg-indigo-200 text-indigo-800 px-2 py-0.5 rounded-full font-bold">
                              全国標準・提出原本準拠
                            </span>
                          </div>
                          <p className="text-[11px] text-indigo-700 mt-0.5">
                            各従業員の賞与額・支給日の個別編集や、備考（二以上勤務・月内合算等）の詳細は専用エディタで調整可能です。
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => {
                            const csvRows = bonusEmployees.map(e => [
                              e.insuranceNumber || '',
                              e.nameKana || '',
                              e.name,
                              e.birthDate || '',
                              e.individualPaymentDate || commonPayDate,
                              Math.floor(e.currencyAmount / 1000) * 1000,
                              e.currencyAmount,
                              e.goodsAmount || 0,
                              e.isOver70 ? '1' : '0',
                              e.isDualWork ? '1' : '0'
                            ]);
                            downloadCsv(
                              `被保険者賞与支払届_${selectedYear}_${selectedMonth}.csv`,
                              ['被保険者整理番号', '氏名（カナ）', '氏名（漢字）', '生年月日', '賞与支給日', '算定賞与額（千円未満切捨）', '通貨賞与額', '現物賞与額', '70歳以上該当', '二以上勤務該当'],
                              csvRows
                            );
                          }}
                          className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl shadow-xs hover:shadow-md transition flex items-center gap-1.5 cursor-pointer"
                          title="日本年金機構の電子申請・届出作成プログラム向けCSVをエクスポートします"
                        >
                          <Download className="w-4 h-4" />
                          届出用CSVエクスポート
                        </button>
                        <button
                          onClick={() => setBonusReportModalOpen(true)}
                          className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs rounded-xl shadow-xs hover:shadow-md transition flex items-center gap-1.5 cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                          賞与算定・一括入力エディタを開く
                        </button>
                      </div>
                    </div>

                    {/* 公式様式ドキュメントプレビュー本体 */}
                    <OfficialBonusPaymentReportDoc
                      data={{
                        submissionDate: savedMeta?.submissionDate || new Date().toISOString().split('T')[0],
                        officeSymbol: savedMeta?.officeSymbol || officeSymbol,
                        companyAddress: companyInfo.address,
                        companyName: companyInfo.name,
                        companyOwnerName: companyInfo.representative_name,
                        companyPhone: companyInfo.phone_number,
                        sharoushiName: savedMeta?.sharoushiName || '',
                        commonPaymentDate: savedMeta?.commonPaymentDate || commonPayDate,
                        employees: bonusEmployees
                      }}
                    />
                  </div>
                );
              })()}

              {/* ----------------------------------------------------------------- */}
              {/* ⑥ 賞与支払届総括表（廃止解説・実務ガイド）                         */}
              {/* ----------------------------------------------------------------- */}
              {selectedDocType === 'nenkin_bonus_summary_abolished' && (
                <div className="bg-white p-8 rounded-2xl border border-slate-300 text-slate-800 font-sans text-xs max-w-3xl mx-auto shadow-sm">
                  <div className="flex items-center gap-3 border-b-2 border-slate-900 pb-3 mb-4">
                    <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center font-black text-lg">
                      ⚠️
                    </div>
                    <div>
                      <h2 className="text-base font-black text-slate-900">
                        賞与支払届総括表の廃止について（労務実務解説）
                      </h2>
                      <div className="text-xs text-slate-500 mt-0.5">日本年金機構 法令改正実務案内</div>
                    </div>
                  </div>

                  <div className="space-y-4 leading-relaxed">
                    <div className="p-4 bg-amber-50 rounded-xl border border-amber-200 text-amber-900 text-xs">
                      <p className="font-bold mb-1">【重要なお知らせ：令和3年（2021年）4月1日より添付提出廃止】</p>
                      <p>
                        行政手続の簡素化（ペーパーレス化）の一環として、<strong>「被保険者賞与支払届総括表」は2021年4月1日をもって提出が廃止</strong>されました。
                      </p>
                    </div>

                    <div className="space-y-2">
                      <h4 className="font-bold text-slate-900 text-sm">🏛️ 今後の年金事務所への提出実務ルール</h4>
                      <ul className="list-disc pl-5 space-y-1 text-slate-600">
                        <li>
                          <strong>賞与を支給した場合:</strong>
                          「被保険者賞与支払届（本表）」のみを作成・提出すれば手続完了となります（総括表の添付は不要です）。
                        </li>
                        <li>
                          <strong>賞与を支給しなかった場合（賞与不支給）:</strong>
                          従来は総括表に「不支給」と書いて提出していましたが、現在は「賞与不支給報告書」を提出します。
                        </li>
                        <li>
                          <strong>電子申請（e-Gov / マイナポータル）:</strong>
                          API連動による電子申請においても総括表の添付は完全に不要となっております。
                        </li>
                      </ul>
                    </div>

                    <div className="pt-4 border-t border-slate-200 flex justify-end">
                      <button
                        onClick={() => setSelectedDocType('nenkin_bonus_report')}
                        className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl font-bold text-xs transition flex items-center gap-1.5 cursor-pointer shadow-sm"
                      >
                        <FileText className="w-4 h-4" />
                        「被保険者賞与支払届（本表）」を開く
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* ----------------------------------------------------------------- */}
              {/* ⑦ 給与所得の源泉徴収票（国税庁公式NTAOHSZ062010060様式準拠）     */}
              {/* ----------------------------------------------------------------- */}
              {selectedDocType === 'retirement_withholding_tax' && (() => {
                const retiredEmps = employees.filter(e => e.is_retired);
                const targetEmp = selectedEmployeeId !== 'all' 
                  ? employees.find(e => e.id === selectedEmployeeId) || employees[0]
                  : retiredEmps.length > 0 ? retiredEmps[0] : employees[0];

                // 🛡️ 実DB（payslips）からの対象従業員・対象年度確定給与レコード抽出（SSOT原則・憲法14条）
                const empPayslips = dbPayslips.filter((p: any) => p.user_id === targetEmp?.id);
                const mergedPayslipsMap = new Map<string, any>();
                empPayslips.forEach(p => mergedPayslipsMap.set(p.year_month, p));

                if (tenantId) {
                  try {
                    const rawMf = localStorage.getItem(`mf_payslips_${tenantId}`);
                    if (rawMf) {
                      const mfList = JSON.parse(rawMf);
                      if (Array.isArray(mfList)) {
                        mfList.forEach((p: any) => {
                          if (p.user_id === targetEmp?.id && String(p.year_month || '').startsWith(`${selectedYear}-`) && !mergedPayslipsMap.has(p.year_month)) {
                            mergedPayslipsMap.set(p.year_month, p);
                          }
                        });
                      }
                    }
                  } catch {}
                  for (let m = 1; m <= 12; m++) {
                    const ym = `${selectedYear}-${String(m).padStart(2, '0')}`;
                    if (!mergedPayslipsMap.has(ym)) {
                      try {
                        const raw = localStorage.getItem(`saved_payslips_${tenantId}_${ym}`);
                        if (raw) {
                          const list = JSON.parse(raw);
                          if (Array.isArray(list)) {
                            const found = list.find((p: any) => p.user_id === targetEmp?.id);
                            if (found) mergedPayslipsMap.set(ym, found);
                          }
                        }
                      } catch {}
                    }
                  }
                }

                const targetPayslipList = Array.from(mergedPayslipsMap.values());

                // 🛡️ 実DB（tenants.work_calendar_settings.bonus_campaigns）＋LocalStorageマージからの対象年度確定賞与抽出
                let targetYearBonuses: any[] = [];
                try {
                  const campMap = new Map<string, any>();
                  const dbCamps = tenantInfo?.work_calendar_settings?.bonus_campaigns;
                  if (Array.isArray(dbCamps)) {
                    dbCamps.forEach((c: any) => { if (c?.id) campMap.set(c.id, c); });
                  }
                  const mfRaw = localStorage.getItem(`mf_bonus_campaigns_${tenantId}`);
                  if (mfRaw) {
                    const localCamps = JSON.parse(mfRaw);
                    if (Array.isArray(localCamps)) {
                      localCamps.forEach((c: any) => {
                        if (!c?.id) return;
                        const ex = campMap.get(c.id);
                        if (!ex || (c.updated_at && (!ex.updated_at || c.updated_at >= ex.updated_at))) {
                          campMap.set(c.id, c);
                        }
                      });
                    }
                  }
                  Array.from(campMap.values()).forEach((camp: any) => {
                    const payDate = camp.payment_date || camp.created_at || '';
                    if (payDate.startsWith(`${selectedYear}-`)) {
                      const items = Array.isArray(camp.items) ? camp.items : Array.isArray(camp.records) ? camp.records : [];
                      const r = items.find((rec: any) => 
                        (rec.user_id && rec.user_id === targetEmp?.id) ||
                        (rec.employee_id && rec.employee_id === targetEmp?.id)
                      );
                      if (r) {
                        const gross = Number(r.bonus_gross || r.gross_bonus || r.bonus_amount || r.currency_amount || 0);
                        if (gross > 0) {
                          targetYearBonuses.push({
                            ...r,
                            bonus_gross: gross,
                            social_insurance_total: Number(r.social_insurance_total || r.total_social_insurance || (
                              (r.health_insurance || 0) + (r.nursing_insurance || 0) +
                              (r.welfare_pension || r.pension_insurance || 0) + (r.employment_insurance || 0)
                            )),
                            income_tax: Number(r.income_tax || r.withholding_tax || 0)
                          });
                        }
                      }
                    }
                  });
                } catch {}

                const hasConfirmedData = targetPayslipList.length > 0 || targetYearBonuses.length > 0;

                let totalPaid = 0;
                let socialDeducted = 0;
                let taxDeducted = 0;

                if (hasConfirmedData) {
                  // 1. 給与確定データからの集計
                  targetPayslipList.forEach(p => {
                    const gross = Number(p.total_earnings || (
                      (p.base_salary || 0) + (p.overtime_allowance || 0) + 
                      (p.position_allowance || 0) + (p.housing_allowance || 0) +
                      (p.qualification_allowance || 0) + (p.family_allowance || 0) +
                      (p.commuting_allowance || 0) + (p.special_allowance || 0)
                    ));
                    // 🎌 所得税法第9条・所得税法施行令第20条の2準拠：非課税通勤手当（月15万円上限）を支払金額から控除
                    const nonTaxCommuting = p.commuting_taxable ? 0 : Math.min(Number(p.commuting_allowance || 0), 150000);
                    const taxableGross = Math.max(0, gross - nonTaxCommuting);
                    totalPaid += taxableGross;

                    const soc = Number(
                      (p.health_insurance || 0) + (p.nursing_insurance || 0) +
                      (p.pension_insurance || 0) + (p.employment_insurance || 0)
                    );
                    socialDeducted += soc;

                    taxDeducted += Number(p.income_tax || 0);
                  });

                  // 2. 賞与確定データからの集計（所得税法第226条完全準拠）
                  targetYearBonuses.forEach(b => {
                    const bGross = Number(b.bonus_gross || (b.currency_amount || 0));
                    totalPaid += bGross;

                    const bSoc = Number(b.social_insurance_total || (
                      (b.health_insurance || 0) + (b.nursing_insurance || 0) +
                      (b.welfare_pension || 0) + (b.employment_insurance || 0)
                    ));
                    socialDeducted += bSoc;

                    taxDeducted += Number(b.income_tax || 0);
                  });
                }

                // 🎌 国税庁告示公式「給与所得控除後の給与等の金額」準拠（推計0.7掛けの完全根絶）
                const deductionAfterPayment = totalPaid > 0 ? calculateNetEmploymentIncome(totalPaid) : 0;
                
                // 基礎控除（所得税法第86条: 合計所得2,400万円超の逓減・2,500万円超0円）
                let basicDeduction = 0;
                if (totalPaid > 0) {
                  if (deductionAfterPayment > 25000000) {
                    basicDeduction = 0;
                  } else if (deductionAfterPayment > 24500000) {
                    basicDeduction = 160000;
                  } else if (deductionAfterPayment > 24000000) {
                    basicDeduction = 320000;
                  } else {
                    basicDeduction = 480000;
                  }
                }

                // 配偶者控除・扶養控除（所得税法第83条・第84条: 1人あたり380,000円）
                const hasSpouse = !!targetEmp.has_spouse;
                const spouseDeduction = (totalPaid > 0 && hasSpouse && deductionAfterPayment <= 9000000) ? 380000 : 0;
                const depCount = Number(targetEmp.dependents_count) || 0;
                const depDeduction = depCount * 380000;

                // 所得控除の額の合計額（G06: 社会保険料等の金額 + 配偶者控除額 + 扶養控除額 + 基礎控除額）
                const totalIncomeDeduction = totalPaid > 0 ? (socialDeducted + spouseDeduction + depDeduction + basicDeduction) : 0;

                return (
                  <div className="max-w-4xl mx-auto space-y-4">
                    {!hasConfirmedData && (
                      <div className="bg-amber-50 border border-amber-300 text-amber-900 p-4 rounded-2xl text-xs flex items-start gap-3 print:hidden shadow-xs">
                        <span className="font-black text-amber-700 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded text-[10px] shrink-0 mt-0.5">
                          確定データ待機中
                        </span>
                        <div className="leading-relaxed">
                          <span className="font-bold">令和{selectedYear - 2018}年分の確定済み給与・賞与明細が未登録です。</span>
                          <span className="text-amber-800 text-[11px] block mt-0.5">
                            公的帳票の虚偽記載を防止するため、推測・架空の概算は表示せず0円となっております。給与計算確定（または過去分登録）を行うと自動的に確定実績が反映されます。
                          </span>
                        </div>
                      </div>
                    )}
                    {selectedYear >= new Date().getFullYear() && !targetEmp.is_retired && (
                      <div className="bg-amber-50 border border-amber-200 text-amber-900 p-3.5 rounded-2xl text-xs flex items-start gap-2.5 print:hidden">
                        <span className="font-bold text-amber-700 bg-amber-100 px-2 py-0.5 rounded text-[10px] shrink-0">
                          所得税法第226条
                        </span>
                        <div className="leading-relaxed">
                          <span>令和{selectedYear - 2018}年分は現在進行中のため、年末調整未確定（試算）となります。在職中の従業員への正式交付は12月の年末調整完了後に行ってください（中途退職者の場合は退職後1ヶ月以内に交付）。</span>
                        </div>
                      </div>
                    )}
                    <OfficialTaxWithholdingSlipDoc
                      data={{
                        year: selectedYear,
                        recipientAddress: targetEmp.address,
                        recipientKana: targetEmp.name_kana,
                        recipientName: targetEmp.name,
                        recipientNumber: `EMP-${targetEmp.id.slice(0, 4)}`,
                        recipientPosition: targetEmp.position_name,
                        myNumber: targetEmp.my_number,
                        birthDate: targetEmp.birth_date,
                        joinDate: targetEmp.join_date,
                        retirementDate: targetEmp.retirement_date,
                        isRetired: targetEmp.is_retired,
                        totalPayment: totalPaid,
                        deductionAfterPayment: deductionAfterPayment,
                        totalIncomeDeduction: totalIncomeDeduction,
                        withholdingTaxAmount: taxDeducted,
                        socialInsuranceAmount: socialDeducted,
                        hasSpouse: hasSpouse,
                        spouseName: targetEmp.spouse_name,
                        spouseDeduction: spouseDeduction,
                        dependentsCount: targetEmp.dependents_count,
                        basicDeduction: basicDeduction,
                        companyAddress: companyInfo.address,
                        companyName: companyInfo.name,
                        companyPhone: companyInfo.phone_number,
                        corporateNumber: companyInfo.corporate_number || '',
                        companySealUrl: companyInfo.company_seal_url
                      }}
                    />
                  </div>
                );
              })()}


              {/* ----------------------------------------------------------------- */}
              {/* ⑧ 賃金台帳（労働基準法第108条 法定帳簿・MFクラウド給与準拠）      */}




            </div>
          </div>
        </div>
      )}

      {/* 🎁 賞与算定・一括入力詳細エディタモーダル */}
      {bonusReportModalOpen && (
        <BonusPaymentReportModal
          isOpen={bonusReportModalOpen}
          onClose={() => {
            setBonusReportModalOpen(false);
            setBonusUpdateTick(t => t + 1);
            fetchMasterData(); // 入力・保存したデータを再反映
          }}
          onSaveSuccess={() => {
            setBonusUpdateTick(t => t + 1);
            fetchMasterData();
          }}
          tenantId={tenantId}
          tenantInfo={tenantInfo}
          employees={employees}
          payrollProfiles={payrollProfiles}
          initialYearMonth={`${selectedYear}-${String(selectedMonth).padStart(2, '0')}`}
        />
      )}

      {/* 🔔 公的届出・社保改定通知マスタ設定モーダル */}
      {reminderModalOpen && (
        <OfficialReminderSettingsModal
          tenantId={tenantId}
          tenantName={companyInfo.name}
          isOpen={reminderModalOpen}
          onClose={() => setReminderModalOpen(false)}
        />
      )}

      {/* 📋 被保険者報酬月額変更届（月変・随時改定）モーダル */}
      {monthlyRevisionModalOpen && (
        <MonthlyRevisionReportModal
          isOpen={monthlyRevisionModalOpen}
          onClose={() => setMonthlyRevisionModalOpen(false)}
          tenantId={tenantId}
          tenantInfo={tenantInfo}
          employees={employees}
          payrollProfiles={payrollProfiles}
          payslips={dbPayslips}
          initialYearMonth={`${selectedYear}-${String(selectedMonth).padStart(2, '0')}`}
        />
      )}

      {/* 📊 月次支給控除一覧表・源泉納付書集計・算定基礎届モーダル（確定賞与データも完全合算） */}
      {extraStatutoryDoc && (() => {
        const flatBonuses: any[] = [];
        try {
          const campMap = new Map<string, any>();
          const dbCamps = tenantInfo?.work_calendar_settings?.bonus_campaigns;
          if (Array.isArray(dbCamps)) {
            dbCamps.forEach((c: any) => { if (c?.id) campMap.set(c.id, c); });
          }
          const mfRaw = localStorage.getItem(`mf_bonus_campaigns_${tenantId}`);
          if (mfRaw) {
            const localCamps = JSON.parse(mfRaw);
            if (Array.isArray(localCamps)) {
              localCamps.forEach((c: any) => {
                if (!c?.id) return;
                const ex = campMap.get(c.id);
                if (!ex || (c.updated_at && (!ex.updated_at || c.updated_at >= ex.updated_at))) {
                  campMap.set(c.id, c);
                }
              });
            }
          }
          Array.from(campMap.values()).forEach((camp: any) => {
            const payDate = camp.payment_date || '';
            if (payDate.startsWith(`${selectedYear}-`)) {
              const recs = Array.isArray(camp.records) ? camp.records : Array.isArray(camp.items) ? camp.items : [];
              recs.forEach((r: any) => {
                const gross = Number(r.bonus_gross || r.bonus_amount || r.gross_amount || 0);
                if (gross > 0) {
                  flatBonuses.push({
                    ...r,
                    payment_date: payDate,
                    bonus_gross: gross,
                    income_tax: Number(r.income_tax || 0)
                  });
                }
              });
            }
          });
        } catch {}

        return (
          <PayrollStatutoryExtraModal
            docType={extraStatutoryDoc}
            year={selectedYear}
            month={selectedMonth}
            companyName={companyInfo.name || '自社'}
            users={employees}
            allPayslips={dbPayslips}
            allBonuses={flatBonuses}
            profilesMap={payrollProfiles}
            onClose={() => setExtraStatutoryDoc(null)}
          />
        );
      })()}

    </div>
  );
};
