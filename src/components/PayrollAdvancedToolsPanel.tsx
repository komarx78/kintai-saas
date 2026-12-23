import React, { useState, useEffect, useMemo, useRef } from 'react';
import { supabase } from '../lib/supabase';
import {
  AlertTriangle, CheckCircle2, Download, Edit3, Loader2,
  Building2, FileSpreadsheet, TrendingUp, TrendingDown, X, ChevronDown, ChevronUp, Clock, Copy, Upload
} from 'lucide-react';
import {
  calculatePayroll,
  type CustomPayrollItem,
  type EmployeePayrollProfile,
  type PayrollSettings,
  type ZenginCompanySettings
} from '../lib/payrollEngine';
import {
  generateZenginFixedLength,
  generateZenginCsv,
  generateAccountingJournalCsv,
  analyzePayrollAnomalies,
  generateFullPayrollLedgerCsv,
  generateBulkPayrollImportTemplateCsv,
  parseBulkPayrollImportCsv,
  parseFlexibleHoursInput,
  type AccountingSoftwareFormat,
  type ZenginTransferRow
} from '../lib/payrollExports';

interface PayrollAdvancedToolsPanelProps {
  tenantId: string | null;
  currentYearMonth: string; // YYYY-MM
  payslips: any[];
  profilesMap: Record<string, any>;
  customItems: CustomPayrollItem[];
  zenginSettings?: Partial<ZenginCompanySettings>;
  payrollSettings?: Partial<PayrollSettings>;
  onSavedRefresh: () => Promise<void>;
}

interface BulkDraftRow {
  work_days: number;
  actual_hours: number;
  actual_hours_str?: string;
  overtime_hours: number;
  overtime_hours_str?: string;
  paid_leave_days: number;
  absence_days: number;
  special_allowance: number;
  other_deductions: number;
  resident_tax: number;
  resident_tax_manual: boolean;
  custom_earnings: Record<string, number>;
  custom_deductions: Record<string, number>;
  dirty: boolean;
  attendanceDirty: boolean;
}

function getPrevYearMonth(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  if (!y || !m) return ym;
  const prevM = m === 1 ? 12 : m - 1;
  const prevY = m === 1 ? y - 1 : y;
  return `${prevY}-${String(prevM).padStart(2, '0')}`;
}

function downloadBlob(filename: string, content: string, mime = 'text/csv;charset=utf-8;') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function resolveDisplayName(slip: any): string {
  return slip?.user_name || slip?.user?.name || '従業員';
}

