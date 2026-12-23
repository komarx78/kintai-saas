import React, { useState, useMemo, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { calculateNetEmploymentIncome } from '../lib/payrollEngine';
import {
  FileText,
  Search,
  Printer,
  Download,
  ArrowLeft,
  Maximize2,
  Minimize2,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Calculator,
  Save,
  Sparkles
} from 'lucide-react';

interface EmployeeItem {
  id: string;
  name: string;
  name_kana?: string;
  department: string;
  position_name: string;
  role: string;
  join_date: string;
  retirement_date?: string;
  is_retired: boolean;
  birth_date: string;
  address: string;
  phone: string;
  my_number?: string;
  gender?: string;
  base_salary: number;
  hourly_wage?: number;
  salary_type: 'monthly' | 'hourly' | 'daily';
  employment_type?: 'full-time' | 'part-time' | 'contract' | string;
  dependents_count?: number;
  has_spouse?: boolean;
  health_insurance_joined?: boolean;
  pension_insurance_joined?: boolean;
  employment_insurance_joined?: boolean;
  employee_number?: string;
  postal_code?: string;
}

interface CompanyInfo {
  name: string;
  representative_name?: string;
  address?: string;
  phone_number?: string;
  corporate_number?: string;
}

interface WithholdingTaxLedgerViewerProps {
  tenantId?: string;
  employees: EmployeeItem[];
  companyInfo: CompanyInfo;
  initialYear?: number;
  initialEmployeeId?: string;
  onBackToReports?: () => void;
  isModalMode?: boolean;
}

// 和暦フォーマットヘルパー（未登録時の架空生年月日捏造を完全撤廃）
function formatToWareki(dateStr?: string): { gengo: string; year: number; month: number; day: number; str: string; hasValidDate: boolean } {
  if (!dateStr) return { gengo: '', year: 0, month: 0, day: 0, str: '', hasValidDate: false };
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return { gengo: '', year: 0, month: 0, day: 0, str: '', hasValidDate: false };

  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const day = d.getDate();

  let gengo = '';
  let warekiYear = 0;

  if (d >= new Date(2019, 4, 1)) {
    gengo = '令';
    warekiYear = y - 2018;
  } else if (d >= new Date(1989, 0, 8)) {
    gengo = '平';
    warekiYear = y - 1988;
  } else if (d >= new Date(1926, 11, 25)) {
    gengo = '昭';
    warekiYear = y - 1925;
  } else {
    gengo = '大';
    warekiYear = y - 1911;
  }

  const yearStr = warekiYear === 1 ? '元' : `${warekiYear}`;
  return {
    gengo,
    year: warekiYear,
    month: m,
    day,
    str: `${gengo}${yearStr}年${m}月${day}日`,
    hasValidDate: true
  };
}

interface YearEndDeductionInputs {
  decSocial: number; // ⑬ 申告による社会保険料（国民年金・国保等）
  smallMutual: number; // ⑭ 小規模企業共済・iDeCo掛金
  lifeInsurance: number; // ⑮ 生命保険料控除額
  earthInsurance: number; // ⑯ 地震保険料控除額
  spouseDeductionOverride?: number | null; // ⑰ 配偶者(特別)控除額（null時は has_spouse から自動38万）
  housingDeduction: number; // ㉔ 住宅借入金等特別控除額（住宅ローン減税）
}

export const WithholdingTaxLedgerViewer: React.FC<WithholdingTaxLedgerViewerProps> = ({
  tenantId,
  employees,
  companyInfo,
  initialYear = 2026,
  initialEmployeeId,
  onBackToReports,
  isModalMode = false
}) => {
  const [selectedYear, setSelectedYear] = useState<number>(initialYear);
  const [selectedEmpId, setSelectedEmpId] = useState<string>(
    initialEmployeeId && initialEmployeeId !== 'all' ? initialEmployeeId : (employees[0]?.id || '')
  );

  // 🛡️ 実DB（payslips ＆ tenants賞与・年末調整控除データ）からの確定給与データ一括取得
  const [resolvedTenantId, setResolvedTenantId] = useState<string>(tenantId || '');
  const [dbPayslips, setDbPayslips] = useState<any[]>([]);
  const [dbBonusCampaigns, setDbBonusCampaigns] = useState<any[]>([]);
  const [yearEndMap, setYearEndMap] = useState<Record<string, YearEndDeductionInputs>>({});
  const [isYearEndPanelOpen, setIsYearEndPanelOpen] = useState<boolean>(false);
  const [isSavingYearEnd, setIsSavingYearEnd] = useState<boolean>(false);

  useEffect(() => {
    if (tenantId) {
      setResolvedTenantId(tenantId);
      return;
    }
    const resolveTenant = async () => {
      try {
        const { data: rpcTenant } = await supabase.rpc('get_user_tenant_id');
        if (rpcTenant) {
          setResolvedTenantId(rpcTenant);
          return;
        }
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { data: profile } = await supabase
            .from('profiles')
            .select('tenant_id')
            .eq('id', user.id)
            .maybeSingle();
          if (profile?.tenant_id) {
            setResolvedTenantId(profile.tenant_id);
          }
        }
      } catch (e) {
        console.warn('Failed to resolve tenant in WithholdingTaxLedgerViewer:', e);
      }
    };
    resolveTenant();
  }, [tenantId]);

  useEffect(() => {
    if (!resolvedTenantId) return;
    const fetchPayslipsAndBonuses = async () => {
      try {
        const startYM = `${selectedYear}-01`;
        const endYM = `${selectedYear}-12`;
        const [slipRes, tenantRes] = await Promise.all([
          supabase
            .from('payslips')
            .select('*')
            .eq('tenant_id', resolvedTenantId)
            .gte('year_month', startYM)
            .lte('year_month', endYM),
          supabase
            .from('tenants')
            .select('work_calendar_settings, payroll_common_settings')
            .eq('id', resolvedTenantId)
            .maybeSingle()
        ]);
        if (!slipRes.error && slipRes.data) {
          setDbPayslips(slipRes.data);
        }
        const tData = tenantRes.data;
        if (Array.isArray(tData?.work_calendar_settings?.bonus_campaigns)) {
          setDbBonusCampaigns(tData.work_calendar_settings.bonus_campaigns);
        }
        const dbYe = tData?.payroll_common_settings?.yearend_adjustments?.[String(selectedYear)];
        let localYe: Record<string, YearEndDeductionInputs> = {};
        try {
          const rawYe = localStorage.getItem(`yearend_adj_${resolvedTenantId}_${selectedYear}`);
          if (rawYe) localYe = JSON.parse(rawYe);
        } catch (_) {}
        setYearEndMap({ ...localYe, ...(dbYe || {}) });
      } catch (err) {
        console.warn('WithholdingTaxLedger fetch error:', err);
      }
    };
    fetchPayslipsAndBonuses();
  }, [resolvedTenantId, selectedYear]);

  const [departmentFilter, setDepartmentFilter] = useState<string>('ALL');
  const [contractFilter, setContractFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isFullscreen, setIsFullscreen] = useState(false);

  // 会社印鑑画像の取得（tenantId連動・他社混入完全防止）
  const companySealImg = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return (resolvedTenantId ? localStorage.getItem(`company_seal_image_${resolvedTenantId}`) : null) || '';
  }, [resolvedTenantId]);

  // 部署一覧
  const departments = useMemo(() => {
    const set = new Set<string>();
    employees.forEach(e => {
      if (e.department) set.add(e.department);
    });
    return Array.from(set);
  }, [employees]);

  // 絞り込み後社員
  const filteredEmployees = useMemo(() => {
    return employees.filter(emp => {
      if (departmentFilter !== 'ALL' && emp.department !== departmentFilter) return false;
      if (contractFilter !== 'ALL') {
        if (contractFilter === 'full-time' && emp.employment_type !== 'full-time') return false;
        if (contractFilter === 'part-time' && emp.employment_type !== 'part-time') return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = emp.name.toLowerCase().includes(q);
        const matchKana = (emp.name_kana || '').toLowerCase().includes(q);
        const matchNum = (emp.employee_number || '').toLowerCase().includes(q);
        if (!matchName && !matchKana && !matchNum) return false;
      }
      return true;
    });
  }, [employees, departmentFilter, contractFilter, searchQuery]);

  // 現在選択中の社員
  const currentEmployee = useMemo(() => {
    return employees.find(e => e.id === selectedEmpId) || filteredEmployees[0] || employees[0];
  }, [employees, selectedEmpId, filteredEmployees]);

  // 社員インデックスと前へ・次へ
  const currentIdx = filteredEmployees.findIndex(e => e.id === currentEmployee?.id);
  const hasPrev = currentIdx > 0;
  const hasNext = currentIdx < filteredEmployees.length - 1;

  const handlePrev = () => {
    if (hasPrev) setSelectedEmpId(filteredEmployees[currentIdx - 1].id);
  };
  const handleNext = () => {
    if (hasNext) setSelectedEmpId(filteredEmployees[currentIdx + 1].id);
  };

  // 令和年度
  const reiwaYear = selectedYear - 2018;

  // 生年月日（和暦）
  const birthWareki = useMemo(() => {
    return formatToWareki(currentEmployee?.birth_date);
  }, [currentEmployee]);

  // 月別給与データの生成（実DB payslips SSOT連携・未確定月の推測捏造完全排除）
  const monthlySalaryRows = useMemo(() => {
    if (!currentEmployee) return [];

    const depCount = (currentEmployee.dependents_count || 0) + (currentEmployee.has_spouse ? 1 : 0);

    return Array.from({ length: 12 }, (_, i) => {
      const month = i + 1;
      const targetYM = `${selectedYear}-${String(month).padStart(2, '0')}`;
      const lastDay = new Date(selectedYear, month, 0).getDate();
      const payDate = `${month} ${lastDay}`;

      // 実DBまたはlocalStorageから確定給与明細データを探索
      let actualPayslip: any = dbPayslips.find(
        (p: any) => p.user_id === currentEmployee.id && p.year_month === targetYM
      ) || null;

      if (!actualPayslip) {
        try {
          if (resolvedTenantId) {
            const rawMf = localStorage.getItem(`mf_payslips_${resolvedTenantId}`);
            if (rawMf) {
              const mfList = JSON.parse(rawMf);
              if (Array.isArray(mfList)) {
                actualPayslip = mfList.find((p: any) => p.user_id === currentEmployee.id && p.year_month === targetYM) || null;
              }
            }
            if (!actualPayslip) {
              const raw = localStorage.getItem(`saved_payslips_${resolvedTenantId}_${targetYM}`);
              if (raw) {
                const list = JSON.parse(raw);
                if (Array.isArray(list)) {
                  actualPayslip = list.find((p: any) => p.user_id === currentEmployee.id);
                }
              }
            }
          }
        } catch (_) {}
      }

      // 🛡️ 憲法14条: 確定レコードが存在しない月（未確定月・未来月）は厳格に完全空欄（実績なし）
      if (!actualPayslip) {
        return {
          month,
          payDate: '',
          gross: 0,
          social: 0,
          afterSocial: 0,
          dependents: '',
          tax: 0,
          adjustment: 0,
          netTax: 0,
          hasActual: false
        };
      }

      const gross = Number(actualPayslip.total_earnings || 0);
      // 🛡️ 所得税法第9条第1項第5号・所令20条の2: 非課税通勤手当（月15万円上限）は源泉徴収簿の課税支給金額から除外
      const nonTaxableCommuting = actualPayslip.commuting_taxable ? 0 : Math.min(Number(actualPayslip.commuting_allowance || 0), 150000);
      const taxableWage = Math.max(0, gross - nonTaxableCommuting);

      const social = Number(
        (actualPayslip.health_insurance || 0) +
        (actualPayslip.nursing_insurance || 0) +
        (actualPayslip.pension_insurance || 0) +
        (actualPayslip.employment_insurance || 0)
      );
      const afterSocial = Math.max(0, taxableWage - social);
      const tax = Number(actualPayslip.income_tax || 0);
      const adjustment = 0;
      const netTax = Math.max(0, tax - adjustment);

      return {
        month,
        payDate,
        gross: taxableWage,
        social,
        afterSocial,
        dependents: `${depCount}`,
        tax,
        adjustment,
        netTax,
        hasActual: true
      };
    });
  }, [currentEmployee, selectedYear, resolvedTenantId, dbPayslips]);

  // 給与合計 ①〜③
  const salaryTotal = useMemo(() => {
    return monthlySalaryRows.reduce(
      (acc, r) => {
        acc.gross += r.gross;
        acc.social += r.social;
        acc.afterSocial += r.afterSocial;
        acc.tax += r.tax;
        acc.adjustment += r.adjustment;
        acc.netTax += r.netTax;
        return acc;
      },
      { gross: 0, social: 0, afterSocial: 0, tax: 0, adjustment: 0, netTax: 0 }
    );
  }, [monthlySalaryRows]);

  // 🛡️ 実確定賞与データ（SSOT原則・憲法14条）
  const bonusRows = useMemo(() => {
    if (!currentEmployee || !resolvedTenantId) {
      return [
        { id: 1, date: '', gross: 0, social: 0, afterSocial: 0, deps: '', rate: '', tax: 0, hasActual: false },
        { id: 2, date: '', gross: 0, social: 0, afterSocial: 0, deps: '', rate: '', tax: 0, hasActual: false },
        { id: 3, date: '', gross: 0, social: 0, afterSocial: 0, deps: '', rate: '', tax: 0, hasActual: false }
      ];
    }

    let userBonuses: any[] = [];
    try {
      const campMap = new Map<string, any>();
      dbBonusCampaigns.forEach((c: any) => { if (c?.id) campMap.set(c.id, c); });
      const mfRaw = localStorage.getItem(`mf_bonus_campaigns_${resolvedTenantId}`);
      if (mfRaw) {
        const camps = JSON.parse(mfRaw);
        if (Array.isArray(camps)) {
          camps.forEach((c: any) => {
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
          const r = (camp.records || []).find((rec: any) => rec.user_id === currentEmployee.id);
          if (r && Number(r.bonus_gross || 0) > 0) {
            userBonuses.push({
              campTitle: camp.title,
              payDate,
              record: r
            });
          }
        }
      });
    } catch (_) {}

    // 最大3行のテーブル枠（賞与は通常年1〜3回）
    return [0, 1, 2].map(idx => {
      const b = userBonuses[idx];
      if (!b) {
        return {
          id: idx + 1,
          date: '',
          gross: 0,
          social: 0,
          afterSocial: 0,
          deps: '',
          rate: '',
          tax: 0,
          hasActual: false
        };
      }

      const r = b.record;
      const gross = Number(r.bonus_gross || 0);
      const social = Number(r.social_insurance_total || (
        (r.health_insurance || 0) + (r.nursing_insurance || 0) +
        (r.welfare_pension || 0) + (r.employment_insurance || 0)
      ));
      const afterSocial = Math.max(0, gross - social);
      const tax = Number(r.income_tax || 0);
      const taxRate = afterSocial > 0 ? (tax / afterSocial) * 100 : 0;

      // 日付フォーマット（例: "7 10"）
      let dateDisplay = '';
      if (b.payDate) {
        const pD = new Date(b.payDate);
        if (!isNaN(pD.getTime())) {
          dateDisplay = `${pD.getMonth() + 1} ${pD.getDate()}`;
        }
      }

      return {
        id: idx + 1,
        date: dateDisplay,
        gross,
        social,
        afterSocial,
        deps: `${(currentEmployee.dependents_count || 0) + (currentEmployee.has_spouse ? 1 : 0)}`,
        rate: taxRate > 0 ? `${taxRate.toFixed(1)}%` : '0%',
        tax,
        hasActual: true
      };
    });
  }, [currentEmployee, resolvedTenantId, selectedYear, dbBonusCampaigns]);

  // 賞与合計 ④〜⑥（実データからの自動集計）
  const bonusTotal = useMemo(() => {
    return bonusRows.reduce(
      (acc, r) => {
        if (r.hasActual) {
          acc.gross += r.gross;
          acc.social += r.social;
          acc.afterSocial += r.afterSocial;
          acc.tax += r.tax;
        }
        return acc;
      },
      { gross: 0, social: 0, afterSocial: 0, tax: 0 }
    );
  }, [bonusRows]);

  // 現在選択中従業員の年末調整控除申告額
  const currentYearEndInput: YearEndDeductionInputs = useMemo(() => {
    const saved = currentEmployee ? yearEndMap[currentEmployee.id] : undefined;
    return {
      decSocial: Number(saved?.decSocial || 0),
      smallMutual: Number(saved?.smallMutual || 0),
      lifeInsurance: Number(saved?.lifeInsurance || 0),
      earthInsurance: Number(saved?.earthInsurance || 0),
      spouseDeductionOverride: saved?.spouseDeductionOverride !== undefined ? saved.spouseDeductionOverride : null,
      housingDeduction: Number(saved?.housingDeduction || 0)
    };
  }, [currentEmployee, yearEndMap]);

  const updateCurrentYearEndField = (patch: Partial<YearEndDeductionInputs>) => {
    if (!currentEmployee) return;
    setYearEndMap(prev => ({
      ...prev,
      [currentEmployee.id]: {
        ...currentYearEndInput,
        ...patch
      }
    }));
  };

  // 💾 年末調整控除額を実DB（tenants.payroll_common_settings）へ永続化
  const handleSaveYearEndInputs = async () => {
    if (!resolvedTenantId || !currentEmployee) return;
    setIsSavingYearEnd(true);
    try {
      const { data: tRow } = await supabase
        .from('tenants')
        .select('payroll_common_settings')
        .eq('id', resolvedTenantId)
        .maybeSingle();
      const curCommon = (tRow?.payroll_common_settings && typeof tRow.payroll_common_settings === 'object')
        ? tRow.payroll_common_settings
        : {};
      const curYeAll = (curCommon.yearend_adjustments && typeof curCommon.yearend_adjustments === 'object')
        ? curCommon.yearend_adjustments
        : {};
      const updatedCommon = {
        ...curCommon,
        yearend_adjustments: {
          ...curYeAll,
          [String(selectedYear)]: yearEndMap
        }
      };
      const { error } = await supabase
        .from('tenants')
        .update({ payroll_common_settings: updatedCommon })
        .eq('id', resolvedTenantId);
      if (error) throw error;
      try {
        localStorage.setItem(`yearend_adj_${resolvedTenantId}_${selectedYear}`, JSON.stringify(yearEndMap));
      } catch (_) {}
      alert(`💾 ${currentEmployee.name} 様の令和${reiwaYear}年分 年末調整控除額（保険料・iDeCo・住宅ローン等）を保存しました！`);
    } catch (e: any) {
      alert('年末調整データの保存に失敗しました: ' + (e?.message || ''));
    } finally {
      setIsSavingYearEnd(false);
    }
  };

  // 年末調整計算（国税庁告示 4,000円端数整理特例 ＆ 保険料・配偶者・住宅ローン控除連動）
  const yearEndCalc = useMemo(() => {
    const totalGross = salaryTotal.gross + bonusTotal.gross; // ⑦ (① + ④)
    const afterDeduction = totalGross > 0 ? calculateNetEmploymentIncome(totalGross) : 0; // ⑨
    const adjDeduction = 0; // ⑩ 所得金額調整控除
    const afterAdj = Math.max(0, afterDeduction - adjDeduction); // ⑪

    const totalSocial = salaryTotal.social + bonusTotal.social; // ⑫ 給与等からの控除分
    const decSocial = Math.max(0, currentYearEndInput.decSocial); // ⑬ 申告による社会保険料
    const smallMutual = Math.max(0, currentYearEndInput.smallMutual); // ⑭ 小規模企業共済等掛金(iDeCo等)
    const lifeInsurance = Math.min(120000, Math.max(0, currentYearEndInput.lifeInsurance)); // ⑮ 生命保険料控除(上限12万)
    const earthInsurance = Math.min(50000, Math.max(0, currentYearEndInput.earthInsurance)); // ⑯ 地震保険料控除(上限5万)
    const autoSpouse = (totalGross > 0 && currentEmployee?.has_spouse && afterAdj <= 9000000) ? 380000 : 0;
    const spouseDeduction = currentYearEndInput.spouseDeductionOverride !== null && currentYearEndInput.spouseDeductionOverride !== undefined
      ? Math.min(380000, Math.max(0, Number(currentYearEndInput.spouseDeductionOverride)))
      : autoSpouse; // ⑰ 配偶者(特別)控除額
    const specialDep = 0; // ⑱
    const depDeduction = (currentEmployee?.dependents_count || 0) * 380000; // ⑲
    // ⑳ 基礎控除（所得税法第86条: 合計所得2400万円超の逓減・2500万円超ゼロ判定、収入0円のときは0）
    let basicDeduction = totalGross > 0 ? 480000 : 0;
    if (afterAdj > 25000000) {
      basicDeduction = 0;
    } else if (afterAdj > 24500000) {
      basicDeduction = 160000;
    } else if (afterAdj > 24000000) {
      basicDeduction = 320000;
    }

    const totalDeductions = totalSocial + decSocial + smallMutual + lifeInsurance + earthInsurance + spouseDeduction + specialDep + depDeduction + basicDeduction; // ㉑

    const taxableGross = Math.max(0, Math.floor((afterAdj - totalDeductions) / 1000) * 1000); // ㉒ (千円未満切捨)

    // 所得税速算 ㉓ (所得税法第89条完全準拠・7段階全累進税率)
    let calculatedTax = 0;
    if (taxableGross <= 1950000) {
      calculatedTax = Math.floor(taxableGross * 0.05);
    } else if (taxableGross <= 3300000) {
      calculatedTax = Math.floor(taxableGross * 0.1) - 97500;
    } else if (taxableGross <= 6950000) {
      calculatedTax = Math.floor(taxableGross * 0.2) - 427500;
    } else if (taxableGross <= 9000000) {
      calculatedTax = Math.floor(taxableGross * 0.23) - 636000;
    } else if (taxableGross <= 18000000) {
      calculatedTax = Math.floor(taxableGross * 0.33) - 1536000;
    } else if (taxableGross <= 40000000) {
      calculatedTax = Math.floor(taxableGross * 0.40) - 2796000;
    } else {
      calculatedTax = Math.floor(taxableGross * 0.45) - 4796000;
    }

    const housingDeduction = Math.max(0, currentYearEndInput.housingDeduction); // ㉔ 住宅借入金等特別控除
    const yearTaxable = Math.max(0, calculatedTax - housingDeduction); // ㉕
    const annualTax = totalGross > 0 ? Math.floor((yearTaxable * 1.021) / 100) * 100 : 0; // ㉖ 年調年税額(100円未満切捨)

    // 過不足額 ㉗ (プラスなら超過＝還付、マイナスなら不足＝追加徴収)
    const paidTaxTotal = salaryTotal.netTax + bonusTotal.tax;
    const diff = paidTaxTotal - annualTax;

    return {
      totalGross,
      afterDeduction,
      adjDeduction,
      afterAdj,
      totalSocial,
      decSocial,
      smallMutual,
      lifeInsurance,
      earthInsurance,
      spouseDeduction,
      specialDep,
      depDeduction,
      basicDeduction,
      totalDeductions,
      taxableGross,
      calculatedTax,
      housingDeduction,
      yearTaxable,
      annualTax,
      paidTaxTotal,
      diff
    };
  }, [salaryTotal, bonusTotal, currentEmployee, currentYearEndInput]);

  // ⚡ 12月分給与明細へ年末調整の還付額（または不足徴収額）をワンクリック反映
  const handleApplyYearEndToDecPayslip = async () => {
    if (!resolvedTenantId || !currentEmployee) return;
    const decYM = `${selectedYear}-12`;
    const decSlip = dbPayslips.find(p => p.user_id === currentEmployee.id && p.year_month === decYM);
    if (!decSlip) {
      alert(`${selectedYear}年12月度（${decYM}）の給与明細がまだ作成されていません。\n先に「給与計算・明細発行」で12月度の試算を作成してから押してください。`);
      return;
    }
    if (yearEndCalc.diff === 0) {
      alert('現在の年末調整過不足税額は ±0円 のため精算の必要はありません。');
      return;
    }
    const isRefund = yearEndCalc.diff > 0;
    const label = isRefund
      ? `還付金 +¥${yearEndCalc.diff.toLocaleString()}（手取りに加算）`
      : `不足徴収 -¥${Math.abs(yearEndCalc.diff).toLocaleString()}（所得税に上乗せ）`;

    if (!window.confirm(`【${currentEmployee.name} 様】令和${reiwaYear}年分 年末調整精算\n\n・年間徴収済所得税: ¥${yearEndCalc.paidTaxTotal.toLocaleString()}\n・確定年調年税額: ¥${yearEndCalc.annualTax.toLocaleString()}\n・精算額: ${label}\n\n${decYM}度の給与明細にこの年末調整精算額を反映して保存しますか？`)) {
      return;
    }

    setIsSavingYearEnd(true);
    try {
      await handleSaveYearEndInputs();
      const origDecTax = Number(decSlip.income_tax || 0);
      // 12月以外の1〜11月＋賞与で徴収済みの税額を基準にすれば何度押しても二重反映されない冪等計算になる！
      const janToNovPlusBonusTax = monthlySalaryRows
        .filter(r => r.month <= 11)
        .reduce((s, r) => s + r.netTax, 0) + bonusTotal.tax;
      // 12月で最終的に徴収（またはマイナス還付）すべき所得税額 = 年調年税額 - (1〜11月+賞与の徴収済税額)
      const adjustedDecIncomeTax = yearEndCalc.annualTax - janToNovPlusBonusTax;
      const netRefundOrCollect = origDecTax - adjustedDecIncomeTax;

      const newTotalDeductions =
        Number(decSlip.health_insurance || 0) +
        Number(decSlip.nursing_insurance || 0) +
        Number(decSlip.pension_insurance || 0) +
        Number(decSlip.employment_insurance || 0) +
        adjustedDecIncomeTax +
        Number(decSlip.resident_tax || 0) +
        Number(decSlip.other_deductions || 0);
      const newNetSalary = Math.max(0, Number(decSlip.total_earnings || 0) - newTotalDeductions);
      const cleanOldNote = String(decSlip.note || '').replace(/【年末調整精算済[^】]*】/g, '').trim();
      const yeTag = netRefundOrCollect >= 0
        ? `【年末調整精算済：還付 ¥${netRefundOrCollect.toLocaleString()}】`
        : `【年末調整精算済：追加徴収 ¥${Math.abs(netRefundOrCollect).toLocaleString()}】`;
      const newNote = `${yeTag} ${cleanOldNote}`.trim();

      const { error } = await supabase
        .from('payslips')
        .update({
          income_tax: adjustedDecIncomeTax,
          total_deductions: newTotalDeductions,
          net_salary: newNetSalary,
          note: newNote,
          updated_at: new Date().toISOString()
        })
        .eq('id', decSlip.id)
        .eq('tenant_id', resolvedTenantId);
      if (error) throw error;

      setDbPayslips(prev => prev.map(p => p.id === decSlip.id ? {
        ...p,
        income_tax: adjustedDecIncomeTax,
        total_deductions: newTotalDeductions,
        net_salary: newNetSalary,
        note: newNote
      } : p));

      alert(`🎉 ${decYM}度の給与明細へ年末調整精算（12月所得税枠: ¥${adjustedDecIncomeTax.toLocaleString()} ➔ 新手取り額: ¥${newNetSalary.toLocaleString()}）を反映しました！`);
    } catch (err: any) {
      alert('12月給与明細への反映に失敗しました: ' + (err?.message || ''));
    } finally {
      setIsSavingYearEnd(false);
    }
  };

  // CSVダウンロード（RFC 4180準拠エスケープ ＆ Excel文字化け防止BOM付与）
  const handleDownloadCsv = () => {
    if (!currentEmployee) return;
    const escapeCsv = (val: any) => {
      const s = String(val ?? '');
      if (s.includes('"') || s.includes(',') || s.includes('\n') || s.includes('\r')) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return `"${s}"`;
    };

    const headers = ['月', '支給月日', '総支給金額', '社会保険料等控除額', '社保控除後給与等の金額', '扶養親族等の数', '算出税額', '年末調整過不足税額', '差引徴収税額'].map(escapeCsv);
    const rows = monthlySalaryRows.map(r => [
      `${r.month}月`,
      r.payDate,
      r.gross,
      r.social,
      r.afterSocial,
      r.dependents,
      r.tax,
      r.adjustment,
      r.netTax
    ].map(escapeCsv));
    rows.push([
      '計',
      '',
      salaryTotal.gross,
      salaryTotal.social,
      salaryTotal.afterSocial,
      '',
      salaryTotal.tax,
      salaryTotal.adjustment,
      salaryTotal.netTax
    ].map(escapeCsv));

    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl;
    link.download = `源泉徴収簿_令和${reiwaYear}年_${currentEmployee.name}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  };

  return (
    <div className={`withholding-ledger-root bg-slate-100 min-h-screen text-slate-900 font-sans flex flex-col print:min-h-0 print:h-auto print:bg-white print:overflow-hidden ${isFullscreen ? 'fixed inset-0 z-50 overflow-y-auto' : ''}`}>
      
      {/* 🖨️ 印刷用CSS（国税庁公式A4横向き・1枚完結黄金比ピッタリ収束設計） */}
      <style>{`
        @media print {
          @page {
            size: landscape !important;
            margin: 4.5mm 6.5mm 4.5mm 6.5mm !important;
          }
          *, *::before, *::after {
            box-sizing: border-box !important;
          }
          html, body, #root, div, main, article, section {
            min-width: 0 !important;
            max-width: 100% !important;
          }
          html, body {
            width: 100% !important;
            height: 100% !important;
            max-height: 100% !important;
            overflow: visible !important;
            background: #ffffff !important;
            margin: 0 !important;
            padding: 0 !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          #root, main, .withholding-ledger-root {
            width: 100% !important;
            max-width: 100% !important;
            min-width: 0 !important;
            height: auto !important;
            max-height: none !important;
            overflow: visible !important;
            background: #ffffff !important;
            margin: 0 !important;
            padding: 0 !important;
            display: block !important;
          }
          header, nav, aside, .ledger-sidebar, .ledger-screen-header, .print\\:hidden, [role="navigation"] {
            display: none !important;
          }
          .ledger-print-wrapper {
            display: block !important;
            width: 100% !important;
            max-width: 100% !important;
            min-width: 0 !important;
            margin: 0 auto !important;
            padding: 0 !important;
            background: #ffffff !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          table.official-nta-table {
            width: 100% !important;
            border-collapse: collapse !important;
            table-layout: fixed !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          table.official-nta-table th,
          table.official-nta-table td {
            box-sizing: border-box !important;
            border: 1px solid #0f172a !important;
            padding: 1.5px 2px !important;
            line-height: 1.15 !important;
            font-size: 7.2pt !important;
            overflow: hidden !important;
            word-break: break-all !important;
          }
          .sticky {
            position: static !important;
          }
        }
      `}</style>

      {/* ═══════════════════════════════════════════════════════════════════ */}
      {/* ① 最上部 画面ヘッダー                                             */}
      {/* ═══════════════════════════════════════════════════════════════════ */}
      <div className="ledger-screen-header bg-white border-b border-slate-200 px-6 py-2.5 flex items-center justify-between shadow-2xs print:hidden shrink-0">
        <div className="flex items-center space-x-3">
          <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
            <FileText className="w-5 h-5 text-indigo-600" />
            <span>給与所得に対する源泉徴収簿</span>
          </div>
          <span className="text-xs text-slate-400 font-medium">| 国税庁公式様式準拠（所得税法第226条）</span>
        </div>

        <div className="flex items-center gap-3">
          {/* 年度切替 */}
          <div className="flex items-center gap-1.5 bg-slate-100 px-2.5 py-1 rounded-xl text-xs font-bold text-slate-700">
            <span>📅</span>
            <select
              value={selectedYear}
              onChange={e => setSelectedYear(Number(e.target.value))}
              className="bg-transparent font-bold cursor-pointer focus:outline-none"
            >
              {[2024, 2025, 2026, 2027].map(y => (
                <option key={y} value={y}>令和{y - 2018}年分（{y}年）</option>
              ))}
            </select>
          </div>

          <div className="text-right text-xs">
            <span className="font-bold text-slate-800">{companyInfo?.name || '会社名未設定'}</span>
          </div>

          {onBackToReports && (
            <button
              onClick={onBackToReports}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {isModalMode ? '帳票センターへ戻る' : '一覧へ戻る'}
            </button>
          )}
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════════════════ */}
      {/* ② メインコンテナ（左: 社員セレクター / 右: 国税庁様式プレビュー） */}
      {/* ═══════════════════════════════════════════════════════════════════ */}
      <div className="flex-1 flex overflow-hidden print:block print:overflow-visible print:h-auto">
        
        {/* ◀ 左側：社員選択サイドバー */}
        <aside className="ledger-sidebar w-64 bg-white border-r border-slate-200 flex flex-col shrink-0 p-3 space-y-3 select-none print:hidden">
          {/* フィルター */}
          <div className="space-y-1.5 text-xs">
            <div>
              <label className="text-[10px] text-slate-400 font-bold block mb-0.5">部門</label>
              <select 
                value={departmentFilter}
                onChange={e => setDepartmentFilter(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-slate-700 text-xs font-medium"
              >
                <option value="ALL">全部門</option>
                {departments.map(d => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-[10px] text-slate-400 font-bold block mb-0.5">契約種別</label>
              <select 
                value={contractFilter}
                onChange={e => setContractFilter(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-slate-700 text-xs font-medium"
              >
                <option value="ALL">全契約種別</option>
                <option value="full-time">正社員</option>
                <option value="part-time">パート・アルバイト</option>
              </select>
            </div>
          </div>

          {/* 検索ボックス */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="氏名・社員番号で検索..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-8 pr-2 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-indigo-500"
            />
          </div>

          {/* 従業員リスト */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-slate-50/50">
            {filteredEmployees.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400">
                該当する従業員がいません
              </div>
            ) : (
              filteredEmployees.map((emp, idx) => {
                const isSelected = emp.id === currentEmployee?.id;
                const empNum = emp.employee_number || String(idx + 1).padStart(4, '0');

                return (
                  <button
                    key={emp.id}
                    onClick={() => setSelectedEmpId(emp.id)}
                    className={`w-full text-left px-3 py-2.5 text-xs transition flex items-center justify-between cursor-pointer ${
                      isSelected
                        ? 'bg-indigo-50/80 font-black text-indigo-950 border-l-3 border-indigo-600'
                        : 'hover:bg-slate-100/80 text-slate-700'
                    }`}
                  >
                    <div className="truncate pr-2">
                      <span className="font-mono text-slate-400 text-[11px] mr-1">{empNum} /</span>
                      <span className="truncate">{emp.name}</span>
                    </div>
                    {isSelected && <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* ▶ 右側：国税庁公式 源泉徴収簿 本文 */}
        <main className="flex-1 flex flex-col overflow-y-auto p-4 sm:p-6 bg-slate-200/60 print:p-0 print:bg-white print:overflow-visible">
          
          {/* 上部操作バー（印刷・CSV・社員送出） */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3 mb-4 flex items-center justify-between shadow-2xs print:hidden">
            <div className="flex items-center gap-2">
              <button
                onClick={handlePrev}
                disabled={!hasPrev}
                className="p-1.5 border border-slate-200 rounded-lg hover:bg-slate-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                title="前の社員"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="text-xs font-bold text-slate-800">
                <span>{currentIdx + 1} / {filteredEmployees.length} 名</span>
                <span className="mx-2 text-slate-300">|</span>
                <span className="text-indigo-600 font-black">{currentEmployee?.name}</span>
              </div>
              <button
                onClick={handleNext}
                disabled={!hasNext}
                className="p-1.5 border border-slate-200 rounded-lg hover:bg-slate-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                title="次の社員"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setIsYearEndPanelOpen(prev => !prev)}
                className={`px-3 py-1.5 rounded-xl font-black text-xs transition flex items-center gap-1.5 cursor-pointer border whitespace-nowrap shrink-0 ${
                  isYearEndPanelOpen
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300'
                }`}
              >
                <Calculator className="w-3.5 h-3.5" />
                <span>
                  年末調整 控除入力（{yearEndCalc.diff >= 0 ? `還付見込 ¥${yearEndCalc.diff.toLocaleString()}` : `徴収見込 ¥${Math.abs(yearEndCalc.diff).toLocaleString()}`}）
                </span>
              </button>
              <button
                onClick={handleDownloadCsv}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold text-xs transition flex items-center gap-1.5 cursor-pointer shadow-2xs whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                CSV出力
              </button>
              <button
                onClick={() => window.print()}
                className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-xs transition flex items-center gap-1.5 cursor-pointer shadow-xs whitespace-nowrap shrink-0"
              >
                <Printer className="w-3.5 h-3.5" />
                A4横で印刷・PDF保存
              </button>
              <button
                onClick={() => setIsFullscreen(!isFullscreen)}
                className="p-1.5 border border-slate-200 rounded-xl hover:bg-slate-100 text-slate-600 transition cursor-pointer shrink-0"
                title={isFullscreen ? '通常表示に戻す' : '全画面表示'}
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* 🧾 年末調整 保険料・住宅ローン控除 かんたん入力 ＆ 12月給与明細還付反映パネル */}
          {isYearEndPanelOpen && currentEmployee && (
            <div className="bg-white rounded-2xl border-2 border-emerald-300 p-4 mb-4 shadow-sm space-y-3 print:hidden max-w-[1140px] w-full mx-auto">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div>
                  <h4 className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
                    <Calculator className="w-4 h-4 text-emerald-600" />
                    <span>【{currentEmployee.name} 様】令和{reiwaYear}年分 年末調整 各種控除額の入力（源泉徴収簿 ⑬〜㉔欄へ即時印字）</span>
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    保険料控除申告書・住宅ローン控除申告書の控除額を入力すると、年調年税額と還付金（または不足額）が自動計算されます。
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSaveYearEndInputs}
                    disabled={isSavingYearEnd}
                    className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>控除額を保存</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleApplyYearEndToDecPayslip}
                    disabled={isSavingYearEnd}
                    className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl shadow-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                    title="12月度給与明細の所得税枠で還付金（または追加徴収）を自動精算します"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    <span>⚡ 12月給与明細へ還付/徴収を反映</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">⑮ 生命保険料控除(上限12万)</label>
                  <input
                    type="number"
                    min="0"
                    max="120000"
                    value={currentYearEndInput.lifeInsurance}
                    onChange={e => updateCurrentYearEndField({ lifeInsurance: Math.min(120000, Math.max(0, parseInt(e.target.value, 10) || 0)) })}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono font-bold text-right"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">⑯ 地震保険料控除(上限5万)</label>
                  <input
                    type="number"
                    min="0"
                    max="50000"
                    value={currentYearEndInput.earthInsurance}
                    onChange={e => updateCurrentYearEndField({ earthInsurance: Math.min(50000, Math.max(0, parseInt(e.target.value, 10) || 0)) })}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono font-bold text-right"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">⑭ iDeCo・小規模共済等</label>
                  <input
                    type="number"
                    min="0"
                    value={currentYearEndInput.smallMutual}
                    onChange={e => updateCurrentYearEndField({ smallMutual: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono font-bold text-right"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">⑬ 申告社保(国民年金等)</label>
                  <input
                    type="number"
                    min="0"
                    value={currentYearEndInput.decSocial}
                    onChange={e => updateCurrentYearEndField({ decSocial: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono font-bold text-right"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">⑰ 配偶者(特別)控除(上限38万)</label>
                  <input
                    type="number"
                    min="0"
                    max="380000"
                    value={currentYearEndInput.spouseDeductionOverride ?? yearEndCalc.spouseDeduction}
                    onChange={e => updateCurrentYearEndField({ spouseDeductionOverride: Math.min(380000, Math.max(0, parseInt(e.target.value, 10) || 0)) })}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono font-bold text-right"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-indigo-700 mb-0.5">㉔ 住宅ローン控除(税額控除)</label>
                  <input
                    type="number"
                    min="0"
                    value={currentYearEndInput.housingDeduction}
                    onChange={e => updateCurrentYearEndField({ housingDeduction: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                    className="w-full bg-indigo-50/50 border border-indigo-300 rounded-lg px-2.5 py-1.5 font-mono font-bold text-right text-indigo-900"
                  />
                </div>
              </div>

              <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-4 text-slate-700 font-bold">
                  <span>年間徴収済税額: <strong className="font-mono">¥{yearEndCalc.paidTaxTotal.toLocaleString()}</strong></span>
                  <span>−</span>
                  <span>確定年調年税額(㉖): <strong className="font-mono text-indigo-800">¥{yearEndCalc.annualTax.toLocaleString()}</strong></span>
                </div>
                <div className={`font-black text-sm font-mono ${yearEndCalc.diff >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {yearEndCalc.diff >= 0
                    ? `🎁 超過（還付金額）: ¥${yearEndCalc.diff.toLocaleString()}`
                    : `⚠️ 不足（追加徴収額）: ¥${Math.abs(yearEndCalc.diff).toLocaleString()}`}
                </div>
              </div>
            </div>
          )}

          {/* ═════════════════════════════════════════════════════════════════ */}
          {/* 📜 国税庁公式「給与所得に対する源泉徴収簿」用紙（A4横 100%完全再現） */}
          {/* ═════════════════════════════════════════════════════════════════ */}
          <div className="ledger-print-wrapper bg-white border-2 border-slate-900 shadow-md p-3 max-w-[1140px] w-full mx-auto print:border-2 print:border-slate-900 print:shadow-none print:p-1.5 print:max-w-none print:w-full">
            
            {/* 用紙レイアウト：左端縦帯（タイトル）＋ 上部ヘッダー ＋ 下部メインテーブル */}
            <div className="flex border border-slate-900">
              
              {/* 1. 左端：縦書きタイトル帯 */}
              <div className="w-7 border-r-2 border-slate-900 bg-slate-50 flex items-center justify-center p-1 select-none shrink-0">
                <span className="font-black text-[9pt] tracking-[0.25em] text-slate-900 [writing-mode:vertical-rl] leading-tight">
                  令和{reiwaYear}年分　給与所得に対する源泉徴収簿
                </span>
              </div>

              {/* 2. メインコンテンツ領域 */}
              <div className="flex-1 flex flex-col min-w-0">
                
                {/* ────────── 上部ヘッダー（甲乙・住所氏名・扶養親族申告状況） ────────── */}
                <div className="flex border-b-2 border-slate-900 text-[7.5pt]">
                  
                  {/* 甲欄・乙欄マーク */}
                  <div className="w-10 border-r border-slate-900 flex flex-col items-center justify-center font-bold shrink-0 bg-slate-50/50">
                    <div className="flex items-center justify-center w-6 h-6 rounded-full border-2 border-slate-900 font-black text-[8pt]">
                      甲
                    </div>
                    <div className="text-[7pt] text-slate-600 mt-1">
                      乙
                    </div>
                  </div>

                  {/* 住所・氏名・生年月日・所属・職名 */}
                  <div className="flex-1 border-r-2 border-slate-900 flex flex-col">
                    {/* 上段：所属・職名 */}
                    <div className="flex border-b border-slate-900">
                      <div className="w-12 bg-slate-100 border-r border-slate-900 px-1 py-0.5 font-bold text-center flex items-center justify-center">
                        所　属
                      </div>
                      <div className="flex-1 px-1.5 py-0.5 font-bold text-slate-800 flex items-center">
                        {currentEmployee?.department || '—'}
                      </div>
                      <div className="w-12 bg-slate-100 border-l border-r border-slate-900 px-1 py-0.5 font-bold text-center flex items-center justify-center">
                        職　名
                      </div>
                      <div className="w-28 px-1.5 py-0.5 text-slate-800 flex items-center">
                        {currentEmployee?.position_name || '—'}
                      </div>
                    </div>

                    {/* 中段：住所 */}
                    <div className="flex border-b border-slate-900">
                      <div className="w-12 bg-slate-100 border-r border-slate-900 px-1 py-0.5 font-bold text-center flex items-center justify-center">
                        住　所
                      </div>
                      <div className="flex-1 px-1.5 py-0.5 leading-tight">
                        <span className="font-mono text-[6.5pt] text-slate-500 mr-1">
                          （郵便番号 {currentEmployee?.postal_code ? `${currentEmployee.postal_code.slice(0, 3)} - ${currentEmployee.postal_code.slice(3)}` : '　　 - 　　'}）
                        </span>
                        <span className="font-bold text-slate-900">
                          {currentEmployee?.address || '－'}
                        </span>
                      </div>
                    </div>

                    {/* 下段：氏名・生年月日 */}
                    <div className="flex">
                      <div className="w-12 bg-slate-100 border-r border-slate-900 px-1 py-0.5 font-bold text-center flex items-center justify-center">
                        氏　名
                      </div>
                      <div className="flex-1 px-1.5 py-0.5 flex flex-col justify-center border-r border-slate-900">
                        <div className="text-[6pt] text-slate-500 leading-none">
                          （フリガナ）{currentEmployee?.name_kana || ''}
                        </div>
                        <div className="text-[10pt] font-black text-slate-950 leading-tight">
                          {currentEmployee?.name || ''}
                        </div>
                      </div>
                      <div className="w-28 px-1.5 py-0.5 text-[7pt] flex flex-col justify-center">
                        <div>
                          {birthWareki.hasValidDate ? (
                            <>生年月日 {birthWareki.gengo} <span className="font-mono font-bold">{birthWareki.year === 1 ? '元' : birthWareki.year}</span> 年 <span className="font-mono font-bold">{birthWareki.month}</span> 月 <span className="font-mono font-bold">{birthWareki.day}</span> 日 生</>
                          ) : (
                            <>生年月日 　 年 　 月 　 日 生</>
                          )}
                        </div>
                        <div className="text-slate-500 text-[6.5pt]">
                          整理番号: <span className="font-mono text-slate-900 font-bold">{currentEmployee?.employee_number || '-'}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 右上：扶養控除等申告書等の状況（公式様式グリッド） */}
                  <div className="w-96 flex flex-col shrink-0 text-[6.5pt]">
                    <table className="w-full border-collapse text-center">
                      <thead>
                        <tr className="bg-slate-100 border-b border-slate-900 font-bold">
                          <th rowSpan={2} className="w-10 border-r border-slate-900 p-0.5">区分</th>
                          <th rowSpan={2} className="w-10 border-r border-slate-900 p-0.5">申告月日</th>
                          <th colSpan={4} className="border-r border-slate-900 p-0.5">源泉控除対象配偶者</th>
                          <th colSpan={3} className="border-r border-slate-900 p-0.5">控除対象扶養親族</th>
                          <th rowSpan={2} className="border-r border-slate-900 p-0.5 w-8">障害者</th>
                          <th rowSpan={2} className="border-r border-slate-900 p-0.5 w-8">寡婦・<br />ひとり親</th>
                          <th rowSpan={2} className="p-0.5 w-8">合計数</th>
                        </tr>
                        <tr className="bg-slate-100 border-b border-slate-900 font-bold">
                          <th className="border-r border-slate-900 p-0.2">有・無</th>
                          <th className="border-r border-slate-900 p-0.2">老人</th>
                          <th className="border-r border-slate-900 p-0.2">特定</th>
                          <th className="border-r border-slate-900 p-0.2">一般</th>
                          <th className="border-r border-slate-900 p-0.2">特定</th>
                          <th className="border-r border-slate-900 p-0.2">老人</th>
                          <th className="border-r border-slate-900 p-0.2">その他</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-b border-slate-900 font-mono">
                          <td className="border-r border-slate-900 font-sans p-0.5">当初</td>
                          <td className="border-r border-slate-900 p-0.5 font-sans">有</td>
                          <td className="border-r border-slate-900 p-0.5 font-bold">{currentEmployee?.has_spouse ? '有' : '無'}</td>
                          <td className="border-r border-slate-900 p-0.5">-</td>
                          <td className="border-r border-slate-900 p-0.5">-</td>
                          <td className="border-r border-slate-900 p-0.5">{currentEmployee?.dependents_count || '-'}</td>
                          <td className="border-r border-slate-900 p-0.5">-</td>
                          <td className="border-r border-slate-900 p-0.5">-</td>
                          <td className="border-r border-slate-900 p-0.5">-</td>
                          <td className="border-r border-slate-900 p-0.5">無</td>
                          <td className="border-r border-slate-900 p-0.5">無</td>
                          <td className="p-0.5 font-bold">{(currentEmployee?.dependents_count || 0) + (currentEmployee?.has_spouse ? 1 : 0)}</td>
                        </tr>
                        <tr className="bg-slate-50 text-[6pt] font-mono text-slate-500">
                          <td colSpan={2} className="border-r border-slate-900 font-sans p-0.2">控除額 (万円)</td>
                          <td className="border-r border-slate-900 p-0.2">38</td>
                          <td className="border-r border-slate-900 p-0.2">48</td>
                          <td className="border-r border-slate-900 p-0.2">63</td>
                          <td className="border-r border-slate-900 p-0.2">38</td>
                          <td className="border-r border-slate-900 p-0.2">63</td>
                          <td className="border-r border-slate-900 p-0.2">58</td>
                          <td className="border-r border-slate-900 p-0.2">38</td>
                          <td className="border-r border-slate-900 p-0.2">27</td>
                          <td className="border-r border-slate-900 p-0.2">27/35</td>
                          <td className="p-0.2 font-sans font-bold text-slate-900">人</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                </div>

                {/* ────────── 下部メイン：左側（給料・賞与月別実績） ＋ 右側（年末調整計算欄） ────────── */}
                <div className="flex-1 flex">
                  
                  {/* ◀ 左側：給与・賞与の月別計算実績テーブル（幅 約62%） */}
                  <div className="flex-1 border-r-2 border-slate-900 flex flex-col">
                    
                    {/* 前年の年末調整繰越過不足額バー */}
                    <div className="border-b border-slate-900 bg-slate-50/80 p-0.5 text-[6.5pt] flex items-center justify-between font-sans">
                      <span className="font-bold text-slate-700">前年の年末調整に基づき繰り越した過不足税額:</span>
                      <span className="font-mono text-slate-500">還付又は徴収した税額: 0円　差引残高: 0円</span>
                    </div>

                    {/* 給料・手当等 テーブル */}
                    <table className="w-full border-collapse text-[7.2pt] font-mono">
                      <thead>
                        <tr className="bg-slate-100 border-b-2 border-slate-900 font-sans font-bold text-center text-[6.8pt]">
                          <th className="w-6 border-r border-slate-900 p-0.5">月</th>
                          <th className="w-10 border-r border-slate-900 p-0.5">支給<br />月日</th>
                          <th className="border-r border-slate-900 p-0.5 text-right w-24">総支給金額<br /><span className="text-[5.5pt] font-normal font-sans">円</span></th>
                          <th className="border-r border-slate-900 p-0.5 text-right w-20">社会保険<br />料等の控除額</th>
                          <th className="border-r border-slate-900 p-0.5 text-right w-24">社会保険料等控除後<br />の給与等の金額</th>
                          <th className="border-r border-slate-900 p-0.5 text-center w-7">扶養<br />親族</th>
                          <th className="border-r border-slate-900 p-0.5 text-right w-16">算出税額<br /><span className="text-[5.5pt] font-normal font-sans">円</span></th>
                          <th className="border-r border-slate-900 p-0.5 text-right w-14">年末調整過不足</th>
                          <th className="p-0.5 text-right w-16 font-bold">差引徴収<br />税額</th>
                        </tr>
                      </thead>
                      <tbody>
                        {monthlySalaryRows.map((r, idx) => (
                          <tr 
                            key={r.month} 
                            className={`border-b border-slate-400 ${idx % 2 === 1 ? 'bg-slate-50/40' : 'bg-white'} text-right`}
                            style={{ height: '14.5px' }}
                          >
                            <td className="border-r border-slate-900 text-center font-bold font-sans p-0.5">{r.month}</td>
                            <td className="border-r border-slate-900 text-center p-0.5 text-[6.8pt]">{r.payDate}</td>
                            <td className="border-r border-slate-900 p-0.5 font-bold text-slate-900">
                              {r.gross > 0 ? r.gross.toLocaleString() : ''}
                            </td>
                            <td className="border-r border-slate-900 p-0.5 text-slate-800">
                              {r.social > 0 ? r.social.toLocaleString() : ''}
                            </td>
                            <td className="border-r border-slate-900 p-0.5 font-bold text-slate-900">
                              {r.afterSocial > 0 ? r.afterSocial.toLocaleString() : ''}
                            </td>
                            <td className="border-r border-slate-900 text-center p-0.5 font-sans">
                              {r.dependents}
                            </td>
                            <td className="border-r border-slate-900 p-0.5 text-slate-900">
                              {r.tax > 0 ? r.tax.toLocaleString() : ''}
                            </td>
                            <td className="border-r border-slate-900 p-0.5 text-slate-400">
                              {r.hasActual ? '0' : ''}
                            </td>
                            <td className="p-0.5 font-black text-slate-950">
                              {r.netTax > 0 ? r.netTax.toLocaleString() : ''}
                            </td>
                          </tr>
                        ))}

                        {/* 給与 計 行（丸数字 ①〜③） */}
                        <tr className="bg-slate-200/80 font-black border-t-2 border-b-2 border-slate-900 text-right text-[7.5pt]">
                          <td colSpan={2} className="border-r border-slate-900 text-center font-sans p-0.5">
                            計　①
                          </td>
                          <td className="border-r border-slate-900 p-0.5 text-slate-950">
                            {salaryTotal.gross.toLocaleString()}
                          </td>
                          <td className="border-r border-slate-900 p-0.5 text-slate-950">
                            <span className="text-[6pt] font-normal mr-1">②</span>{salaryTotal.social.toLocaleString()}
                          </td>
                          <td className="border-r border-slate-900 p-0.5 text-slate-950">
                            {salaryTotal.afterSocial.toLocaleString()}
                          </td>
                          <td className="border-r border-slate-900 text-center font-sans p-0.5">
                            <span className="text-[6pt] font-normal">③</span>
                          </td>
                          <td className="border-r border-slate-900 p-0.5 text-slate-950">
                            {salaryTotal.tax.toLocaleString()}
                          </td>
                          <td className="border-r border-slate-900 p-0.5 text-slate-400">
                            0
                          </td>
                          <td className="p-0.5 text-slate-950">
                            {salaryTotal.netTax.toLocaleString()}
                          </td>
                        </tr>
                      </tbody>
                    </table>

                    {/* 賞与等 テーブル（下段） */}
                    <div className="border-t-2 border-slate-900 flex-1 flex flex-col">
                      <div className="bg-slate-100 border-b border-slate-900 px-1 py-0.2 font-bold font-sans text-[6.5pt] flex items-center justify-between">
                        <span>賞与等</span>
                        <span className="text-slate-400 font-normal">※ 決算賞与・夏季冬季賞与実績</span>
                      </div>
                      <table className="w-full border-collapse text-[7pt] font-mono">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-900 font-sans text-[6.5pt] text-center">
                            <th className="w-16 border-r border-slate-900 p-0.5">支給月日</th>
                            <th className="border-r border-slate-900 p-0.5 text-right w-24">総支給金額</th>
                            <th className="border-r border-slate-900 p-0.5 text-right w-20">社会保険料等</th>
                            <th className="border-r border-slate-900 p-0.5 text-right w-24">控除後金額</th>
                            <th className="border-r border-slate-900 p-0.5 text-center w-7">扶養</th>
                            <th className="border-r border-slate-900 p-0.5 text-center w-14">税率</th>
                            <th className="p-0.5 text-right font-bold">算出税額</th>
                          </tr>
                        </thead>
                        <tbody>
                          {bonusRows.map(b => (
                            <tr key={b.id} className="border-b border-slate-300 text-right h-4.5">
                              <td className={`border-r border-slate-900 text-center p-0.5 ${b.hasActual ? 'text-slate-900 font-sans' : 'text-slate-400'}`}>
                                {b.hasActual ? b.date : '-'}
                              </td>
                              <td className={`border-r border-slate-900 p-0.5 ${b.hasActual ? 'text-slate-900 font-bold' : 'text-slate-400'}`}>
                                {b.hasActual ? b.gross.toLocaleString() : '0'}
                              </td>
                              <td className={`border-r border-slate-900 p-0.5 ${b.hasActual ? 'text-slate-900' : 'text-slate-400'}`}>
                                {b.hasActual ? b.social.toLocaleString() : '0'}
                              </td>
                              <td className={`border-r border-slate-900 p-0.5 ${b.hasActual ? 'text-slate-900 font-medium' : 'text-slate-400'}`}>
                                {b.hasActual ? b.afterSocial.toLocaleString() : '0'}
                              </td>
                              <td className={`border-r border-slate-900 text-center p-0.5 ${b.hasActual ? 'text-slate-900' : 'text-slate-400'}`}>
                                {b.hasActual ? b.deps : '-'}
                              </td>
                              <td className={`border-r border-slate-900 text-center p-0.5 ${b.hasActual ? 'text-slate-900' : 'text-slate-400'}`}>
                                {b.hasActual ? b.rate : '-%'}
                              </td>
                              <td className={`p-0.5 ${b.hasActual ? 'text-slate-900 font-bold' : 'text-slate-400'}`}>
                                {b.hasActual ? b.tax.toLocaleString() : '0'}
                              </td>
                            </tr>
                          ))}
                          {/* 賞与 計 行 */}
                          <tr className="bg-slate-200/80 font-black border-t border-slate-900 text-right text-[7.2pt]">
                            <td className="border-r border-slate-900 text-center font-sans p-0.5">
                              計　④
                            </td>
                            <td className="border-r border-slate-900 p-0.5 text-slate-900">
                              {bonusTotal.gross.toLocaleString()}
                            </td>
                            <td className="border-r border-slate-900 p-0.5 text-slate-900">
                              <span className="text-[6pt] font-normal mr-1">⑤</span>
                              {bonusTotal.social.toLocaleString()}
                            </td>
                            <td className="border-r border-slate-900 p-0.5 text-slate-900">
                              {bonusTotal.afterSocial.toLocaleString()}
                            </td>
                            <td className="border-r border-slate-900 text-center p-0.5">
                              <span className="text-[6pt] font-normal">⑥</span>
                            </td>
                            <td className="border-r border-slate-900 text-center p-0.5">-</td>
                            <td className="p-0.5 text-slate-900">
                              <span className="text-[6pt] font-normal mr-1">⑦</span>
                              {bonusTotal.tax.toLocaleString()}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                  </div>

                  {/* ▶ 右側：年末調整の計算欄（公式様式全26項目完全準拠・幅 約38%） */}
                  <div className="w-[370px] shrink-0 flex flex-col text-[6.8pt] bg-white">
                    <div className="bg-slate-100 border-b border-slate-900 p-0.8 text-center font-bold text-[7.5pt] tracking-widest text-slate-900">
                      年末調整等の計算
                    </div>

                    <table className="w-full border-collapse">
                      <tbody className="divide-y divide-slate-400 font-sans">
                        
                        {/* 1. 総支給内訳 */}
                        <tr className="bg-slate-50/50">
                          <td className="w-24 border-r border-slate-900 p-0.5 font-bold">給料・手当等</td>
                          <td className="border-r border-slate-900 p-0.5 text-center w-6 font-mono font-bold">①</td>
                          <td className="p-0.5 text-right font-mono font-bold w-24">{salaryTotal.gross.toLocaleString()}</td>
                          <td className="border-l border-slate-900 p-0.5 text-center w-6 font-mono font-bold">④</td>
                          <td className="p-0.5 text-right font-mono text-slate-500 w-20">0</td>
                        </tr>
                        <tr>
                          <td className="border-r border-slate-900 p-0.5 font-bold">給与総額計</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono font-bold">⑦</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono font-black text-[7.5pt] text-slate-950">
                            {yearEndCalc.totalGross.toLocaleString()}
                          </td>
                        </tr>

                        {/* 2. 給与所得控除後 */}
                        <tr className="bg-indigo-50/30">
                          <td className="border-r border-slate-900 p-0.5 font-bold leading-tight">給与所得控除後の給与等の金額</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono font-bold">⑨</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono font-black text-slate-900">
                            {yearEndCalc.afterDeduction.toLocaleString()}
                          </td>
                        </tr>
                        <tr>
                          <td className="border-r border-slate-900 p-0.5 text-slate-600">所得金額調整控除額</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono text-slate-600">⑩</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono text-slate-400">0</td>
                        </tr>
                        <tr className="bg-slate-100 font-bold">
                          <td className="border-r border-slate-900 p-0.5">控除後給与等の金額（調整後）</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono">⑪</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono font-black">
                            {yearEndCalc.afterAdj.toLocaleString()}
                          </td>
                        </tr>

                        {/* 3. 各種所得控除 */}
                        <tr>
                          <td className="border-r border-slate-900 p-0.5 font-bold">社会保険料等の控除額</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono">⑫</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono font-bold">
                            {yearEndCalc.totalSocial.toLocaleString()}
                          </td>
                        </tr>
                        <tr>
                          <td className="border-r border-slate-900 p-0.5 text-slate-600">申告社保・小規模共済</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono text-slate-500">⑭</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono text-slate-400">0</td>
                        </tr>
                        <tr>
                          <td className="border-r border-slate-900 p-0.5 text-slate-600">生命保険料控除額</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono text-slate-500">⑮</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono text-slate-400">0</td>
                        </tr>
                        <tr>
                          <td className="border-r border-slate-900 p-0.5 text-slate-600">地震保険料控除額</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono text-slate-500">⑯</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono text-slate-400">0</td>
                        </tr>
                        <tr>
                          <td className="border-r border-slate-900 p-0.5 text-slate-600">配偶者（特別）控除額</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono text-slate-500">⑰</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono text-slate-400">0</td>
                        </tr>
                        <tr>
                          <td className="border-r border-slate-900 p-0.5 text-slate-600">扶養・障害者控除額</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono text-slate-500">⑲</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono font-bold">
                            {yearEndCalc.depDeduction > 0 ? yearEndCalc.depDeduction.toLocaleString() : '0'}
                          </td>
                        </tr>
                        <tr>
                          <td className="border-r border-slate-900 p-0.5 font-bold">基　礎　控　除　額</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono font-bold">⑳</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono font-bold">
                            {yearEndCalc.basicDeduction.toLocaleString()}
                          </td>
                        </tr>
                        <tr className="bg-slate-100 font-black border-t border-slate-900">
                          <td className="border-r border-slate-900 p-0.5 text-slate-950">所得控除の合計額</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono">㉑</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono font-black text-slate-950">
                            {yearEndCalc.totalDeductions.toLocaleString()}
                          </td>
                        </tr>

                        {/* 4. 税額計算 */}
                        <tr className="bg-amber-50/40">
                          <td className="border-r border-slate-900 p-0.5 font-black text-slate-900">課税給与所得金額 (千円切捨)</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono font-black">㉒</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono font-black text-amber-950">
                            {yearEndCalc.taxableGross.toLocaleString()}
                          </td>
                        </tr>
                        <tr>
                          <td className="border-r border-slate-900 p-0.5 font-bold">算出所得税額</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono">㉓</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono font-bold">
                            {yearEndCalc.calculatedTax.toLocaleString()}
                          </td>
                        </tr>
                        <tr>
                          <td className="border-r border-slate-900 p-0.5 text-slate-600">住宅借入金等特別控除額</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono text-slate-500">㉔</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono text-slate-400">0</td>
                        </tr>
                        <tr className="bg-slate-100 font-bold">
                          <td className="border-r border-slate-900 p-0.5">年調所得税額 (㉓ - ㉔)</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono">㉕</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono font-bold">
                            {yearEndCalc.yearTaxable.toLocaleString()}
                          </td>
                        </tr>
                        <tr className="bg-indigo-100/70 border-t-2 border-b-2 border-slate-900 font-black text-[7.5pt]">
                          <td className="border-r border-slate-900 p-0.8 text-indigo-950">年調年税額 (㉕ × 102.1%)</td>
                          <td className="border-r border-slate-900 p-0.8 text-center font-mono">㉖</td>
                          <td colSpan={3} className="p-0.8 text-right font-mono font-black text-indigo-950">
                            {yearEndCalc.annualTax.toLocaleString()}
                          </td>
                        </tr>

                        {/* 5. 過不足精算 */}
                        <tr className="bg-emerald-50 font-bold">
                          <td className="border-r border-slate-900 p-0.5 text-emerald-950">差引超過額又は不足額</td>
                          <td className="border-r border-slate-900 p-0.5 text-center font-mono">㉗</td>
                          <td colSpan={3} className="p-0.5 text-right font-mono font-black text-emerald-900">
                            {yearEndCalc.diff.toLocaleString()}
                          </td>
                        </tr>
                        <tr className="text-[6pt] text-slate-500">
                          <td className="border-r border-slate-900 p-0.2">差引還付する金額</td>
                          <td className="border-r border-slate-900 p-0.2 text-center font-mono">㉚</td>
                          <td colSpan={3} className="p-0.2 text-right font-mono text-slate-700 font-bold">
                            {yearEndCalc.diff > 0 ? yearEndCalc.diff.toLocaleString() : '0'}
                          </td>
                        </tr>
                        <tr className="text-[6pt] text-slate-500">
                          <td className="border-r border-slate-900 p-0.2">本年最後の給与から徴収</td>
                          <td className="border-r border-slate-900 p-0.2 text-center font-mono">㉝</td>
                          <td colSpan={3} className="p-0.2 text-right font-mono text-slate-700 font-bold">
                            {yearEndCalc.diff < 0 ? Math.abs(yearEndCalc.diff).toLocaleString() : '0'}
                          </td>
                        </tr>
                      </tbody>
                    </table>

                  </div>

                </div>

              </div>
            </div>

            {/* 最下部：事業所情報 ＆ 法定注記フッター */}
            <div className="mt-1 flex items-center justify-between text-[6.5pt] text-slate-600 font-sans">
              <div className="leading-tight">
                <div>※ 本帳簿は国税庁所定「給与所得に対する源泉徴収簿」様式に準拠し、給与所得の源泉徴収および年末調整の計算基礎として作成された公式帳票です。</div>
                <div className="text-slate-400">（所得税法第226条、国税庁告示様式・7年間保存）</div>
              </div>
              <div className="flex items-center gap-2 font-bold text-slate-900">
                <span>給与支払者: {companyInfo?.name || '会社名未設定'}{companyInfo?.address ? `（${companyInfo.address}）` : ''}</span>
                {/* 💮 電子印鑑 */}
                <div className="w-8 h-8 relative flex items-center justify-center select-none pointer-events-none shrink-0">
                  {companySealImg ? (
                    <img 
                      src={companySealImg} 
                      alt="会社印" 
                      className="max-w-full max-h-full object-contain mix-blend-multiply opacity-90 drop-shadow-xs rotate-[-2deg]" 
                    />
                  ) : (
                    <div 
                      className="w-7 h-7 rounded-full border border-red-600 p-0.2 flex items-center justify-center rotate-[-2deg] opacity-90 shadow-2xs"
                      style={{ borderColor: '#dc2626' }}
                    >
                      <div 
                        className="w-full h-full rounded-full border border-red-600 flex flex-col items-center justify-center font-serif leading-none bg-red-50/20"
                        style={{ borderColor: '#dc2626' }}
                      >
                        <span className="text-[4pt] font-black text-red-600 tracking-tighter scale-90">
                          {companyInfo?.name ? companyInfo.name.substring(0, 4) : '社印'}
                        </span>
                        <span className="text-[4.5pt] font-black text-red-600 tracking-wider">
                          印
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

          </div>

        </main>
      </div>

    </div>
  );
};

export default WithholdingTaxLedgerViewer;