export const PayrollAdvancedToolsPanel: React.FC<PayrollAdvancedToolsPanelProps> = ({
  tenantId,
  currentYearMonth,
  payslips,
  profilesMap,
  customItems,
  zenginSettings,
  payrollSettings,
  onSavedRefresh
}) => {
  const [prevPayslips, setPrevPayslips] = useState<any[]>([]);
  const [showAnomaliesDetail, setShowAnomaliesDetail] = useState(false);
  const [journalFormat, setJournalFormat] = useState<AccountingSoftwareFormat>('mf');

  // ✏️ 給与・勤怠（日数/時間）一括入力＆微調整モーダル
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [bulkRows, setBulkRows] = useState<Record<string, BulkDraftRow>>({});
  const [isSavingBulk, setIsSavingBulk] = useState(false);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  // 前月給与明細を取得して前月比較・異常値検知・前月コピー用に保持
  useEffect(() => {
    if (!tenantId || !currentYearMonth) return;
    const prevYm = getPrevYearMonth(currentYearMonth);
    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase
          .from('payslips')
          .select('*')
          .eq('tenant_id', tenantId)
          .eq('year_month', prevYm);
        if (!cancelled) setPrevPayslips(data || []);
      } catch (e) {
        console.warn('prev payslips fetch warning:', e);
      }
    })();
    return () => { cancelled = true; };
  }, [tenantId, currentYearMonth, payslips.length]);

  const { anomalies } = useMemo(
    () => analyzePayrollAnomalies(payslips, prevPayslips, profilesMap),
    [payslips, prevPayslips, profilesMap]
  );

  const errorCount = anomalies.filter(a => a.severity === 'error').length;
  const warningCount = anomalies.filter(a => a.severity === 'warning').length;

  const curTotalNet = useMemo(() => payslips.reduce((s, p) => s + Number(p.net_salary || 0), 0), [payslips]);
  const prevTotalNet = useMemo(() => prevPayslips.reduce((s, p) => s + Number(p.net_salary || 0), 0), [prevPayslips]);
  const netDiff = curTotalNet - prevTotalNet;

  // 🏢 会社負担社会保険料（法定福利費）を含めた実質総人件費のリアルタイム試算
  const totalCompanyLaborCost = useMemo(() => {
    const empRate = payrollSettings?.employment_insurance_employer_rate ?? 0.0085;
    return payslips.reduce((sum, p) => {
      const prof = profilesMap[p.user_id] || {};
      const gross = Number(p.total_earnings || 0);
      const health = Number(p.health_insurance || 0);
      const nursing = Number(p.nursing_insurance || 0);
      const pension = Number(p.pension_insurance || 0);
      const empIns = Number(p.employment_insurance || 0);
      const employerEmp = (empIns > 0 || prof.employment_insurance_enabled) ? Math.round(gross * empRate) : 0;
      const childCare = pension > 0 ? Math.round((prof.pension_standard_monthly_remuneration || gross) * 0.0036) : 0;
      return sum + gross + health + nursing + pension + employerEmp + childCare;
    }, 0);
  }, [payslips, profilesMap, payrollSettings?.employment_insurance_employer_rate]);

  // 🏦 全銀（FB）出力用行データ構築
  const buildZenginRows = (): ZenginTransferRow[] => {
    return payslips.map(p => {
      const prof = profilesMap[p.user_id] || {};
      const dispName = resolveDisplayName(p);
      return {
        employeeCode: prof.employee_code || p.user?.employee_code || String(p.user_id || '').slice(0, 8),
        employeeName: dispName,
        bankCode: prof.bank_code || '',
        bankName: prof.bank_name || '',
        branchCode: prof.branch_code || '',
        branchName: prof.branch_name || '',
        accountType: prof.account_type || 'ordinary',
        accountNumber: prof.account_number || '',
        accountHolder: prof.account_holder || dispName,
        amount: Number(p.net_salary || 0)
      };
    });
  };

  const handleExportZenginTxt = () => {
    if (payslips.length === 0) return alert('出力対象の給与データがありません。');
    const paymentDate = payslips[0]?.payment_date || `${currentYearMonth}-25`;
    const content = generateZenginFixedLength(zenginSettings || {}, paymentDate, buildZenginRows());
    downloadBlob(`全銀FB給与振込_${currentYearMonth}.txt`, content, 'text/plain;charset=utf-8;');
  };

  const handleExportZenginCsv = () => {
    if (payslips.length === 0) return alert('出力対象の給与データがありません。');
    const content = generateZenginCsv(buildZenginRows());
    downloadBlob(`全銀CSV給与振込_${currentYearMonth}.csv`, content);
  };

  const handleExportJournalCsv = () => {
    if (payslips.length === 0) return alert('出力対象の給与データがありません。');
    const totalEarnings = payslips.reduce((s, p) => s + Number(p.total_earnings || 0), 0);
    const totalCommuting = payslips.reduce((s, p) => s + Number(p.commuting_allowance || 0), 0);
    const totalHealthAndNursing = payslips.reduce((s, p) => s + Number(p.health_insurance || 0) + Number(p.nursing_insurance || 0), 0);
    const totalPension = payslips.reduce((s, p) => s + Number(p.pension_insurance || 0), 0);
    const totalEmployment = payslips.reduce((s, p) => s + Number(p.employment_insurance || 0), 0);
    const totalIncomeTax = payslips.reduce((s, p) => s + Number(p.income_tax || 0), 0);
    const totalResidentTax = payslips.reduce((s, p) => s + Number(p.resident_tax || 0), 0);
    const totalOtherDeductions = payslips.reduce((s, p) => s + Number(p.other_deductions || 0), 0);
    const totalNetPay = payslips.reduce((s, p) => s + Number(p.net_salary || 0), 0);

    const content = generateAccountingJournalCsv(journalFormat, {
      yearMonth: currentYearMonth,
      paymentDate: payslips[0]?.payment_date || `${currentYearMonth}-25`,
      totalSalaryTaxable: Math.max(0, totalEarnings - totalCommuting),
      totalCommuting,
      totalHealthAndNursing,
      totalPension,
      totalEmployment,
      totalIncomeTax,
      totalResidentTax,
      totalOtherDeductions,
      totalNetPay
    });
    const labelMap: Record<AccountingSoftwareFormat, string> = {
      mf: 'マネーフォワード',
      freee: 'freee会計',
      yayoi: '弥生会計'
    };
    downloadBlob(`給与仕訳_${labelMap[journalFormat]}_${currentYearMonth}.csv`, content);
  };

  // 📊 全項目フル給与台帳CSV（会社負担社保概算付き）出力
  const handleExportFullLedgerCsv = () => {
    if (payslips.length === 0) return alert('出力対象の給与データがありません。');
    const empRate = payrollSettings?.employment_insurance_employer_rate ?? 0.0085;
    const content = generateFullPayrollLedgerCsv(currentYearMonth, payslips, profilesMap, empRate);
    downloadBlob(`全項目給与台帳_${currentYearMonth}.csv`, content);
  };

  // 📋 前月の日数・時間・特別手当・その他控除を一括コピー
  const handleCopyFromPreviousMonth = () => {
    const prevYm = getPrevYearMonth(currentYearMonth);
    if (prevPayslips.length === 0) {
      alert(`${prevYm}度の保存済み給与データが見つかりません。`);
      return;
    }
    const prevMap = new Map(prevPayslips.map(p => [p.user_id, p]));
    let copiedCount = 0;
    setBulkRows(prev => {
      const next = { ...prev };
      Object.keys(next).forEach(uid => {
        const pSlip = prevMap.get(uid);
        if (!pSlip) return;
        const pCustomDedSum = Object.values(pSlip.custom_deductions || {}).reduce((s: number, v: any) => s + (Number(v) || 0), 0);
        const pPureOther = Math.max(0, Number(pSlip.other_deductions || 0) - pCustomDedSum);
        const actH = Number(pSlip.actual_hours || 0);
        const otH = Number(pSlip.overtime_hours || 0);
        next[uid] = {
          ...next[uid],
          work_days: Number(pSlip.work_days || 0),
          actual_hours: actH,
          actual_hours_str: String(actH),
          overtime_hours: otH,
          overtime_hours_str: String(otH),
          special_allowance: Number(pSlip.special_allowance || 0),
          other_deductions: pPureOther,
          custom_earnings: { ...(pSlip.custom_earnings || next[uid].custom_earnings || {}) },
          custom_deductions: { ...(pSlip.custom_deductions || next[uid].custom_deductions || {}) },
          dirty: true,
          attendanceDirty: true
        };
        copiedCount++;
      });
      return next;
    });
    alert(`📋 前月（${prevYm}度）の出勤日数・労働時間・残業・特別手当・控除を ${copiedCount}名分 コピーしました！\n今月の変更分だけ微調整して「自動計算して一括保存」を押してください。`);
  };

  // 📥 一括取込用テンプレートCSV出力
  const handleDownloadImportTemplate = () => {
    const csv = generateBulkPayrollImportTemplateCsv(payslips, profilesMap);
    downloadBlob(`勤怠手当一括取込テンプレート_${currentYearMonth}.csv`, csv);
  };

  // 📤 勤怠・手当CSVインポート処理
  const handleImportBulkCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseBulkPayrollImportCsv(text);
      if (imported.length === 0) {
        alert('CSVから有効な行を読み取れませんでした。「CSVテンプレ」の形式をご確認ください。');
        return;
      }

      let matchedCount = 0;
      setBulkRows(prev => {
        const next = { ...prev };
        imported.forEach(row => {
          // 社員ID優先、なければ空白除去後の氏名一致で検索
          let targetSlip = row.userId ? payslips.find(p => p.user_id === row.userId) : null;
          if (!targetSlip && row.userName) {
            const cleanTarget = row.userName.replace(/\s+/g, '');
            targetSlip = payslips.find(p => resolveDisplayName(p).replace(/\s+/g, '') === cleanTarget);
          }
          if (!targetSlip || !next[targetSlip.user_id]) return;

          const cur = next[targetSlip.user_id];
          const nextAct = row.actual_hours !== undefined ? row.actual_hours : cur.actual_hours;
          const nextOt = row.overtime_hours !== undefined ? row.overtime_hours : cur.overtime_hours;
          next[targetSlip.user_id] = {
            ...cur,
            work_days: row.work_days !== undefined ? row.work_days : cur.work_days,
            actual_hours: nextAct,
            actual_hours_str: String(nextAct),
            overtime_hours: nextOt,
            overtime_hours_str: String(nextOt),
            paid_leave_days: row.paid_leave_days !== undefined ? row.paid_leave_days : cur.paid_leave_days,
            absence_days: row.absence_days !== undefined ? row.absence_days : cur.absence_days,
            special_allowance: row.special_allowance !== undefined ? row.special_allowance : cur.special_allowance,
            other_deductions: row.other_deductions !== undefined ? row.other_deductions : cur.other_deductions,
            dirty: true,
            attendanceDirty: true
          };
          matchedCount++;
        });
        return next;
      });

      alert(`📤 CSVから ${matchedCount}名分の勤怠・手当データを取り込み、給与・税・保険料を自動再計算しました！\n内容を確認して右下の「自動計算して一括保存する」を押してください。`);
    } catch (err: any) {
      alert('CSVの読み込みに失敗しました: ' + (err?.message || ''));
    }
  };

  // ⚡ 1行分の給与を本物の calculatePayroll エンジンで即時再計算するヘルパー
  const computeRowPreview = (origSlip: any, draft: BulkDraftRow) => {
    const rawProf = profilesMap[origSlip.user_id];
    const [yStr, mStr] = currentYearMonth.split('-');
    const targetYear = parseInt(yStr, 10) || new Date().getFullYear();
    const targetMonth = parseInt(mStr, 10) || (new Date().getMonth() + 1);

    const customDedSum = Object.values(draft.custom_deductions || {}).reduce((s, v) => s + (Number(v) || 0), 0);
    const origCustomDedSum = Object.values(origSlip.custom_deductions || {}).reduce((s: number, v: any) => s + (Number(v) || 0), 0);
    // 手動「その他控除」（カスタム控除分を除いた純粋なその他控除）
    const manualPureOtherDed = Math.max(0, Number(draft.other_deductions || 0));

    if (rawProf) {
      const effectiveProf: EmployeePayrollProfile = {
        ...rawProf,
        salary_type: rawProf.salary_type || origSlip.salary_type || 'monthly',
        base_salary: Number(rawProf.base_salary ?? origSlip.base_salary ?? 0),
        hourly_wage: Number(rawProf.hourly_wage ?? origSlip.hourly_wage ?? 0),
        special_allowance: Number(draft.special_allowance || 0),
        custom_earnings: { ...(draft.custom_earnings || {}) },
        custom_deductions: { ...(draft.custom_deductions || {}) }
      };

      const calc = calculatePayroll(
        effectiveProf,
        {
          work_days: Number(draft.work_days || 0),
          actual_hours: Number(draft.actual_hours || 0),
          overtime_hours: Number(draft.overtime_hours || 0),
          midnight_hours: Number(origSlip.midnight_hours || 0),
          holiday_hours: Number(origSlip.holiday_hours || 0),
          paid_leave_days: Number(draft.paid_leave_days || 0),
          absence_days: Number(draft.absence_days || 0),
          late_early_hours: Number(origSlip.late_early_hours || 0)
        },
        {
          ...(payrollSettings || {}),
          custom_payroll_items: customItems,
          target_year: targetYear,
          target_month: targetMonth,
          year_month: currentYearMonth
        }
      );

      const finalResTax = draft.resident_tax_manual ? Number(draft.resident_tax || 0) : (calc.total_earnings === 0 ? 0 : Number(draft.resident_tax ?? calc.resident_tax));
      const combinedOtherDed = manualPureOtherDed + customDedSum;
      const finalTotalDeductions = calc.total_earnings === 0
        ? combinedOtherDed
        : (
            calc.health_insurance +
            calc.nursing_insurance +
            calc.pension_insurance +
            calc.employment_insurance +
            calc.income_tax +
            finalResTax +
            combinedOtherDed
          );
      const finalNetSalary = Math.max(0, calc.total_earnings - finalTotalDeductions);

      return {
        ...calc,
        resident_tax: finalResTax,
        other_deductions: combinedOtherDed,
        total_deductions: finalTotalDeductions,
        net_salary: finalNetSalary
      };
    }

    // プロファイル未取得時の安全な差分フォールバック
    const customEarnSum = Object.values(draft.custom_earnings || {}).reduce((s, v) => s + (Number(v) || 0), 0);
    const origCustomEarnSum = Object.values(origSlip.custom_earnings || {}).reduce((s: number, v: any) => s + (Number(v) || 0), 0);
    const origPureOtherDed = Math.max(0, Number(origSlip.other_deductions || 0) - origCustomDedSum);

    const newTotalEarnings = Math.max(
      0,
      Number(origSlip.total_earnings || 0) +
        (draft.special_allowance - Number(origSlip.special_allowance || 0)) +
        (customEarnSum - origCustomEarnSum)
    );
    const newTotalDeductions = Math.max(
      0,
      Number(origSlip.total_deductions || 0) +
        (manualPureOtherDed - origPureOtherDed) +
        (draft.resident_tax - Number(origSlip.resident_tax || 0)) +
        (customDedSum - origCustomDedSum)
    );
    return {
      salary_type: origSlip.salary_type || 'monthly',
      work_days: draft.work_days,
      actual_hours: draft.actual_hours,
      overtime_hours: draft.overtime_hours,
      paid_leave_days: draft.paid_leave_days,
      absence_days: draft.absence_days,
      base_salary: Number(origSlip.base_salary || 0),
      hourly_wage: Number(origSlip.hourly_wage || 0),
      overtime_allowance: Number(origSlip.overtime_allowance || 0),
      paid_leave_allowance: Number(origSlip.paid_leave_allowance || 0),
      commuting_allowance: Number(origSlip.commuting_allowance || 0),
      absence_deduction: Number(origSlip.absence_deduction || 0),
      special_allowance: draft.special_allowance,
      health_insurance: Number(origSlip.health_insurance || 0),
      nursing_insurance: Number(origSlip.nursing_insurance || 0),
      pension_insurance: Number(origSlip.pension_insurance || 0),
      employment_insurance: Number(origSlip.employment_insurance || 0),
      income_tax: Number(origSlip.income_tax || 0),
      resident_tax: draft.resident_tax,
      other_deductions: manualPureOtherDed + customDedSum,
      total_earnings: newTotalEarnings,
      total_deductions: newTotalDeductions,
      net_salary: Math.max(0, newTotalEarnings - newTotalDeductions)
    };
  };

  // ✏️ インライン一括入力・微調整モーダルを開く
  const handleOpenBulkModal = () => {
    const drafts: Record<string, BulkDraftRow> = {};
    payslips.forEach(p => {
      const origCustomDedSum = Object.values(p.custom_deductions || {}).reduce((s: number, v: any) => s + (Number(v) || 0), 0);
      const pureOtherDed = Math.max(0, Number(p.other_deductions || 0) - origCustomDedSum);
      const actH = Number(p.actual_hours || 0);
      const otH = Number(p.overtime_hours || 0);
      drafts[p.user_id] = {
        work_days: Number(p.work_days || 0),
        actual_hours: actH,
        actual_hours_str: String(actH),
        overtime_hours: otH,
        overtime_hours_str: String(otH),
        paid_leave_days: Number(p.paid_leave_days || 0),
        absence_days: Number(p.absence_days || 0),
        special_allowance: Number(p.special_allowance || 0),
        other_deductions: pureOtherDed,
        resident_tax: Number(p.resident_tax || 0),
        resident_tax_manual: false,
        custom_earnings: { ...(p.custom_earnings || {}) },
        custom_deductions: { ...(p.custom_deductions || {}) },
        dirty: false,
        attendanceDirty: false
      };
    });
    setBulkRows(drafts);
    setIsBulkModalOpen(true);
  };

  const updateBulkRow = (userId: string, patch: Partial<BulkDraftRow>, isAttendanceChange = false) => {
    setBulkRows(prev => ({
      ...prev,
      [userId]: {
        ...prev[userId],
        ...patch,
        dirty: true,
        attendanceDirty: prev[userId]?.attendanceDirty || isAttendanceChange
      }
    }));
  };

  const handleSaveBulkAdjustments = async () => {
    if (!tenantId) return;
    const dirtyUsers = Object.entries(bulkRows).filter(([, v]) => v.dirty);
    if (dirtyUsers.length === 0) {
      setIsBulkModalOpen(false);
      return;
    }

    setIsSavingBulk(true);
    try {
      for (const [userId, draft] of dirtyUsers) {
        const orig = payslips.find(p => p.user_id === userId);
        if (!orig) continue;

        const computed = computeRowPreview(orig, draft);

        const basePayload: any = {
          work_days: Number(draft.work_days || 0),
          actual_hours: Number(draft.actual_hours || 0),
          overtime_hours: Number(draft.overtime_hours || 0),
          paid_leave_days: Number(draft.paid_leave_days || 0),
          absence_days: Number(draft.absence_days || 0),
          base_salary: Math.round(computed.base_salary || 0),
          overtime_allowance: Math.round(computed.overtime_allowance || 0),
          commuting_allowance: Math.round(computed.commuting_allowance || 0),
          special_allowance: Math.round(draft.special_allowance || 0),
          health_insurance: Math.round(computed.health_insurance || 0),
          nursing_insurance: Math.round(computed.nursing_insurance || 0),
          pension_insurance: Math.round(computed.pension_insurance || 0),
          employment_insurance: Math.round(computed.employment_insurance || 0),
          income_tax: Math.round(computed.income_tax || 0),
          resident_tax: Math.round(computed.resident_tax || 0),
          other_deductions: Math.round(computed.other_deductions || 0),
          total_earnings: Math.round(computed.total_earnings || 0),
          total_deductions: Math.round(computed.total_deductions || 0),
          net_salary: Math.round(computed.net_salary || 0),
          updated_at: new Date().toISOString()
        };

        const extendedPayload: any = {
          ...basePayload,
          salary_type: computed.salary_type || orig.salary_type || 'monthly',
          hourly_wage: Math.round(computed.hourly_wage || orig.hourly_wage || 0),
          absence_deduction: Math.round(computed.absence_deduction || 0),
          paid_leave_allowance: Math.round(computed.paid_leave_allowance || 0),
          custom_earnings: draft.custom_earnings,
          custom_deductions: draft.custom_deductions
        };

        const backupFullRow = {
          ...orig,
          ...extendedPayload,
          tenant_id: tenantId,
          user_id: userId,
          year_month: currentYearMonth,
          payment_date: orig.payment_date || `${currentYearMonth}-25`,
          status: orig.status || 'draft'
        };

        if (orig.id && !String(orig.id).startsWith('draft_')) {
          const { error } = await supabase
            .from('payslips')
            .update(extendedPayload)
            .eq('id', orig.id)
            .eq('tenant_id', tenantId);
          if (error) {
            const { error: fbErr } = await supabase
              .from('payslips')
              .update(basePayload)
              .eq('id', orig.id)
              .eq('tenant_id', tenantId);
            if (fbErr) throw fbErr;
          }
        } else {
          const upsertFull = {
            tenant_id: tenantId,
            user_id: userId,
            year_month: currentYearMonth,
            payment_date: orig.payment_date || `${currentYearMonth}-25`,
            status: orig.status || 'draft',
            note: orig.note || '今月も勤務お疲れ様でした。',
            ...extendedPayload
          };
          const { error } = await supabase.from('payslips').upsert(upsertFull, { onConflict: 'tenant_id,user_id,year_month' });
          if (error) {
            const upsertSafe = {
              tenant_id: tenantId,
              user_id: userId,
              year_month: currentYearMonth,
              payment_date: orig.payment_date || `${currentYearMonth}-25`,
              status: orig.status || 'draft',
              note: orig.note || '今月も勤務お疲れ様でした。',
              ...basePayload
            };
            const { error: fbErr } = await supabase.from('payslips').upsert(upsertSafe, { onConflict: 'tenant_id,user_id,year_month' });
            if (fbErr) {
              await supabase.from('payslips').insert([upsertSafe]);
            }
          }
        }

        // 実DB保存完了後にテナント分離キャッシュも同期更新
        try {
          const localKey = `mf_payslips_${tenantId}`;
          const raw = localStorage.getItem(localKey);
          let list: any[] = raw ? JSON.parse(raw) : [];
          list = list.filter(item => !(item.user_id === backupFullRow.user_id && item.year_month === backupFullRow.year_month));
          list.push(backupFullRow);
          localStorage.setItem(localKey, JSON.stringify(list));
        } catch (e) {}
      }

      setIsBulkModalOpen(false);
      await onSavedRefresh();
      alert(`💾 ${dirtyUsers.length}名分の勤怠（日数・時間）・給与微調整を一括計算＆保存しました！`);
    } catch (err: any) {
      console.error('Bulk payslip save error:', err);
      alert('一括保存に失敗しました: ' + (err?.message || '不明なエラー'));
    } finally {
      setIsSavingBulk(false);
    }
  };

  if (payslips.length === 0) return null;

  return (
    <div className="space-y-3 mb-5 print:hidden">
      {/* 1. 前月比較 ＆ 異常値自動チェック ＆ 経理10秒出力 統合バー */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {/* 左：前月比較＆異常値ステータス */}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowAnomaliesDetail(prev => !prev)}
            className={`px-3 py-1.5 rounded-xl font-black text-xs flex items-center gap-1.5 border transition cursor-pointer whitespace-nowrap shrink-0 ${
              errorCount > 0
                ? 'bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100'
                : warningCount > 0
                ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
            }`}
          >
            {errorCount > 0 || warningCount > 0 ? (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>
              {errorCount > 0 || warningCount > 0
                ? `確定前チェック: 要確認 ${errorCount + warningCount}件`
                : '確定前チェック: 異常なし'}
            </span>
            {anomalies.length > 0 && (showAnomaliesDetail ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}
          </button>

          {prevTotalNet > 0 && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 whitespace-nowrap shrink-0">
              {netDiff >= 0 ? (
                <TrendingUp className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5 text-rose-600 shrink-0" />
              )}
              <span>手取り前月比:</span>
              <span className={netDiff >= 0 ? 'text-emerald-700 font-black' : 'text-rose-700 font-black'}>
                {netDiff >= 0 ? '+' : ''}¥{netDiff.toLocaleString()}
              </span>
            </div>
          )}

          {totalCompanyLaborCost > 0 && (
            <div
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50/70 border border-indigo-200 text-xs font-bold text-indigo-900 whitespace-nowrap shrink-0"
              title="総支給額 ＋ 会社負担の社会保険料・労働保険料（法定福利費概算）を含めた会社の実質総人件費です"
            >
              <span>🏢 会社負担社保込 総人件費:</span>
              <span className="font-mono font-black text-indigo-800">¥{totalCompanyLaborCost.toLocaleString()}</span>
            </div>
          )}
        </div>

        {/* 右：一括入力/微調整 ＆ 全項目台帳CSV ＆ 全銀FB ＆ 会計仕訳CSV */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleOpenBulkModal}
            className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs rounded-xl shadow-2xs transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            title="パート・時給の出勤日数・労働時間や、全員分の手当・控除・住民税を一覧表で一括入力・前月コピー・CSV取込します"
          >
            <Edit3 className="w-3.5 h-3.5 shrink-0" />
            <span>日数・時間・手当を一括入力</span>
          </button>

          <button
            type="button"
            onClick={handleExportFullLedgerCsv}
            className="px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 font-bold text-xs rounded-xl transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            title="社労士・税理士提出・エクセル保管用の全項目給与明細一覧CSV（会社負担社保概算付き）を出力"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            <span>全項目台帳CSV</span>
          </button>

          <button
            type="button"
            onClick={handleExportZenginTxt}
            className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs rounded-xl shadow-2xs transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            title="メガバンク・地銀ネットバンキング対応の120バイト全銀固定長ファイルを出力"
          >
            <Building2 className="w-3.5 h-3.5 shrink-0" />
            <span>全銀FB(.txt)</span>
          </button>

          <button
            type="button"
            onClick={handleExportZenginCsv}
            className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 font-bold text-xs rounded-xl transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            title="住信SBI・GMOあおぞら・楽天銀行等のネットバンク一括振込用CSVを出力"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>全銀CSV</span>
          </button>

          <div className="flex items-center bg-emerald-50 border border-emerald-200 rounded-xl p-0.5 shrink-0">
            <select
              value={journalFormat}
              onChange={e => setJournalFormat(e.target.value as AccountingSoftwareFormat)}
              className="bg-transparent text-emerald-900 font-bold text-xs px-2 py-1 focus:outline-none cursor-pointer"
            >
              <option value="mf">マネーフォワード仕訳</option>
              <option value="freee">freee会計仕訳</option>
              <option value="yayoi">弥生会計仕訳</option>
            </select>
            <button
              type="button"
              onClick={handleExportJournalCsv}
              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-lg transition flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span>仕訳CSV</span>
            </button>
          </div>
        </div>
      </div>

      {/* 異常値・前月比較 詳細ドロワー */}
      {showAnomaliesDetail && anomalies.length > 0 && (
        <div className="bg-amber-50/60 border border-amber-200 rounded-2xl p-4 space-y-2 text-xs">
          <div className="font-black text-amber-950 flex items-center justify-between">
            <span>🔍 確定前 異常値・入力漏れ・前月変動チェック一覧（{anomalies.length}件）</span>
            <button type="button" onClick={() => setShowAnomaliesDetail(false)} className="text-slate-500 hover:text-slate-800 cursor-pointer">
              閉じる ✕
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {anomalies.map((item, idx) => (
              <div
                key={`${item.userId}-${idx}`}
                className={`p-2.5 rounded-xl border bg-white flex items-start gap-2 ${
                  item.severity === 'error'
                    ? 'border-rose-300'
                    : item.severity === 'warning'
                    ? 'border-amber-300'
                    : 'border-blue-200'
                }`}
              >
                <span className={`text-[10px] font-black px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 ${
                  item.severity === 'error'
                    ? 'bg-rose-100 text-rose-700'
                    : item.severity === 'warning'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-blue-100 text-blue-700'
                }`}>
                  {item.severity === 'error' ? '要修正' : item.severity === 'warning' ? '要確認' : '日割り'}
                </span>
                <div className="min-w-0">
                  <div className="font-black text-slate-800">
                    {item.userName}：<span className="text-slate-700">{item.title}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{item.detail}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ✏️ 給与一覧 勤怠（日数・時間）＆ 手当・控除 インライン一括入力モーダル */}
      {isBulkModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-3xl w-full max-w-[1400px] max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="font-black text-base flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-400" />
                  <span>{currentYearMonth}度 勤怠（日数・時間）＆ 手当・控除 一括入力シート</span>
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  労働時間は <strong>「85.5」でも紙タイムカード通りの「85:30」でも自動変換</strong>されます。前月コピーやCSV一括取込にも対応！
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyFromPreviousMonth}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs rounded-xl transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  title="前月の出勤日数・労働時間・残業・特別手当・控除を全員分コピーします"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>前月の日数・時間・手当をコピー</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadImportTemplate}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs rounded-xl transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  title="社員名入りのCSV取込テンプレートをダウンロードします"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSVテンプレ</span>
                </button>
                <input
                  ref={csvInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleImportBulkCsvFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => csvInputRef.current?.click()}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-xl transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  title="外部タイムレコーダー集計やエクセルで作った勤怠・手当CSVを一括で取り込みます"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>勤怠・手当CSV取込</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsBulkModalOpen(false)}
                  className="text-slate-400 hover:text-white p-1.5 rounded-lg cursor-pointer shrink-0 ml-1"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-4">
              <table className="w-full text-left border-collapse text-xs min-w-[1180px]">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-200 font-black text-slate-600">
                    <th className="p-2.5 whitespace-nowrap">従業員名 / 単価</th>
                    <th className="p-2 text-center whitespace-nowrap bg-amber-50/80 text-amber-900 border-l border-amber-200">出勤(日)</th>
                    <th className="p-2 text-center whitespace-nowrap bg-amber-50/80 text-amber-900">実労働(h)</th>
                    <th className="p-2 text-center whitespace-nowrap bg-amber-50/80 text-amber-900">うち残業(h)</th>
                    <th className="p-2 text-center whitespace-nowrap bg-amber-50/80 text-amber-900 border-r border-amber-200">有給(日)</th>
                    <th className="p-2 text-center whitespace-nowrap">欠勤(日)</th>
                    <th className="p-2 text-right whitespace-nowrap">自動基本給</th>
                    <th className="p-2 text-right whitespace-nowrap">特別手当(円)</th>
                    <th className="p-2 text-right whitespace-nowrap">その他控除(円)</th>
                    <th className="p-2 text-right whitespace-nowrap">住民税(円)</th>
                    {customItems.slice(0, 3).map(ci => (
                      <th key={ci.id} className="p-2 text-right whitespace-nowrap">
                        {ci.kind === 'earning' ? '＋' : '－'}{ci.name}
                      </th>
                    ))}
                    <th className="p-2.5 text-right whitespace-nowrap bg-blue-50/60 text-blue-900">総支給(見込)</th>
                    <th className="p-2.5 text-right whitespace-nowrap bg-emerald-50/70 text-emerald-900">差引手取り</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payslips.map(p => {
                    const d = bulkRows[p.user_id];
                    if (!d) return null;
                    const prof = profilesMap[p.user_id];
                    const salType: 'monthly' | 'hourly' | 'daily' = prof?.salary_type || p.salary_type || 'monthly';
                    const isHourly = salType === 'hourly';
                    const isDaily = salType === 'daily';
                    const unitWage = isHourly
                      ? Number(prof?.hourly_wage ?? p.hourly_wage ?? 0)
                      : Number(prof?.base_salary ?? p.base_salary ?? 0);

                    const preview = computeRowPreview(p, d);
                    const dispName = resolveDisplayName(p);

                    return (
                      <tr key={p.user_id} className={d.dirty ? 'bg-indigo-50/50' : 'hover:bg-slate-50'}>
                        {/* 従業員名 ＆ 形態・単価 */}
                        <td className="p-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-black text-slate-800">{dispName}</span>
                            {d.dirty && (
                              <span className="text-[9px] font-black bg-indigo-600 text-white px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0">
                                変更
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded border whitespace-nowrap shrink-0 ${
                              isHourly
                                ? 'bg-amber-50 text-amber-800 border-amber-300'
                                : isDaily
                                ? 'bg-purple-50 text-purple-800 border-purple-300'
                                : 'bg-blue-50 text-blue-700 border-blue-200'
                            }`}>
                              {isHourly ? '時給' : isDaily ? '日給' : '月給'}
                            </span>
                            <span className={`text-[11px] font-mono ${unitWage <= 0 ? 'text-rose-600 font-black' : 'text-slate-500'}`}>
                              {isHourly
                                ? (unitWage > 0 ? `@¥${unitWage.toLocaleString()}/h` : '⚠️時給未設定')
                                : isDaily
                                ? (unitWage > 0 ? `@¥${unitWage.toLocaleString()}/日` : '⚠️日給未設定')
                                : `¥${unitWage.toLocaleString()}`}
                            </span>
                          </div>
                        </td>

                        {/* 出勤日数 */}
                        <td className="p-1.5 bg-amber-50/30 border-l border-amber-100">
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            max="31"
                            value={d.work_days}
                            onChange={e => updateBulkRow(p.user_id, { work_days: Math.max(0, parseFloat(e.target.value) || 0) }, true)}
                            className={`w-16 mx-auto block bg-white border rounded-lg px-2 py-1 text-center font-mono font-bold ${
                              (isHourly || isDaily) && d.work_days === 0 ? 'border-amber-400 ring-1 ring-amber-200' : 'border-slate-300'
                            }`}
                          />
                        </td>

                        {/* 実労働時間 (h) — 85.5 または 85:30 入力自動変換 */}
                        <td className="p-1.5 bg-amber-50/30">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={d.actual_hours_str ?? String(d.actual_hours)}
                            onChange={e => {
                              const rawStr = e.target.value;
                              const parsed = parseFlexibleHoursInput(rawStr);
                              updateBulkRow(p.user_id, { actual_hours_str: rawStr, actual_hours: parsed }, true);
                            }}
                            onBlur={() => {
                              if (d.actual_hours_str !== String(d.actual_hours)) {
                                setBulkRows(prev => ({
                                  ...prev,
                                  [p.user_id]: { ...prev[p.user_id], actual_hours_str: String(d.actual_hours) }
                                }));
                              }
                            }}
                            placeholder="例: 85.5 / 85:30"
                            className={`w-22 mx-auto block bg-white border rounded-lg px-2 py-1 text-center font-mono font-bold ${
                              isHourly ? 'border-amber-500 text-amber-950 bg-amber-50/40' : 'border-slate-300'
                            }`}
                            title="85.5 でも 85:30（85時間30分）でも自動変換されます"
                          />
                        </td>

                        {/* うち残業時間 (h) — 12.5 または 12:30 入力自動変換 */}
                        <td className="p-1.5 bg-amber-50/30">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={d.overtime_hours_str ?? String(d.overtime_hours)}
                            onChange={e => {
                              const rawStr = e.target.value;
                              const parsed = parseFlexibleHoursInput(rawStr);
                              updateBulkRow(p.user_id, { overtime_hours_str: rawStr, overtime_hours: parsed }, true);
                            }}
                            onBlur={() => {
                              if (d.overtime_hours_str !== String(d.overtime_hours)) {
                                setBulkRows(prev => ({
                                  ...prev,
                                  [p.user_id]: { ...prev[p.user_id], overtime_hours_str: String(d.overtime_hours) }
                                }));
                              }
                            }}
                            placeholder="例: 5.5 / 5:30"
                            className="w-20 mx-auto block bg-white border border-slate-300 rounded-lg px-2 py-1 text-center font-mono font-bold text-rose-600"
                            title="12.5 でも 12:30 でも自動変換されます（1.25倍／60h超1.50倍）"
                          />
                        </td>

                        {/* 有給取得日数 */}
                        <td className="p-1.5 bg-amber-50/30 border-r border-amber-100">
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            value={d.paid_leave_days}
                            onChange={e => updateBulkRow(p.user_id, { paid_leave_days: Math.max(0, parseFloat(e.target.value) || 0) }, true)}
                            className="w-16 mx-auto block bg-white border border-slate-300 rounded-lg px-2 py-1 text-center font-mono font-bold text-emerald-700"
                            title="時給・日給スタッフは有給休暇手当が自動加算されます"
                          />
                        </td>

                        {/* 欠勤日数 */}
                        <td className="p-1.5 text-center">
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            value={d.absence_days}
                            onChange={e => updateBulkRow(p.user_id, { absence_days: Math.max(0, parseFloat(e.target.value) || 0) }, true)}
                            className="w-15 mx-auto block bg-white border border-slate-300 rounded-lg px-2 py-1 text-center font-mono font-bold"
                          />
                        </td>

                        {/* 自動算出された基本給（＋有給手当） */}
                        <td className="p-2 text-right font-mono whitespace-nowrap">
                          <div className="font-bold text-slate-800">
                            ¥{Number(preview.base_salary || 0).toLocaleString()}
                          </div>
                          {Number(preview.paid_leave_allowance || 0) > 0 && (
                            <div className="text-[10px] text-emerald-700 font-bold">
                              +有休¥{Number(preview.paid_leave_allowance).toLocaleString()}
                            </div>
                          )}
                          {Number(preview.overtime_allowance || 0) > 0 && (
                            <div className="text-[10px] text-rose-600 font-bold">
                              +残業¥{Number(preview.overtime_allowance).toLocaleString()}
                            </div>
                          )}
                        </td>

                        {/* 特別手当 */}
                        <td className="p-1.5">
                          <input
                            type="number"
                            value={d.special_allowance}
                            onChange={e => updateBulkRow(p.user_id, { special_allowance: parseInt(e.target.value, 10) || 0 })}
                            className="w-22 ml-auto block bg-white border border-slate-300 rounded-lg px-2 py-1 text-right font-mono font-bold"
                          />
                        </td>

                        {/* その他控除 */}
                        <td className="p-1.5">
                          <input
                            type="number"
                            value={d.other_deductions}
                            onChange={e => updateBulkRow(p.user_id, { other_deductions: parseInt(e.target.value, 10) || 0 })}
                            className="w-22 ml-auto block bg-white border border-slate-300 rounded-lg px-2 py-1 text-right font-mono font-bold"
                          />
                        </td>

                        {/* 住民税 */}
                        <td className="p-1.5">
                          <input
                            type="number"
                            value={d.resident_tax}
                            onChange={e => updateBulkRow(p.user_id, {
                              resident_tax: parseInt(e.target.value, 10) || 0,
                              resident_tax_manual: true
                            })}
                            className="w-22 ml-auto block bg-white border border-slate-300 rounded-lg px-2 py-1 text-right font-mono font-bold"
                          />
                        </td>

                        {/* カスタム項目（最大3列） */}
                        {customItems.slice(0, 3).map(ci => {
                          const mapKey = ci.kind === 'earning' ? 'custom_earnings' : 'custom_deductions';
                          const val = Number(d[mapKey]?.[ci.id] ?? ci.default_amount ?? 0);
                          return (
                            <td key={ci.id} className="p-1.5">
                              <input
                                type="number"
                                value={val}
                                onChange={e => {
                                  const nv = parseInt(e.target.value, 10) || 0;
                                  updateBulkRow(p.user_id, {
                                    [mapKey]: { ...(d[mapKey] || {}), [ci.id]: nv }
                                  });
                                }}
                                className="w-22 ml-auto block bg-white border border-slate-300 rounded-lg px-2 py-1 text-right font-mono font-bold"
                              />
                            </td>
                          );
                        })}

                        {/* 総支給額（リアルタイム計算結果） */}
                        <td className="p-2.5 text-right font-mono font-bold text-blue-900 bg-blue-50/30 whitespace-nowrap">
                          <div>¥{Number(preview.total_earnings || 0).toLocaleString()}</div>
                          <div className="text-[10px] text-rose-600 font-normal">
                            控除 -¥{Number(preview.total_deductions || 0).toLocaleString()}
                          </div>
                        </td>

                        {/* 差引手取り額（リアルタイム計算結果） */}
                        <td className="p-2.5 text-right font-mono font-black text-sm text-emerald-800 bg-emerald-50/40 whitespace-nowrap">
                          ¥{Number(preview.net_salary || 0).toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs font-bold text-slate-600 flex flex-wrap items-center gap-3">
                <span>変更済み: <strong className="text-indigo-700">{Object.values(bulkRows).filter(r => r.dirty).length} 名</strong></span>
                <span className="text-[11px] text-slate-500 font-normal">
                  ※「実労働(h)」は残業時間を含む当月の総労働時間です（残業分の1.0倍＋0.25倍の二重計上は自動で防止されます）。
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsBulkModalOpen(false)}
                  disabled={isSavingBulk}
                  className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-bold text-xs rounded-xl cursor-pointer whitespace-nowrap shrink-0"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={handleSaveBulkAdjustments}
                  disabled={isSavingBulk}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white font-black text-xs rounded-xl shadow-md flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {isSavingBulk && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>💾 自動計算して一括保存する</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
